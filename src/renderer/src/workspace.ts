import { createHardConflictChecker, detectConflicts, endPeriod } from '../../shared/conflictEngine'
import type {
  ActiveWeek, BellPeriod, CourseKey, CourseSection, CourseSlot, HardTimeConflict, PlanItem, PlannerApi
} from '../../shared/types'
import { formatWeeks, hasWeek, parseWeekMask, WEEK_COUNT } from '../../shared/weekBitmask'
import { readPlans } from './plans'

type LocalReader = Pick<PlannerApi,
  'getCurrentSemester' | 'getDictionaries' | 'getBellSchedule' | 'listCourses' | 'listPlans' | 'getPlanItems'>

export async function readWorkspace(api: LocalReader, preferred?: (term: string) => string | null) {
  const [semester, dictionaries, bells, courses, state] = await Promise.all([
    api.getCurrentSemester(), api.getDictionaries(), api.getBellSchedule(), api.listCourses(),
    readPlans(api, preferred)
  ])
  return { semester, dictionaries, bells, courses, ...state }
}

export type Workspace = Awaited<ReturnType<typeof readWorkspace>>

export function sectionId({ zxjxjhh, kch, kxh }: CourseKey) {
  return JSON.stringify([zxjxjhh, kch, kxh])
}

/** 同班同星期同节次只计一次，换教室、分段和多教师不增加周学时。 */
function weeklyHours(course: CourseSection, activeWeek: ActiveWeek) {
  const periods = new Set<number>()
  for (const slot of course.slots) {
    if (activeWeek === null ? !parseWeekMask(slot.skzc) : !hasWeek(slot.skzc, activeWeek)) continue
    for (let i = slot.skjc; i <= endPeriod(slot); i++) periods.add(slot.skxq * 10 + i)
  }
  return periods.size
}

export function summarizePlan(
  catalog: ReadonlyMap<string, CourseSection>, items: PlanItem[], activeWeek: ActiveWeek = null
) {
  const entries = items.map(item => ({
    item, course: item.missing ? undefined : catalog.get(sectionId(item))
  }))
  const selected = entries.flatMap(({ course }) => course ? [course] : [])
  const reports = detectConflicts(selected, activeWeek)
  const hasConflict = createHardConflictChecker(selected, activeWeek)
  const keys = new Set(selected.map(sectionId))
  const hard = reports.filter(r => r.type === 'HARD_TIME_CONFLICT').length
  const missing = entries.length - selected.length
  const health = hard ? '有冲突' : missing || reports.length ? '待核对' : !selected.length ? '未选课' : '无冲突'

  return {
    entries,
    selected,
    reports,
    activeWeek,
    hours: selected.reduce((sum, course) => sum + weeklyHours(course, activeWeek), 0),
    credits: Number(selected.reduce((sum, course) => sum + course.xf, 0).toFixed(2)),
    hard, missing, health,
    duplicate: reports.filter(r => r.type === 'DUPLICATE_COURSE_CODE').length,
    crossCampus: reports.filter(r => r.type === 'CROSS_CAMPUS_WARNING').length,
    statusOf(course: CourseSection) {
      const otherSections = selected.filter(c =>
        c.zxjxjhh === course.zxjxjhh && c.kch === course.kch && c.kxh !== course.kxh
      )
      return {
        added: keys.has(sectionId(course)),
        duplicate: otherSections.map(c => c.kxh),
        conflict: hasConflict(course)
      }
    }
  }
}

export type PlanSummary = ReturnType<typeof summarizePlan>
export type ChangePlan = (key: CourseKey, action: 'add' | 'remove') => void

export const weekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
export const campuses: Record<string, string> = { '01': '西区', '02': '东区', '03': '北区' }

export function when(day: number, start: number, end: number) {
  return `${weekdays[day - 1]} 第${start === end ? start : start + '–' + end}节`
}

export function formatReportWeeks(weeks: number[]) {
  return formatWeeks(Array.from({ length: WEEK_COUNT }, (_, i) => weeks.includes(i + 1) ? '1' : '0').join(''))
}

export function slotTime(slot: CourseSlot) {
  return when(slot.skxq, slot.skjc, endPeriod(slot))
}

export function slotClock(slot: CourseSlot, bells: BellPeriod[]) {
  const start = bells.find(b => b.period === slot.skjc)
  const end = bells.find(b => b.period === endPeriod(slot))
  return start && end ? `${start.start_time}–${end.end_time}` : ''
}

export function locationOf(slot: CourseSlot) {
  return [slot.xqm || campuses[slot.xqh], slot.jxlm, slot.jasm].filter(Boolean).join(' ') || '地点待定'
}

/** 仅在展开时逐对诊断，避免把已选班之间无关的冲突归到候选课程上。 */
export function conflictDetails(course: CourseSection, selected: CourseSection[], activeWeek: ActiveWeek = null) {
  return selected.flatMap(other => detectConflicts([course, other], activeWeek)
    .filter((r): r is HardTimeConflict => r.type === 'HARD_TIME_CONFLICT')
    .map(r => `与《${other.kcm}》${other.kxh} 班冲突 · ${formatReportWeeks(r.weeks)} · ${when(r.skxq, r.startPeriod, r.endPeriod)}`))
}

export const pageSize = 50

export function coursePage(matches: CourseSection[], requested: number) {
  const pages = Math.max(1, Math.ceil(matches.length / pageSize))
  const page = Math.min(pages, Math.max(1, Math.trunc(requested) || 1))
  return { page, pages, rows: matches.slice((page - 1) * pageSize, page * pageSize) }
}
