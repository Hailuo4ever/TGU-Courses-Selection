import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { CourseCard } from '../src/renderer/src/CourseCard'
import { Checklist, checklistText } from '../src/renderer/src/Checklist'
import { PlanOverview } from '../src/renderer/src/PlanOverview'
import {
  conflictDetails, coursePage, locationOf, readWorkspace, sectionId, slotClock, slotTime, summarizePlan
} from '../src/renderer/src/workspace'
import type { CourseSection, Plan, PlanItem, PlannerApi } from '../src/shared/types'
import { sampleCourse } from './fixtures'

const language = sampleCourse()
const plan: Plan = {
  id: 'A', name: '方案 A', zxjxjhh: language.zxjxjhh, created_at: '', updated_at: ''
}

function item({ zxjxjhh, kch, kxh }: CourseSection, missing = false): PlanItem {
  return { plan_id: plan.id, zxjxjhh, kch, kxh, missing, color_seed: null, added_at: '' }
}

function summarize(courses: CourseSection[], items = courses.map(c => item(c))) {
  return summarizePlan(new Map(courses.map(c => [sectionId(c), c])), items)
}

describe('本地工作台读取', () => {
  function localReader(plans: Plan[]) {
    return {
      getSessionStatus: vi.fn<PlannerApi['getSessionStatus']>(),
      getCurrentSemester: vi.fn(async () => null),
      getDictionaries: vi.fn(async () => []),
      getBellSchedule: vi.fn(async () => []),
      listCourses: vi.fn<PlannerApi['listCourses']>().mockResolvedValue([]),
      listPlans: vi.fn(async () => plans),
      getPlanItems: vi.fn(async () => [item(language)])
    }
  }

  it('空库不探测会话，不读取不存在的方案', async () => {
    const api = localReader([])
    expect(await readWorkspace(api)).toMatchObject({ semester: null, plan: null, items: [], courses: [] })
    expect(api.getPlanItems).not.toHaveBeenCalled()
    expect(api.getSessionStatus).not.toHaveBeenCalled()
  })

  it('课程尚未返回时已并发读取字典、作息、学期和首个方案的条目', async () => {
    const api = localReader([plan, { ...plan, id: 'B' }])
    let finishReading!: (courses: CourseSection[]) => void
    api.listCourses.mockReturnValue(new Promise(resolve => { finishReading = resolve }))
    const reading = readWorkspace(api)
    await Promise.resolve()
    expect(api.getCurrentSemester).toHaveBeenCalledOnce()
    expect(api.getDictionaries).toHaveBeenCalledOnce()
    expect(api.getBellSchedule).toHaveBeenCalledOnce()
    expect(api.getPlanItems).toHaveBeenCalledWith('A')
    finishReading([language])
    expect(await reading).toMatchObject({ plan, courses: [language], items: [item(language)] })
    expect(api.getSessionStatus).not.toHaveBeenCalled()
  })
})

