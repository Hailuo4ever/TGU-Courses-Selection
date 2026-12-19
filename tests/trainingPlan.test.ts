import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseGuidance, parseGuidancePage, parseTrainingPlan } from '../src/main/jwxs/trainingPlan'
import { studyOutline } from '../src/shared/studyPlan'
import guidance from './fixtures/guidance.json'

const completion = readFileSync(new URL('./fixtures/planCompletion.html', import.meta.url), 'utf8')
const instruction = readFileSync(new URL('./fixtures/instructionPlan.html', import.meta.url), 'utf8')

describe('培养方案课程修读情况', () => {
  it('保留课组层级、最低学分和修读状态，区分页面汇总与实际明细，去掉分数及考试日期', () => {
    const plan = parseTrainingPlan(completion)
    expect(plan).toMatchObject({
      name: guidance.famc, reportedCourseCount: 4, reportedCredits: 6.75, guidance: null,
      groups: [
        {
          id: '0', parentId: null, name: '演示课组', minimumCredits: 4, passedCredits: 1.5,
          studiedCount: 2, passedCount: 1, failedCount: 1, unstudiedRequiredCount: 0, completed: false
        },
        {
          id: '1', parentId: '0', name: '观察与记录(1)', minimumCredits: 0,
          studiedCount: null, unstudiedRequiredCount: null, completed: true
        }
      ],
      termMinimums: [
        { termName: '2098-2099学年秋(两学期)', minimumCredits: 0 },
        { termName: '2098-2099学年春(两学期)', minimumCredits: 2.5 }
      ]
    })
    expect(plan.courses).toEqual([
      {
        groupId: '1', kch: '00A101', kcm: '云图解读（上）', xf: 1.5,
        termName: '2098-2099学年秋', attribute: '必修', status: '已修读及格'
      },
      {
        groupId: '1', kch: '000202', kcm: '星光观测', xf: 2,
        termName: '2098-2099学年秋', attribute: '限选', status: '已修读未及格'
      },
      {
        groupId: '1', kch: '003B03', kcm: '标本工作坊', xf: 1.25,
        termName: null, attribute: null, status: '尚未修读'
      }
    ])
    expect(JSON.stringify(plan)).not.toMatch(/示例分数|2099010/)
  })

  it.each([
    ['', 'fa-smile-o', '尚未修读'],
    ['(必修)', 'fa-frown-o', '尚未修读'],
    ['(必修, (20990101))', 'fa-smile-o', '尚未修读'],
    ['(必修,--)', 'fa-smile-o', '尚未修读'],
    ['(必修,88.0(20990101))', 'fa-meh-o', '已修读及格'],
    ['（必修， 60.0 （20990101））', '', '已修读及格'],
    ['(必修,59.5)', 'fa-smile-o', '已修读未及格'],
    ['(必修,0.0(20990101))', '', '已修读未及格'],
    ['(必修,优秀(20990101))', '', '已修读及格'],
    ['(必修,不及格)', 'fa-meh-o', '已修读未及格']
  ])('按课程末尾的成绩判定修读状态，后缀 %s，图标 %s', (suffix, icon, expected) => {
    const html = completion.replace('(必修,示例分数甲(20990101))', suffix).replace('fa-smile-o', icon)
    const course = parseTrainingPlan(html).courses[0]
    expect(course.status).toBe(expected)
    expect(course.attribute).toBe(suffix ? '必修' : null)
    expect(JSON.stringify(course)).not.toMatch(/20990101|88\.0|59\.5|优秀/)
  })

  it('学期清单只把无成绩和未及格的必修课计入待修，已通过课程不重复计入', () => {
    const html = completion
      .replace('(必修,示例分数甲(20990101))', '')
      .replace('(限选,示例分数乙(20990102))', '(必修,0(20990102))')
      .replace('[1.25学分]', '[1.25学分,2098-2099学年秋](必修,88.0(20990102))')
    const plan = parseTrainingPlan(html)
    plan.guidance = parseGuidance(guidance, guidance.planNum, plan.name)
    plan.guidance.terms[1].courses[1].attribute = '必修'
    expect(studyOutline(plan, '2098-2099学年秋')).toMatchObject({
      courses: [
        { kch: '00A101', status: '尚未修读' },
        { kch: '000202', status: '已修读未及格' },
        { kch: '003B03', status: '已修读及格' }
      ],
      remainingRequiredCount: 2, remainingRequiredCredits: 3.5, unknownRequiredStatus: 0
    })
  })

  it('拒绝损坏的 JSON、悬空或成环的课组、矛盾的课程号及无效学分，不泄露页面内容', () => {
    for (const html of [
      completion.replace('var zNodes = [', 'var zNodes = [DEMO_ONLY,'),
      completion.replace('"pId":"1"', '"pId":"404"'),
      completion.replace('"pId":"-1"', '"pId":"1"'),
      completion.replace('[00A101]', '[00A102]'),
      completion.replace('1.25学分', '-1学分')
    ]) {
      expect(() => parseTrainingPlan(html)).toThrow(/^TRAINING_PLAN_INVALID$/)
    }
  })

  it('两种页面都识别登录失效和业务拦截', () => {
    for (const parse of [parseTrainingPlan, parseGuidancePage]) {
      expect(() => parse('<title>登录</title>')).toThrow('AUTH_EXPIRED')
      expect(() => parse('{"status":"203"}')).toThrow('URP_203')
    }
  })
})

describe('指导性教学计划', () => {
  it('按页面提取方案编号和路径段，拒绝站外回调及额外路径', () => {
    expect(parseGuidancePage(instruction)).toEqual({ fajhh: guidance.planNum, token: 'ExampleV1' })
    for (const html of [
      instruction.replace('/student/', 'https://example.org/student/'),
      instruction.replace('ExampleV1', '../other'),
      instruction.replace(guidance.planNum, '')
    ]) {
      expect(() => parseGuidancePage(html)).toThrow('TRAINING_PLAN_INVALID')
    }
  })

  it('按学期保留同号计划内课程和总学分要求，剔除身份、成绩和计划外记录', () => {
    const result = parseGuidance(guidance, guidance.planNum, guidance.famc)
    expect(result.requiredCredits).toBe(120)
    expect(result.terms.map(t => t.courses.map(c => c.kch))).toEqual([['000202'], ['00A101', '000202']])
    expect(result.terms[1]).toMatchObject({
      zxjxjhh: '2098-2099-1-1', zxjxjhm: '2098-2099学年秋', studyCredits: 4.5, studyCount: 3
    })
    expect(result.terms[1].courses[0]).toEqual({ kch: '00A101', kcm: '云图解读（上）', xf: 1.5, attribute: '必修' })
    expect(JSON.stringify(result)).not.toMatch(/DEMO_ONLY|示例分数|2099010|计划外课程/)
  })

  it('拒绝其他培养方案、仅显示已修课程的响应及缺少计划内列表的学期', () => {
    for (const patch of [{ planNum: '0' }, { famc: '另一方案' }, { showMode: 'enrolled' }, { list: [{}] }]) {
      expect(() => parseGuidance({ ...guidance, ...patch }, guidance.planNum, guidance.famc))
        .toThrow('TRAINING_PLAN_INVALID')
    }
  })
})
