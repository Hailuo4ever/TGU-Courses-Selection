import type {
  ActiveWeek,
  ConflictReport,
  CourseRef,
  CourseSection,
  CourseSlot,
  CrossCampusWarning,
  HardTimeConflict
} from './types'
import { activeWeekMask, parseWeekMask, weeksFromMask } from './weekBitmask'

type Meeting = {
  course: CourseRef
  skxq: number
  start: number
  end: number
  campus: string
  mask: number
}

export function endPeriod(slot: CourseSlot): number {
  return slot.skjc + slot.cxjc - 1
}

function courseRef({ zxjxjhh, kch, kxh, kcm }: CourseSection): CourseRef {
  return { zxjxjhh, kch, kxh, kcm }
}

function meetings(course: CourseSection, view: number): Meeting[] {
  const ref = courseRef(course)
  return course.slots.map(slot => ({
    course: ref,
    skxq: slot.skxq,
    start: slot.skjc,
    end: endPeriod(slot),
    campus: slot.xqh.trim(),
    mask: parseWeekMask(slot.skzc) & view
  }))
}

function sameSection(a: CourseRef, b: CourseRef): boolean {
  return a.zxjxjhh === b.zxjxjhh && a.kch === b.kch && a.kxh === b.kxh
}

function sharedWeeks(a: Meeting, b: Meeting): number {
  if (a.skxq !== b.skxq || a.course.zxjxjhh !== b.course.zxjxjhh || sameSection(a.course, b.course)) {
    return 0
  }
  return a.mask & b.mask
}

function overlaps(a: Meeting, b: Meeting): boolean {
  return a.start <= b.end && b.start <= a.end
}

/** 预解析一次方案。逐个候选只与方案比较，忽略方案中其他课程之间已有的冲突。 */
export function createHardConflictChecker(selected: readonly CourseSection[], activeWeek: ActiveWeek = null) {
  const view = activeWeekMask(activeWeek)
  const planned = selected.flatMap(course => meetings(course, view))
  if (!planned.length) return () => false
  return (candidate: CourseSection): boolean =>
    meetings(candidate, view).some(a => planned.some(b => overlaps(a, b) && sharedWeeks(a, b) !== 0))
}

type TimeIssue = Omit<HardTimeConflict, 'weeks'> | Omit<CrossCampusWarning, 'weeks'>

function diagnose(a: Meeting, b: Meeting): TimeIssue | null {
  if (overlaps(a, b)) {
    return {
      type: 'HARD_TIME_CONFLICT',
      courses: [a.course, b.course],
      skxq: a.skxq,
      startPeriod: Math.max(a.start, b.start),
      endPeriod: Math.min(a.end, b.end)
    }
  }

  const [first, next] = a.start < b.start ? [a, b] : [b, a]
  if (first.end + 1 !== next.start || !first.campus || !next.campus || first.campus === next.campus) {
    return null
  }
  return {
    type: 'CROSS_CAMPUS_WARNING',
    courses: [first.course, next.course],
    campuses: [first.campus, next.campus],
    skxq: first.skxq,
    startPeriod: first.end,
    endPeriod: next.start,
    risk: first.end === 4 ? 'LUNCH' : first.end === 8 ? 'EVENING' : 'HIGH'
  }
}

export function detectConflicts(
  courses: readonly CourseSection[],
  activeWeek: ActiveWeek = null
): ConflictReport[] {
  const view = activeWeekMask(activeWeek)
  const reports: ConflictReport[] = []
  const selected: CourseRef[] = []
  const planned: Meeting[] = []
  const timed = new Map<string, { issue: TimeIssue; mask: number }>()

  for (const course of courses) {
    if (selected.some(previous => sameSection(previous, course))) continue
    const ref = courseRef(course)
    // 重复选课是方案级警告，无排课或本周不上课也要保留。
    for (const previous of selected) {
      if (previous.zxjxjhh === course.zxjxjhh && previous.kch === course.kch) {
        reports.push({ type: 'DUPLICATE_COURSE_CODE', courses: [previous, ref] })
      }
    }
    selected.push(ref)

    const current = meetings(course, view)
    for (const a of planned) {
      for (const b of current) {
        const mask = sharedWeeks(a, b)
        if (!mask) continue
        const issue = diagnose(a, b)
        if (!issue) continue
        // 分段换教室或多位教师产生多条明细时，合并同一对课程在相同时间的周次。
        const key = JSON.stringify(issue)
        const existing = timed.get(key)
        if (existing) existing.mask |= mask
        else timed.set(key, { issue, mask })
      }
    }
    planned.push(...current)
  }

  for (const { issue, mask } of timed.values()) {
    reports.push({ ...issue, weeks: weeksFromMask(mask) })
  }
  return reports
}