describe('方案概览与卡片诊断', () => {
  const odd = {
    ...language, kxh: '01', kcm: '语言实验',
    slots: [{ ...language.slots[2], skjc: 6, skzc: '0000111111' }]
  }
  const next = {
    ...language, kch: '001', kxh: '666', xf: 1.5,
    slots: [{ ...language.slots[2], skjc: 7, xqh: '03' }]
  }

  it('单周按实际星期与节次去重统计，同班多位教师或分段换教室不重复累加', () => {
    const a = { ...language, slots: [...language.slots, { ...language.slots[0], jsm: '其他教师' }] }
    const run = (week: number | null) => summarizePlan(new Map([[sectionId(a), a]]), [item(a)], week)
    expect([null, 1, 4, 5, 6, 15, 19, 24].map(w => run(w).hours)).toEqual([4, 0, 2, 4, 2, 4, 4, 0])
    expect(run(24)).toMatchObject({ credits: 3, activeWeek: 24, selected: [a] })
    expect(() => run(25)).toThrow(RangeError)
  })

  it('同班部分重叠只计一次，不跨班去重，不计无排课和已停开条目', () => {
    const slot = language.slots[0]
    const a = { ...language, slots: [slot, { ...slot, skjc: 4 }, { ...slot, skzc: '0', skjc: 7 }] }
    const b = { ...language, kxh: '1', slots: [slot] }
    const online = { ...next, slots: [], has_schedule: false }
    const classes = [a, b, online]
    expect(summarize(classes, [...classes.map(c => item(c)), item(odd, true)]))
      .toMatchObject({ hours: 5, credits: 7.5, duplicate: 1 })
  })

  it('周次同步约束方案报告、候选徽章和详情，保留同号警告与全部有效班次', () => {
    const classes = [language, odd, next]
    const run = (week: number) => summarizePlan(new Map(classes.map(c => [sectionId(c), c])),
      classes.map(c => item(c)), week)
    expect(run(5)).toMatchObject({ activeWeek: 5, health: '有冲突', hard: 2, duplicate: 1, crossCampus: 1 })
    expect(run(6)).toMatchObject({ health: '待核对', hard: 0, duplicate: 1, crossCampus: 0, credits: 7.5 })
    expect(run(5).statusOf(language).conflict).toBe(true)
    expect(run(6).statusOf(language)).toEqual({ conflict: false, duplicate: ['01'], added: true })
    expect(conflictDetails(language, classes, 5)).toEqual(['与《语言实验》01 班冲突 · 第5周 · 周三 第6节'])
    expect(conflictDetails(language, classes, 6)).toEqual([])
  })

  it('区分已选、同号、跨校区和时间交集，允许两个同号班同时留在方案中', () => {
    const summary = summarize([language, odd, next])
    expect(summary).toMatchObject({ credits: 7.5, hard: 2, duplicate: 1, crossCampus: 1 })
    expect(summary.statusOf(language)).toEqual({ added: true, conflict: true, duplicate: ['01'] })
    expect(summary.statusOf(odd)).toEqual({ added: true, conflict: true, duplicate: ['04'] })
    expect(summary.statusOf({ ...odd, kxh: '1', slots: [] }))
      .toEqual({ added: false, conflict: false, duplicate: ['04', '01'] })
    expect(summary.statusOf({ ...language, zxjxjhh: 'old' }))
      .toEqual({ added: false, conflict: false, duplicate: [] })
  })

  it('详情只标出涉及该班的交集周和相交节次，忽略其他已选课程之间的冲突', () => {
    expect(conflictDetails(language, [language, odd, next])).toEqual([
      '与《语言实验》01 班冲突 · 5-9单周 · 周三 第6节'
    ])
    expect(conflictDetails(language, [language, next])).toEqual([])
    const even = { ...odd, slots: [{ ...odd.slots[0], skzc: '01'.repeat(10) }] }
    expect(conflictDetails(language, [even])).toEqual([])
  })

  it('停开条目可手动移除且不计入学分、时间和同号警告，无固定排课课程计入学分', () => {
    const online = { ...language, kch: '077', kxh: '666', slots: [], has_schedule: false, xf: 0.5 }
    const summary = summarize([language, online], [item(language), item(odd, true), item(online)])
    expect(summary).toMatchObject({ credits: 3.5, hard: 0, duplicate: 0, crossCampus: 0, missing: 1, health: '待核对' })
    expect(summary.selected).toEqual([language, online])
    const html = renderToStaticMarkup(
      <PlanOverview plan={plan} plans={[plan]} semester={null} managePlan={vi.fn()} onWeek={vi.fn()}
        summary={summary} changePlan={vi.fn()} pending={null}
        bells={[]} saveFailed={false} dragging={null} diagnosing={false} highlight={null}
        onDiagnostics={vi.fn()} onAlternatives={vi.fn()} />
    )
    expect(html).toContain('教务最新数据中已停开')
    expect(html).toContain('无固定排课时间')
    // 两条收纳记录可直接移出，两块固定排课和两条收纳记录都能打开详情。
    expect(html.match(/data-action="remove"/g)).toHaveLength(2)
    expect(html.match(/data-action="inspect"/g)).toHaveLength(4)
  })

  it.each([null, 0, 61])('卡片展示已选人数 %s、课程号与课序号，不显示余量或满额提示', xss => {
    const html = renderToStaticMarkup(
      <CourseCard course={{ ...odd, xss }} summary={summarize([language])}
        bells={[]} changePlan={vi.fn()} disabled={false} />
    )
    expect(html).toContain('已选人数 ' + (xss ?? '未知'))
    expect(html).not.toMatch(/余量|满额/)
    expect(html).toContain('[11610123 - 01]')
    expect(html).toContain('同课程号已选 04 班')
    expect(html).toContain('时间冲突')
  })

  it('按实际连续节次显示起止作息，地点字段缺失时回退到校区或待定', () => {
    const slot = language.slots[0]
    expect(slotTime(slot)).toBe('周一 第3–4节')
    expect(slotClock(slot, [
      { period: 3, start_time: '10:20', end_time: '11:05', day_part: 'morning' },
      { period: 4, start_time: '11:15', end_time: '12:00', day_part: 'morning' }
    ])).toBe('10:20–12:00')
    expect(locationOf({ ...slot, xqm: '', jxlm: '', jasm: '' })).toBe('西区')
    expect(locationOf({ ...slot, xqm: '', jxlm: '', jasm: '', xqh: '' })).toBe('地点待定')
  })
})

