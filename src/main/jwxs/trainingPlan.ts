import { load, type CheerioAPI } from 'cheerio'
import type { GuidanceTerm, TrainingCourse, TrainingGroup, TrainingPlan } from '../../shared/types'

function invalid(): never {
  // 丢弃原文及 JSON.parse 的错误片段，教务响应可能包含学生身份、成绩和考试日期。
  throw new Error('TRAINING_PLAN_INVALID')
}

function page(html: string): CheerioAPI {
  const $ = load(html)
  if ($('title').text().includes('登录') || $('form[action*="/login"] input[type=password]').length) {
    throw new Error('AUTH_EXPIRED')
  }
  if (/^\s*\{/.test(html) && /"status"\s*:\s*"?203\b/.test(html)) throw new Error('URP_203')
  return $
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
  return value as Record<string, unknown>
}

function required(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) invalid()
  return value.trim()
}

function nonNegative(value: unknown): number {
  if (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim())) value = Number(value)
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) invalid()
  return value
}

function optionalNumber(value: unknown): number | null {
  return value == null || value === '' ? null : nonNegative(value)
}

function parseGroup(node: Record<string, unknown>, label: string): TrainingGroup {
  // 课组名本身可以包含括号，例如“经济与社会(1)”。
  const match = /^(.+)[(（]最低修读学分\s*[:：]\s*(.+)[)）]$/.exec(label)
  if (!match) invalid()
  const [minimum, ...rest] = match[2].split(/[,，]/)
  const stats = new Map(rest.map(item => {
    const [key, value] = item.split(/[:：]/)
    return [key.trim(), value?.trim()]
  }))
  const parent = required(node.pId)
  return {
    id: required(node.id), parentId: parent === '-1' ? null : parent,
    name: required(match[1]), minimumCredits: nonNegative(minimum),
    passedCredits: optionalNumber(stats.get('通过学分')),
    studiedCount: optionalNumber(stats.get('已修课程门数')),
    passedCount: optionalNumber(stats.get('已及格课程门数')),
    failedCount: optionalNumber(stats.get('未及格课程门数')),
    unstudiedRequiredCount: optionalNumber(stats.get('必修课未修读')),
    completed: node.sfwc === '是' ? true : node.sfwc === '否' ? false : null
  }
}

function courseStatus(score: string, icon: string[]): TrainingCourse['status'] {
  // 先检查成绩栏。课组完成、课程图标、学分和考试日期都不能证明已修读。
  if (!score || /^(?:[-—–]+|暂无成绩|未录入|未出分|null)$/i.test(score)) return '尚未修读'
  if (/^\d+(?:\.\d+)?$/.test(score)) return Number(score) >= 60 ? '已修读及格' : '已修读未及格'
  if (/^(?:优|优秀|良|良好|中|中等|及格|合格|通过)$/.test(score)) return '已修读及格'
  if (/^(?:不及格|不合格|未通过|不通过)$/.test(score)) return '已修读未及格'

  // 存在其他计分制的成绩时，仅用教务的及格标记补充判定。
  if (icon.includes('fa-smile-o')) return '已修读及格'
  if (icon.includes('fa-frown-o')) return '已修读未及格'
  return null
}

function parseCourse(node: Record<string, unknown>, label: string, icon: string[]): TrainingCourse {
  // 形如 [课程号]课程名[学分,学期](属性,成绩(日期))，未修课通常没有括号后缀。
  const match = /^\[([^\]]+)\](.+)\[([\d.]+)学分(?:[,，]([^\]]+))?\](.*)$/.exec(label)
  if (!match) invalid()
  const [, code, name, credits, term, suffix] = match
  const kch = required(code)
  if (node.flagId && node.flagId !== kch) invalid()
  const details = /^[(（]\s*([\p{Script=Han}]*)\s*(?:[,，]([^,，()（）]*)|[)）])/u.exec(suffix.trim())
  return {
    groupId: required(node.pId), kch, kcm: required(name), xf: nonNegative(credits),
    termName: term?.trim() || null, attribute: details?.[1] || null,
    status: courseStatus(details?.[2]?.trim() ?? '', icon)
  }
}

