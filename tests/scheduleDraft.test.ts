import { describe, expect, it } from 'vitest'
import { detectConflicts } from '../src/shared/conflictEngine'
import { scheduleDraft } from '../src/shared/scheduleDraft'
import type { SectionCatalog } from '../src/shared/sectionCatalog'
import { pinId, shortSections, type Pins } from '../src/shared/sectionOptions'
import type { StudyCourse } from '../src/shared/studyPlan'
import type { CourseSection } from '../src/shared/types'
import { sampleCourse } from './fixtures'

const base = sampleCourse()

function section(kch: string, kxh: string, ...periods: number[]): CourseSection {
  const slots = periods.map(skjc => ({ ...base.slots[0], skxq: 1, skjc, cxjc: 1, skzc: '1'.repeat(24) }))
  return { ...base, kch, kxh, slots, has_schedule: slots.length > 0 }
}

function required(kch: string, fields: Partial<StudyCourse> = {}): StudyCourse {
  return {
    kch, kcm: kch, xf: 2, attribute: '必修', kind: '必修', status: '尚未修读', groups: [], conflict: false, ...fields
  }
}

function catalog(sections: CourseSection[], aliases = new Map<string, string>()): SectionCatalog {
  const groups = new Map<string, CourseSection[]>()
  for (const section of sections) {
    const code = aliases.get(section.kch) ?? section.kch
    groups.set(code, [...(groups.get(code) ?? []), section])
  }
  return { status: 'ready', groups, aliases, unmatched: new Set() }
}

