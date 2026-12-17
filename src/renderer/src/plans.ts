import type { CourseKey, Plan, PlannerApi } from '../../shared/types'

type PlanReader = Pick<PlannerApi, 'listPlans' | 'getPlanItems'>
type PlanWriter = PlanReader & Pick<PlannerApi, 'createPlan' | 'createSchedule' | 'clonePlan' | 'renamePlan' | 'deletePlan' | 'importPlanJson'>

export type PlanCommand =
  | { type: 'switch', id: string }
  | { type: 'create' | 'rename', name: string }
  | { type: 'schedule', name: string, syncedAt: string, courses: CourseKey[] }
  | { type: 'clone' | 'delete' | 'import' }

export type ManagePlan = (command: PlanCommand) => Promise<boolean>
export type SaveSchedule = (command: Extract<PlanCommand, { type: 'schedule' }>) => Promise<boolean>

export class PlanReadError extends Error {
  constructor(readonly preferredId: string, cause: unknown) {
    super('方案回读失败', { cause })
  }
}

export function nextPlanName(plans: Plan[]) {
  const names = new Set(plans.map(plan => plan.name))
  for (let i = 0; ; i++) {
    const name = '方案 ' + (i < 26 ? String.fromCharCode(65 + i) : String(i + 1))
    if (!names.has(name)) return name
  }
}

export async function readPlans(api: PlanReader, preferred?: (term: string) => string | null) {
  const plans = await api.listPlans()
  const first = plans.at(0)
  const id = first && preferred?.(first.zxjxjhh)
  const plan = plans.find(p => p.id === id) ?? first ?? null
  return { plans, plan, items: plan ? await api.getPlanItems(plan.id) : [] }
}

// 每次操作只回读方案与条目，保留本地课程目录及检索状态。
export async function updatePlans(api: PlanWriter, plans: Plan[], plan: Plan, command: PlanCommand) {
  let id: string
  switch (command.type) {
    case 'switch':
      id = command.id
      if (!plans.some(p => p.id === id)) throw new Error('方案不存在')
      break
    case 'create':
      id = (await api.createPlan(command.name.trim())).id
      break
    case 'schedule':
      id = (await api.createSchedule(command.name.trim(), command.syncedAt, command.courses)).id
      break
    case 'clone':
      id = (await api.clonePlan(plan.id, nextPlanName(plans))).id
      break
    case 'rename':
      id = (await api.renamePlan(plan.id, command.name.trim())).id
      break
    case 'delete': {
      const fallback = plans.find(p => p.id !== plan.id)
      if (!fallback || !await api.deletePlan(plan.id)) throw new Error('未删除方案')
      id = fallback.id
      break
    }
    case 'import': {
      const imported = await api.importPlanJson()
      if (!imported) return null
      id = imported.id
      break
    }
  }
  try {
    return await readPlans(api, () => id)
  } catch (error) {
    // 写入可能已经提交。只允许恢复读取，不能自动重复创建或导入。
    throw new PlanReadError(id, error)
  }
}
