import { describe, expect, it } from 'vitest'
import { normalizeCourse, normalizeKxh, normalizeTeachers } from '../src/shared/normalize'
import type { RawCourseDetails } from '../src/shared/types'
import { sampleDetails, sampleRecord } from './fixtures'

describe('课序号及教师归一化', () => {
  it.each(['01', '04', '666', '777', '1'])('课序号 %s 全程保留原位数', kxh => {
    expect(normalizeKxh(' ' + kxh + ' ')).toBe(kxh)
    expect(normalizeCourse({ ...sampleRecord, KXH: kxh }, []).kxh).toBe(kxh)
  })

  it('拒绝空白及已被转换为数字的课序号', () => {
    expect(() => normalizeKxh(' ')).toThrow(TypeError)
    // @ts-expect-error 模拟运行期报文违背 string 契约
    expect(() => normalizeKxh(4)).toThrow(TypeError)
  })

  it.each([
    ['A,A,A,A*', 'A*'],
    ['A*,B,C', 'A*, B, C'],
    [' A ，B*, A * ，B,，', 'A*, B*'],
    ['，， , *, ', ''],
    [null, ''],
    [undefined, '']
  ])('按首次出现顺序去重并保留主讲标记 %s', (raw, expected) => {
    expect(normalizeTeachers(raw)).toBe(expected)
  })
})

describe('合并教务列表与排课明细', () => {
  it('保留列表属性、换教室时段和单双周文字，教师与实时人数可为空', () => {
    const course = normalizeCourse(sampleRecord, sampleDetails)
    expect(course).not.toHaveProperty('bkskyl')
    expect(course).toMatchObject({
      zxjxjhh: '2026-2027-1-1',
      kch: '11610123', kxh: '04', kcm: '高级语言程序设计',
      kkxsh: '16', kkxsm: '计算机科学与技术学院', xf: 3,
      kclbdm: '10', kclbmc: '1专业课', kslxdm: '01', kslxmc: '考试',
      raw_jsm: '', teachers_norm: '',
      campuses: ['01'], xss: null, bjh: null,
      has_schedule: true
    })
    expect(course.slots.map(s => [s.skxq, s.skjc, s.cxjc, s.jasm, s.zcsm])).toEqual([
      [1, 3, 2, 'B405', '4-14周'],
      [1, 3, 2, 'C119', '15-19周'],
      [3, 5, 2, 'B407', '5-14周单周'],
      [3, 5, 2, 'C119', '15-20周单周']
    ])
  })

  it('空数组、[null]、空内层及无效排课均保留课程', () => {
    const cases: RawCourseDetails[] = [[], [null], [[]], [[null, {}, { id: null }]]]
    for (const details of cases) {
      expect(normalizeCourse(sampleRecord, details)).toMatchObject({
        kxh: '04', slots: [], campuses: [], has_schedule: false, xss: null, bjh: null
      })
    }
  })

  it('无效的星期、节次、周次及超长连堂不进入课表，仍保留已选人数 0', () => {
    const id = { skzc: '1', skxq: 1, skjc: 9 }
    const course = normalizeCourse(sampleRecord, [[
      { id: { ...id, skxq: 8 }, xss: 0 },
      { id: { ...id, skjc: '0' }, xss: 2 },
      { id: { ...id, skxq: 1.5 } },
      { id: { ...id, skzc: '1x0' } },
      { id, cxjc: 3 },
      { id, cxjc: 0 }
    ]])
    expect(course).toMatchObject({ xss: 0, has_schedule: false, slots: [] })
  })

  it('兼容外层星期、短周次、缺省节数及空教室', () => {
    const course = normalizeCourse({ ...sampleRecord, XF: '1.5', JSM: null }, [[
      { id: { skzc: '01', skjc: '10' }, skxq: '7', jasm: null, xqh: null, jsm: '' },
      { id: { skzc: '1'.repeat(25), skxq: '5', skjc: 3 }, xqh: ' 03 ' },
      { id: { skzc: '11', skxq: 3, skjc: 4 }, xqh: '01', bjh: null },
      { id: { skzc: '11', skxq: 1, skjc: 2 }, xqh: '03' },
      { id: null }
    ]])
    expect(course).toMatchObject({
      xf: 1.5, bjh: null, campuses: ['03', '01'],
      teachers_norm: '', raw_jsm: '', has_schedule: true
    })
    expect(course.slots).toHaveLength(4)
    expect(course.slots[0]).toEqual({
      skzc: '01' + '0'.repeat(22), zcsm: '第2周', skxq: 7, skjc: 10, cxjc: 1,
      jasm: '', jxlm: '', xqh: '', xqm: '', jsm: ''
    })
    expect(course.slots[1]?.skzc).toBe('1'.repeat(25))
  })
})