describe('从固定课生成草稿', () => {
  it('无法完全避开跨校区时，优先把跨区安排在午间而不漏掉课程', () => {
    const a = section('A', '01', 2, 4)
    const brief = section('B', '01', 3)
    const lunch = section('B', '02', 5)
    for (const slot of a.slots) slot.xqh = '01'
    brief.slots[0].xqh = lunch.slots[0].xqh = '02'
    const data = catalog([a, brief, lunch])
    const draft = scheduleDraft(data, [required('A'), required('B')], new Map(), true)
    expect(draft.sections).toEqual([a, lunch])
    expect(detectConflicts(draft.sections)).toMatchObject([{ risk: 'LUNCH' }])
  })

  it('明显偏少的课时排在常规班次之后，保留手动指定和唯一可行的短班', () => {
    const brief = section('A', '777', 1, 1)
    for (const s of brief.slots) s.skzc = '1'
    const regular = section('A', '01', 2)
    const other = section('A', '02', 3)
    const fixed = section('B', '01', 2, 3)
    const group = [brief, regular, other]
    expect(shortSections(group).get(brief)).toBe(1)
    expect(shortSections([brief, regular]).size).toBe(0)
    const data = catalog([...group, fixed])
    const rows = [required('A')]
    expect(scheduleDraft(data, rows, new Map(), true).sections).toEqual([regular])
    expect(scheduleDraft(data, rows, new Map([['A', '777']]), true).sections).toEqual([brief])
    expect(scheduleDraft(data, rows, new Map([['B', null]]), true).sections).toContain(brief)
  })

  it('时间相同且校区不同时优先减少跨区连堂，锁定班次始终不换', () => {
    const a = section('A', '01', 1)
    const far = section('B', '01', 2)
    const near = section('B', '02', 2)
    a.slots[0].xqh = near.slots[0].xqh = '01'
    far.slots[0].xqh = '02'
    const data = catalog([a, far, near])
    const rows = [required('A'), required('B')]
    const flexible = scheduleDraft(data, rows, new Map([['A', '01']]), true)
    expect(flexible.sections).toEqual([a, near])
    const pinned = scheduleDraft(data, rows, new Map([['A', '01'], ['B', '01']]), false)
    expect(pinned.sections).toEqual([a, far])
    expect(detectConflicts(pinned.sections)[0].type).toBe('CROSS_CAMPUS_WARNING')
  })

  it('未勾选补齐时只保留固定课，包括未指定学期的体育分项，锁班先于相同时段去重', () => {
    const swim = section('PES01', '01', 1)
    const run = section('PES02', '01', 1)
    const first = section('A', '1', 2)
    const locked = section('A', '01', 2)
    const data = catalog([swim, run, first, locked, section('B', '01', 3)],
      new Map([['PES01', 'PE'], ['PES02', 'PE']]))
    const pins = new Map([['PE', pinId('PE', run)], ['A', '01']])
    const draft = scheduleDraft(data, [required('A'), required('B')], pins, false)
    expect(draft).toMatchObject({ skipped: [], invalidPins: false })
    expect(draft.sections).toHaveLength(2)
    expect(draft.sections).toEqual(expect.arrayContaining([run, locked]))
  })

  it('锁定的班次撞课、消失或时间待定时拒绝整套草稿，不换班或丢掉固定课', () => {
    const data = catalog([
      section('A', '01', 1), section('A', '02', 2), section('A', '03'),
      section('B', '01', 1), section('C', '01', 3)
    ])
    for (const lock of ['01', '03', '1']) {
      const pins = new Map([['A', lock], ['B', null]])
      expect(scheduleDraft(data, [required('C')], pins, true)).toEqual({
        sections: [], skipped: [], invalidPins: true
      })
    }
  })

  it('三个固定课只能选两个时段时，不丢弃任一课程来生成部分结果', () => {
    const codes = ['A', 'B', 'C']
    const data = catalog(codes.flatMap(code => [section(code, '01', 1), section(code, '02', 2)]))
    expect(scheduleDraft(data, [], new Map(codes.map(code => [code, null])), false)).toEqual({
      sections: [], skipped: [], invalidPins: true
    })
  })

  it('允许未锁班的固定课与已加入的必修一起换班，保证所有可排的课都纳入', () => {
    const data = catalog([
      section('A', '01', 1), section('A', '02', 2),
      section('B', '01', 2), section('B', '02', 3), section('C', '01', 1)
    ])
    const rows = [required('A'), required('B'), required('C')]
    const pins: Pins = new Map([['A', null]])
    const draft = scheduleDraft(data, rows, pins, true)
    expect(draft).toMatchObject({ invalidPins: false, skipped: [] })
    expect(draft.sections.map(s => s.kch + s.kxh).sort()).toEqual(['A02', 'B02', 'C01'])
    expect(detectConflicts(draft.sections)).toEqual([])
    expect(scheduleDraft(data, rows, pins, true)).toEqual(draft)
    expect(pins.get('A')).toBeNull()

    const locked = scheduleDraft(data, rows, new Map([['A', '01']]), true)
    expect(locked).toMatchObject({ invalidPins: false, skipped: [{ code: 'C', reason: 'conflict' }] })
    expect(locked.sections).toHaveLength(2)
    expect(locked.sections).toContainEqual(section('A', '01', 1))
  })

  it('仅补齐尚未修读和未及格的必修，保留手动固定的选修，不重复加入同一课程', () => {
    const data = catalog(['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((code, i) => section(code, '01', i + 1)))
    const rows = [
      required('A'), required('A'), required('B', { status: '已修读未及格' }),
      required('C', { status: '已修读及格' }), required('D', { status: null }),
      required('E', { kind: '选修' }), required('F', { kind: '待确认' }), required('G', { kind: '选修' })
    ]
    const draft = scheduleDraft(data, rows, new Map([['E', null]]), true)
    expect(draft.sections.map(s => s.kch).sort()).toEqual(['A', 'B', 'E'])
    expect(draft.skipped).toEqual([])
  })

  it('无固定课也能补齐，分别标明未匹配、时间待定和冲突，跳过后继续保留可排课程', () => {
    const noWeek = section('Z', '01', 5)
    noWeek.slots[0].skzc = '0'.repeat(24)
    const data = catalog([
      section('A', '01', 1, 2), section('B', '01', 1), section('C', '01', 2),
      section('D', '01'), section('D', '02', 3), section('U', '01'), noWeek
    ])
    const rows = ['A', 'M', 'U', 'B', 'Z', 'C', 'D'].map(code => required(code))
    const draft = scheduleDraft(data, rows, new Map(), true)
    expect(draft.invalidPins).toBe(false)
    expect(draft.sections.map(s => s.kch + s.kxh)).toEqual(['A01', 'D02'])
    expect(draft.skipped).toEqual([
      { code: 'M', reason: 'unmatched' }, { code: 'U', reason: 'unknown' },
      { code: 'B', reason: 'conflict' }, { code: 'Z', reason: 'unknown' }, { code: 'C', reason: 'conflict' }
    ])
    const reordered = scheduleDraft(data, ['B', 'C', 'A', 'D'].map(code => required(code)), new Map(), true)
    expect(reordered.sections.map(s => s.kch).sort()).toEqual(['B', 'C', 'D'])
    expect(reordered.skipped).toEqual([{ code: 'A', reason: 'conflict' }])
  })
})
