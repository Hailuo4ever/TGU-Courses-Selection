interface AcademicTerm {
  key: string
  startYear: number
  season: '秋' | '春'
}

function termKey(startYear: number, season: AcademicTerm['season']): string {
  return `${startYear}-${startYear + 1}学年${season}`
}

/** 课组树、最低学分表和指导计划使用不同的学期名称或编号。 */
export function parseAcademicTerm(raw: string): AcademicTerm | null {
  const text = raw.normalize('NFKC').replace(/\s+/g, '').replace(/[—–]/g, '-')
    .replace(/\([两二2]学期制?\)$/, '')
  const years = /^([1-9]\d{3})-(\d{4})(.*)$/.exec(text)
  if (!years || Number(years[2]) !== Number(years[1]) + 1) return null

  const startYear = Number(years[1])
  const suffix = years[3]
  let season: AcademicTerm['season']
  if (suffix === '-1-1' || /^(?:学年度?)?(?:秋季?(?:学期)?|上(?:学期)?|第[一1]学期)$/.test(suffix)) {
    season = '秋'
  } else if (suffix === '-2-1' || /^(?:学年度?)?(?:春季?(?:学期)?|下(?:学期)?|第[二2]学期)$/.test(suffix)) {
    season = '春'
  } else {
    return null
  }
  return { key: termKey(startYear, season), startYear, season }
}

/** 仅采用方案名称明确标出的唯一入学年级，避免把版本年份或毕业届次当作年级。 */
export function cohortFromName(name: string): number | null {
  const text = name.normalize('NFKC').replace(/\s+/g, '')
  if (/\d{4}[-–—~至]\d{4}级/.test(text)) return null
  const years = new Set(Array.from(text.matchAll(/(?<!\d)([1-9]\d{3})级(?!别)/g), m => Number(m[1])))
  return years.size === 1 ? [...years][0] : null
}

export function gradeLabel(termName: string, cohort: number | null): string | null {
  const term = parseAcademicTerm(termName)
  if (!term || cohort === null || !Number.isInteger(cohort)) return null
  const numeral = '一二三四五六七八九十'[term.startYear - cohort]
  if (!numeral) return null
  return `大${numeral}${term.season === '秋' ? '上' : '下'}学期`
}

/** 按本地日期提供默认选项，实际修读学期以用户选择为准。 */
export function calendarTerm(date: Date): string {
  const month = date.getMonth() + 1
  if (Number.isNaN(month)) throw new RangeError('日期无效')
  const startYear = month >= 9 ? date.getFullYear() : date.getFullYear() - 1
  return termKey(startYear, month === 1 || month >= 9 ? '秋' : '春')
}
