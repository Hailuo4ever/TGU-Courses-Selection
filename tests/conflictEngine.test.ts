import { describe, expect, it } from 'vitest'
import { detectConflicts } from '../src/shared/conflictEngine'
import type { CourseSection, CourseSlot } from '../src/shared/types'
import { sampleCourse } from './fixtures'

const allWeeks = '1'.repeat(24)
const odd = '10'.repeat(12)
const even = '01'.repeat(12)

// 默认周一 3-4 节，西区。
function section(kch: string, overrides: Partial<CourseSlot> = {}): CourseSection {
  const base = sampleCourse()
  const slot = { ...base.slots[0], skzc: allWeeks, ...overrides }
  return { ...base, kch, slots: [slot], campuses: slot.xqh ? [slot.xqh] : [] }
}

describe('硬时间冲突', () => {
  it.each([
    [odd, even],
    ['1'.repeat(12) + '0'.repeat(12), '0'.repeat(12) + '1'.repeat(12)],
    ['0'.repeat(24), allWeeks]
  ])('同格周次错开不冲突 %s / %s', (a, b) => {
    const courses = [section('A', { skzc: a }), section('B', { skzc: b })]
    expect(detectConflicts(courses)).toEqual([])
    expect(detectConflicts(courses, 1)).toEqual([])
  })

  it('只报告实际相交的周次、星期、闭区间节次和两个教学班', () => {
    const a = section('A', { skzc: odd, skxq: 3, skjc: 3, cxjc: 4 })
    const b = section('B', { skzc: '000011111111110000000000', skxq: 3, skjc: 5, cxjc: 3 })
    const report = {
      type: 'HARD_TIME_CONFLICT',
      courses: [{ kch: 'A', kxh: '04', kcm: a.kcm }, { kch: 'B', kxh: '04', kcm: b.kcm }],
      weeks: [5, 7, 9, 11, 13],
      skxq: 3,
      startPeriod: 5,
      endPeriod: 6
    }
    expect(detectConflicts([a, b], null)).toMatchObject([report])
    expect(detectConflicts([a, b], 5)).toMatchObject([{ ...report, weeks: [5] }])
    expect(detectConflicts([a, b], 6)).toEqual([])
  })

  it('第 24 周星期日，重叠一个节次也算冲突', () => {
    const a = section('A', { skxq: 7, skjc: 9 })
    const b = section('B', { skxq: 7, skjc: 10, cxjc: 1, xqh: '02' })
    expect(detectConflicts([a, b], 24)).toMatchObject([
      { type: 'HARD_TIME_CONFLICT', skxq: 7, startPeriod: 10, endPeriod: 10, weeks: [24] }
    ])
  })

  it('不同星期、不同学期、同日错开节次均不冲突', () => {
    const a = section('A')
    expect(detectConflicts([a, section('B', { skxq: 2 })])).toEqual([])
    expect(detectConflicts([a, { ...section('B'), zxjxjhh: '2026-2027-2-1' }])).toEqual([])
    expect(detectConflicts([a, section('B', { skjc: 8 })])).toEqual([])
  })

  it('实测 11610123-04 分段换教室、单周上机，按时段合并周次并消除重复明细', () => {
    const actual = sampleCourse()
    const other = section('B')
    const monday = other.slots[0]
    other.slots = [monday, { ...monday }, { ...monday, skxq: 3, skjc: 5 }]
    expect(detectConflicts([actual, other])).toMatchObject([
      { skxq: 1, startPeriod: 3, endPeriod: 4, weeks: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19] },
      { skxq: 3, startPeriod: 5, endPeriod: 6, weeks: [5, 7, 9, 11, 13, 15, 17, 19] }
    ])
    expect(detectConflicts([actual, other], 16)).toMatchObject([{ skxq: 1, weeks: [16] }])
    expect(detectConflicts([actual, other], 20)).toEqual([])
  })

  it.each([0, 25, 1.5, NaN])('拒绝无效周次 %s', week => {
    expect(() => detectConflicts([], week)).toThrow(RangeError)
  })
})

describe('同课程号重复选课', () => {
  it('重复输入同一教学班保持幂等，三门重叠课程只诊断三对', () => {
    const a = section('A')
    const b = section('B')
    const c = section('C')
    expect(detectConflicts([a, { ...a }])).toEqual([])
    const reports = detectConflicts([a, b, { ...a }, c, b])
    expect(reports.map(r => r.courses.map(course => course.kch))).toEqual([
      ['A', 'B'], ['A', 'C'], ['B', 'C']
    ])
  })

  it('无固定排课在任意周均可触发重复警告，课序号保留前导零', () => {
    const a = { ...sampleCourse(), kxh: '01', slots: [], has_schedule: false }
    const b = { ...a, kxh: '1' }
    expect(detectConflicts([a, b], 24)).toMatchObject([
      { type: 'DUPLICATE_COURSE_CODE', courses: [{ kxh: '01' }, { kxh: '1' }] }
    ])
  })

  it('同一对教学班可同时有重复选课和时间冲突', () => {
    const a = section('A')
    const b = { ...a, kxh: '666' }
    expect(detectConflicts([a, b]).map(r => r.type)).toEqual([
      'DUPLICATE_COURSE_CODE', 'HARD_TIME_CONFLICT'
    ])
  })
})

describe('跨校区相邻节次', () => {
  it.each([
    [1, 'HIGH'], [2, 'HIGH'], [4, 'LUNCH'], [6, 'HIGH'], [8, 'EVENING'], [9, 'HIGH']
  ] as const)('第 %i 节下课的风险为 %s，始终按上课先后报告', (end, risk) => {
    const a = section('A', { skjc: Math.max(1, end - 1), cxjc: Math.min(2, end), skzc: odd })
    const b = section('B', { skjc: end + 1, cxjc: 1, xqh: '03', skzc: '1111' })
    const report = {
      type: 'CROSS_CAMPUS_WARNING',
      risk,
      skxq: 1,
      weeks: [1, 3],
      startPeriod: end,
      endPeriod: end + 1,
      courses: [{ kch: 'A' }, { kch: 'B' }],
      campuses: ['01', '03']
    }
    expect(detectConflicts([b, a])).toMatchObject([report])
    expect(detectConflicts([a, b], 3)).toMatchObject([{ ...report, weeks: [3] }])
    expect(detectConflicts([a, b], 2)).toEqual([])
  })

  it.each([
    { xqh: '' }, { xqh: ' ' }, { xqh: '01' }, { skxq: 2 }, { skzc: even }, { skjc: 6 }
  ])('同校区、缺校区、不同天、错周或非相邻时不误报 %o', overrides => {
    const a = section('A', { skzc: odd })
    const b = section('B', { skjc: 5, xqh: '02', ...overrides })
    expect(detectConflicts([a, b])).toEqual([])
  })
})
