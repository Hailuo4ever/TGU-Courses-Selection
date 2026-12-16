import { describe, expect, it } from 'vitest'
import { compactSegments, layoutTimetable, matchesReport } from '../src/renderer/src/timetable'
import { detectConflicts } from '../src/shared/conflictEngine'
import type { CourseSection, CourseSlot } from '../src/shared/types'
import { sampleCourse } from './fixtures'

const odd = '10'.repeat(12)
const even = '01'.repeat(12)
const full = '1'.repeat(24)

function slot(start: number, end: number, skzc = full, skxq = 1): CourseSlot {
  return { ...sampleCourse().slots[0], skxq, skjc: start, cxjc: end - start + 1, skzc, zcsm: '' }
}

function section(kch: string, ...slots: CourseSlot[]): CourseSection {
  return { ...sampleCourse(), kch, slots, has_schedule: !!slots.length }
}

describe('教学班分段合并', () => {
  it('11610123-04 的四条排课合并成两块，保留换教室和单周上机的两段信息', () => {
    const language = sampleCourse()
    const { blocks, lanesByDay } = layoutTimetable([language], null)
    expect(lanesByDay).toEqual([1, 1, 1, 1, 1, 1, 1])
    expect(blocks).toMatchObject([
      { day: 1, start: 3, end: 4, lane: 0, laneCount: 1, conflicts: [], ghost: false },
      { day: 3, start: 5, end: 6, lane: 0, laneCount: 1, conflicts: [], ghost: false }
    ])
    expect(compactSegments(blocks[0].slots)).toEqual([
      { weeks: '4-14周', room: 'B405' }, { weeks: '15-19周', room: 'C119' }
    ])
    expect(compactSegments(blocks[1].slots)).toEqual([
      { weeks: '5-14单周', room: 'B407' }, { weeks: '15-20单周', room: 'C119' }
    ])
    expect(blocks[0].course).toBe(language)
    expect(blocks[0].id).not.toBe(blocks[1].id)
  })

  it('按上课周次排摘要，去重多教师文案，缺失周次或地点时回退且不更改原数据', () => {
    const early = { ...slot(1, 2, '010101'), jasm: '', jxlm: '教学B' }
    const late = { ...slot(1, 2, '00000011'), jasm: '', jxlm: '', xqm: '', xqh: '' }
    const slots = [late, early, { ...early, jsm: '其他教师' }]
    expect(compactSegments(slots)).toEqual([
      { weeks: '2-6双周', room: '教学B' }, { weeks: '7-8周', room: '地点待定' }
    ])
    expect(slots[0]).toBe(late)
    expect(layoutTimetable([section('A', ...slots)], null).blocks[0].slots).toEqual(slots)
  })

  it('完整三元组判重，课序号保留前导零，不跨学期合并或标红', () => {
    const a = section('A', slot(2, 3))
    const b = { ...a, kxh: '4' }
    const c = { ...a, zxjxjhh: 'another' }
    const { blocks } = layoutTimetable([a, { ...a }, b, c], null)
    expect(new Set(blocks.map(block => block.id)).size).toBe(3)
    expect(blocks).toHaveLength(3)
    expect(blocks.find(block => block.course === b)?.conflicts).toHaveLength(1)
    expect(blocks.find(block => block.course === c)?.conflicts).toEqual([])
  })

  it('同班同日不同起止节次不混合，硬冲突精确归属到实际重叠周次所在块', () => {
    const a = section('A', slot(1, 4, odd), slot(2, 4, even), slot(2, 5, '00001'))
    const b = section('B', slot(3, 3, '11111'))
    const { blocks } = layoutTimetable([a, b], null)
    expect(blocks).toMatchObject([
      { start: 1, end: 4, conflicts: [{ weeks: [1, 3, 5] }] },
      { start: 2, end: 5, conflicts: [{ weeks: [5] }] },
      { start: 2, end: 4, conflicts: [{ weeks: [2, 4] }] },
      { start: 3, end: 3, conflicts: [{ weeks: [1, 2, 3, 4, 5] }] }
    ])
  })
})

