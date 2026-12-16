import { describe, expect, it } from 'vitest'
import {
  activeWeekMask,
  formatWeeks,
  hasWeek,
  intersectWeeks,
  normalizeSkzc,
  parseWeekMask,
  weeksFromMask
} from '../src/shared/weekBitmask'

describe('教学周掩码', () => {
  it('第 1 周是字符串最左位和整数最低位，24 个位置逐位往返', () => {
    expect(activeWeekMask(null)).toBe(0xffffff)
    for (let week = 1; week <= 24; week++) {
      const skzc = '1'.padStart(week, '0').padEnd(24, '0')
      expect(parseWeekMask(skzc)).toBe(2 ** (week - 1))
      expect(weeksFromMask(parseWeekMask(skzc))).toEqual([week])
      expect(hasWeek(skzc, week)).toBe(true)
      expect(hasWeek(skzc, week === 24 ? 1 : week + 1)).toBe(false)
    }
  })

  it('短串在右侧补零，空串视为无课，非法位不会被静默删除', () => {
    expect(normalizeSkzc(' 101 ')).toBe('101' + '0'.repeat(21))
    expect(weeksFromMask(parseWeekMask('101'))).toEqual([1, 3])
    expect(parseWeekMask('')).toBe(0)
    expect(() => parseWeekMask('10X1')).toThrow(TypeError)
  })

  it('保留超长原串，计算范围限于前 24 周，超 32 位也不会移位回绕', () => {
    const bits = '0'.repeat(23) + '11' + '0'.repeat(7) + '1'
    expect(normalizeSkzc(bits)).toBe(bits)
    expect(weeksFromMask(parseWeekMask(bits))).toEqual([24])
    expect(hasWeek(bits, 1)).toBe(false)
    expect(formatWeeks(bits)).toBe('24-25周、第33周')
  })

  it.each([0, 25, -1, 1.5, NaN, Infinity])('拒绝超界或非整数教学周 %s', week => {
    expect(() => hasWeek('1', week)).toThrow(RangeError)
    expect(() => intersectWeeks('1', '0', week)).toThrow(RangeError)
  })

  it('交集按周升序，支持指定周，单双周与前后学期交集均为空', () => {
    const odd = '10'.repeat(12)
    const even = '01'.repeat(12)
    const first = '1'.repeat(12)
    const last = '0'.repeat(12) + first
    expect(intersectWeeks(odd, even)).toEqual([])
    expect(intersectWeeks(first, last)).toEqual([])
    expect(intersectWeeks(odd, '000111111111110000000000')).toEqual([5, 7, 9, 11, 13])
    expect(intersectWeeks(last, even, 24)).toEqual([24])
    expect(intersectWeeks(last, even, 23)).toEqual([])
  })
})

describe('周次文案', () => {
  it.each([
    ['0'.repeat(24), '无上课周次'],
    ['010000000000000000000000', '第2周'],
    ['000111111111110000000000', '4-14周'],
    ['000010101010100000000000', '5-13单周'],
    ['010101010101010100000000', '2-16双周'],
    ['111001010100001', '1-3周、6-10双周、第15周'],
    ['1010111', '1-5单周、6-7周']
  ])('%s 生成 %s', (bits, expected) => {
    expect(formatWeeks(bits)).toBe(expected)
  })
})
