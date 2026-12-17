import { describe, expect, it } from 'vitest'
import { calendarTerm, cohortFromName, gradeLabel, parseAcademicTerm } from '../src/shared/academicTerm'

describe('教务学期归一化', () => {
  it.each([
    ['2026-2027学年秋', '秋'],
    [' 2026 - 2027 学年 秋 (两学期) ', '秋'],
    ['2026—2027学年春（两学期制）', '春'],
    ['2026-2027-1-1', '秋'],
    ['2026-2027-2-1', '春'],
    ['2026-2027学年上学期', '秋'],
    ['2026-2027学年下', '春'],
    ['2026-2027学年第一学期', '秋'],
    ['2026-2027学年第二学期', '春'],
    ['２０２６－２０２７学年度第１学期', '秋'],
    ['2026-2027春季学期', '春']
  ])('将 %s 解析为同一学年的%s季学期', (raw, season) => {
    expect(parseAcademicTerm(raw)).toEqual({ key: `2026-2027学年${season}`, startYear: 2026, season })
  })

  it.each([
    '', '春', '2026学年秋', '2026-2026学年秋', '2027-2026学年春', '2026-2028-1-1',
    '2026-2027-3-1', '2026-2027-1-2', '2026-2027学年', '2026-2027学年夏',
    '2026-2027学年冬季学期', '2026-2027学年第三学期', '2026-2027学年秋春',
    '2026-2027学年秋(短学期)', '2026-2027学年春、2027-2028学年秋'
  ])('不猜测不完整或有歧义的学期 %s', raw => {
    expect(parseAcademicTerm(raw)).toBeNull()
  })
})

describe('入学年级与学期', () => {
  it('仅根据名称中明确且唯一的年级判断入学年份', () => {
    expect(cohortFromName('2025级计算机科学与技术专业（2026版）')).toBe(2025)
    expect(cohortFromName('示例专业（２０２５ 级）')).toBe(2025)
    for (const name of ['2025版', '2025届', '2025-2026学年秋', '12025级', '2024级、2025级', '2024-2025级']) {
      expect(cohortFromName(name)).toBeNull()
    }
  })

  it('以秋季为每个学年的起点，允许五年制专业', () => {
    expect(gradeLabel('2025-2026学年秋', 2025)).toBe('大一上学期')
    expect(gradeLabel('2025-2026学年春(两学期)', 2025)).toBe('大一下学期')
    expect(gradeLabel('2026-2027学年秋', 2025)).toBe('大二上学期')
    expect(gradeLabel('2026-2027-2-1', 2025)).toBe('大二下学期')
    expect(gradeLabel('2029-2030学年春', 2025)).toBe('大五下学期')
  })

  it('跳过入学前、年级未知或学期无法辨认的情况', () => {
    expect(gradeLabel('2024-2025学年春', 2025)).toBeNull()
    expect(gradeLabel('2026-2027学年秋', null)).toBeNull()
    expect(gradeLabel('2026-2027学年秋', NaN)).toBeNull()
    expect(gradeLabel('2026-2027学年夏', 2025)).toBeNull()
  })
})

describe('本地日历默认学期', () => {
  it.each([
    [new Date(2026, 7, 31, 23, 59), '2025-2026学年春'],
    [new Date(2026, 8, 1), '2026-2027学年秋'],
    [new Date(2026, 11, 31), '2026-2027学年秋'],
    [new Date(2027, 0, 31, 23, 59), '2026-2027学年秋'],
    [new Date(2027, 1, 1), '2026-2027学年春'],
    [new Date(2027, 7, 31), '2026-2027学年春']
  ] as const)('按本地月份将 %s 对应到 %s', (date, term) => {
    expect(calendarTerm(date)).toBe(term)
  })

  it('拒绝无效日期', () => {
    expect(() => calendarTerm(new Date(NaN))).toThrow(RangeError)
  })
})