describe('全学期同格轨道', () => {
  it.each([[odd, even], ['1111', '00001111']])('周次互斥也并排，双方都不标红 %s / %s', (a, b) => {
    const first = section('A', slot(3, 4, a))
    const second = { ...section('A', slot(3, 4, b)), kxh: '666' }
    const { blocks } = layoutTimetable([first, second], null)
    expect(blocks).toMatchObject([
      { lane: 0, laneCount: 2, conflicts: [] },
      { lane: 1, laneCount: 2, conflicts: [] }
    ])
  })

  it('部分重叠、边界相交及链式重叠共享组宽，可复用轨道，离开重叠组恢复全宽', () => {
    const courses = [
      section('A', slot(3, 6)), section('B', slot(5, 6)), section('C', slot(6, 7)),
      section('D', slot(7, 8)), section('E', slot(9, 10)), section('F', slot(9, 10, full, 7))
    ]
    const { blocks, lanesByDay } = layoutTimetable(courses, null)
    expect(lanesByDay).toEqual([3, 1, 1, 1, 1, 1, 1])
    expect(blocks.map(b => [b.lane, b.laneCount])).toEqual([[0, 3], [1, 3], [2, 3], [0, 3], [0, 1], [0, 1]])
    expect(blocks[0].conflicts).toMatchObject([
      { startPeriod: 5, endPeriod: 6 }, { startPeriod: 6, endPeriod: 6 }
    ])
    expect(blocks[3].conflicts).toMatchObject([{ startPeriod: 7, endPeriod: 7 }])
    expect(blocks[4].conflicts).toEqual([])
  })

  it('穷举一天的 55 种起止组合，每节所有占用轨道互异，列数等于峰值且与加入顺序无关', () => {
    const courses: CourseSection[] = []
    for (let start = 1; start <= 10; start++) {
      for (let end = start; end <= 10; end++) courses.push(section(start + '-' + end, slot(start, end, '0')))
    }
    const { blocks, lanesByDay } = layoutTimetable(courses, null)
    const reversed = layoutTimetable(courses.toReversed(), null)
    expect(blocks).toEqual(reversed.blocks)
    expect(blocks).toHaveLength(55)
    const occupancy = Array.from({ length: 10 }, (_, i) => {
      const active = blocks.filter(b => b.start <= i + 1 && i + 1 <= b.end)
      expect(new Set(active.map(b => b.lane)).size).toBe(active.length)
      return active.length
    })
    expect(lanesByDay[0]).toBe(Math.max(...occupancy))
    expect(blocks.every(b => b.laneCount === lanesByDay[0] && b.lane < b.laneCount)).toBe(true)
  })
})

describe('拖拽落点预览', () => {
  it('所有落点同步出现，仅红标硬冲突预览块，取消还原，落入后双方标红且轨道稳定', () => {
    const language = sampleCourse()
    const planned = [section('A', slot(4, 5, '00001'), slot(5, 6, even, 3))]
    const before = layoutTimetable(planned, null)
    const preview = layoutTimetable(planned, language)
    expect(preview.shelfPreview).toBe(false)
    expect(preview.lanesByDay).toEqual([2, 1, 2, 1, 1, 1, 1])
    expect(preview.blocks.filter(b => b.ghost)).toMatchObject([
      { day: 1, conflicts: [{
        courses: [{ kch: language.kch }, { kch: 'A' }], startPeriod: 4, endPeriod: 4, weeks: [5]
      }] },
      { day: 3, conflicts: [] }
    ])
    expect(preview.blocks.filter(b => !b.ghost).every(b => !b.conflicts.length)).toBe(true)
    expect(layoutTimetable(planned, null)).toEqual(before)
    const dropped = layoutTimetable([...planned, language], null)
    expect(dropped.blocks.map(b => [b.id, b.lane])).toEqual(preview.blocks.map(b => [b.id, b.lane]))
    expect(dropped.blocks.some(b => b.ghost)).toBe(false)
    expect(dropped.blocks.map(b => b.conflicts.length)).toEqual([1, 1, 0, 0])
  })

  it('保留既有冲突，不把其它课程冲突、重复课程号、跨校区相邻节次算成红色预览', () => {
    const selected = [section('A', slot(3, 4)), section('B', slot(3, 4))]
    const candidate = { ...section('A', { ...slot(5, 6), xqh: '03' }), kxh: '01' }
    const { blocks } = layoutTimetable(selected, candidate)
    expect(blocks.map(b => b.conflicts.length)).toEqual([1, 1, 0])
    expect(blocks[2].ghost).toBe(true)
  })

  it('无排课仅激活收纳区，拖出清理，不重复预览已选的固定或无排课班次', () => {
    const online = section('online')
    const fixed = sampleCourse()
    expect(layoutTimetable([], online)).toMatchObject({ blocks: [], shelfPreview: true })
    expect(layoutTimetable([], null)).toMatchObject({ blocks: [], shelfPreview: false })
    expect(layoutTimetable([online], { ...online })).toMatchObject({ blocks: [], shelfPreview: false })
    expect(layoutTimetable([fixed], { ...fixed })).toEqual(layoutTimetable([fixed], null))
  })
})

