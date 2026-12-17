import { describe, expect, it, vi } from 'vitest'
import { nextPlanName, readPlans, updatePlans } from '../src/renderer/src/plans'
import type { Plan } from '../src/shared/types'

const initial: Plan = { id: 'A', name: '方案 A', zxjxjhh: 'term', created_at: '', updated_at: '' }
const alternative = { ...initial, id: 'B', name: '方案 B' }

function mockPlans() {
  const plans = [initial, alternative]
  const api = {
    listPlans: vi.fn(async () => [...plans]),
    getPlanItems: vi.fn(async (id: string) => [{
      plan_id: id, zxjxjhh: 'term', kch: '001', kxh: id === 'A' ? '01' : '1',
      missing: false, color_seed: null, added_at: ''
    }]),
    createPlan: vi.fn(async (name: string) => {
      const created = { ...initial, name, id: 'C' }
      plans.push(created)
      return created
    }),
    clonePlan: vi.fn(async (_: string, name: string): Promise<Plan> => api.createPlan(name)),
    createSchedule: vi.fn(async (name: string): Promise<Plan> => api.createPlan(name)),
    deletePlan: vi.fn(async (id: string) => {
      const idx = plans.findIndex(p => p.id === id)
      if (idx < 0) return false
      plans.splice(idx, 1)
      return true
    }),
    renamePlan: vi.fn(async (id: string, name: string) => {
      const index = plans.findIndex(p => p.id === id)
      plans[index] = { ...plans[index], name }
      return plans[index]
    }),
    importPlanJson: vi.fn(async (): Promise<Plan | null> => null)
  }
  return { api, plans }
}

describe('多方案读取与切换', () => {
  it('从预览新建课表并回读新方案，保留原课程号和课序号', async () => {
    const { plans, api } = mockPlans()
    const courses = [{ zxjxjhh: 'term', kch: '0001S01', kxh: '01' }]
    const command = { type: 'schedule', name: ' 秋课表 ', syncedAt: 'time', courses } as const
    await expect(updatePlans(api, plans, initial, command)).resolves.toMatchObject({
      plan: { id: 'C', name: '秋课表' }, items: [{ plan_id: 'C' }]
    })
    expect(api.createSchedule).toHaveBeenCalledWith('秋课表', 'time', courses)
    api.createSchedule.mockRejectedValueOnce(new Error('课程库已更新'))
    await expect(updatePlans(api, plans, initial, command)).rejects.toThrow('课程库已更新')
    expect(api.getPlanItems).toHaveBeenCalledTimes(1)
  })
  it('按学期恢复记录的 ID，失效时使用第一套，空库不读取条目', async () => {
    const { api } = mockPlans()
    const remembered = vi.fn(() => 'B')
    expect(await readPlans(api, remembered)).toMatchObject({ plan: alternative, items: [{ kxh: '1' }] })
    expect(remembered).toHaveBeenCalledWith('term')
    expect(await readPlans(api, () => 'deleted')).toMatchObject({ plan: initial, items: [{ kxh: '01' }] })
    api.listPlans.mockResolvedValue([])
    expect(await readPlans(api, remembered)).toEqual({ plan: null, plans: [], items: [] })
    expect(api.getPlanItems.mock.calls).toEqual([['B'], ['A']])
  })

  it('切换只读取指定方案，拒绝跨学期或未知 ID', async () => {
    const { plans, api } = mockPlans()
    const read = (id: string) => updatePlans(api, plans, initial, { type: 'switch', id })
    expect(await read('B')).toMatchObject({ plan: alternative, items: [{ plan_id: 'B' }] })
    await expect(read('other')).rejects.toThrow('方案不存在')
    expect(api.getPlanItems.mock.calls).toEqual([['B']])
  })

  it('克隆激活独立 ID，自动名称跳过已用名，空缺名称可重用', async () => {
    const { plans, api } = mockPlans()
    expect(await updatePlans(api, plans, alternative, { type: 'clone' }))
      .toMatchObject({ plan: { id: 'C', name: '方案 C' }, items: [{ plan_id: 'C' }] })
    expect(api.clonePlan).toHaveBeenCalledWith('B', '方案 C')
    expect(nextPlanName([plans[0], plans[2]])).toBe('方案 B')
    const letters = Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', name => ({ ...initial, name: '方案 ' + name }))
    expect(nextPlanName(letters)).toBe('方案 27')
  })

  it('新建后切换到新方案，改名不切换 ID', async () => {
    const { plans, api } = mockPlans()
    const created = await updatePlans(api, plans, initial, { type: 'create', name: '  晚课  ' })
    expect(created?.plan?.name).toBe('晚课')
    const result = await updatePlans(api, plans, created!.plan!, { type: 'rename', name: ' 早课 ' })
    expect(result?.plan).toMatchObject({ id: 'C', name: '早课' })
    expect(api.getPlanItems.mock.calls).toEqual([['C'], ['C']])
  })

  it('删除激活方案后回退，不请求删除最后一套', async () => {
    const { plans, api } = mockPlans()
    expect(await updatePlans(api, plans, initial, { type: 'delete' }))
      .toMatchObject({ plan: alternative, plans: [alternative] })
    await expect(updatePlans(api, plans, alternative, { type: 'delete' })).rejects.toThrow()
    expect(api.deletePlan.mock.calls).toEqual([['A']])
  })

  it('取消或导入失败均不改变激活项，成功才读取新方案', async () => {
    const { plans, api } = mockPlans()
    const load = () => updatePlans(api, plans, initial, { type: 'import' })
    expect(await load()).toBeNull()
    api.importPlanJson.mockRejectedValueOnce(new Error('格式无效'))
    await expect(load()).rejects.toThrow('格式无效')
    expect(api.getPlanItems).not.toHaveBeenCalled()
    api.importPlanJson.mockImplementationOnce(() => api.createPlan('备份'))
    expect(await load()).toMatchObject({ plan: { id: 'C', name: '备份' } })
  })

  it('写入已提交但回读失败时，提供正确的恢复 ID 且不重复克隆', async () => {
    const { plans, api } = mockPlans()
    api.getPlanItems.mockRejectedValueOnce(new Error('读取失败'))
    await expect(updatePlans(api, plans, initial, { type: 'clone' })).rejects.toMatchObject({ preferredId: 'C' })
    expect(await readPlans(api, () => 'C')).toMatchObject({ plan: { id: 'C' } })
    expect(api.clonePlan).toHaveBeenCalledOnce()
  })
})
