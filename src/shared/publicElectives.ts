import type { StudyCourse } from './studyPlan'
import type { TrainingGroup, TrainingPlan } from './types'

export const requiredAreas = 5

// 教务的开课类别名称有时出现在上级课组，课组树的节点 ID 与类别代码无关。
const categoryNames = [
  '人文艺术与中华文化传承', '社会科学与公共责任', '科学探索与生命教育',
  '工程技术与可持续发展', '国际事务与全球视野'
]

function areaName(group: TrainingGroup, groups: Map<string, TrainingGroup>) {
  let child: string | null = null
  let area: string | null = group.name
  for (let node: TrainingGroup | undefined = group; node; node = node.parentId ? groups.get(node.parentId) : undefined) {
    const name = node.name.normalize('NFKC').replace(/\s+/g, '')
    const category = categoryNames.find(area => name.includes(area))
    if (category) return category
    if (/^(?:\d+)?(?:专业选修|专业必修|公共必修)(?:课|课程|课组)?$/.test(name)) return undefined
    // 有公选总组时，以其下的方面合并子组。仅有总组名称无法判断具体方面。
    if (/^(?:\d+)?(?:公共选修|通识选修|公选)(?:课|课程|课组)?$/.test(name)) area = child
    child = node.name
  }
  return area
}

/** 只使用未指定学期、已按课程号合并的清单。未知课程性质不妨碍按课组识别方面。 */
export function publicElectives(plan: TrainingPlan, unassigned: StudyCourse[]) {
  const groups = new Map(plan.groups.map(group => [group.id, group]))
  const names = new Map(plan.groups.map(group => [group.id, areaName(group, groups)]))
  const byCode = new Map<string, string | null>()
  for (const row of plan.courses) {
    if (row.termName) continue
    const area = names.get(row.groupId)
    if (area === undefined) continue
    // 同号跨方面的归属待核实，不能用一门课抵多个方面。
    byCode.set(row.kch, byCode.has(row.kch) && byCode.get(row.kch) !== area ? null : area)
  }

  const areas = new Map<string, number>()
  let passed = 0
  let uncertain = 0
  for (const row of unassigned) {
    if (row.kind === '必修') {
      byCode.delete(row.kch)
      continue
    }
    const area = byCode.get(row.kch)
    if (area === undefined) continue
    if (!area || row.conflict) {
      uncertain++
      continue
    }
    const completed = row.status === '已修读及格' ? 1 : 0
    passed += completed
    areas.set(area, (areas.get(area) ?? 0) + completed)
  }
  const covered = [...areas.values()].filter(count => count > 0).length
  const remaining = Math.max(0, requiredAreas - covered)
  return { areas, byCode, passed, uncertain, covered, remaining }
}

export type PublicElectives = ReturnType<typeof publicElectives>

/** 只预估本次从未指定学期清单选入的课程，不改变教务已通过的方面。 */
export function projectedAreas(electives: PublicElectives, extra: StudyCourse[], selected: ReadonlyMap<string, unknown>) {
  const added = new Set<string>()
  for (const row of extra) {
    if (!selected.has(row.kch) || row.conflict || !row.status) continue
    const area = electives.byCode.get(row.kch)
    if (area && electives.areas.get(area) === 0) added.add(area)
  }
  return electives.covered + added.size
}
