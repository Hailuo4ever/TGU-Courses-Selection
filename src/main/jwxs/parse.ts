import { load, type CheerioAPI } from 'cheerio'
import type { BellPeriod, DictionaryEntry, RawCourseRecord, SemesterOption, SessionStatus } from '../../shared/types'

function isCoursePage($: CheerioAPI): boolean {
  return $('form[name="ktkbform"]').length > 0 && $('select[name="zxjxjhh"]').length > 0
}

// 缺少课表也可能是维护页。只有识别出登录页才能据此删除已保存的会话。
export function isLoginPage($: CheerioAPI): boolean {
  return $('title').text().includes('登录') || $('form[action*="/login"] input[type=password]').length > 0
}

function semesterOptions($: CheerioAPI) {
  const options = new Map<string, SemesterOption>()
  let selected: SemesterOption | undefined
  $('select[name="zxjxjhh"] option:not(:disabled)').each((_, option) => {
    // Cheerio 的 .attr('value') 会把无 value 的 option 文本当成值，需读取原始属性。
    const zxjxjhh = option.attribs.value?.trim()
    if (!zxjxjhh) return
    const semester = options.get(zxjxjhh) ?? { zxjxjhh, zxjxjhm: $(option).text().trim() || zxjxjhh }
    options.set(zxjxjhh, semester)
    if (option.attribs.selected !== undefined) selected ??= semester
  })
  return { semesters: [...options.values()], selected }
}

export function parseSession(html: string): SessionStatus {
  const $ = load(html)
  if (isLoginPage($)) return { authenticated: false, expired: true }
  if (!isCoursePage($)) return { authenticated: false, reason: '未能识别教务页面，请稍后重试' }
  const { semesters } = semesterOptions($)
  // 仅匹配顶部欢迎语中的姓名，不带出学号、页面内容或其他身份信息。
  const greeting = /欢迎(?:您|你)?[\s，,：:]+([\p{Script=Han}·]{2,12}?)(?:同学)?(?=[\s!！,，(（]|$)/u
  for (const header of $('header, #header, .header, .navbar, .user-info, .welcome').toArray()) {
    const studentName = greeting.exec($(header).text())?.[1]
    if (studentName) return { authenticated: true, studentName, semesters }
  }
  return { authenticated: true, semesters }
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

export function parseIndex(html: string, term?: string) {
  const $ = load(html)
  if (isLoginPage($)) throw new Error('AUTH_EXPIRED')
  if (!isCoursePage($)) throw new Error('教务课程课表页面无法识别')

  // 登录后教务可能更换可用学期。同步时重新核对，避免选定的学期消失后覆盖为另一个学期。
  const { semesters, selected } = semesterOptions($)
  const semester = term === undefined ? selected ?? semesters[0] : semesters.find(s => s.zxjxjhh === term)
  if (!semester) throw new Error(term === undefined ? '教务课程课表中没有可用学期' : 'SEMESTER_UNAVAILABLE')

  const dictionary = dictionaryBuilder()
  for (const type of ['kkxsh', 'kclb'] as const) {
    $(`select[name="${type}"] option`).each((_, option) => {
      dictionary.add(type, option.attribs.value, $(option).text())
    })
  }
  return { ...semester, dictionaries: dictionary.entries }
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
