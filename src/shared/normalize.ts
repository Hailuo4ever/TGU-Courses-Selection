import type {
  CourseSection,
  CourseSlot,
  RawCourseDetails,
  RawCourseRecord,
  RawCourseSlot
} from './types'
import { formatWeeks, normalizeSkzc } from './weekBitmask'

export function normalizeKxh(kxh: string): string {
  // 数字已丢失原始位数，不能推断是否需要补零。
  if (typeof kxh !== 'string' || !kxh.trim()) throw new TypeError('KXH 必须是非空字符串')
  return kxh.trim()
}

export function normalizeTeachers(raw: string | null | undefined): string {
  const teachers = new Map<string, boolean>()
  for (const part of (raw ?? '').split(/[,，]/)) {
    const entry = part.trim()
    const name = entry.replace(/\*+$/, '').trimEnd()
    if (name) teachers.set(name, entry.endsWith('*') || teachers.get(name) === true)
  }
  return Array.from(teachers, ([name, lead]) => lead ? name + '*' : name).join(', ')
}

function normalizeSlot(detail: RawCourseSlot): CourseSlot | null {
  const skxq = Number(detail.id?.skxq ?? detail.skxq)
  const skjc = Number(detail.id?.skjc)
  const cxjc = Number(detail.cxjc ?? 1)
  const bits = detail.id?.skzc?.trim()
  if (
    !Number.isInteger(skxq) || skxq < 1 || skxq > 7 ||
    !Number.isInteger(skjc) || skjc < 1 || skjc > 10 ||
    !Number.isInteger(cxjc) || cxjc < 1 || skjc + cxjc - 1 > 10 ||
    !bits || !/^[01]+$/.test(bits)
  ) return null

  const skzc = normalizeSkzc(bits)
  return {
    skzc,
    zcsm: detail.zcsm?.trim() || formatWeeks(skzc),
    skxq,
    skjc,
    cxjc,
    xqh: detail.xqh?.trim() ?? '',
    xqm: detail.xqm?.trim() ?? '',
    jxlm: detail.jxlm?.trim() ?? '',
    jasm: detail.jasm?.trim() ?? '',
    jsm: detail.jsm?.trim() ?? ''
  }
}

/** 合并列表和明细，课序号、类别及开课院系以列表为准。 */
export function normalizeCourse(record: RawCourseRecord, details: RawCourseDetails): CourseSection {
  const slots: CourseSlot[] = []
  const campuses = new Set<string>()
  let xss: number | null = null
  let bjh: string | null = null

  for (const detail of details[0] ?? []) {
    if (!detail) continue
    // 无固定排课的教学班也可能有已选人数和班级信息。
    xss ??= detail.xss ?? null
    bjh ??= detail.bjh?.trim() || null
    const slot = normalizeSlot(detail)
    if (!slot) continue
    slots.push(slot)
    if (slot.xqh) campuses.add(slot.xqh)
  }

  const raw_jsm = record.JSM ?? ''
  const xf = Number(record.XF)
  return {
    zxjxjhh: record.ZXJXJHH.trim(),
    kch: record.KCH.trim(),
    kxh: normalizeKxh(record.KXH),
    kcm: record.KCM.trim(),
    xf: Number.isFinite(xf) ? xf : 0,
    kkxsh: record.KKXSH?.trim() ?? '',
    kkxsm: record.KKXSM?.trim() ?? '',
    kclbdm: record.KCLBDM?.trim() ?? '',
    kclbmc: record.KCLBMC?.trim() ?? '',
    kslxdm: record.KSLXDM?.trim() ?? '',
    kslxmc: record.KSLXMC?.trim() ?? '',
    raw_jsm,
    teachers_norm: normalizeTeachers(raw_jsm.trim() || slots.map(slot => slot.jsm).join(',')),
    xss,
    bjh,
    campuses: [...campuses],
    has_schedule: slots.length > 0,
    slots
  }
}
