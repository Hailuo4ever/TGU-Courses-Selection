import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTheme, defaultColor } from '../src/renderer/src/theme'
import { renderPoster } from '../src/renderer/src/poster'
import { sectionId, summarizePlan, weekdays } from '../src/renderer/src/workspace'
import type { ActiveWeek, BellPeriod, CourseSection, PlanItem } from '../src/shared/types'
import { sampleCourse } from './fixtures'

const language = sampleCourse()
const semester = {
  zxjxjhh: language.zxjxjhh, zxjxjhm: '2026-2027学年秋', is_current: true, total_courses: 10, synced_at: ''
}
const plan = { id: 'A', name: '备选计划', zxjxjhh: semester.zxjxjhh, created_at: '', updated_at: '' }
const bells = Array.from({ length: 10 }, (_, i): BellPeriod => ({
  period: i + 1, start_time: `${8 + i}:20`, end_time: `${9 + i}:05`,
  day_part: i < 4 ? 'morning' : i < 8 ? 'afternoon' : 'evening'
}))

function summary(courses: CourseSection[], week: ActiveWeek = null, missing = false) {
  const items = courses.map(({ zxjxjhh, kch, kxh }): PlanItem => ({
    zxjxjhh, kch, kxh, missing: false, added_at: '', color_seed: null, plan_id: plan.id
  }))
  if (missing) items.push({ ...items[0], kch: '000042', kxh: '001', missing: true })
  return summarizePlan(new Map(courses.map(c => [sectionId(c), c])), items, week)
}

// 记录实际绘制命令。测试环境没有窗口尺寸、滚动容器、图片加载器或 DOM 截图 API。
function mockCanvas() {
  const labels: { value: string, x: number, y: number }[] = []
  const boxes: { color: string, x: number, y: number, w: number, h: number }[] = []
  const ctx = {
    fillStyle: '', strokeText: vi.fn(), scale: vi.fn(), beginPath() {}, fill() {},
    measureText: (line: string) => ({ width: [...line].length * 12 }),
    fillText(value: string, x: number, y: number) { labels.push({ value, x, y }) },
    roundRect(x: number, y: number, w: number, h: number) {
      boxes.push({ color: this.fillStyle, x, y, w, h })
    }
  }
  const canvas = {
    width: 0, height: 0, getContext: vi.fn((): typeof ctx | null => ctx),
    toBlob: vi.fn((done: BlobCallback, type: string) => done(new Blob([new Uint8Array([137, 80, 78, 71])], { type })))
  }
  vi.stubGlobal('document', { createElement: () => canvas, fonts: { load: vi.fn(async () => []) } })
  return { ctx, canvas, labels, boxes, text: () => labels.map(l => l.value).join('') }
}

afterEach(() => vi.unstubAllGlobals())

