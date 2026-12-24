import { calendarTerm, parseAcademicTerm } from './academicTerm'
import type { GuidanceTerm, Semester, TrainingCourse, TrainingPlan } from './types'

export interface StudyCourse {
  kch: string
  kcm: string
  xf: number
  kind: '必修' | '选修' | '待确认'
  attribute: string | null
  status: TrainingCourse['status']
  groups: string[]
  conflict: boolean
}

export function termKey(raw: string | null): string {
  return raw ? parseAcademicTerm(raw)?.key ?? raw.trim() : ''
}

export function guideKey(term: GuidanceTerm): string {
  return parseAcademicTerm(term.zxjxjhm)?.key ?? parseAcademicTerm(term.zxjxjhh)?.key ?? term.zxjxjhm
}

/** 教务发布的指导计划可能只覆盖一部分学期。 */
export function studyTerms(plan: TrainingPlan): string[] {
  const terms = new Set<string>()
  for (const course of plan.courses) if (course.termName) terms.add(termKey(course.termName))
  for (const row of plan.termMinimums) terms.add(termKey(row.termName))
  for (const term of plan.guidance?.terms ?? []) terms.add(guideKey(term))
  terms.delete('')
  const rank = (raw: string) => {
    const term = parseAcademicTerm(raw)
    return term ? term.startYear * 2 + Number(term.season === '春') : Infinity
  }
  return [...terms].sort((a, b) => rank(a) - rank(b))
}

export function initialStudyTerm(terms: string[], semester: Semester | null, today = new Date()): string {
  // 本机同步的最新学期可能是预选学期，优先定位到日历所在学期，允许手动切换。
  const current = calendarTerm(today)
  if (terms.includes(current)) return current
  const local = semester && (parseAcademicTerm(semester.zxjxjhm) ?? parseAcademicTerm(semester.zxjxjhh))
  if (local && terms.includes(local.key)) return local.key
  return terms[0] ?? ''
}

function normalizedAttribute(attribute: string | null) {
  return attribute?.replace(/^(必修|选修|限选|任选)课$/, '$1')
    .replace(/^任意选修$/, '任选').replace(/^限制性选修$/, '限选') ?? null
}

function kindOf(attribute: string | null): StudyCourse['kind'] {
  if (attribute === '必修') return '必修'
  if (attribute === '任选' || attribute === '限选' || attribute === '选修') return '选修'
  return '待确认'
}

function creditSum(rows: { xf: number }[]) {
  return Number(rows.reduce((sum, row) => sum + row.xf, 0).toFixed(6))
}

export function studyOutline(plan: TrainingPlan, term: string) {
  const key = termKey(term)
  const groups = new Map(plan.groups.map(g => [g.id, g.name]))
  const coursesByCode = new Map<string, StudyCourse>()
  const guidance = plan.guidance?.terms.filter(t => guideKey(t) === key) ?? []

  function merge(row: GuidanceTerm['courses'][number], tree?: TrainingCourse) {
    const attribute = normalizedAttribute(row.attribute)
    let course = coursesByCode.get(row.kch)
    if (!course) {
      course = {
        kch: row.kch, kcm: row.kcm, xf: row.xf, kind: kindOf(attribute),
        attribute, groups: [], status: tree?.status ?? null, conflict: false
      }
      coursesByCode.set(row.kch, course)
    }
    const group = tree && groups.get(tree.groupId)
    if (group && !course.groups.includes(group)) course.groups.push(group)
    if (tree?.status && course.status && course.status !== tree.status) {
      course.status = null
      course.conflict = true
    } else if (tree?.status && !course.conflict) {
      course.status = tree.status
    }
    if (row.xf !== course.xf || (attribute && course.attribute && attribute !== course.attribute)) {
      course.conflict = true
    }
    if (course.conflict) {
      course.kind = '待确认'
      course.attribute = null
    } else if (attribute) {
      course.kind = kindOf(attribute)
      course.attribute = attribute
    }
  }

  // 仅在同一学期按字符串课程号补充性质。课组名称、其他学期的状态均不能推断本学期的要求。
  for (const row of plan.courses) if (termKey(row.termName) === key) merge(row, row)
  for (const row of guidance) for (const course of row.courses) merge(course)

  const order = { 必修: 0, 选修: 1, 待确认: 2 }
  const courses = [...coursesByCode.values()].sort((a, b) => order[a.kind] - order[b.kind])
  const required = courses.filter(row => row.kind === '必修')
  const elective = courses.filter(row => row.kind === '选修')
  const outstanding = required.filter(row => row.status === '尚未修读' || row.status === '已修读未及格')
  const minimums = new Set(plan.termMinimums.filter(t => termKey(t.termName) === key).map(t => t.minimumCredits))
  return {
    courses, minimumCredits: minimums.size === 1 ? [...minimums][0] : null,
    requiredCredits: creditSum(required), electiveCredits: creditSum(elective),
    remainingRequiredCredits: creditSum(outstanding), remainingRequiredCount: outstanding.length,
    requiredCount: required.length, electiveCount: elective.length,
    unknownCount: courses.length - required.length - elective.length,
    unknownRequiredStatus: required.filter(row => !row.status).length
  }
}

export function groupRequirements(plan: TrainingPlan) {
  return plan.groups.filter(g => g.minimumCredits > 0).map(group => ({
    ...group,
    remaining: group.passedCredits == null ? null :
      Math.max(0, Number((group.minimumCredits - group.passedCredits).toFixed(6)))
  }))
}
