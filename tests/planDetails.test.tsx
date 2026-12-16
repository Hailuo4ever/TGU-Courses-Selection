import { load } from 'cheerio'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { Diagnostics, PlanDetails, reportDescription } from '../src/renderer/src/PlanDetails'
import { detectConflicts } from '../src/shared/conflictEngine'
import type { BellPeriod, CourseSection } from '../src/shared/types'
import { sampleCourse } from './fixtures'

const course = sampleCourse()
const other = { ...course, kxh: '666', slots: [course.slots[0]] }
const lab = {
  ...course, kcm: '上机实验', kch: '091', kxh: '01',
  slots: [{ ...course.slots[0], skjc: 5, xqh: '03' }]
}
const reports = detectConflicts([course, other, lab])
const bells: BellPeriod[] = [
  { period: 2, start_time: '09:15', end_time: '10:00', day_part: 'morning' },
  { period: 3, start_time: '10:20', end_time: '11:05', day_part: 'morning' },
  { period: 4, start_time: '11:15', end_time: '12:00', day_part: 'morning' },
  { period: 5, start_time: '13:45', end_time: '14:30', day_part: 'afternoon' },
  { period: 8, start_time: '16:55', end_time: '17:40', day_part: 'afternoon' },
  { period: 9, start_time: '18:30', end_time: '19:15', day_part: 'evening' }
]

describe('分组诊断', () => {
  it('先列出硬冲突，再列同号和跨区，保留两个班次的完整编号', () => {
    const $ = load(renderToStaticMarkup(
      <Diagnostics reports={reports} onHighlight={vi.fn()} onClose={vi.fn()} />
    ))
    const rows = $('[data-report]')
    expect(rows.map((_, el) => $(el).attr('data-report')).get()).toEqual([
      'HARD_TIME_CONFLICT', 'DUPLICATE_COURSE_CODE', 'CROSS_CAMPUS_WARNING', 'CROSS_CAMPUS_WARNING'
    ])
    expect(rows.first().text()).toContain('4-14周 · 周一 第3–4节')
    expect(rows.eq(1).find('code').map((_, el) => $(el).text()).get()).toEqual(['11610123-04', '11610123-666'])
    expect(rows.eq(2).text()).toContain('西区 → 北区')
    expect(rows.eq(2).text()).not.toContain('分钟')
  })

  it('空方案不显示可点击的诊断项', () => {
    const $ = load(renderToStaticMarkup(
      <Diagnostics reports={[]} onHighlight={vi.fn()} onClose={vi.fn()} />
    ))
    expect($('[data-report]')).toHaveLength(0)
    expect($('.diagnostics').text()).toContain('无冲突或预警')
  })

  it.each([
    [2, 'HIGH · 紧邻课间跨区', '课间仅 20 分钟'],
    [4, 'LUNCH · 午间跨区', '间隔 105 分钟'],
    [8, 'EVENING · 傍晚跨区', '间隔 50 分钟']
  ] as const)('第 %i 节后的跨区路线按上课顺序显示，间隔按本地作息计算', (end, risk, gap) => {
    const earlier = { ...course, slots: [{ ...course.slots[0], skjc: end - 1, skzc: '101010101' }] }
    const later = { ...lab, slots: [{ ...lab.slots[0], skjc: end + 1 }] }
    const trips = detectConflicts([later, earlier])
    const text = reportDescription(trips[0])
    expect(text.indexOf('11610123-04')).toBeLessThan(text.indexOf('091-01'))
    expect(text).toContain(risk + ' · 西区 → 北区')
    expect(text).toContain(`5-9单周 · 周一 第${end}节 → 第${end + 1}节`)
    const $ = load(renderToStaticMarkup(
      <Diagnostics reports={trips} bells={bells} onHighlight={vi.fn()} onClose={vi.fn()} />
    ))
    expect($('[data-report]').text()).toContain(gap)
  })
})

function details(selected?: CourseSection) {
  const { kch, kxh, zxjxjhh } = selected ?? course
  const item = { kch, kxh, zxjxjhh, missing: !selected, plan_id: 'A', color_seed: null, added_at: '' }
  return load(renderToStaticMarkup(
    <PlanDetails entry={{ item, course: selected }} reports={reports} bells={bells} pending={null}
      onClose={vi.fn()} onAlternatives={vi.fn()} onRemove={vi.fn()} />
  ))
}

describe('已选班次详情', () => {
  it('同班色块合并后仍展示四段完整排课，只列出当前班次相关的三条诊断', () => {
    const $ = details(course)
    const slots = $('li')
    expect(slots).toHaveLength(4)
    expect(slots.eq(0).text()).toContain('10:20–12:00')
    expect(slots.eq(0).text()).toContain('西区 第一公共教学楼 B405')
    expect(slots.eq(1).text()).toContain('C119')
    expect(slots.eq(3).text()).toContain('15-20周单周')
    expect($('dl').text()).toContain('上课班级未指定')
    expect($('[data-issue]')).toHaveLength(3)
    expect($('[data-issue="CROSS_CAMPUS_WARNING"]').text()).not.toContain('11610123-666')
    expect($('[data-issue="CROSS_CAMPUS_WARNING"]').text()).toContain('间隔 105 分钟')
    expect($('[data-action="alternatives"]').text()).toBe('查看同课程号其他班次')
    expect($('[data-action="remove"]').text()).toBe('移出当前方案')
  })

  it('无固定排课保留已选人数 0，详情不显示课余量', () => {
    const $ = details({ ...course, kch: '070', has_schedule: false, slots: [], xss: 0 })
    expect($('dialog').text()).toContain('无固定排课时间')
    expect($('dl').text()).toContain('已选人数0')
    expect($('dl').text()).not.toContain('余量')
    expect($('[data-issue]')).toHaveLength(0)
  })

  it('停开班次可按已有编号查找其他班次并移出', () => {
    const $ = details()
    expect($('dialog').text()).toContain('已停开')
    expect($('dl code').text()).toBe('1161012304')
    expect($('[data-action="alternatives"],[data-action="remove"]')).toHaveLength(2)
    expect($('[data-issue]')).toHaveLength(0)
  })
})