function termMinimums($: CheerioAPI): TrainingPlan['termMinimums'] {
  const result: TrainingPlan['termMinimums'] = []
  for (const table of $('table').toArray()) {
    const headers = $(table).find('th').toArray().map(el => $(el).text().trim())
    const term = headers.indexOf('学期学年')
    const minimum = headers.indexOf('学期要求最低学分')
    if (term < 0 || minimum < 0) continue
    for (const row of $(table).find('tbody tr').toArray()) {
      const cells = $(row).children('td')
      const credits = cells.eq(minimum).text().trim()
      if (credits) result.push({ termName: required(cells.eq(term).text()), minimumCredits: nonNegative(credits) })
    }
  }
  return result
}

export function parseTrainingPlan(html: string): TrainingPlan {
  const $ = page(html)
  if (!$('#treeDemo').length) invalid()
  // zTree 的初始化数据是 JSON。只取数组字面量，不运行页面脚本。
  const raw = $('script:not([src])').toArray()
    .map(el => /\bvar\s+zNodes\s*=\s*(\[[\s\S]*?\])\s*;/.exec($(el).text())?.[1])
    .find(Boolean)
  if (!raw) invalid()
  let nodes: unknown
  try {
    nodes = JSON.parse(raw)
  } catch {
    invalid()
  }
  if (!Array.isArray(nodes)) invalid()

  const groups: TrainingGroup[] = []
  const courses: TrainingCourse[] = []
  const parents = new Map<string, string | null>()
  for (const item of nodes) {
    const node = record(item)
    const fragment = load(required(node.name), null, false)
    const label = fragment.text().trim()
    if (node.flagType === 'kch') {
      courses.push(parseCourse(node, label, fragment('i').attr('class')?.split(/\s+/) ?? []))
    } else {
      const group = parseGroup(node, label)
      if (parents.has(group.id)) invalid()
      parents.set(group.id, group.parentId)
      groups.push(group)
    }
  }
  if (!groups.length || !courses.length || courses.some(c => !parents.has(c.groupId))) invalid()
  for (const group of groups) {
    const seen = new Set<string>()
    let id: string | null = group.id
    while (id !== null) {
      if (seen.has(id) || !parents.has(id)) invalid()
      seen.add(id)
      id = parents.get(id)!
    }
  }

  function summary(title: string) {
    const label = $('.infobox-content').filter((_, el) => $(el).text().trim() === title).first()
    return optionalNumber(label.siblings('.infobox-data-number').text().trim())
  }
  return {
    name: required($('h4.widget-title').first().text()),
    reportedCourseCount: summary('总门数'), reportedCredits: summary('总学分'),
    groups, courses, termMinimums: termMinimums($), guidance: null
  }
}

export function parseGuidancePage(html: string) {
  const $ = page(html)
  const scripts = $('script:not([src])').toArray().map(el => $(el).text()).join('\n')
  const fajhh = /\binstructionPlanQuery\(\s*["'](\d+)["']\s*\)/.exec(scripts)?.[1]
  const token = /url\s*:\s*["']\/student\/integratedQuery\/instructionPlanQuery\/([\w-]+)\/detail\/callback["']/.exec(scripts)?.[1]
  if (!fajhh || !token) invalid()
  return { fajhh, token }
}

export function parseGuidance(json: unknown, fajhh: string, name: string): NonNullable<TrainingPlan['guidance']> {
  const data = record(json)
  if (data.planNum !== fajhh || data.showMode !== 'all' || required(data.famc) !== name || !Array.isArray(data.list)) {
    invalid()
  }
  const terms = data.list.map((item): GuidanceTerm => {
    const row = record(item)
    if (!Array.isArray(row.cjList)) invalid()
    return {
      zxjxjhh: required(row.zxjxjhh), zxjxjhm: required(row.zxjxjhm),
      studyCredits: optionalNumber(row.xdxf), studyCount: optionalNumber(row.xdmc),
      // 计划外课程 jhwcjList、学生标识及成绩字段均不返回。
      courses: row.cjList.map((value) => {
        const course = record(value)
        return {
          kch: required(record(course.id).courseNumber), kcm: required(course.courseName),
          xf: nonNegative(course.credit), attribute: course.courseAttributeName ? required(course.courseAttributeName) : null
        }
      })
    }
  })
  return { requiredCredits: optionalNumber(data.xqzxf), terms }
}
