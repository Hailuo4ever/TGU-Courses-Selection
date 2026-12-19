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
  it('候选班合并同一时段，悬停仍可查到完整周次与地点', () => {
    const $ = card({ ...course, kxh: '001', slots: [...course.slots, { ...course.slots[0], jsm: '李老师' }] })
    expect($('h3').text()).toBe('高级语言程序设计')
    expect($('code').text()).toBe('11610123 - 001')
    expect($('code').hasClass('sr-only')).toBe(true)
    expect($('button').attr('aria-describedby')).toBe($('.course-info').attr('id'))
    expect($('.metadata span').map((_, el) => $(el).text()).get()).toEqual(['李老师', '3 学分'])
    expect($('.schedule-line')).toHaveLength(2)
    const monday = $('.schedule-line').eq(0)
    expect(monday.find('.periods').text()).toBe('周一 3–4 节')
    expect(monday.text()).toContain('周一 10:20–12:00')
    expect(monday.text()).toContain('西区 B405 / 西区 C119')
    expect(monday.text()).not.toContain('4-14周')
    expect(monday.attr('title')).toContain('4-14周 · 西区 第一公共教学楼 B405')
    expect(monday.attr('title')).toContain('15-19周 · 西区 第一公共教学楼 C119')
    expect($('.schedule-line').eq(1).attr('title')).toContain('5-14单周')
    expect($('article').text()).not.toMatch(/考试|计算机|专业课|人数|同课程号|时间冲突|详情|第.+节/)
    expect($('button').attr('title')).toBe('加入方案')
    expect($('article').attr('data-draggable')).toBe('true')
  })

  it('单周展示当周全部安排，已选班次可移出', () => {
    const $ = card(course, 5)
    expect($('.schedule-line')).toHaveLength(2)
    expect($('article').text()).not.toMatch(/C119|已加入当前方案/)
    expect($('button').attr('title')).toBe('移出方案')
    expect(card(course, 1)('article').text()).toContain('第 1 周无课')
  })

  it('作息缺失时不回退到节次，无排课时明确提示', () => {
    const text = card(course, null, [])('article').text()
    expect(text).toContain('周一 时间待定')
    expect(text).not.toContain('节')
    expect(card({ ...course, slots: [], has_schedule: false })('article').text()).toContain('无固定排课时间')
  })
})
