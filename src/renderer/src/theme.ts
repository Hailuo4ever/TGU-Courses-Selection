import type { StudyContext } from '../../shared/scheduleReview'
import type { CourseSection } from '../../shared/types'

export const defaultColor = '#11764F'
// DOM、打印画布使用同一套系统字库和冲突标记。缺少鸿蒙字体时可离线回退。
export const uiFont = '"HarmonyOS Sans", "HarmonyOS Sans SC", "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", system-ui, sans-serif'
export const conflictPalette = { ink: '#b51231', fill: '#fff0f2', accent: '#d32b48' }
export type CourseTone = 'required' | 'limited' | 'elective' | 'general' | 'unknown'

export const courseToneLabels: Record<CourseTone, string> = {
  required: '必修', limited: '限选', elective: '选修', general: '通识选修', unknown: '待确认'
}

export function courseTone(course: CourseSection, study?: StudyContext | null): CourseTone {
  let attribute: string | null = null
  if (study?.catalog.status === 'ready' && study.semester?.zxjxjhh === course.zxjxjhh) {
    const code = study.catalog.aliases.get(course.kch) ?? course.kch
    const row = study.outline.courses.find(c => c.kch === code) ?? study.extra.find(c => c.kch === code)
    if (row && !row.conflict && row.xf === course.xf) attribute = row.attribute
  }

  // 类别与培养方案性质可能重叠。公共必修仍属必修，通识选修只细分普通选修。
  const category = course.kclbmc.replace(/^\d+\s*/, '')
  if (attribute === '必修' || course.kclbdm === '8' || category === '公共必修课' || category === '公共必修') {
    return 'required'
  }
  if (attribute === '限选' || attribute === '选必修' || attribute === '选必修课') return 'limited'
  if (course.kclbdm === '9' || category === '通识选修课' || category === '通识选修') return 'general'
  if (attribute === '选修' || attribute === '任选') return 'elective'
  return 'unknown'
}

export interface Theme {
  seed: string
  brand: string
  brandDeep: string
  ink: string
  body: string
  muted: string
  edge: string
  soft: string
  mint: string
  mintHover: string
  tint: string
  courses: Record<CourseTone, { ink: string, fill: string, accent: string }>
  css: Record<string, string>
}

// 在线性 RGB 空间调整极端明暗，保留原始选择值供取色器显示。
// 限制亮度上界，确保按钮白字与浅色背景上的主题文字均有足够对比度。
function colorScale(seed: string) {
  const channels = [1, 3, 5].map(start => {
    const c = parseInt(seed.slice(start, start + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  const luminance = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
  const base = channels.map(c => {
    if (luminance > 0.14) c *= 0.14 / luminance
    if (luminance < 0.035) c += (1 - c) * (0.035 - luminance) / (1 - luminance)
    return 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)
  })
  return (weight: number, gray = 255) => {
    const hex = base.map(c => Math.round(c * weight + gray * (1 - weight)).toString(16).padStart(2, '0'))
    return '#' + hex.join('').toUpperCase()
  }
}

export function createTheme(hex: string): Theme {
  const seed = /^#[0-9a-f]{6}$/i.test(hex.trim()) ? hex.trim().toUpperCase() : defaultColor
  const shade = colorScale(seed)
  const theme = {
    seed, brand: shade(1), brandDeep: shade(0.78, 0),
    ink: shade(0.25, 29), body: shade(0.21, 67), muted: shade(0.15, 95),
    edge: shade(0.066, 240), soft: shade(0.02, 254), tint: shade(0.043),
    mint: shade(0.083), mintHover: shade(0.129)
  }
  const courses = {
    required: { ink: shade(0.44, 0), fill: shade(0.45), accent: shade(1) },
    limited: { ink: shade(0.48, 0), fill: shade(0.28), accent: shade(0.8) },
    elective: { ink: shade(0.56, 0), fill: shade(0.13), accent: shade(0.6) },
    general: { ink: shade(0.6, 0), fill: shade(0.065), accent: shade(0.4) },
    unknown: { ink: '#48515B', fill: '#EFF1F4', accent: '#939EAA' }
  }
  const css: Record<string, string> = {
    '--ui-font': uiFont, '--red': conflictPalette.ink,
    '--danger-bg': conflictPalette.fill, '--conflict-edge': conflictPalette.accent,
    '--brand': theme.brand, '--brand-deep': theme.brandDeep,
    '--ink': theme.ink, '--body': theme.body, '--muted': theme.muted,
    '--edge': theme.edge, '--control-edge': shade(0.095, 233), '--scrollbar': shade(0.125, 213),
    '--soft': theme.soft, '--tint': theme.tint, '--mint': theme.mint,
    '--mint-hover': theme.mintHover, '--mint-border': shade(0.255)
  }
  for (const [tone, palette] of Object.entries(courses)) {
    for (const [key, value] of Object.entries(palette)) css[`--${tone}-${key}`] = value
  }
  return { ...theme, courses, css }
}
