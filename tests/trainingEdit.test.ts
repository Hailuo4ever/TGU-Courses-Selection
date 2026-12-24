import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { parseGuidance, parseTrainingPlan } from '../src/main/jwxs/trainingPlan'
import { studyOutline } from '../src/shared/studyPlan'
import { editTrainingCourse, type CourseEdit } from '../src/shared/trainingEdit'
import { parseTrainingSnapshot } from '../src/shared/trainingSnapshot'
import guidance from './fixtures/guidance.json'

const tree = parseTrainingPlan(readFileSync(new URL('./fixtures/planCompletion.html', import.meta.url), 'utf8'))
const plan = { ...tree, guidance: parseGuidance(guidance, guidance.planNum, tree.name) }
const fall = '2098-2099学年秋'
const spring = '2098-2099学年春'
const replacement: CourseEdit = {
  kch: '000202C', kcm: '星光观测C', xf: 1.25, attribute: '必修', status: '尚未修读'
}

it('按规范学期同步替换课组树与指导计划，保留跨学期同号课程和教务统计', () => {
  const source = structuredClone(plan)
  source.guidance.terms[1].zxjxjhm = '秋季'
  source.courses.push({ ...source.courses[1], termName: spring })
  const before = structuredClone(source)
  const result = editTrainingCourse(source, fall + '(两学期)', '000202', replacement)
  expect(source).toEqual(before)
  expect(result.courses[1]).toEqual({ ...replacement, groupId: '1', termName: fall })
  expect(result.guidance?.terms[1].courses[1]).toEqual({
    kch: '000202C', kcm: '星光观测C', xf: 1.25, attribute: '必修'
  })
  expect(studyOutline(result, fall)).toMatchObject({ requiredCredits: 2.75, remainingRequiredCount: 1 })
  expect(studyOutline(result, spring)).toEqual(studyOutline(source, spring))
  expect(result.groups).toEqual(source.groups)
  expect(result.termMinimums).toEqual(source.termMinimums)
  expect(result.reportedCourseCount).toBe(source.reportedCourseCount)
  expect(result.reportedCredits).toBe(source.reportedCredits)
  expect(result.guidance?.terms[1]).toMatchObject({ studyCredits: 4.5, studyCount: 3 })
  expect(parseTrainingSnapshot(JSON.stringify(result))).toEqual(result)
})

it('重复记录去重，保留多课组归属，删除时同时移除指导计划中的旧课号', () => {
  const source = structuredClone(plan)
  const row = source.courses[1]
  source.courses.push(row, { ...row, groupId: '0', termName: '2098-2099-1-1', xf: 3 })
  source.guidance.terms.push(source.guidance.terms[1])
  const edited = editTrainingCourse(source, fall, row.kch, replacement)
  expect(edited.courses.filter(c => c.kch === replacement.kch).map(c => c.groupId)).toEqual(['1', '0'])
  expect(edited.guidance?.terms.flatMap(t => t.courses).filter(c => c.kch === replacement.kch)).toHaveLength(1)
  expect(studyOutline(edited, fall).courses).toHaveLength(2)
  const result = editTrainingCourse(edited, fall, replacement.kch, null)
  expect(studyOutline(result, fall).courses.map(c => c.kch)).toEqual(['00A101'])
  expect(studyOutline(result, spring)).toEqual(studyOutline(plan, spring))
})

it('新增时同名不同号可共存，首尾空格被去掉，前导零和字母保留', () => {
  const added = { ...replacement, kch: ' 000202C ', kcm: ' 星光观测 ', groupId: '1' }
  const result = editTrainingCourse(plan, fall, null, added)
  expect(studyOutline(result, fall).courses.filter(c => c.kcm === '星光观测').map(c => c.kch).sort())
    .toEqual(['000202', '000202C'])
  expect(result.guidance?.terms[1].courses.at(-1)?.kch).toBe('000202C')
  expect(() => editTrainingCourse(result, fall, null, added)).toThrow(/已有该课程号/)
  expect(() => editTrainingCourse(result, fall, '00A101', added)).toThrow(/已有该课程号/)
})

it('指导计划独有的课程可只改基本信息，指定课组后才能记录修读状态', () => {
  const only = editTrainingCourse(plan, spring, '000202', { ...replacement, status: null })
  expect(only.courses).toEqual(plan.courses)
  expect(studyOutline(only, spring).courses).toMatchObject([{ kch: '000202C', status: null, groups: [] }])
  expect(() => editTrainingCourse(plan, spring, '000202', replacement)).toThrow(/选择课组/)
  expect(() => editTrainingCourse(plan, spring, null, { ...replacement, groupId: '0', kch: '000202' }))
    .toThrow(/已有该课程号/)
  const joined = editTrainingCourse(plan, spring, '000202', { ...replacement, groupId: '1' })
  expect(joined.courses.at(-1)).toEqual({ ...replacement, groupId: '1', termName: spring })
  expect(studyOutline(joined, spring).courses).toMatchObject([{ ...replacement, conflict: false }])
  expect(studyOutline(editTrainingCourse(plan, spring, '000202', null), spring).courses).toEqual([])
})

it('未指定学期使用 null，单课组可以变更，无指导计划时保持原结构', () => {
  const result = editTrainingCourse(tree, '', null, { ...replacement, groupId: '1' })
  expect(result.courses.at(-1)?.termName).toBeNull()
  expect(result.guidance).toBeNull()
  const moved = editTrainingCourse(result, '', replacement.kch, { ...replacement, groupId: '0' })
  expect(moved.courses.at(-1)).toEqual({ ...replacement, groupId: '0', termName: null })
  expect(studyOutline(moved, fall)).toEqual(studyOutline(tree, fall))
})

it('拒绝不存在的课程、无效课组或学分、不可导入的字段及清空课组树', () => {
  expect(() => editTrainingCourse(plan, fall, '003B03', replacement)).toThrow(/未找到/)
  expect(() => editTrainingCourse(plan, fall, null, null)).toThrow(/未找到/)
  expect(() => editTrainingCourse(plan, fall, null, replacement)).toThrow(/选择课组/)
  expect(() => editTrainingCourse(plan, fall, '000202', { ...replacement, groupId: '999' })).toThrow(/课组/)
  expect(() => editTrainingCourse(plan, fall, '000202', { ...replacement, kch: '  ' })).toThrow(/课程号/)
  expect(() => editTrainingCourse(plan, fall, '000202', { ...replacement, kcm: '名'.repeat(513) })).toThrow(/课程信息/)
  for (const xf of [-1, NaN, Infinity]) {
    expect(() => editTrainingCourse(plan, fall, '000202', { ...replacement, xf })).toThrow(/学分/)
  }
  const last = { ...plan, courses: [plan.courses[0]] }
  expect(() => editTrainingCourse(last, fall, '00A101', null)).toThrow(/至少.*一门/)
})
