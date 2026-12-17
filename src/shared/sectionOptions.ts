import { createHardConflictChecker } from './conflictEngine'
import type { CourseSection } from './types'
import { parseWeekMask, weeksFromMask } from './weekBitmask'

/** 方案课程号 → null 表示任意一班，字符串表示指定教学班。 */
export type Pins = ReadonlyMap<string, string | null>

export interface SectionOption {
  section: CourseSection
  state: 'available' | 'blocked' | 'unknown'
  /** 可行时提供一组能同时成立的固定班，供跨校区提示使用。 */
  partners: CourseSection[]
  /** 与候选直接相撞的某门固定课的所有可用时间代表。联合无解时可能为空。 */
  blockers: CourseSection[]
}

export function pinId(courseCode: string, section: CourseSection): string {
  // 体育子项目的课序号可以相同，需要同时保留子项目号。
  return section.kch === courseCode ? section.kxh : JSON.stringify([section.kch, section.kxh])
}

export function scheduled(section: CourseSection): boolean {
  return section.has_schedule && section.slots.length > 0 &&
    section.slots.every(slot => parseWeekMask(slot.skzc) !== 0)
}

/** 按周、星期、节次去重。少于同课中位课时一半只提示核实，不能据课序号推断选课资格。 */
export function shortSections(group: readonly CourseSection[]) {
  const periods = new Map<CourseSection, number>()
  if (group.length < 3) return periods
  for (const section of group) {
    if (!scheduled(section)) continue
    const meetings = new Map<number, number>()
    for (const slot of section.slots) {
      const mask = parseWeekMask(slot.skzc)
      for (let i = 0; i < slot.cxjc; i++) {
        const key = slot.skxq * 10 + slot.skjc + i
        meetings.set(key, (meetings.get(key) ?? 0) | mask)
      }
    }
    periods.set(section, [...meetings.values()].reduce((sum, mask) => sum + weeksFromMask(mask).length, 0))
  }
  if (periods.size < 3) return new Map<CourseSection, number>()
  const sorted = [...periods.values()].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
  return new Map([...periods].filter(([, hours]) => hours * 2 < median))
}

type Domain = CourseSection[]

/** 仅对已知时间的班次求解。先应用指定班次，再合并同一门课中时间完全相同的班次。 */
export function distinctTimes(code: string, lock: string | null, scheduledSections: readonly CourseSection[]): Domain {
  const times = new Map<string, CourseSection>()
  for (const section of scheduledSections) {
    if (lock !== null && lock !== pinId(code, section)) continue
    const key = JSON.stringify(section.slots.map(s => [s.skxq, s.skjc, s.cxjc, s.skzc]).sort())
    if (!times.has(key)) times.set(key, section)
  }
  return [...times.values()]
}

/** 同一次试排共用班次间的冲突判断，缓存随本次计算结束释放。 */
export function createSectionSolver(avoid?: (a: CourseSection, b: CourseSection) => boolean, attempts = Infinity) {
  const checks = new Map<CourseSection, (other: CourseSection) => boolean>()
  function clashes(a: CourseSection, b: CourseSection) {
    let check = checks.get(a)
    if (!check) {
      const overlaps = createHardConflictChecker([a])
      const memo = new Map<CourseSection, boolean>()
      check = other => {
        let result = memo.get(other)
        if (result === undefined) memo.set(other, result = overlaps(other) || !!avoid?.(a, other))
        return result
      }
      checks.set(a, check)
    }
    return check(b)
  }

  // 先处理剩余班次最少的课，每选一班即剪掉其他课程相撞的班次。找到一组即可返回。
  function solve(remaining: Domain[]): Domain | null {
    if (!remaining.length) return []
    const next = remaining.reduce((a, b) => a.length <= b.length ? a : b)
    for (const choice of next) {
      // 仅对附加偏好限制探索次数，固定条件与必修可行性始终完整求解。
      if (attempts-- <= 0) return null
      const rest: Domain[] = []
      for (const domain of remaining) {
        if (domain === next) continue
        const possible = domain.filter(other => !clashes(choice, other))
        if (!possible.length) break
        rest.push(possible)
      }
      if (rest.length !== remaining.length - 1) continue
      const solution = solve(rest)
      if (solution) return [choice, ...solution]
    }
    return null
  }

  return { clashes, solve }
}

/** 只验证临时约束。一个候选同一时刻替代同课的原固定班，其他固定课各保留一个班。 */
export function sectionOptions(
  sections: readonly CourseSection[], pins: Pins, aliases: ReadonlyMap<string, string> = new Map()
): Map<string, SectionOption[]> {
  const groups = new Map<string, SectionOption[]>()
  for (const section of sections) {
    const code = aliases.get(section.kch) ?? section.kch
    let group = groups.get(code)
    if (!group) groups.set(code, group = [])
    group.push({ section, state: scheduled(section) ? 'available' : 'unknown', partners: [], blockers: [] })
  }
  if (!pins.size) return groups

  const domains = new Map<string, Domain>()
  for (const [code, lock] of pins) {
    const options = groups.get(code) ?? []
    const known = options.filter(option => option.state !== 'unknown').map(option => option.section)
    domains.set(code, distinctTimes(code, lock, known))
  }

  const { clashes, solve } = createSectionSolver()
  for (const [code, group] of groups) {
    for (const option of group) {
      if (option.state === 'unknown') continue
      const remaining: Domain[] = []
      let impossible = false
      for (const [otherCode, domain] of domains) {
        if (otherCode === code) continue
        const possible = domain.filter(other => !clashes(other, option.section))
        if (!possible.length) {
          impossible = true
          option.blockers = domain
          break
        }
        remaining.push(possible)
      }
      const partners = impossible ? null : solve(remaining)
      if (partners) option.partners = partners
      else option.state = 'blocked'
    }
  }
  return groups
}
