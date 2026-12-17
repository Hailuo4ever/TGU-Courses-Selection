import type { GuidanceTerm, TrainingCourse, TrainingGroup, TrainingPlan } from './types'

function invalid(): never {
  throw new Error('无法读取个人培养方案，请检查 JSON 文件的格式和大小。')
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
  return value as Record<string, unknown>
}

function rows(value: unknown, limit: number) {
  if (!Array.isArray(value) || value.length > limit) invalid()
  return value.map(record)
}

function text(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 512 || /[\p{Cc}\p{Cs}]/u.test(value)) invalid()
  return value.trim()
}

function credits(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) invalid()
  return value
}

function count(value: unknown) {
  if (value === null) return null
  if (!Number.isSafeInteger(value)) invalid()
  return credits(value)
}

function readGroup(row: Record<string, unknown>): TrainingGroup {
  if (row.completed !== null && typeof row.completed !== 'boolean') invalid()
  return {
    id: text(row.id), parentId: row.parentId === null ? null : text(row.parentId), name: text(row.name),
    minimumCredits: credits(row.minimumCredits), passedCredits: row.passedCredits === null ? null : credits(row.passedCredits),
    studiedCount: count(row.studiedCount), passedCount: count(row.passedCount), failedCount: count(row.failedCount),
    unstudiedRequiredCount: count(row.unstudiedRequiredCount), completed: row.completed
  }
}

function readCourse(row: Record<string, unknown>) {
  return {
    kch: text(row.kch), kcm: text(row.kcm), xf: credits(row.xf),
    attribute: row.attribute === null ? null : text(row.attribute)
  }
}

function readGuidance(value: unknown): TrainingPlan['guidance'] {
  if (value === null) return null
  const data = record(value)
  return {
    requiredCredits: data.requiredCredits === null ? null : credits(data.requiredCredits),
    terms: rows(data.terms, 128).map((term): GuidanceTerm => ({
      zxjxjhh: text(term.zxjxjhh), zxjxjhm: text(term.zxjxjhm),
      studyCredits: term.studyCredits === null ? null : credits(term.studyCredits), studyCount: count(term.studyCount),
      courses: rows(term.courses, 20000).map(readCourse)
    }))
  }
}

/** 只重建抓取结果中的字段。解析失败时不把原文或 JSON.parse 的错误片段传到界面。 */
export function parseTrainingSnapshot(source: string): TrainingPlan {
  const limit = 4 * 1024 * 1024
  if (typeof source !== 'string' || source.length > limit || new TextEncoder().encode(source).length > limit) invalid()
  let value: unknown
  try {
    value = JSON.parse(source.replace(/^\uFEFF/, ''))
  } catch {
    invalid()
  }
  const plan = record(value)
  const groups = rows(plan.groups, 1024).map(readGroup)
  const parents = new Map(groups.map(group => [group.id, group.parentId]))
  if (!groups.length || parents.size !== groups.length) invalid()
  for (const group of groups) {
    let id: string | null = group.id
    // 限制深度，避免循环或恶意长链进入课组展示。
    for (let depth = 0; id !== null; depth++) {
      if (depth >= 64 || !parents.has(id)) invalid()
      id = parents.get(id)!
    }
  }
  const courses = rows(plan.courses, 20000).map((row): TrainingCourse => {
    const groupId = text(row.groupId)
    const status = row.status
    if (!parents.has(groupId)) invalid()
    if (status !== null && status !== '已修读及格' && status !== '已修读未及格' && status !== '尚未修读') invalid()
    return { ...readCourse(row), groupId, status, termName: row.termName === null ? null : text(row.termName) }
  })
  if (!courses.length) invalid()
  return {
    name: text(plan.name), reportedCourseCount: count(plan.reportedCourseCount),
    reportedCredits: plan.reportedCredits === null ? null : credits(plan.reportedCredits),
    groups, courses, guidance: readGuidance(plan.guidance),
    termMinimums: rows(plan.termMinimums, 128).map(row => ({
      termName: text(row.termName), minimumCredits: credits(row.minimumCredits)
    }))
  }
}
