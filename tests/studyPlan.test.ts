import { describe, expect, it } from 'vitest'
import { groupRequirements, initialStudyTerm, studyOutline, studyTerms } from '../src/shared/studyPlan'
import type { GuidanceTerm, TrainingCourse, TrainingGroup, TrainingPlan } from '../src/shared/types'

const fall = '2098-2099学年秋'
const spring = '2098-2099学年春'

function course(kch: string, fields: Partial<TrainingCourse> = {}): TrainingCourse {
  return {
    kch, kcm: '示例课程' + kch, groupId: 'a', xf: 1.5,
    termName: fall, attribute: null, status: '尚未修读', ...fields
  }
}

function group(id: string, name: string): TrainingGroup {
  return {
    id, name, parentId: null, minimumCredits: 0, passedCredits: null,
    studiedCount: null, passedCount: null, failedCount: null, unstudiedRequiredCount: null, completed: null
  }
}

function plan(courses: TrainingCourse[], terms: GuidanceTerm[] = []): TrainingPlan {
  return {
    name: '2097级示例专业', reportedCourseCount: null, reportedCredits: null,
    groups: [group('a', '专业必修课'), group('b', '专题实践')],
    courses, termMinimums: [], guidance: terms.length ? { requiredCredits: 120, terms } : null
  }
}

function guide(zxjxjhm: string, courses: GuidanceTerm['courses']): GuidanceTerm {
  return {
    zxjxjhm, zxjxjhh: zxjxjhm === fall ? '2098-2099-1-1' : '2098-2099-2-1',
    studyCredits: 18, studyCount: 6,
    courses: courses.map(({ kch, kcm, xf, attribute }) => ({ kch, kcm, xf, attribute }))
  }
}

describe('目标学期', () => {
  it('合并课组树、指导计划和学期最低要求，规范名称并按秋春排序，未指定学期单列', () => {
    const data = plan([
      course('A', { termName: '2099-2100学年秋' }), course('B'), course('C', { termName: null })
    ], [guide(spring, [course('D')])])
    data.termMinimums = [
      { termName: fall + '(两学期)', minimumCredits: 0 },
      { termName: '2097-2098学年春', minimumCredits: 3 }
    ]
    expect(studyTerms(data)).toEqual(['2097-2098学年春', fall, spring, '2099-2100学年秋'])
    expect(studyTerms(plan([course('C', { termName: null })]))).toEqual([])
  })

  it('优先定位日历学期，缺失时回退到已同步学期或首个可用学期', () => {
    const local = {
      zxjxjhh: '2098-2099-2-1', zxjxjhm: spring, total_courses: 1, synced_at: '', is_current: true
    }
    const today = new Date(2098, 9, 1)
    expect(initialStudyTerm([fall, spring], local, today)).toBe(fall)
    expect(initialStudyTerm(['2097-2098学年秋', spring], local, today)).toBe(spring)
    expect(initialStudyTerm([spring], null, today)).toBe(spring)
    expect(initialStudyTerm([], null, today)).toBe('')
  })
})

describe('学期修读清单', () => {
  it('同一性质带有不同后缀时仍只算一门', () => {
    const data = plan([course('A', { attribute: '必修课' })], [guide(fall, [course('A', { attribute: '必修' })])])
    expect(studyOutline(data, fall)).toMatchObject({
      courses: [{ kch: 'A', kind: '必修', conflict: false }], requiredCredits: 1.5
    })
  })

  it('仅在同学期同课程号补充性质，保留前导零、跨课组归属和各学期独立状态', () => {
    const data = plan([
      course('001', { status: '已修读及格' }), course('001', { status: '已修读及格', groupId: 'b' }),
      course('1'), course('001', { termName: spring })
    ], [
      guide(fall, [course('001', { attribute: '必修' })]),
      guide(spring, [course('001', { attribute: '限选' })])
    ])
    const autumn = studyOutline(data, fall)
    expect(autumn.courses).toHaveLength(2)
    expect(autumn.courses).toContainEqual(expect.objectContaining({
      kch: '001', attribute: '必修', kind: '必修', groups: ['专业必修课', '专题实践'], status: '已修读及格'
    }))
    expect(autumn.courses).toContainEqual(expect.objectContaining({ kch: '1', kind: '待确认', attribute: null }))
    expect(autumn).toMatchObject({ requiredCredits: 1.5, remainingRequiredCredits: 0 })
    expect(studyOutline(data, spring)).toMatchObject({
      courses: [{ kch: '001', status: '尚未修读', kind: '选修', attribute: '限选' }],
      requiredCredits: 0, electiveCredits: 1.5
    })
  })

  it('未指定学期的课程不继承指导计划中同号课程的学期、性质或状态', () => {
    const data = plan([course('00A', { termName: null })], [guide(fall, [course('00A', { attribute: '必修' })])])
    expect(studyOutline(data, '')).toMatchObject({
      courses: [{ kch: '00A', status: '尚未修读', kind: '待确认', attribute: null }],
      minimumCredits: null, requiredCredits: 0
    })
    expect(studyOutline(data, fall)).toMatchObject({
      courses: [{ kch: '00A', status: null, kind: '必修' }], requiredCredits: 1.5, remainingRequiredCredits: 0
    })
  })

  it('分别累计必修和选修候选学分，剩余必修仅计尚未修读及未及格项', () => {
    const data = plan([
      course('A', { attribute: '必修', xf: 0.1 }),
      course('B', { attribute: '必修', xf: 0.2, status: '已修读未及格' }),
      course('C', { attribute: '必修', xf: 1.25, status: '已修读及格' }),
      course('D', { attribute: '必修', xf: 2, status: null }),
      course('E', { attribute: '任选', xf: 0.5 }),
      course('F', { attribute: '限选', xf: 1.25 }),
      course('G'), course('H', { attribute: '其他' })
    ])
    expect(studyOutline(data, fall)).toMatchObject({
      requiredCredits: 3.55, remainingRequiredCredits: 0.3, electiveCredits: 1.75,
      unknownCount: 2, unknownRequiredStatus: 1, minimumCredits: null
    })
  })

  it('同号课程的学分、性质或修读状态有冲突时留待确认，不重复计分', () => {
    const row = course('A', { attribute: '必修' })
    for (const patch of [{ xf: 2 }, { attribute: '任选' }, { status: '已修读及格' }] as const) {
      expect(studyOutline(plan([row, { ...row, ...patch }]), fall)).toMatchObject({
        courses: [{ kch: 'A', kind: '待确认', conflict: true }],
        requiredCredits: 0, remainingRequiredCredits: 0, electiveCredits: 0
      })
    }
  })

  it('区分学期最低要求为零、缺失和相互矛盾，课组及全程学分单独计算', () => {
    const data = plan([course('A')], [guide(spring, [])])
    data.groups[0].minimumCredits = 10
    data.groups[0].passedCredits = 1.25
    data.groups[1].minimumCredits = 3
    data.termMinimums = [{ termName: fall + '(两学期)', minimumCredits: 0 }]
    expect(studyOutline(data, fall).minimumCredits).toBe(0)
    expect(studyOutline(data, spring).minimumCredits).toBeNull()
    expect(groupRequirements(data)).toMatchObject([{ remaining: 8.75 }, { remaining: null }])
    data.termMinimums.push({ termName: fall, minimumCredits: 6 })
    expect(studyOutline(data, fall).minimumCredits).toBeNull()
  })
})
