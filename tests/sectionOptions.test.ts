import { describe, expect, it } from 'vitest'
import { detectConflicts } from '../src/shared/conflictEngine'
import { pinId, sectionOptions } from '../src/shared/sectionOptions'
import type { CourseSection, CourseSlot } from '../src/shared/types'
import { sampleCourse } from './fixtures'

const base = sampleCourse()
const odd = '10'.repeat(12)
const even = '01'.repeat(12)

function slot(skjc: number, fields: Partial<CourseSlot> = {}): CourseSlot {
  return { ...base.slots[0], skxq: 1, skjc, cxjc: 1, skzc: '1'.repeat(24), zcsm: '', xqh: '01', ...fields }
}

function section(kch: string, kxh: string, ...slots: CourseSlot[]): CourseSection {
  return {
    ...base, kch, kxh, kcm: '演示课程' + kch, slots, has_schedule: !!slots.length,
    campuses: [...new Set(slots.map(s => s.xqh))]
  }
}

function states(sections: CourseSection[], pins: [string, string | null][]) {
  const options = sectionOptions(sections, new Map(pins))
  return Object.fromEntries([...options].map(([kch, rows]) => [
    kch, Object.fromEntries(rows.map(row => [row.section.kxh, row.state]))
  ]))
}

describe('临时固定课程与班次', () => {
  it('换班替换自身的时间约束，仍需满足其他固定课程，课序号保留前导零', () => {
    const sections = [
      section('A', '01', slot(1)), section('A', '1', slot(2)),
      section('A', '02', slot(1), slot(3)), section('A', '03', slot(4)),
      section('B', '01', slot(4)), section('C', '01', slot(1)), section('C', '02', slot(2))
    ]
    expect(states(sections, [['A', '01'], ['B', null]])).toEqual({
      A: { '01': 'available', '1': 'available', '02': 'available', '03': 'blocked' },
      B: { '01': 'available' }, C: { '01': 'blocked', '02': 'available' }
    })
    expect(states(sections, [['A', '1'], ['B', null]]).C).toEqual({ '01': 'available', '02': 'blocked' })
    expect(states(sections, [['A', null], ['B', null]]).C).toEqual({ '01': 'available', '02': 'available' })
  })

  it('每两门都能错开，但三门挤在两个时段时没有共同解', () => {
    const sections = [
      section('A', '01', slot(1)), section('A', '02', slot(2)),
      section('B', '01', slot(1)), section('B', '02', slot(2)),
      section('C', '01', slot(1)), section('C', '02', slot(3))
    ]
    for (const code of ['A', 'B']) expect(states(sections, [[code, null]]).C['01']).toBe('available')
    expect(states(sections, [['A', null], ['B', null]]).C).toEqual({ '01': 'blocked', '02': 'available' })
    // 即使候选本身没有冲突，已锁定的两个班次相撞也无法组成课表。
    expect(states(sections, [['A', '01'], ['B', '01']]).C['02']).toBe('blocked')
    expect(states(sections, [['A', null], ['B', '01']]).C['02']).toBe('available')
  })

  it('三个固定课程共用三个时段时，候选占用其中任意一个都会破坏整体可行性', () => {
    const fixed = ['A', 'B', 'C'].flatMap(code => [1, 2, 3].map(i => section(code, '0' + i, slot(i))))
    const sections = [...fixed, section('D', '01', slot(1)), section('D', '02', slot(4))]
    expect(states(sections, [['A', null], ['B', null], ['C', null]]).D).toEqual({
      '01': 'blocked', '02': 'available'
    })
  })

  it('检查全部分段、连续节次和单双周，第 24 周的单节重叠也阻塞', () => {
    const sections = [
      section('A', '01', slot(1, { skzc: odd, cxjc: 2 }), slot(9, { skxq: 7, skzc: even, cxjc: 2 })),
      section('B', '01', slot(2, { skzc: even }), slot(10, { skxq: 7, skzc: odd })),
      section('B', '02', slot(3), slot(10, { skxq: 7, skzc: '0'.repeat(23) + '1' })),
      section('B', '03', slot(2, { skzc: odd })), section('B', '04', slot(2, { skxq: 3 }))
    ]
    expect(states(sections, [['A', '01']]).B).toEqual({
      '01': 'available', '02': 'blocked', '03': 'blocked', '04': 'available'
    })
  })

  it('跨校区连堂保留可选资格', () => {
    const sections = [section('A', '01', slot(2)), section('B', '01', slot(3, { xqh: '02' }))]
    const candidate = sectionOptions(sections, new Map([['A', null]])).get('B')![0]
    expect(candidate.state).toBe('available')
    expect(detectConflicts([...candidate.partners, candidate.section])).toMatchObject([{ type: 'CROSS_CAMPUS_WARNING' }])
  })

  it('同一门体育课的两个项目课序号相同，仍可分别锁定或换班', () => {
    const swim = section('PE-S', '01', slot(1))
    const run = section('PE-R', '01', slot(2))
    const sections = [swim, run, section('A', '01', slot(1))]
    const aliases = new Map([['PE-S', 'PE'], ['PE-R', 'PE']])
    const options = (fixed: CourseSection) =>
      sectionOptions(sections, new Map([['PE', pinId('PE', fixed)]]), aliases)
    expect(options(swim).get('PE')?.map(row => row.state)).toEqual(['available', 'available'])
    expect(options(swim).get('A')![0].state).toBe('blocked')
    expect(options(run).get('A')![0]).toMatchObject({ state: 'available', partners: [{ kch: 'PE-R' }] })
  })

  it('未排课或无有效周次的班次标为待定，也不能用它为其他候选消除冲突', () => {
    const sections = [
      section('A', '01'), section('A', '02', slot(2, { skzc: '0'.repeat(24) })), section('A', '03', slot(3)),
      section('B', '01', slot(3)), section('B', '02', slot(4))
    ]
    expect(states(sections, []).A).toEqual({ '01': 'unknown', '02': 'unknown', '03': 'available' })
    expect(states(sections, [['A', null]]).B).toEqual({ '01': 'blocked', '02': 'available' })
  })
})

it('小规模排课与逐一枚举全部固定班次组合的结果一致', () => {
  let seed = 719
  const pick = (n: number) => {
    seed = (seed * 16807) % 2147483647
    return seed % n
  }
  const codes = ['A', 'B', 'C', 'D', 'E']
  for (let trial = 0; trial < 30; trial++) {
    const sections = codes.flatMap(code => ['01', '02'].map(kxh =>
      section(code, kxh, slot(1 + pick(5), { cxjc: 1 + pick(2), skzc: [odd, even, '11'][pick(3)] }))))
    const pins = new Map(codes.slice(0, 4).map(code => [code, pick(3) === 0 ? '01' : null]))
    const result = sectionOptions(sections, pins)
    for (const candidate of sections) {
      let combinations = [[candidate]]
      for (const [code, lock] of pins) {
        if (code === candidate.kch) continue
        const choices = sections.filter(row => row.kch === code && (!lock || row.kxh === lock))
        combinations = combinations.flatMap(rows => choices.map(choice => [...rows, choice]))
      }
      const possible = combinations.some(rows =>
        !detectConflicts(rows).some(report => report.type === 'HARD_TIME_CONFLICT'))
      const option = result.get(candidate.kch)?.find(row => row.section.kxh === candidate.kxh)
      expect(option?.state, `第 ${trial} 组 ${candidate.kch}-${candidate.kxh}`).toBe(possible ? 'available' : 'blocked')
    }
  }
})
