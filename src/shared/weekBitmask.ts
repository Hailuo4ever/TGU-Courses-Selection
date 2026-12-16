export const WEEK_COUNT = 24
const ALL_WEEKS = (1 << WEEK_COUNT) - 1

/** 入库保留超过 24 位的原始周次，第 1 周对应字符串最左端。 */
export function normalizeSkzc(skzc: string): string {
  const bits = skzc.trim()
  if (/[^01]/.test(bits)) throw new TypeError('skzc 只能包含 0 和 1')
  return bits.padEnd(WEEK_COUNT, '0')
}

/** 计算用整数的最低位对应第 1 周。只计算前 24 位，避免超长掩码移位回绕。 */
export function parseWeekMask(skzc: string): number {
  const bits = normalizeSkzc(skzc)
  let mask = 0
  for (let i = 0; i < WEEK_COUNT; i++) {
    if (bits[i] === '1') mask |= 1 << i
  }
  return mask
}

export function activeWeekMask(activeWeek: number | null): number {
  if (activeWeek === null) return ALL_WEEKS
  if (!Number.isInteger(activeWeek) || activeWeek < 1 || activeWeek > WEEK_COUNT) {
    throw new RangeError(`教学周必须是 1 到 ${WEEK_COUNT} 之间的整数`)
  }
  return 1 << (activeWeek - 1)
}

export function weeksFromMask(mask: number): number[] {
  const weeks: number[] = []
  for (let i = 0; i < WEEK_COUNT; i++) {
    if (mask & (1 << i)) weeks.push(i + 1)
  }
  return weeks
}

export function hasWeek(skzc: string, week: number): boolean {
  return (parseWeekMask(skzc) & activeWeekMask(week)) !== 0
}

export function intersectWeeks(a: string, b: string, activeWeek: number | null = null): number[] {
  return weeksFromMask(parseWeekMask(a) & parseWeekMask(b) & activeWeekMask(activeWeek))
}

/** 仅在教务未提供 zcsm 时使用，区间两端均为实际上课周。 */
export function formatWeeks(skzc: string): string {
  const bits = normalizeSkzc(skzc)
  const ranges: string[] = []
  let start = bits.indexOf('1')
  while (start !== -1) {
    const alternating = bits.startsWith('10101', start)
    const step = alternating ? 2 : 1
    let end = start
    while (bits[end + step] === '1' && (!alternating || bits[end + 1] === '0')) {
      end += step
    }
    const suffix = alternating ? ((start + 1) % 2 === 1 ? '单周' : '双周') : '周'
    ranges.push(start === end ? `第${start + 1}周` : `${start + 1}-${end + 1}${suffix}`)
    start = bits.indexOf('1', end + 1)
  }
  return ranges.join('、') || '无上课周次'
}
