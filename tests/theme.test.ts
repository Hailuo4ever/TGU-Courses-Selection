import { describe, expect, it } from 'vitest'
import { courseTone, createTheme, defaultColor } from '../src/renderer/src/theme'
import { studyContext } from '../src/shared/scheduleReview'
import type { Semester, TrainingCourse } from '../src/shared/types'
import { sampleCourse } from './fixtures'

function luminance(hex: string) {
  const [r, g, b] = hex.slice(1).match(/../g)!.map(pair => {
    const v = parseInt(pair, 16) / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function readable(ink: string, fill: string) {
  expect((luminance(fill) + 0.05) / (luminance(ink) + 0.05)).toBeGreaterThanOrEqual(4.5)
}

describe('主题色阶', () => {
  it('保留默认绿，规范化完整十六进制值，对无效偏好使用默认值', () => {
    const theme = createTheme(defaultColor)
    expect(theme.brand).toBe('#11764F')
    expect(theme.courses.required.fill).toBe('#94C1B0')
    expect(theme.courses.limited.fill).toBe('#BCD9CE')
    expect(createTheme(' #aa33cc ').seed).toBe('#AA33CC')
    for (const hex of ['', '#123', 'blue', '#FFFF00AA', '#abcdeZ', 'url(bad)']) {
      expect(createTheme(hex)).toEqual(theme)
    }
  })

  it.each([defaultColor, '#000000', '#FFFFFF', '#808080', '#FFFF00', '#FF0000', '#00FF00', '#0000FF'])(
    '%s 保持白字、主题文字和四档课程文字可读，界面和导出采用相同色值', seed => {
      const { brand, brandDeep, muted, mint, mintHover, courses, css } = createTheme(seed)
      readable(brand, '#FFFFFF')
      readable(brandDeep, '#FFFFFF')
      readable(brand, mint)
      readable(muted, mintHover)
      expect(luminance(brandDeep)).toBeLessThan(luminance(brand))
      const { required, limited, elective, general } = courses
      const fills = [required, limited, elective, general].map(c => luminance(c.fill))
      expect(fills.every((l, i) => i === 0 || l > fills[i - 1])).toBe(true)
      expect(css['--brand']).toBe(brand)
      expect(Object.keys(css).every(key => key.startsWith('--'))).toBe(true)
      for (const [tone, palette] of Object.entries(courses)) {
        readable(palette.ink, palette.fill)
        for (const [key, value] of Object.entries(palette)) expect(css[`--${tone}-${key}`]).toBe(value)
      }
    })
})

const section = sampleCourse()
const term = '2026-2027学年秋'
const semester: Semester = {
  zxjxjhh: section.zxjxjhh, zxjxjhm: term, is_current: true, total_courses: 1, synced_at: ''
}
function row(attribute: string | null, fields: Partial<TrainingCourse> = {}): TrainingCourse {
  return {
    kch: section.kch, kcm: section.kcm, xf: section.xf, groupId: '', termName: term, attribute, status: null, ...fields
  }
}
function study(...courses: TrainingCourse[]) {
  return studyContext({
    name: '示例', groups: [], reportedCredits: null, reportedCourseCount: null,
    courses, termMinimums: [], guidance: null
  }, term, semester, [section])
}

describe('课程分色', () => {
  it('公共必修纳入必修，通识选修单独用最浅档，必修和限选优先', () => {
    const general = { ...section, kclbdm: '9', kclbmc: '' }
    expect(courseTone({ ...section, kclbdm: '8', kclbmc: '' })).toBe('required')
    expect(courseTone({ ...section, kclbdm: '', kclbmc: '2公共必修课' })).toBe('required')
    expect(courseTone({ ...section, kclbdm: '', kclbmc: '3通识选修课' })).toBe('general')
    expect(courseTone(general)).toBe('general')
    expect(courseTone(general, study(row('任选')))).toBe('general')
    expect(courseTone(general, study(row('必修课')))).toBe('required')
    expect(courseTone(general, study(row('限制性选修')))).toBe('limited')
  })

  it('按本学期和未指定学期的性质区分限选、选修、任选，不借用其他学期或矛盾记录', () => {
    const spring = row('必修', { termName: '2026-2027学年春' })
    expect(courseTone(section, study(spring, row('限选')))).toBe('limited')
    expect(courseTone(section, study(row('选修')))).toBe('elective')
    expect(courseTone(section, study(row('任选', { termName: null })))).toBe('elective')
    expect(courseTone(section, study(spring))).toBe('unknown')
    expect(courseTone(section, study(row('必修'), row('任选')))).toBe('unknown')
    expect(courseTone(section, study(row('必修', { xf: section.xf + 1 })))).toBe('unknown')
    expect(courseTone({ ...section, zxjxjhh: '2026-2027-2-1' }, study(row('必修')))).toBe('unknown')
    expect(courseTone(section)).toBe('unknown')
  })

  it('体育子项使用已匹配的母课性质', () => {
    const football = { ...section, kch: '001003S01', kcm: '体育（三）足球' }
    const context = study(row('必修', { kch: '001003', kcm: '体育（三）' }))
    const matched = studyContext(context.plan, term, semester, [football])
    expect(courseTone(football, matched)).toBe('required')
  })
})
