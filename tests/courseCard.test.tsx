import { load } from 'cheerio'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { CourseCard } from '../src/renderer/src/CourseCard'
import { sectionId, summarizePlan } from '../src/renderer/src/workspace'
import type { ActiveWeek, BellPeriod, CourseSection } from '../src/shared/types'
import { sampleCourse } from './fixtures'

const course = { ...sampleCourse(), teachers_norm: '李老师', xss: 61, bjh: '计算机一班' }
const bells: BellPeriod[] = [
  { period: 3, start_time: '10:20', end_time: '11:05', day_part: 'morning' },
  { period: 4, start_time: '11:15', end_time: '12:00', day_part: 'morning' },
  { period: 5, start_time: '13:45', end_time: '14:30', day_part: 'afternoon' },
  { period: 6, start_time: '14:40', end_time: '15:25', day_part: 'afternoon' }
]

function card(section: CourseSection, week: ActiveWeek = null, schedule = bells) {
  const summary = summarizePlan(new Map([[sectionId(course), course]]), [
    { ...course, plan_id: 'A', missing: false, added_at: '', color_seed: null }
  ], week)
  return load(renderToStaticMarkup(
    <CourseCard course={section} summary={summary} bells={schedule} disabled={false} changePlan={vi.fn()} />
  ))
}

describe('排课工作台课程卡片', () => {
  it('同号且冲突的候选班只展示课程、教师、学分和实际时间地点，重复时段只列一次', () => {
    const $ = card({ ...course, kxh: '001', slots: [...course.slots, { ...course.slots[0], jsm: '李老师' }] })
    expect($('h3').text()).toBe('高级语言程序设计')
    expect($('code').text()).toBe('[11610123 - 001]')
    expect($('.metadata span').map((_, el) => $(el).text()).get()).toEqual(['李老师', '3 学分'])
    expect($('.schedule-line')).toHaveLength(4)
    expect($('.schedule-line').eq(0).text()).toContain('周一 10:20–12:00 · 4-14周')
    expect($('.schedule-line').eq(0).text()).toContain('西区 第一公共教学楼 B405')
    expect($('.schedule-line').eq(1).text()).toContain('C119')
    expect($('.schedule-line').eq(2).text()).toContain('周三 13:45–15:25 · 5-14周单周')
    expect($('article').text()).not.toMatch(/考试|计算机|专业课|人数|同课程号|时间冲突|详情|第.+节/)
    expect($('button').text()).toBe('加入方案')
    expect($('article').attr('data-draggable')).toBe('true')
  })

  it('单周展示当周全部安排，已选班次可移出', () => {
    const $ = card(course, 5)
    expect($('.schedule-line')).toHaveLength(2)
    expect($('article').text()).not.toMatch(/C119|已加入当前方案/)
    expect($('button').text()).toBe('移出方案')
    expect(card(course, 1)('article').text()).toContain('第 1 周无课')
  })

  it('作息缺失时不回退到节次，无排课时明确提示', () => {
    const text = card(course, null, [])('article').text()
    expect(text).toContain('周一 时间待定')
    expect(text).not.toContain('节')
    expect(card({ ...course, slots: [], has_schedule: false })('article').text()).toContain('无固定排课时间')
  })
})
