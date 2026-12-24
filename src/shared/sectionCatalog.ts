import { parseAcademicTerm } from './academicTerm'
import { courseNameKey, courseNameStem } from './courseName'
import type { StudyCourse } from './studyPlan'
import type { CourseSection, Semester, TrainingPlan } from './types'

export interface SectionCatalog {
  status: 'ready' | 'missing' | 'different' | 'unspecified'
  groups: Map<string, CourseSection[]>
  aliases: Map<string, string>
  unmatched: Set<string>
}

function catalogStatus(semester: Semester | null, term: string): SectionCatalog['status'] {
  if (!term.trim()) return 'unspecified'
  if (!semester) return 'missing'
  const target = parseAcademicTerm(term)
  const name = parseAcademicTerm(semester.zxjxjhm)
  const code = parseAcademicTerm(semester.zxjxjhh)
  if (!target || (!name && !code) || (name && name.key !== target.key) || (code && code.key !== target.key)) {
    return 'different'
  }
  return 'ready'
}

type PlannedCourse = Pick<StudyCourse, 'kch' | 'kcm' | 'xf'> & { conflict?: boolean }

function sportsProject(parent: PlannedCourse, section: CourseSection) {
  const name = courseNameKey(parent.kcm)
  const project = courseNameKey(section.kcm)
  return !parent.conflict && /^(?:大学)?体育\([一二三四五六七八九十0-9]+\)$/.test(name) &&
    parent.xf === section.xf && project.startsWith(name) && /\p{L}/u.test(project.slice(name.length))
}

function uniqueSections(termId: string, sections: readonly CourseSection[]) {
  const unique = new Map<string, CourseSection>()
  for (const section of sections) {
    if (section.zxjxjhh !== termId || !section.kch.trim()) continue
    const key = JSON.stringify([section.kch, section.kxh])
    if (unique.has(key)) continue
    unique.set(key, section)
  }
  return [...unique.values()]
}

function indexSections(
  termId: string, planned: ReadonlyMap<string, PlannedCourse>, sections: readonly CourseSection[]
) {
  const aliases = new Map<string, string>()
  const direct = new Map<string, CourseSection[]>()
  const unique = uniqueSections(termId, sections)
  for (const section of unique) {
    const bucket = direct.get(section.kch) ?? []
    bucket.push(section)
    direct.set(section.kch, bucket)
  }

  for (const [code, bucket] of direct) {
    const base = /^(.+)S\d{2}$/.exec(code)?.[1]
    const parent = base && planned.get(base)
    if (parent && !direct.has(parent.kch) && !planned.has(code) && bucket.every(s => sportsProject(parent, s))) {
      aliases.set(code, parent.kch)
    }
  }
  return { sections: unique, aliases }
}

/** 工作台按实际开课学期匹配整份方案，修读建议、已通过状态都不限制查课。 */
export function plannedSections(termId: string, plan: TrainingPlan, sections: readonly CourseSection[]) {
  const planned = new Map<string, PlannedCourse>()
  const guidance = plan.guidance?.terms.flatMap(term => term.courses) ?? []
  for (const row of [...plan.courses, ...guidance]) {
    const previous = planned.get(row.kch)
    if (!previous) planned.set(row.kch, row)
    else if (previous.xf !== row.xf || courseNameKey(previous.kcm) !== courseNameKey(row.kcm)) {
      // 跨学期同号信息不一致时仍按原号查课，不据此推断体育分项。
      planned.set(row.kch, { ...row, conflict: true })
    }
  }
  const index = indexSections(termId, planned, sections)
  return index.sections.filter(section => planned.has(index.aliases.get(section.kch) ?? section.kch))
}

/** 只有同号或明确的体育子项目能归入课程。相似名称只用于提示人工核对。 */
export function matchCatalog(
  semester: Semester | null, term: string, rows: readonly StudyCourse[], sections: readonly CourseSection[]
): SectionCatalog {
  const status = catalogStatus(semester, term)
  const groups = new Map<string, CourseSection[]>()
  const unmatched = new Set<string>()
  if (!semester || status !== 'ready') return { status, groups, aliases: new Map(), unmatched }

  const planned = new Map(rows.map(row => [row.kch, row]))
  const index = indexSections(semester.zxjxjhh, planned, sections)
  const names = new Set<string>()
  for (const section of index.sections) {
    const key = index.aliases.get(section.kch) ?? section.kch
    const group = groups.get(key) ?? []
    group.push(section)
    groups.set(key, group)
    names.add(courseNameKey(section.kcm))
  }

  const titles = [...names]
  for (const row of rows) {
    if (groups.has(row.kch)) continue
    const name = courseNameStem(row.kcm)
    if (name && titles.some(title => title.includes(name))) unmatched.add(row.kch)
  }
  return { status, groups, aliases: index.aliases, unmatched }
}

export type CourseChoice = Pick<CourseSection, 'kch' | 'kcm' | 'xf' | 'kkxsm'> & { count: number }

/** 只列出当前课程库的真实课程号。候选名称相近不代表可以直接互认学分。 */
export function courseChoices(termId: string, sections: readonly CourseSection[]): CourseChoice[] {
  const choices = new Map<string, CourseChoice>()
  for (const { kch, kcm, xf, kkxsm } of uniqueSections(termId, sections)) {
    const key = JSON.stringify([kch, kcm, xf])
    const current = choices.get(key)
    if (current) current.count++
    else choices.set(key, { kch, kcm, xf, kkxsm, count: 1 })
  }
  return [...choices.values()]
}

export function findCourseChoices(choices: readonly CourseChoice[], query: string) {
  const stem = courseNameStem(query)
  const code = courseNameKey(query)
  return choices.filter(row => courseNameKey(row.kcm).includes(stem) || courseNameKey(row.kch).includes(code))
}
