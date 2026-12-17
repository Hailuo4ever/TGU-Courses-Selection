import type { SectionCatalog } from './sectionCatalog'
import { detectConflicts } from './conflictEngine'
import { createSectionSolver, distinctTimes, scheduled, shortSections, type Pins } from './sectionOptions'
import type { StudyCourse } from './studyPlan'
import type { CourseSection } from './types'

export interface ScheduleDraft {
  sections: CourseSection[]
  skipped: { code: string, reason: 'unmatched' | 'unknown' | 'conflict' }[]
  invalidPins: boolean
}

// 在课程集合不变的前提下，先尝试消除所有跨区连堂，再尝试避免短课间跨区。
// 找不到更好的搭配仍保留原课表和提醒。相同时间、不同校区也要分别尝试。
function reduceTransfers(sections: CourseSection[], catalog: SectionCatalog, pins: Pins, short: Set<CourseSection>) {
  const warnings = detectConflicts(sections).filter(r => r.type === 'CROSS_CAMPUS_WARNING')
  if (!warnings.length) return sections
  const domains = sections.map(section => {
    const code = catalog.aliases.get(section.kch) ?? section.kch
    if (typeof pins.get(code) === 'string') return [section]
    return (catalog.groups.get(code) ?? []).filter(s => scheduled(s) && !short.has(s))
  })
  if (domains.some(group => !group.length)) return sections
  for (const onlyHigh of [false, true]) {
    if (onlyHigh && !warnings.some(r => r.risk === 'HIGH')) break
    const solver = createSectionSolver((a, b) => detectConflicts([a, b]).some(r =>
      r.type === 'CROSS_CAMPUS_WARNING' && (!onlyHigh || r.risk === 'HIGH')), 1000)
    const better = solver.solve(domains)
    if (better) return better
  }
  return sections
}

/** 固定课必须全部可排。可选的必修补齐按培养方案顺序保留先排入的课程。 */
export function scheduleDraft(
  catalog: SectionCatalog, rows: readonly StudyCourse[], pins: Pins, includeRequired: boolean
): ScheduleDraft {
  const { solve, clashes } = createSectionSolver()
  const short = new Set<CourseSection>()
  function choicesFor(code: string, lock: string | null) {
    const group = catalog.groups.get(code) ?? []
    for (const section of shortSections(group).keys()) short.add(section)
    return distinctTimes(code, lock, group.filter(scheduled))
      .sort((a, b) => Number(short.has(a)) - Number(short.has(b)))
  }
  const domains = Array.from(pins, ([code, lock]) => choicesFor(code, lock))
  const fixed = solve(domains)
  if (!fixed) return { sections: [], skipped: [], invalidPins: true }

  const draft: ScheduleDraft = { sections: fixed, skipped: [], invalidPins: false }
  const seen = new Set(pins.keys())
  for (const row of includeRequired ? rows : []) {
    const code = row.kch
    if (seen.has(code) || row.kind !== '必修' || row.conflict ||
      (row.status !== '尚未修读' && row.status !== '已修读未及格')) continue
    seen.add(code)

    const group = catalog.groups.get(code)
    if (!group?.length) {
      draft.skipped.push({ code, reason: 'unmatched' })
      continue
    }
    const choices = choicesFor(code, null)
    if (!choices.length) {
      draft.skipped.push({ code, reason: 'unknown' })
      continue
    }

    // 能直接插入就复用当前组合。否则允许所有未锁班的课一起换班，不能只试当前课的几个班次。
    const free = choices.find(choice => draft.sections.every(other => !clashes(other, choice)))
    const solution = free && !short.has(free) ? [...draft.sections, free] : solve([...domains, choices])
    if (solution) {
      domains.push(choices)
      draft.sections = solution
    } else {
      draft.skipped.push({ code, reason: 'conflict' })
    }
  }
  draft.sections = reduceTransfers(draft.sections, catalog, pins, short)
  return draft
}