describe('单周网格与落点', () => {
  const flexible = sampleCourse()
  const lab = section('lab', slot(5, 6, even, 3))
  it.each([
    [5, ['B405', 'B407']], [6, ['B405', 'B405']], [15, ['C119', 'C119']], [24, ['B405']]
  ] as const)('第 %i 周过滤房间、重新分栏，单双周同格独占列宽', (week, rooms) => {
    const { blocks, lanesByDay } = layoutTimetable([flexible, lab], null, week)
    expect(blocks.flatMap(b => b.slots.map(s => s.jasm))).toEqual(rooms)
    expect(lanesByDay).toEqual([1, 1, 1, 1, 1, 1, 1])
    expect(blocks.every(b => b.laneCount === 1 && b.lane === 0 && !b.conflicts.length)).toBe(true)
    expect(blocks.find(b => b.day === 3)?.course).toBe(week % 2 ? flexible : lab)
    expect(flexible.slots).toHaveLength(4)
  })

  it('过滤无关落点，预览与落地都只报告当周的真实交集', () => {
    const rival = section('rival', slot(6, 7, odd, 3))
    const preview = layoutTimetable([lab, rival], flexible, 5)
    expect(preview.blocks.filter(b => b.ghost)).toMatchObject([
      { day: 1, conflicts: [] }, { day: 3, laneCount: 2, conflicts: [{ weeks: [5], startPeriod: 6 }] }
    ])
    expect(preview.blocks.find(b => !b.ghost)?.conflicts).toEqual([])
    const dropped = layoutTimetable([lab, rival, flexible], null, 5)
    expect(dropped.blocks.filter(b => b.day === 3).map(b => b.conflicts[0].weeks)).toEqual([[5], [5]])
    expect(layoutTimetable([lab, rival], flexible, 6).blocks).toMatchObject([
      { day: 1, ghost: true, conflicts: [] }, { day: 3, ghost: false, conflicts: [] }
    ])
  })

  it('当周无课与没有固定排课使用不同的拖拽提示', () => {
    expect(layoutTimetable([], flexible, 1)).toMatchObject({ offWeek: true, shelfPreview: false, blocks: [] })
    expect(layoutTimetable([], section('online'), 1)).toMatchObject({ offWeek: false, shelfPreview: true })
    expect(layoutTimetable([], flexible, null).offWeek).toBe(false)
    expect(layoutTimetable([], null, 24).offWeek).toBe(false)
  })
})

describe('诊断定位', () => {
  it('同节次三班中只高亮当前报告的两个班，不波及不同星期的落点', () => {
    const classes = [
      section('A', slot(3, 6), slot(5, 6, full, 2)), section('B', slot(5, 6)), section('C', slot(5, 6))
    ]
    const { blocks } = layoutTimetable(classes, null)
    const [issue] = detectConflicts(classes)
    expect(blocks.filter(b => matchesReport(b, issue)).map(b => [b.course.kch, b.day])).toEqual([
      ['A', 1], ['B', 1]
    ])
    expect(blocks.some(b => matchesReport(b, null))).toBe(false)
  })

  it('同日多个跨区时间段由校区方向、课间和相交周次共同定位', () => {
    const north = (start: number, end: number, skzc: string) => ({ ...slot(start, end, skzc), xqh: '03' })
    const classes = [
      section('X', north(3, 4, odd), north(4, 4, even), north(7, 8, odd)),
      section('Y', slot(5, 6, odd), slot(9, 10, odd))
    ]
    const issue = detectConflicts(classes).find(r => r.type === 'CROSS_CAMPUS_WARNING' && r.risk === 'LUNCH')!
    const { blocks } = layoutTimetable(classes, null)
    expect(blocks.filter(b => matchesReport(b, issue)).map(b => b.start)).toEqual([3, 5])
  })

  it('同号警告定位两个班的全部色块，其他课程和拖动预览保持原样', () => {
    const a = sampleCourse()
    const b = { ...a, kxh: '666', slots: [slot(5, 6)] }
    const [issue] = detectConflicts([a, b])
    const { blocks } = layoutTimetable([a, b, section('X', slot(8, 8))], section('Y', slot(9, 10)))
    expect(blocks.filter(block => matchesReport(block, issue)).map(block => block.course.kxh))
      .toEqual(['04', '666', '04'])
  })
})
