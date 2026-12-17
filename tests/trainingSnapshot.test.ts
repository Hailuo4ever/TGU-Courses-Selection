import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { parseGuidance, parseTrainingPlan } from '../src/main/jwxs/trainingPlan'
import { parseTrainingSnapshot } from '../src/shared/trainingSnapshot'
import guidance from './fixtures/guidance.json'

const html = readFileSync(new URL('./fixtures/planCompletion.html', import.meta.url), 'utf8')
const tree = parseTrainingPlan(html)
const plan = { ...tree, guidance: parseGuidance(guidance, guidance.planNum, tree.name) }
const message = /^无法读取个人培养方案/

it('课组树和带指导计划的抓取结果均可往返，保留前导零、空值和分数学分', () => {
  for (const data of [tree, plan]) {
    expect(parseTrainingSnapshot('\uFEFF' + JSON.stringify(data))).toEqual(data)
  }
})

it('按白名单重建各层对象，丢弃标识和成绩等额外字段', () => {
  const source = JSON.stringify(plan, (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? { ...value, studentId: 'DEMO_ONLY', courseScore: 'DEMO_ONLY', ['__proto__']: 'DEMO_ONLY' } : value)
  expect(parseTrainingSnapshot(source)).toEqual(plan)
})

it('拒绝重复、悬空、成环的课组和缺少归属的课程', () => {
  const [parent, child] = tree.groups
  for (const patch of [
    { groups: [parent, child, child] },
    { groups: [child] },
    { groups: [{ ...parent, parentId: child.id }, child] },
    { groups: [parent] },
    { courses: [] }
  ]) {
    expect(() => parseTrainingSnapshot(JSON.stringify({ ...plan, ...patch }))).toThrow(message)
  }
})

it('拒绝错误的数字、课程号、修读状态或嵌套对象，不把非法输入带到异常中', () => {
  for (const [key, replacement] of [
    ['kch', 123], ['status', 'DEMO_ONLY'], ['xf', -1], ['completed', '是'], ['studiedCount', 1.5],
    ['minimumCredits', '2'], ['requiredCredits', -1], ['terms', {}], ['zxjxjhh', ' '], ['termMinimums', null]
  ]) {
    const source = JSON.stringify(plan, (k, value) => k === key ? replacement : value)
    expect(() => parseTrainingSnapshot(source)).toThrow(message)
  }
  expect(() => parseTrainingSnapshot('{"DEMO_ONLY"}')).toThrow(/^(?!.*DEMO_ONLY)无法读取个人培养方案/)
})

it('按 UTF-8 字节数拒绝超过 4 MiB 的文件', () => {
  const source = JSON.stringify({ ...plan, extra: '字'.repeat(1_400_000) })
  expect(() => parseTrainingSnapshot(source)).toThrow(message)
})
