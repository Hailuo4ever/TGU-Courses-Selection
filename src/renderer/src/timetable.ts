import { detectConflicts, endPeriod } from '../../shared/conflictEngine'
import type { ActiveWeek, ConflictReport, CourseKey, CourseSection, CourseSlot, HardTimeConflict } from '../../shared/types'
import { formatWeeks, hasWeek } from '../../shared/weekBitmask'
import { locationOf, sectionId, weekdays } from './workspace'

/** 网格与导出海报按同一班次配色，移出其它课、重排以及重启后不变。 */
export function courseTheme(key: CourseKey) {
  let hash = 0
  for (const char of sectionId(key)) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0
  return hash % 7
}

export interface TimetableBlock {
  id: string
  course: CourseSection
  slots: CourseSlot[]
  day: number
  start: number
  end: number
  lane: number
  laneCount: number
  ghost: boolean
  conflicts: HardTimeConflict[]
}

/** 同号警告作用于整个班次，时间与跨区诊断只标记当次上课的色块。 */
export function matchesReport(block: TimetableBlock, report: ConflictReport | null) {
  if (!report || block.ghost) return false
  const side = report.courses.findIndex(course => sectionId(course) === sectionId(block.course))
  if (side < 0) return false
  if (report.type === 'DUPLICATE_COURSE_CODE') return true
  if (block.day !== report.skxq) return false
  if (report.type === 'HARD_TIME_CONFLICT') {
    const other = report.courses[1 - side]
    return block.conflicts.some(c => c.startPeriod === report.startPeriod && c.endPeriod === report.endPeriod &&
      sectionId(c.courses[1]) === sectionId(other))
  }
  const adjacent = side === 0 ? block.end === report.startPeriod : block.start === report.endPeriod
  return adjacent && block.slots.some(s =>
    s.xqh.trim() === report.campuses[side] && report.weeks.some(w => s.skzc[w - 1] === '1'))
}

/** 保留教务给出的单双周范围，合并因不同教师而重复的周次、教室文案。 */
export function compactSegments(slots: readonly CourseSlot[]) {
  const ordered = slots.toSorted((a, b) => a.skzc.indexOf('1') - b.skzc.indexOf('1'))
  const segments = new Map<string, { weeks: string, room: string }>()
  for (const slot of ordered) {
    const weeks = (slot.zcsm || formatWeeks(slot.skzc)).replace(/周([单双]周)/g, '$1')
    const room = slot.jasm || slot.jxlm || locationOf(slot)
    segments.set(JSON.stringify([weeks, room]), { weeks, room })
  }
  return [...segments.values()]
}

function sectionBlocks(course: CourseSection, selected: readonly CourseSection[], ghost: boolean, activeWeek: ActiveWeek) {
  const groups = new Map<string, TimetableBlock>()
  const key = sectionId(course)
  for (const slot of course.slots) {
    if (activeWeek !== null && !hasWeek(slot.skzc, activeWeek)) continue
    const { skxq: day, skjc: start } = slot
    const end = endPeriod(slot)
    const id = `${key}:${day}:${start}:${end}`
    const existing = groups.get(id)
    if (existing) existing.slots.push(slot)
    else groups.set(id, {
      id, course, slots: [slot], day, start, end, lane: 0, laneCount: 1, ghost, conflicts: []
    })
  }
  for (const block of groups.values()) {
    // 仅以本块的分段与已选班比较。预览不改变原有块的风险，同班其它时段也不会被染红。
    const meeting = { ...course, slots: block.slots }
    for (const other of selected) {
      if (course === other) continue
      if (!other.slots.some(s => s.skxq === block.day && s.skjc <= block.end && endPeriod(s) >= block.start)) continue
      for (const report of detectConflicts([meeting, other], activeWeek)) {
        if (report.type === 'HARD_TIME_CONFLICT') block.conflicts.push(report)
      }
    }
  }
  return groups.values()
}

/** 按闭区间分配轨道。周次互斥的课程在总览中仍占不同轨道。 */
function assignLanes(blocks: TimetableBlock[]): number {
  blocks.sort((a, b) => a.start - b.start || b.end - a.end || a.id.localeCompare(b.id))
  let maxLanes = 1
  let cursor = 0
  while (cursor < blocks.length) {
    const first = cursor
    let groupEnd = blocks[first].end
    const laneEnds: number[] = []
    while (cursor < blocks.length && blocks[cursor].start <= groupEnd) {
      const block = blocks[cursor++]
      const free = laneEnds.findIndex(end => end < block.start)
      block.lane = free < 0 ? laneEnds.length : free
      laneEnds[block.lane] = block.end
      groupEnd = Math.max(groupEnd, block.end)
    }
    // 链式重叠的所有块共享同一列宽，离开这组后恢复独占整格。
    for (let i = first; i < cursor; i++) blocks[i].laneCount = laneEnds.length
    maxLanes = Math.max(maxLanes, laneEnds.length)
  }
  return maxLanes
}

export function layoutTimetable(
  selected: readonly CourseSection[], dragging: CourseSection | null, activeWeek: ActiveWeek = null
) {
  const planned = new Map(selected.map(course => [sectionId(course), course]))
  const courses = [...planned.values()]
  const byDay = weekdays.map((): TimetableBlock[] => [])
  const candidate = dragging && !planned.has(sectionId(dragging)) ? dragging : null
  const shelfPreview = !!candidate && (!candidate.has_schedule || !candidate.slots.length)
  const visible = candidate && !shelfPreview ? [...courses, candidate] : courses
  for (const course of visible) {
    for (const block of sectionBlocks(course, courses, course === candidate, activeWeek)) {
      byDay[block.day - 1].push(block)
    }
  }
  const lanesByDay = byDay.map(assignLanes)
  const blocks = byDay.flat()
  const offWeek = !!candidate && !shelfPreview && activeWeek !== null && !blocks.some(b => b.ghost)
  return { blocks, lanesByDay, shelfPreview, offWeek }
}