describe('全学期抢课速查', () => {
  const online = { ...language, kxh: '001', kcm: '线上\t课\r\n程', slots: [], has_schedule: false, teachers_norm: '' }
  const another = { ...online, kxh: '1', kch: '00130292' }

  it('按加入顺序输出六列，去除重复排课时间并保护前导零与行列边界', () => {
    const repeated = { ...language, slots: [...language.slots, language.slots[0]] }
    const text = checklistText([online, another, repeated])
    const rows = text.split('\n').map(row => row.split('\t'))
    expect(rows).toHaveLength(4)
    expect(rows.every(row => row.length === 6)).toBe(true)
    expect(rows[1]).toEqual(['线上 课 程', '11610123', '001', '3', '教师待定', '无固定排课'])
    expect(rows[2].slice(1, 3)).toEqual(['00130292', '1'])
    expect(rows[3][5].match(/4-14周/g)).toHaveLength(1)
    expect(rows[3][5]).toContain('周三 第5–6节 · 15-20周单周')
  })

  it('空白周仍提示整学期硬冲突与重复，列出有效班次，缺失项仅提示数量', () => {
    const classes = [language, { ...language, kxh: '01' }, online]
    const summary = summarizePlan(new Map(classes.map(c => [sectionId(c), c])),
      [...classes.map(c => item(c)), item(another, true)], 24)
    expect(summary).toMatchObject({ hours: 0, hard: 0, duplicate: 3 })
    const html = renderToStaticMarkup(<Checklist name={plan.name} summary={summary} onClose={vi.fn()} />)
    expect(html).toContain('硬时间冲突 2 组')
    expect(html).toContain('同课程号重复 3 组')
    expect(html).toContain('已略过 1 个')
    expect(html).not.toContain(another.kch)
    expect(html.match(/data-action="copy-kxh"/g)).toHaveLength(3)
    expect(html.match(/data-action="copy-kch"/g)).toHaveLength(3)
    expect(html).toContain('<code>001</code>')
    expect(html).toContain('无固定排课')
  })

  it('空方案明确显示空状态并禁用整体复制', () => {
    const html = renderToStaticMarkup(<Checklist name="空方案" summary={summarize([])} onClose={vi.fn()} />)
    expect(html).toContain('还没有可列出的教学班')
    expect(html).toMatch(/disabled="" data-action="copy-all"/)
    expect(html).not.toContain('全学期风险')
  })
})

it('2,725 个教学班分页保序，跳转和筛选缩页始终落在有效范围内', () => {
  const courses = Array.from({ length: 2725 }, (_, i) => ({ ...language, kch: String(i) }))
  expect(coursePage(courses, -1).rows).toEqual(courses.slice(0, 50))
  expect(coursePage(courses, 2).rows[0]).toBe(courses[50])
  expect(coursePage(courses, 99)).toEqual({ page: 55, pages: 55, rows: courses.slice(2700) })
  expect(coursePage([], 55)).toEqual({ page: 1, pages: 1, rows: [] })
})