describe('离线课表海报', () => {
  it('按 2 倍倍率编码整张课表，包含学期、统计、作息、换教室、无固定和缺失条目', async () => {
    const { ctx, canvas, text, labels, boxes } = mockCanvas()
    const online = { ...language, kch: '002', kxh: '01', kcm: '线上课', slots: [], has_schedule: false }
    const bytes = await renderPoster(semester, plan, bells, summary([language, online], null, true))
    for (const weight of [400, 600, 700]) {
      expect(document.fonts.load).toHaveBeenCalledWith(expect.stringContaining(`${weight} 16px "HarmonyOS Sans SC"`), '课表')
    }
    expect(bytes).toEqual(new Uint8Array([137, 80, 78, 71]))
    expect(canvas.toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/png')
    expect(ctx.scale).toHaveBeenCalledWith(2, 2)
    expect(ctx.strokeText).toHaveBeenCalledWith(language.kcm, expect.any(Number), expect.any(Number))
    expect(ctx).toMatchObject({ font: expect.stringContaining('HarmonyOS Sans SC') })
    expect([canvas.width, canvas.height]).toEqual([boxes[0].w * 2, boxes[0].h * 2])
    expect(boxes.filter(r => r.color === '#fff' || r.color === createTheme(defaultColor).soft)).toHaveLength(70)
    for (const item of [
      semester.zxjxjhm, plan.name, '全学期总览', '2已选门数', '6总学分', '4周学时',
      ...weekdays, ...bells.map(b => b.start_time + '–' + b.end_time), '上午 · 1', '下午 · 5', '晚上 · 10',
      '4-14周 · B405', '15-19周 · C119', '5-14单周 · B407', '教师待定 · 04 班',
      '无固定排课线上课（01 班）', '停开或缺失000042-001'
    ]) expect(text()).toContain(item)
    expect(labels.every(l => l.y * 2 < canvas.height)).toBe(true)
  })

  it.each([
    [4, 2, ['B405'], ['B407', 'C119']],
    [5, 4, ['B405', 'B407'], ['C119']],
    [15, 4, ['C119'], ['B405', 'B407']],
    [24, 0, [], [language.kcm, 'C119', 'B405', 'B407']]
  ] as const)('第 %i 周只绘制当周落点，保留方案学分', async (week, hours, rooms, hidden) => {
    const { text } = mockCanvas()
    await renderPoster(semester, plan, bells, summary([language], week))
    for (const value of [`第 ${week} 周`, `${hours}本周`, '3总学分', ...rooms]) expect(text()).toContain(value)
    for (const value of hidden) expect(text()).not.toContain(value)
  })

  it('单周 PNG 跟随主题色，仅显示该周的教师和教室', async () => {
    const theme = createTheme('#2957b6')
    const course = { ...language, kclbdm: '8', teachers_norm: '陈老师, 王老师',
      slots: language.slots.map((slot, index) => ({ ...slot, jsm: index % 2 ? '王老师' : '陈老师' })) }
    const { text, boxes } = mockCanvas()
    await renderPoster(semester, plan, bells, summary([course], 5), theme)
    expect(text()).toContain('陈老师')
    expect(text()).not.toMatch(/王老师|04 班|4-14周|单周/)
    expect(boxes.some(b => b.color === theme.courses.required.fill)).toBe(true)
    expect(boxes.some(b => b.color === theme.brand)).toBe(true)
  })

  it('硬冲突分轨标红，切周后恢复全宽及正常配色', async () => {
    const rival = { ...language, kch: '003', kcm: '冲突课', slots: [language.slots[0]] }
    const courses = [language, rival]
    const both = mockCanvas()
    await renderPoster(semester, plan, bells, summary(courses))
    const red = both.boxes.filter(b => b.color === '#fff0f2')
    expect(red).toHaveLength(2)
    expect(red[0].x + red[0].w).toBeLessThan(red[1].x)
    expect(both.text()).toContain('时间冲突 1')
    const single = mockCanvas()
    await renderPoster(semester, plan, bells, summary(courses, 16))
    expect(single.canvas.width).toBeLessThan(both.canvas.width)
    expect(single.boxes.some(b => b.color === '#fff0f2')).toBe(false)
    expect(single.text()).not.toContain(rival.kcm)
  })

  it('长课程名自动换行并撑高单节，内容完整', async () => {
    const short = mockCanvas()
    await renderPoster(semester, plan, bells, summary([]))
    const long = mockCanvas()
    const course = { ...language, kcm: '跨学科综合实践课程'.repeat(10), slots: [{ ...language.slots[0], cxjc: 1 }] }
    await renderPoster(semester, plan, bells, summary([course]))
    expect(long.canvas.height).toBeGreaterThan(short.canvas.height)
    expect(long.text()).toContain(course.kcm)
  })

  it('拒绝分配超大像素缓冲区，画布或编码失败时返回可读错误', async () => {
    const { canvas } = mockCanvas()
    const render = (courses: CourseSection[] = []) => renderPoster(semester, plan, bells, summary(courses))
    await expect(render([{ ...language, kcm: '长'.repeat(8000) }])).rejects.toThrow('图片过大')
    expect(canvas.width).toBe(0)
    canvas.getContext.mockReturnValueOnce(null)
    await expect(render()).rejects.toThrow('画布')
    canvas.toBlob.mockImplementationOnce(done => done(null))
    await expect(render()).rejects.toThrow('PNG')
  })
})
