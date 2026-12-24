import { describe, expect, it } from 'vitest'
import { mergeDictionaries, parseBellSchedule, parseIndex, parseSession } from '../src/main/jwxs/parse'
import { sampleRecord } from './fixtures'

const form = '<form name="ktkbform"></form>'
const semester = (options = '') => '<select name="zxjxjhh">' + options + '</select>'

describe('教务课程课表主页', () => {
  it.each(['<title>登录</title>', '<form action="/login"><input type="password"></form>'])('登录页表示会话失效 %s', html => {
    expect(parseSession(html)).toEqual({ authenticated: false, expired: true })
    expect(() => parseIndex(html)).toThrow('AUTH_EXPIRED')
  })

  it.each([form, semester(), '<title>教务维护中</title>'])('页面不完整时拒绝使用并保留凭据 %s', html => {
    expect(parseSession(html)).toEqual({ authenticated: false, reason: expect.any(String) })
    expect(() => parseIndex(html)).toThrow('教务课程课表页面无法识别')
  })

  it('顶部欢迎语中的姓名仅用于会话状态，无可用学期与会话过期分开处理', () => {
    const html = form + semester('<option value=" " selected>全部</option>')
    expect(parseSession('<header>欢迎您，<b>李小明</b>同学（123）</header>' + html))
      .toEqual({ authenticated: true, studentName: '李小明', semesters: [] })
    expect(parseSession('<header>欢迎，123</header>' + html)).toEqual({ authenticated: true, semesters: [] })
    expect(() => parseIndex(html)).toThrow('没有可用学期')
  })

  it('会话按原顺序给出可选学期，按字符串编号去重，忽略禁用和空选项', () => {
    const html = form + semester('<option>全部</option><option value=" "></option>' +
      '<option value=" 01 "> 甲 </option><option value="B" disabled>乙</option>' +
      '<option value="1" selected>丙</option><option value="01">重复</option>')
    const semesters = [{ zxjxjhh: '01', zxjxjhm: '甲' }, { zxjxjhh: '1', zxjxjhm: '丙' }]
    expect(parseSession(html)).toEqual({ authenticated: true, semesters })
    expect(parseIndex(html, '01')).toMatchObject(semesters[0])
    expect(() => parseIndex(html, 'B')).toThrow('SEMESTER_UNAVAILABLE')
  })

  it('优先非空 selected，否则取首个有效值，忽略缺失的 value', () => {
    const options = '<option selected>全部</option><option selected value=" "></option>' +
      '<option value=" A ">甲</option><option value="B" selected> 乙 </option>'
    expect(parseIndex(form + semester(options))).toEqual({ zxjxjhh: 'B', zxjxjhm: '乙', dictionaries: [] })
    expect(parseIndex(form + semester(options.replace('value="B" selected', 'value="B"'))))
      .toMatchObject({ zxjxjhh: 'A', zxjxjhm: '甲' })
  })

  it('同码可分属两类，优先保留首次出现的非空下拉名称，各类按原顺序独立编号', () => {
    const html = form + semester('<option value="A">甲</option>') + `
      <select name="kkxsh"><option value="16">计算机</option><option value=" 16 ">重复</option></select>
      <select name="kclb"><option value="16">同码类别</option><option value="">全部</option></select>`
    const { dictionaries } = parseIndex(html)
    expect(dictionaries).toHaveLength(2)
    expect(mergeDictionaries(dictionaries, [
      sampleRecord, sampleRecord, { ...sampleRecord, KKXSH: ' 08 ', KKXSM: ' 新院系 ' },
      { ...sampleRecord, KKXSH: ' ', KCLBDM: '14', KCLBMC: null }
    ])).toEqual([
      { type: 'kkxsh', code: '16', label: '计算机', sort_order: 1 },
      { type: 'kclb', code: '16', label: '同码类别', sort_order: 1 },
      { type: 'kclb', code: '10', label: '1专业课', sort_order: 2 },
      { type: 'kkxsh', code: '08', label: '新院系', sort_order: 2 }
    ])
  })
})

describe('作息表整体验证', () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({
    jc: String(i + 1), kssj: (i + 8) + ':00:00', jssj: (i + 8) + ':45'
  }))
  const parse = (sectionTime: unknown) => parseBellSchedule({ status: '200', data: { sectionTime } })

  it('解析内嵌 JSON，按节次排序并规范时间及时段', () => {
    const schedule = parse(JSON.stringify(rows.toReversed()))
    expect(schedule?.[0]).toEqual({ period: 1, start_time: '08:00', end_time: '08:45', day_part: 'morning' })
    expect(schedule?.map(row => row.day_part)).toEqual([
      'morning', 'morning', 'morning', 'morning', 'afternoon', 'afternoon', 'afternoon', 'afternoon',
      'evening', 'evening'
    ])
  })

  it('业务异常、损坏、缺节、重复、越界、时刻不合法、重叠均交由数据库回退', () => {
    expect(parseBellSchedule({ status: 203, data: { sectionTime: rows } })).toBeUndefined()
    for (const invalid of [undefined, '{', rows.slice(1), [...rows, rows[0]]]) {
      expect(parse(invalid)).toBeUndefined()
    }
    for (const patch of [{ jc: '2' }, { jc: '11' }, { jssj: '24:00' }, { jssj: '08:00' }, { jssj: '09:01' }]) {
      expect(parse([{ ...rows[0], ...patch }, ...rows.slice(1)])).toBeUndefined()
    }
  })
})
