import { parseAcademicTerm } from './academicTerm'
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

function title(raw: string) {
  return raw.normalize('NFKC').replace(/\s+/g, '').toLowerCase()
}

type PlannedCourse = Pick<StudyCourse, 'kch' | 'kcm' | 'xf'> & { conflict?: boolean }

function sportsProject(parent: PlannedCourse, section: CourseSection) {
  const name = title(parent.kcm)
  const project = title(section.kcm)
  return !parent.conflict && /^(?:大学)?体育\([一二三四五六七八九十0-9]+\)$/.test(name) &&
    parent.xf === section.xf && project.startsWith(name) && /\p{L}/u.test(project.slice(name.length))
}

function indexSections(
  termId: string, planned: ReadonlyMap<string, PlannedCourse>, sections: readonly CourseSection[]
) {
  const aliases = new Map<string, string>()
  const direct = new Map<string, CourseSection[]>()
  const unique = new Map<string, CourseSection>()
  for (const section of sections) {
    if (section.zxjxjhh !== termId || !section.kch.trim()) continue
    const key = JSON.stringify([section.kch, section.kxh])
    if (unique.has(key)) continue
    unique.set(key, section)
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
  return { sections: [...unique.values()], aliases }
}

/** 工作台按实际开课学期匹配整份方案，修读建议、已通过状态都不限制查课。 */
export function plannedSections(termId: string, plan: TrainingPlan, sections: readonly CourseSection[]) {
  const planned = new Map<string, PlannedCourse>()
  const guidance = plan.guidance?.terms.flatMap(term => term.courses) ?? []
  for (const row of [...plan.courses, ...guidance]) {
    const previous = planned.get(row.kch)
    if (!previous) planned.set(row.kch, row)
    else if (previous.xf !== row.xf || title(previous.kcm) !== title(row.kcm)) {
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
    names.add(title(section.kcm))
  }

  // 例如“创新创业思维训练C2”和“创新创业思维训练”。同一主名下的不同版本互不替代。
  const withoutVersion = (name: string) => name.replace(/(?<=\p{Script=Han})[a-z]\d*$/u, '')
  const baseNames = new Set(Array.from(names, withoutVersion))
  for (const row of rows) {
    if (groups.has(row.kch)) continue
    const name = title(row.kcm)
    if (name && (baseNames.has(name) || names.has(withoutVersion(name)))) unmatched.add(row.kch)
  }
  return { status, groups, aliases: index.aliases, unmatched }
}
