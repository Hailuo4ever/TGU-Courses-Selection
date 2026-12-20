import type { BellPeriod, Plan, Semester } from '../../shared/types'
import type { StudyContext } from '../../shared/scheduleReview'
import { conflictPalette as conflict, courseTone, createTheme, defaultColor, uiFont, type Theme } from './theme'
import { blockTeachers, compactSegments, layoutTimetable } from './timetable'
import { weekdays, type PlanSummary } from './workspace'

// 保持与工作台的课程色、时间冲突色一致。画布不读取 DOM 或加载外部图片。
const scale = 2
const margin = 36
const axis = 132
const dayHeader = 48
const font = (size: number, weight = 400) => `${weight} ${size}px ${uiFont}`

// 用最终字体的实际字宽排版。长名称、分段换教室和收纳区都可以撑高画布。
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number, face: string) {
  ctx.font = face
  const lines: string[] = []
  let current = ''
  // 教室号 B405、课序号 001 等尽量完整地落在同一行。
  for (const token of text.match(/[a-z0-9-]+|./gius) ?? []) {
    const parts = token.length > 1 && ctx.measureText(token).width > width ? [...token] : [token]
    for (const part of parts) {
      if (current && ctx.measureText(current + part).width > width) {
        lines.push(current.trimEnd())
        current = ''
      }
      if (current || part.trim()) current += part
    }
  }
  if (current) lines.push(current)
  return lines
}

function positions(start: number, sizes: number[]) {
  const edges = [start]
  for (const size of sizes) edges.push(edges.at(-1)! + size)
  return edges
}

function measurePoster(ctx: CanvasRenderingContext2D, plan: Plan, summary: PlanSummary,
  theme: Theme, study?: StudyContext | null) {
  const { muted } = theme
  const { blocks, lanesByDay } = layoutTimetable(summary.selected, null, summary.activeWeek)
  const columns = positions(margin + axis, lanesByDay.map(n => 190 * n))
  const width = columns[7] + margin
  const title = wrap(ctx, plan.name, width - margin * 2 - 650, font(36, 700))
  const top = 92 + title.length * 44
  const heights = Array<number>(10).fill(86)
  const cards = blocks.map(({ course, day, slots, lane, laneCount, start, end, conflicts }) => {
    const laneWidth = (columns[day] - columns[day - 1]) / laneCount
    const x = columns[day - 1] + laneWidth * lane + 4
    const contentWidth = laneWidth - 34
    const name = wrap(ctx, course.kcm, contentWidth, font(18, 600))
    const segments = compactSegments(slots)
    const teachers = blockTeachers(course, slots)
    const lines = summary.activeWeek === null
      ? [...segments.map(s => `${s.weeks} · ${s.room}`), `${teachers} · ${course.kxh} 班`]
      : [teachers, ...new Set(segments.map(s => s.room))]
    const info = lines.flatMap(line => wrap(ctx, line, contentWidth, font(15)))
    const contentHeight = name.length * 25 + 6 + info.length * 22
    const required = Math.ceil((contentHeight + 32) / (end - start + 1))
    for (let i = start - 1; i < end; i++) heights[i] = Math.max(heights[i], required)
    const palette = conflicts.length ? conflict : theme.courses[courseTone(course, study)]
    return { name, info, contentHeight, x, width: laneWidth - 8, start, end, palette }
  })
  const rows = positions(top + dayHeader, heights)
  const online: string[] = []
  const missing: string[] = []
  for (const { item, course } of summary.entries) {
    if (!course) missing.push(`${item.kch}-${item.kxh}`)
    else if (!course.slots.length) online.push(`${course.kcm}（${course.kxh} 班）`)
  }
  const notes = [
    { label: '无固定排课', items: online, color: muted },
    { label: '停开或缺失', items: missing, color: conflict.ink }
  ].filter(note => note.items.length).map(note => ({
    ...note, lines: wrap(ctx, note.items.join('　·　'), width - margin * 2 - axis, font(16))
  }))
  const height = rows[10] + notes.reduce((sum, note) => sum + note.lines.length * 26 + 10, 0) + 78
  return { width, height, title, top, cards, columns, rows, notes }
}

