import { describe, expect, it } from 'vitest'
import { decodeBackup, encodeBackup, importedName, maxBackupBytes } from '../src/main/planBackup'
import type { Plan, PlanItem } from '../src/shared/types'

const zxjxjhh = '2026-2027-1-1'
const plan: Plan = { id: 'private-id', name: '暑期备选', zxjxjhh, created_at: '', updated_at: '' }
const item = { kch: '00130292', kxh: '01', color_seed: null }
const backup = { version: 1, name: plan.name, zxjxjhh, items: [item] }
const read = (value: unknown) => decodeBackup(JSON.stringify(value))

describe('JSON 方案备份 v1', () => {
  it('只导出可移植的键与配色，无本地 ID、时间戳、停开状态等派生字段', () => {
    const items: PlanItem[] = ['01', '1', '666'].map((kxh, index) => ({
      ...item, zxjxjhh, kxh, plan_id: plan.id, missing: !index, added_at: '2026-12-12',
      color_seed: index ? 'blue' : null
    }))
    const encoded = encodeBackup(plan, items)
    expect(JSON.parse(encoded)).toEqual({
      ...backup,
      items: [item, { ...item, kxh: '1', color_seed: 'blue' }, { ...item, kxh: '666', color_seed: 'blue' }]
    })
    expect(decodeBackup(encoded)).toEqual(JSON.parse(encoded))
    expect(decodeBackup(encodeBackup(plan, []))).toEqual({ ...backup, items: [] })
    expect(read({ ...backup, items: [{ kch: item.kch, kxh: item.kxh }] })).toEqual(backup)
    expect(() => encodeBackup(plan, [{ ...items[0], kxh: '01.0' }])).toThrow('课序号')
  })

  it('拒绝畸形 JSON、超限字节及异常条目数', () => {
    expect(() => decodeBackup('{"version"')).toThrow('无法解析 JSON')
    expect(() => decodeBackup('中'.repeat(Math.ceil(maxBackupBytes / 3)))).toThrow('1 MiB')
    expect(() => read({ ...backup, items: Array(257).fill(item) })).toThrow('256')
  })

  it.each([
    null, [], true, {}, { ...backup, version: '1' }, { ...backup, version: 2 },
    { ...backup, zxjxjhh: 2026 }, { ...backup, zxjxjhh: '' }, { ...backup, name: ' ' },
    { ...backup, name: '\u0000' }, { ...backup, name: '换\n行' }, { ...backup, name: 'a'.repeat(65) },
    { ...backup, items: {} }, { ...backup, items: [null] }, { ...backup, items: [item, item] },
    { ...backup, id: plan.id }, { ...backup, items: [{ ...item, missing: true }] },
    { ...backup, items: [{ ...item, zxjxjhh: 'old' }] }, { ...backup, items: [{ ...item, kch: 1 }] },
    { ...backup, items: [{ ...item, kch: ' ' }] }, { ...backup, items: [{ ...item, color_seed: [] }] }
  ].map(value => ({ value })))('拒绝错误字段、未知版本、重复条目或多余元数据 #%#', ({ value }) => {
    expect(() => read(value)).toThrow('方案文件：')
  })

  it.each([1, false, null, {}, ['01'], '', ' 01', '1 ', '1.5', '01\n', '-2', 'a', '0'.repeat(33)]
    .map(kxh => ({ kxh })))('课序号必须是原始数字字符串 #%#', ({ kxh }) => {
      expect(() => read({ ...backup, items: [{ ...item, kxh }] })).toThrow('课序号')
    })

  it('导入长名称时保留区分后缀，截断不会留下半个代理对', () => {
    const name = 'a'.repeat(59) + '🍎abc'
    const first = importedName(name, [{ ...plan, name }])
    expect(first).toBe('a'.repeat(59) + '（导入）')
    expect(read({ ...backup, name: first }).name).toBe(first)
  })
})
