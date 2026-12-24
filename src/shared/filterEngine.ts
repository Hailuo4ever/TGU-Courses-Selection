import { createHardConflictChecker, endPeriod } from './conflictEngine'
import { courseNameKey, courseNameStem } from './courseName'
import type { ActiveWeek, CourseFilters, CourseSection } from './types'

function teacherText(value: string): string {
  return value.normalize('NFKC').replaceAll('*', '').trim().toLowerCase()
}

export function filterCourses(
  courses: readonly CourseSection[],
  filters: CourseFilters = {},
  selected: readonly CourseSection[] = [],
  activeWeek: ActiveWeek = null
): CourseSection[] {
  const keyword = teacherText(filters.keyword ?? '')
  const keywordName = courseNameStem(keyword)
  const department = filters.kkxsh?.trim()
  const name = courseNameStem(filters.kcm ?? '')
  const code = filters.kch?.trim()
  const sequence = filters.kxh?.trim()
  const category = filters.kclb?.trim()
  const teacher = teacherText(filters.teacher ?? '')
  const campus = filters.campus?.trim()
  const { weekday, period } = filters
  const conflicts = filters.noHardConflict ? createHardConflictChecker(selected, activeWeek) : null

  return courses.filter(course => {
    const title = keyword || name ? courseNameKey(course.kcm) : ''
    if (keyword && !title.includes(keywordName) && ![course.kch, course.teachers_norm, course.raw_jsm]
      .some(value => teacherText(value).includes(keyword))) return false
    if (department && department !== course.kkxsh) return false
    if (name && !title.includes(name)) return false
    if (code && !course.kch.includes(code)) return false
    if (sequence && !course.kxh.includes(sequence)) return false
    if (category && category !== course.kclbdm && category !== course.kclbmc) return false
    if (
      teacher &&
      !teacherText(course.teachers_norm).includes(teacher) &&
      !teacherText(course.raw_jsm).includes(teacher)
    ) {
      return false
    }
    // 校区、星期、节次必须同时命中同一条排课明细，避免拼接不同地点或日期。
    if (campus || weekday != null || period != null) {
      const matches = course.slots.some(
        slot =>
          (!campus || slot.xqh === campus) &&
          (weekday == null || weekday === slot.skxq) &&
          (period == null || (slot.skjc <= period && period <= endPeriod(slot)))
      )
      if (!matches) return false
    }
    return !conflicts?.(course)
  })
}