export async function renderPoster(semester: Semester, plan: Plan, bells: BellPeriod[], summary: PlanSummary,
  theme = createTheme(defaultColor), study?: StudyContext | null) {
  const { ink, brand, muted } = theme
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('方案文件：无法创建课表画布。')
  // 用户刚启动就导出时，画布也要用最终字体测量换行。
  await Promise.allSettled([400, 600, 700].map(weight => document.fonts.load(font(16, weight), '课表')))
  const { width, height, title, top, cards, columns, rows, notes } = measurePoster(ctx, plan, summary, theme, study)
  // 在分配像素缓冲区前与主进程的 PNG 上限对齐。
  if (Math.max(width, height) * scale > 12000 || width * height * scale ** 2 > 32_000_000) {
    throw new Error('方案文件：课表图片过大，请切换到单周视图或减少重叠课程后重试。')
  }
  canvas.width = width * scale
  canvas.height = height * scale
  ctx.scale(scale, scale)
  ctx.textBaseline = 'middle'

  const rect = (x: number, y: number, w: number, h: number, color: string, radius = 0) => {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, radius)
    ctx.fill()
  }
  const text = (value: string, x: number, y: number, face: string, color: string,
    align: CanvasTextAlign = 'left', maxWidth?: number) => {
    ctx.font = face
    ctx.fillStyle = color
    ctx.textAlign = align
    if (maxWidth) ctx.fillText(value, x, y, maxWidth)
    else ctx.fillText(value, x, y)
  }

  const right = width - margin
  const tableWidth = right - margin
  const overview = summary.activeWeek === null
  const view = overview ? '全学期总览' : `第 ${summary.activeWeek} 周`
  rect(0, 0, width, height, theme.tint)
  rect(margin, 31, 6, 19, brand, 3)
  text(`天津工业大学   /   ${semester.zxjxjhm || semester.zxjxjhh}`,
    margin + 17, 41, font(18, 600), brand, 'left', tableWidth - 670)
  title.forEach((line, i) => text(line, margin, 85 + 44 * i, font(36, 700), ink))
  const center = top / 2
  rect(right - 628, center - 22, 150, 44, theme.mint, 12)
  text(view, right - 553, center, font(20, 700), theme.brandDeep, 'center')
  const stats = [
    ['已选门数', summary.courseCount], ['总学分', summary.uniqueCredits],
    [overview ? '周学时（节）' : '本周（节）', summary.hours]
  ]
  stats.forEach(([label, value], i) => {
    const x = right - 365 + i * 145
    if (i) rect(x - 73, center - 23, 1, 46, theme.edge)
    text(String(value), x, center - 11, font(32, 700), ink, 'center', 128)
    text(String(label), x, center + 20, font(16), muted, 'center')
  })

  rect(margin, top, tableWidth, dayHeader + 12, brand, 14)
  text('节次', margin + axis / 2, top + dayHeader / 2, font(17, 600), '#fff', 'center')
  weekdays.forEach((day, i) => text(day, (columns[i] + columns[i + 1]) / 2, top + dayHeader / 2,
    font(18, 600), '#fff', 'center'))
  rect(margin, rows[0], tableWidth, rows[10] - rows[0], theme.edge)
  const parts = { morning: '上午', afternoon: '下午', evening: '晚上' }
  for (const { period, start_time, end_time, day_part } of bells) {
    const gap = period === 5 || period === 9 ? 4 : 1
    const y = rows[period - 1] + gap
    const h = rows[period] - y
    rect(margin + 1, y, axis - 1, h - 1, theme.mint)
    text(`${parts[day_part]} · ${period}`, margin + axis / 2, y + h / 2 - 12, font(16, 600), ink, 'center')
    text(`${start_time}–${end_time}`, margin + axis / 2, y + h / 2 + 13, font(15), muted, 'center')
    weekdays.forEach((_, i) => rect(columns[i] + 1, y, columns[i + 1] - columns[i] - 1,
      h - 1, i < 5 ? '#fff' : theme.soft))
  }

  for (const card of cards) {
    const { x, width: w, start, end, palette: { ink: color, fill, accent } } = card
    const y = rows[start - 1] + 5
    const h = rows[end] - y - 4
    rect(x, y, w, h, fill, 10)
    rect(x, y + 6, 4, h - 12, accent, 2)
    let lineY = y + (h - card.contentHeight) / 2
    ctx.font = font(18, 600)
    ctx.textAlign = 'left'
    ctx.lineWidth = 0.25
    ctx.fillStyle = ctx.strokeStyle = color
    for (const line of card.name) {
      ctx.strokeText(line, x + 14, lineY + 12)
      ctx.fillText(line, x + 14, lineY + 12)
      lineY += 25
    }
    lineY += 6
    for (const line of card.info) {
      text(line, x + 14, lineY + 11, font(15), color)
      lineY += 22
    }
  }

  let noteY = rows[10] + 30
  for (const note of notes) {
    text(note.label, margin, noteY, font(16, 700), note.color)
    for (const line of note.lines) {
      text(line, margin + axis, noteY, font(16), note.color)
      noteY += 26
    }
    noteY += 10
  }
  const { hard, duplicate, crossCampus } = summary
  const risks = [hard && '时间冲突 ' + hard, duplicate && '同号警告 ' + duplicate, crossCampus && '跨校区连堂 ' + crossCampus]
    .filter(Boolean).join('   /   ')
  if (risks) text(risks, margin, height - 35, font(16, 600), hard ? conflict.ink : muted)
  text('本地规划课表，实际安排以教务系统为准', right, height - 35, font(16), muted, 'right')

  // 直接编码为字节，不创建 data: 或 blob: URL。
  const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
  if (!png) throw new Error('方案文件：无法生成 PNG 图片。')
  return new Uint8Array(await png.arrayBuffer())
}
