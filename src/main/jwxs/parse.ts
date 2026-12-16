import { load, type CheerioAPI } from 'cheerio'
import type { BellPeriod, DictionaryEntry, RawCourseRecord, SessionStatus } from '../../shared/types'

function isCoursePage($: CheerioAPI): boolean {
  return $('form[name="ktkbform"]').length > 0 && $('select[name="zxjxjhh"]').length > 0
}

export function parseSession(html: string): SessionStatus {
  const $ = load(html)
  if (!isCoursePage($)) return { authenticated: false }
  // 仅匹配顶部欢迎语中的姓名，不带出学号、页面内容或其他身份信息。
  const greeting = /欢迎(?:您|你)?[\s，,：:]+([\p{Script=Han}·]{2,12}?)(?:同学)?(?=[\s!！,，(（]|$)/u
  for (const header of $('header, #header, .header, .navbar, .user-info, .welcome').toArray()) {
    const studentName = greeting.exec($(header).text())?.[1]
    if (studentName) return { authenticated: true, studentName }
  }
  return { authenticated: true }
}

function dictionaryBuilder() {
  const entries: DictionaryEntry[] = []
  const seen = { kkxsh: new Set<string>(), kclb: new Set<string>() }
  function add(type: DictionaryEntry['type'], code?: string | null, label?: string | null) {
    code = code?.trim()
    label = label?.trim()
    if (!code || !label || seen[type].has(code)) return
    seen[type].add(code)
    entries.push({ type, code, label, sort_order: seen[type].size })
  }
  return { entries, add }
}

export function parseIndex(html: string) {
  const $ = load(html)
  if (!isCoursePage($)) throw new Error('AUTH_EXPIRED')

  // Cheerio 的 .attr('value') 会把无 value 的 option 文本当成值，需读取原始属性。
  const options = $('select[name="zxjxjhh"] option').toArray()
    .filter(option => option.attribs.value?.trim())
  const semester = options.find(option => option.attribs.selected !== undefined) ?? options[0]
  if (!semester) throw new Error('教务课程课表中没有可用学期')

  const dictionary = dictionaryBuilder()
  for (const type of ['kkxsh', 'kclb'] as const) {
    $(`select[name="${type}"] option`).each((_, option) => {
      dictionary.add(type, option.attribs.value, $(option).text())
    })
  }
  return {
    zxjxjhh: semester.attribs.value.trim(),
    zxjxjhm: $(semester).text().trim(),
    dictionaries: dictionary.entries
  }
}

export function mergeDictionaries(
  entries: readonly DictionaryEntry[], records: readonly RawCourseRecord[]
): DictionaryEntry[] {
  const dictionary = dictionaryBuilder()
  for (const entry of entries) dictionary.add(entry.type, entry.code, entry.label)
  for (const record of records) {
    dictionary.add('kkxsh', record.KKXSH, record.KKXSM)
    dictionary.add('kclb', record.KCLBDM, record.KCLBMC)
  }
  return dictionary.entries
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function time(value: unknown): string | undefined {
  if (typeof value !== 'string') return
  const match = /^([01]?\d|2[0-3]):?([0-5]\d)(?::00)?$/.exec(value.trim())
  if (match) return match[1].padStart(2, '0') + ':' + match[2]
}

/** 只采用完整、节次唯一且依次不重叠的作息，其他情况由数据库使用默认值。 */
export function parseBellSchedule(json: unknown): BellPeriod[] | undefined {
  if (!isRecord(json) || (json.status !== 200 && json.status !== '200') || !isRecord(json.data)) return
  let rows = json.data.sectionTime
  if (typeof rows === 'string') {
    try {
      rows = JSON.parse(rows)
    } catch {
      return
    }
  }
  if (!Array.isArray(rows) || rows.length !== 10) return

  const result: BellPeriod[] = []
  for (const [index, row] of rows.entries()) {
    if (!isRecord(row)) return
    const number = row.period ?? row.section ?? row.jc ?? index + 1
    if (typeof number !== 'string' && typeof number !== 'number') return
    const period = Number(number)
    const start_time = time(row.startTime ?? row.start_time ?? row.kssj ?? row.start)
    const end_time = time(row.endTime ?? row.end_time ?? row.jssj ?? row.end)
    if (!start_time || !end_time || start_time >= end_time) return
    result.push({
      period, start_time, end_time,
      day_part: period <= 4 ? 'morning' : period <= 8 ? 'afternoon' : 'evening'
    })
  }
  result.sort((a, b) => a.period - b.period)
  for (const [i, row] of result.entries()) {
    if (row.period !== i + 1 || (i > 0 && row.start_time < result[i - 1].end_time)) return
  }
  return result
}
