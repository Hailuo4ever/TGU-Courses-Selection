import { parseAcademicTerm } from './academicTerm'
import { detectConflicts } from './conflictEngine'
import { publicElectives } from './publicElectives'
import { matchCatalog } from './sectionCatalog'
import { scheduled, shortSections } from './sectionOptions'
import { groupRequirements, studyOutline } from './studyPlan'
import type { CourseSection, Semester, TrainingPlan } from './types'

export function studyContext(plan: TrainingPlan, term: string, semester: Semester | null, sections: CourseSection[]) {
  term = parseAcademicTerm(term)?.key ?? term.trim()
  const outline = studyOutline(plan, term)
  const assigned = new Set(outline.courses.map(row => row.kch))
  const unassigned = term ? studyOutline(plan, '').courses : outline.courses
  const electives = publicElectives(plan, unassigned)
  const extra = term ? unassigned.filter(row => !assigned.has(row.kch)) : []
  const catalog = matchCatalog(semester, term, [...outline.courses, ...extra], sections)
  return { plan, term, outline, extra, electives, catalog, semester }
}

export type StudyContext = ReturnType<typeof studyContext>
const round = (n: number) => Number(n.toFixed(6))

/** 保留每个班次供核对，同一课程只累计一次。不同体育项目按培养方案母课归组。 */
export function courseTotals(sections: CourseSection[], aliases?: ReadonlyMap<string, string>) {
  const byCourse = new Map<string, CourseSection[]>()
  for (const section of sections) {
    const code = aliases?.get(section.kch) ?? section.kch
    const group = byCourse.get(code) ?? []
    group.push(section)
    byCourse.set(code, group)
  }
  const groups = [...byCourse.values()]
  const credits = round(groups.reduce((sum, group) => sum + group[0].xf, 0))
  return { credits, byCourse, duplicates: groups.filter(group => group.length > 1) }
}

export function reviewSchedule(study: StudyContext, selected: CourseSection[]) {
  const { plan, catalog, outline, extra, semester, term } = study
  if (!semester || catalog.status !== 'ready' || selected.some(s => s.zxjxjhh !== semester.zxjxjhh)) {
    throw new Error('请使用当前学期的培养方案和教学班')
  }
  const { credits, byCourse, duplicates } = courseTotals(selected, catalog.aliases)
  const rows = new Map([...outline.courses, ...extra].map(row => [row.kch, row]))
  const required = outline.courses.filter(row => row.kind === '必修' &&
    (row.status === '尚未修读' || row.status === '已修读未及格'))
  const missing = required.filter(row => !byCourse.has(row.kch))
  const uncertain = outline.courses.filter(row => row.kind === '待确认' ||
    (row.kind === '必修' && !row.status))
  const reports = detectConflicts(selected)
  const hard = reports.filter(r => r.type === 'HARD_TIME_CONFLICT')
  const cross = reports.filter(r => r.type === 'CROSS_CAMPUS_WARNING')
  const untimed = selected.filter(s => !scheduled(s))

  const passed = new Set<string>()
  const assigned = new Set(outline.courses.map(row => row.kch))
  const memberships = new Map<string, Set<string>>()
  const parents = new Map(plan.groups.map(g => [g.id, g.parentId]))
  for (const course of plan.courses) {
    if (course.status === '已修读及格') passed.add(course.kch)
    const key = course.termName ? parseAcademicTerm(course.termName)?.key ?? course.termName : ''
    if (key !== (assigned.has(course.kch) ? term : '')) continue
    const ids = memberships.get(course.kch) ?? new Set<string>()
    ids.add(course.groupId)
    memberships.set(course.kch, ids)
  }

  const notes: { name: string, reason: string }[] = []
  const plannedByGroup = new Map<string, number>()
  let additional = 0
  for (const [code, group] of byCourse) {
    const row = rows.get(code)
    const name = row?.kcm ?? group[0].kcm
    const short = shortSections(catalog.groups.get(code) ?? [])
    for (const section of group) {
      const hours = short.get(section)
      if (hours != null) notes.push({ name, reason: section.kxh + ' 班仅排 ' + hours + ' 节，明显少于同课其他班，请核实' })
    }
    if (passed.has(code)) notes.push({ name, reason: '已有通过记录，不重复计分' })
    else if (!row) notes.push({ name, reason: '不在本学期或未指定学期的清单中，学分待核实' })
    else if (row.conflict || group.some(s => s.xf !== row.xf)) notes.push({ name, reason: '课程记录或学分不一致，暂不计分' })
    else if (!row.status) notes.push({ name, reason: '修读状态未知，暂不计分' })
    else {
      additional += row.xf
      const ids = memberships.get(code)
      if (!ids?.size) continue
      if (ids.size > 1) {
        notes.push({ name, reason: '归属多个课组，按一门计分，课组归属待核实' })
        continue
      }
      // 子课组的学分也供祖先课组独立对照。绝不把不同层级的学分相加。
      let id: string | null = [...ids][0]
      const visited = new Set<string>()
      while (id !== null && !visited.has(id)) {
        visited.add(id)
        plannedByGroup.set(id, (plannedByGroup.get(id) ?? 0) + row.xf)
        id = parents.get(id) ?? null
      }
    }
  }
  const groups = groupRequirements(plan).map(group => {
    const planned = round(plannedByGroup.get(group.id) ?? 0)
    return { ...group, planned, gap: group.remaining === null ? null : Math.max(0, round(group.remaining - planned)) }
  })
  const earned = round(outline.courses.reduce((sum, row) =>
    sum + (row.status === '已修读及格' && !row.conflict ? row.xf : 0), 0))
  const projected = round(earned + additional)
  const gap = outline.minimumCredits == null ? null : Math.max(0, round(outline.minimumCredits - projected))
  return {
    credits, count: byCourse.size, duplicates, hard, cross, untimed,
    required, missing, uncertain, notes, groups, earned, additional: round(additional), projected, gap,
    rows
  }
}
