import { guideKey, termKey } from './studyPlan'
import { parseTrainingSnapshot } from './trainingSnapshot'
import type { TrainingCourse, TrainingPlan } from './types'

export type CourseEdit = Pick<TrainingCourse, 'kch' | 'kcm' | 'xf' | 'attribute' | 'status'> & { groupId?: string }

/** 课程号只在当前学期内标识课程。名称相似或仅差版本后缀的课程均需用户明确选择。 */
export function editTrainingCourse(
  plan: TrainingPlan, term: string, originalCode: string | null, next: CourseEdit | null
): TrainingPlan {
  const key = termKey(term)
  const tree = plan.courses.filter(row => termKey(row.termName) === key)
  const guides = plan.guidance?.terms.filter(row => guideKey(row) === key) ?? []
  const exists = (code: string) => tree.some(row => row.kch === code) ||
    guides.some(guide => guide.courses.some(row => row.kch === code))
  if (originalCode === null ? !next : !exists(originalCode)) {
    throw new Error('未找到这门课程，请重新选择。')
  }

  const fields = next && { kch: next.kch.trim(), kcm: next.kcm.trim(), xf: next.xf, attribute: next.attribute }
  const groupId = next?.groupId
  const status = next?.status ?? null
  const originalGroups = new Set(tree.filter(row => row.kch === originalCode).map(row => row.groupId))
  if (fields) {
    if (!fields.kch || !fields.kcm) throw new Error('请填写课程号和课程名称。')
    if (!Number.isFinite(fields.xf) || fields.xf < 0 || fields.xf > Number.MAX_SAFE_INTEGER) {
      throw new Error('请填写有效的非负学分。')
    }
    if (fields.kch !== originalCode && exists(fields.kch)) throw new Error('本学期已有该课程号，请核对。')
    if (groupId !== undefined && !plan.groups.some(group => group.id === groupId)) {
      throw new Error('请选择有效的课组。')
    }
    if (!groupId && !originalGroups.size) {
      if (originalCode === null) throw new Error('请为新增课程选择课组。')
      if (status) throw new Error('请先选择课组，再设置修读状态。')
    }
    if (groupId && originalGroups.size > 1 && !originalGroups.has(groupId)) {
      throw new Error('这门课程属于多个课组，请保留原课组。')
    }
  }

  // 相同课组中只保留一条，跨课组时逐组更新，保留原始学期名称和课程顺序。
  const courses: TrainingCourse[] = []
  const written = new Set<string>()
  for (const row of plan.courses) {
    if (row.kch !== originalCode || termKey(row.termName) !== key) {
      courses.push(row)
    } else if (fields && !written.has(row.groupId)) {
      written.add(row.groupId)
      courses.push({
        ...row, ...fields, status, groupId: originalGroups.size === 1 && groupId ? groupId : row.groupId
      })
    }
  }
  if (fields && groupId && !originalGroups.size) {
    courses.push({ ...fields, groupId, status, termName: key || null })
  }
  if (!courses.length) throw new Error('课组中至少需要保留一门课程。')

  // 指导计划没有课组和状态。只改已有记录，新增时优先放入该学期的第一份指导计划。
  let inserted = false
  const guidance = plan.guidance && {
    ...plan.guidance,
    terms: plan.guidance.terms.map(guide => {
      if (guideKey(guide) !== key) return guide
      const rows = guide.courses.flatMap(row => {
        if (row.kch !== originalCode) return [row]
        if (inserted || !fields) return []
        inserted = true
        return [fields]
      })
      if (originalCode === null && fields && !inserted) {
        rows.push(fields)
        inserted = true
      }
      return { ...guide, courses: rows }
    })
  }
  // 保留教务提供的已获学分、门数及最低要求，确保修改后仍可导入。
  try {
    return parseTrainingSnapshot(JSON.stringify({ ...plan, courses, guidance }))
  } catch {
    throw new Error('请检查课程信息是否有效，方案文件不能超过 4 MiB。')
  }
}
