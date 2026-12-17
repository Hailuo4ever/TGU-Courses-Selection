import { describe, expect, it } from 'vitest'
import { reviewSchedule, studyContext } from '../src/shared/scheduleReview'
import type { CourseSection, Semester, TrainingCourse, TrainingGroup, TrainingPlan } from '../src/shared/types'
import { sampleCourse } from './fixtures'

const fall = '2098-2099学年秋'
const spring = '2098-2099学年春'
const local: Semester = {
  zxjxjhh: '2098-2099-1-1', zxjxjhm: fall, total_courses: 1, synced_at: '', is_current: true
}
const base = sampleCourse()

function course(kch: string, fields: Partial<TrainingCourse> = {}): TrainingCourse {
  return {
    kch, kcm: '课程' + kch, xf: 1, groupId: 'child', termName: fall,
    attribute: '必修', status: '尚未修读', ...fields
  }
}

function section(kch: string, fields: Partial<CourseSection> = {}): CourseSection {
  return {
    ...base, zxjxjhh: local.zxjxjhh, kch, kxh: '01', kcm: '课程' + kch,
    xf: 1, has_schedule: false, slots: [], ...fields
  }
}

function plan(...courses: TrainingCourse[]): TrainingPlan {
  const root: TrainingGroup = {
    id: 'root', parentId: null, name: '综合实践', minimumCredits: 6, passedCredits: 2,
    studiedCount: null, passedCount: null, failedCount: null, unstudiedRequiredCount: null, completed: null
  }
  return {
    name: '示例方案', reportedCourseCount: null, reportedCredits: null, courses,
    groups: [root, { ...root, id: 'child', parentId: 'root', name: '创新实践', minimumCredits: 3 }],
    termMinimums: [], guidance: null
  }
}

function review(data: TrainingPlan, selected: CourseSection[], target = fall) {
  return reviewSchedule(studyContext(data, target, local, selected), selected)
}

describe('课表核对', () => {
  it('拒绝未指定学期、无课程库、跨期方案或混入其他学期的班次', () => {
    const data = plan(course('A'))
    const selected = [section('A')]
    for (const [target, semester] of [['', local], [fall, null], [spring, local]] as const) {
      expect(() => reviewSchedule(studyContext(data, target, semester, selected), selected)).toThrow('当前学期')
    }
    expect(() => review(data, [...selected, section('B', { zxjxjhh: '2098-2099-2-1' })])).toThrow('当前学期')
  })

  it('只列出本学期待修的必修课，分开提示状态或性质不明确的课程', () => {
    const data = plan(
      course('A'), course('B', { status: '已修读未及格' }), course('C', { status: '已修读及格' }),
      course('D', { attribute: '任选' }), course('E', { status: null }), course('F', { attribute: null }),
      course('G', { termName: spring }), course('H', { termName: null })
    )
    const result = review(data, [section('A')])
    expect(result.required.map(c => c.kch)).toEqual(['A', 'B'])
    expect(result.missing.map(c => c.kch)).toEqual(['B'])
    expect(result.uncertain.map(c => c.kch)).toEqual(['E', 'F'])
    expect(result.rows.has('G')).toBe(false)
    expect(result.rows.has('H')).toBe(true)
  })

  it('已通过课程不重复计分，未指定学期的选修计入预计学分，父子课组分别核对', () => {
    const data = plan(
      course('A', { status: '已修读及格', xf: 2 }), course('B', { xf: 0.25 }),
      course('C', { termName: null, attribute: '任选', xf: 1.5 })
    )
    data.termMinimums = [{ termName: fall + '(两学期)', minimumCredits: 5 }]
    const selected = [section('A', { xf: 2 }), section('B', { xf: 0.25 }), section('C', { xf: 1.5 })]
    const result = review(data, selected, local.zxjxjhh)
    expect(result).toMatchObject({
      earned: 2, additional: 1.75, projected: 3.75, gap: 1.25, notes: [{ name: '课程A' }],
      groups: [{ id: 'root', planned: 1.75, gap: 2.25 }, { id: 'child', planned: 1.75, gap: 0 }]
    })
  })

  it('学期最低学分缺失或课组已修情况未知时保留空值，明确为零时返回零差额', () => {
    const data = plan(course('A'))
    data.groups[1].passedCredits = null
    const result = review(data, [section('A')])
    expect(result.gap).toBeNull()
    expect(result.groups[1]).toMatchObject({ planned: 1, remaining: null, gap: null })
    data.termMinimums = [{ termName: fall, minimumCredits: 0 }]
    expect(review(data, []).gap).toBe(0)
  })

  it('其他学期已通过的同号课程不增加本学期预计学分，方案内学分矛盾的课程留待核实', () => {
    const data = plan(
      course('A'), course('A', { termName: '2097-2098学年春', status: '已修读及格' }),
      course('B'), course('B', { xf: 2 })
    )
    const result = review(data, [section('A'), section('B')])
    expect(result).toMatchObject({ earned: 0, additional: 0, projected: 0 })
    expect(result.uncertain.map(c => c.kch)).toContain('B')
    expect(result.notes.map(n => n.name)).toEqual(['课程A', '课程B'])
  })

  it('同课多班和同一体育课不同子项目均保留重复提示，每门只算一次学分', () => {
    const data = plan(course('A'), course('001003', { kcm: '体育（三）' }))
    const selected = [
      section('A'), section('A', { kxh: '02' }),
      section('001003S01', { kcm: '体育（三）足球' }), section('001003S24', { kcm: '体育（三）划船' })
    ]
    const result = review(data, selected)
    expect(result).toMatchObject({ count: 2, credits: 2, additional: 2, projected: 2, missing: [] })
    expect(result.duplicates).toEqual([selected.slice(0, 2), selected.slice(2)])
    expect(result.groups.map(g => g.planned)).toEqual([2, 2])
  })

  it('多课组归属只计一次总学分，学分不符、未知修读状态和计划外课程均不预估', () => {
    const data = plan(
      course('A'), course('A', { groupId: 'root' }), course('B', { xf: 2 }), course('C', { status: null })
    )
    const result = review(data, ['A', 'B', 'C', 'D'].map(code => section(code)))
    expect(result).toMatchObject({ credits: 4, additional: 1, projected: 1 })
    expect(result.groups.map(g => g.planned)).toEqual([0, 0])
    expect(result.notes.map(n => n.name)).toEqual(['课程A', '课程B', '课程C', '课程D'])
  })

  it('分开报告重叠周次、跨校区连堂和无有效排课时间的班次', () => {
    const timed = (kch: string, skjc: number, skzc: string, xqh: string) => section(kch, {
      has_schedule: true, slots: [{ ...base.slots[0], skxq: 3, skjc, cxjc: 1, skzc, xqh }]
    })
    const selected = [
      timed('A', 2, '11', '01'), timed('B', 2, '10', '01'), timed('C', 3, '01', '02'),
      timed('D', 2, '00', '01'), section('E')
    ]
    const result = review(plan(...selected.map(s => course(s.kch))), selected)
    expect(result.hard).toMatchObject([{ weeks: [1], skxq: 3, startPeriod: 2, endPeriod: 2 }])
    expect(result.cross).toMatchObject([{ weeks: [2], campuses: ['01', '02'], risk: 'HIGH' }])
    expect(result.untimed).toEqual(selected.slice(3))
  })
})
