import type { Plan, PlanItem } from '../shared/types'

export class PlanFileError extends Error {
  constructor(message: string) {
    super('方案文件：' + message)
  }
}

export const maxBackupBytes = 1024 * 1024
const maxName = 64
// 诊断与排课需要逐对比较，限制导入工作量，避免小文件也能触发海量冲突。
const maxItems = 256

type BackupItem = Pick<PlanItem, 'kch' | 'kxh' | 'color_seed'>
interface PlanBackup {
  version: 1
  zxjxjhh: string
  name: string
  items: BackupItem[]
}

function text(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max &&
    value.trim() === value && !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)
}

export function planName(name: string): string {
  if (!text(name, maxName)) throw new PlanFileError('方案名称须为 1–64 个字符的单行文本。')
  return name
}

export function importedName(name: string, plans: Plan[]): string {
  return uniquePlanName(name, plans, '导入')
}

export function uniquePlanName(name: string, plans: Plan[], label = ''): string {
  const names = new Set(plans.map(plan => plan.name))
  let candidate = name
  for (let i = 1; names.has(candidate); i++) {
    const suffix = '（' + (label ? label + (i > 1 ? ' ' + i : '') : i + 1) + '）'
    candidate = name.slice(0, maxName - suffix.length).replace(/[\uD800-\uDBFF]$/, '') + suffix
  }
  return candidate
}

function record(value: unknown, keys: string[]): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) &&
    Object.keys(value).every(key => keys.includes(key))
}

function validateBackup(value: unknown): PlanBackup {
  if (!record(value, ['version', 'zxjxjhh', 'name', 'items']) || value.version !== 1 ||
      !text(value.zxjxjhh, 128) || typeof value.name !== 'string' || !Array.isArray(value.items)) {
    throw new PlanFileError('备份格式或版本不受支持。')
  }
  const name = planName(value.name)
  if (value.items.length > maxItems) throw new PlanFileError('每份备份最多支持 256 个教学班。')
  const seen = new Set<string>()
  const items = value.items.map((item): BackupItem => {
    if (!record(item, ['kch', 'kxh', 'color_seed']) ||
        !text(item.kch, 64) || !/^[\p{L}\p{N}._-]+$/u.test(item.kch)) {
      throw new PlanFileError('教学班格式或课程号无效。')
    }
    if (!text(item.kxh, 32) || !/^\d+$/.test(item.kxh)) {
      throw new PlanFileError('课序号必须为数字字符串，请保留前导零。')
    }
    const color_seed = item.color_seed ?? null
    if (color_seed !== null && !text(color_seed, 128)) throw new PlanFileError('课程配色格式无效。')
    const key = item.kch + ':' + item.kxh
    if (seen.has(key)) throw new PlanFileError('备份中存在重复教学班。')
    seen.add(key)
    return { kch: item.kch, kxh: item.kxh, color_seed }
  })
  return { version: 1, zxjxjhh: value.zxjxjhh, name, items }
}

// 仅备份课程键与配色。是否停开由导入时的本地课程库判定。
export function encodeBackup(plan: Plan, items: PlanItem[]): string {
  const backup = validateBackup({
    version: 1, zxjxjhh: plan.zxjxjhh, name: plan.name,
    items: items.map(({ kch, kxh, color_seed }) => ({ kch, kxh, color_seed }))
  })
  return JSON.stringify(backup, null, 2) + '\n'
}

export function decodeBackup(source: string): PlanBackup {
  if (Buffer.byteLength(source) > maxBackupBytes) throw new PlanFileError('备份大小超过 1 MiB。')
  let value: unknown
  try {
    value = JSON.parse(source)
  } catch {
    throw new PlanFileError('无法解析 JSON，请检查备份是否完整。')
  }
  return validateBackup(value)
}
