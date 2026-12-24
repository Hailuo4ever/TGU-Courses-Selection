import { describe, expect, it } from 'vitest'
import { courseNameKey, courseNameStem } from '../src/shared/courseName'
import { filterCourses } from '../src/shared/filterEngine'
import { sampleCourse } from './fixtures'

describe('教务原生检索', () => {
  const a = sampleCourse()
  const b = {
    ...a,
    kch: '00130292',
    kcm: 'Web 设计',
    kxh: '01',
    kkxsh: '01',
    kclbdm: '700',
    kclbmc: '人文艺术与中华文化传承'
  }
  const courses = [b, a]

  it('未指定条件或输入空白保留所有课程及原始顺序', () => {
    expect(filterCourses(courses)).toEqual(courses)
    expect(filterCourses(courses, { kkxsh: '', kcm: ' ', kch: '', kxh: '  ', kclb: '' })).toEqual(courses)
  })

  it('院系精确匹配，课程类别兼容类别代码与名称', () => {
    expect(filterCourses(courses, { kkxsh: '16' })).toEqual([a])
    expect(filterCourses(courses, { kkxsh: '1' })).toEqual([])
    expect(filterCourses(courses, { kclb: '700' })).toEqual([b])
    expect(filterCourses(courses, { kclb: '1专业课' })).toEqual([a])
    expect(filterCourses(courses, { kclb: '专业' })).toEqual([])
  })

  it('课程名不区分大小写，课程号按保留前导零的子串查询', () => {
    expect(filterCourses(courses, { kcm: 'eB 设' })).toEqual([b])
    expect(filterCourses(courses, { kch: ' 0013 ' })).toEqual([b])
    expect(filterCourses(courses, { kch: ' 6101 ' })).toEqual([a])
  })

  it.each(['keyword', 'kcm'] as const)('%s 以课程主名作包含检索，不限版本或开课院系', field => {
    const title = '概率论与数理统计'
    const classes = [
      { ...a, kcm: title },
      { ...b, kcm: title + ' Ｃ' },
      { ...b, kcm: '应用' + title + 'B2（双语）', kch: '0003' }
    ]
    for (const query of [title, title + 'C', title + 'ｃ', title + '（C）', '概率论 与数理 统计 Ｃ２']) {
      expect(filterCourses([...classes, a], { [field]: query })).toEqual(classes)
    }
    expect(filterCourses(classes, { [field]: title + 'c2', kch: '0003' })).toEqual([classes[2]])
    expect(filterCourses([b], { [field]: 'ＷＥＢ设计' })).toEqual([b])
  })

  it('仅检索时省略中文课名的版本，英文单词、编程语言、学期序号保持可区分', () => {
    expect(courseNameKey('数学 Ｃ２')).toBe('数学c2')
    expect(courseNameStem('数学 Ｃ２')).toBe('数学')
    for (const value of ['C语言', 'C2', '编程Python', '学术英语Ⅰ', '高数Ⅱ', '英语2', '大学体育（二）', '英语（Ⅰ）']) {
      expect(courseNameStem(value)).toBe(courseNameKey(value))
    }
    expect(filterCourses([{ ...a, kcm: '大学英语' }], { keyword: '大学英语Ⅰ' })).toEqual([])
  })

  it('课序号支持两位、三位与部分输入', () => {
    const c = { ...a, kxh: '11' }
    const d = { ...a, kxh: '666' }
    const list = [...courses, c, d]
    expect(filterCourses(list, { kxh: ' 01 ' })).toEqual([b])
    expect(filterCourses(list, { kxh: '1' })).toEqual([b, c])
    expect(filterCourses(list, { kxh: '666' })).toEqual([d])
  })

  it('同时应用所有条件', () => {
    const query = { kkxsh: '16', kcm: '语言', kch: '116', kxh: '04', kclb: '10' }
    expect(filterCourses(courses, query)).toEqual([a])
    expect(filterCourses(courses, { ...query, kch: '001' })).toEqual([])
  })
})

describe('本地筛选', () => {
  const a = sampleCourse()
  const other = {
    ...a,
    kch: '11610503',
    kxh: '02',
    teachers_norm: 'ABC*',
    raw_jsm: 'ABC，DEF',
    campuses: ['02', '03'],
    slots: [
      { ...a.slots[0], xqh: '02', skxq: 2 },
      { ...a.slots[1], xqh: '03', skxq: 4, skjc: 7 }
    ]
  }
  const online = { ...a, kxh: '666', slots: [], campuses: [], has_schedule: false }

  it('统一搜索可按课名、课号或教师匹配，并与高级筛选叠加', () => {
    expect(filterCourses([a, other], { keyword: '语言' })).toEqual([a, other])
    expect(filterCourses([a, other], { keyword: ' abc ' })).toEqual([other])
    expect(filterCourses([a, other], { keyword: 'def' })).toEqual([other])
    expect(filterCourses([a, other], { keyword: '11610123' })).toEqual([a])
    expect(filterCourses([a, other], { keyword: '语言', kxh: '02' })).toEqual([other])
  })

  it('教师模糊匹配展示或原始字段，双向忽略主讲标记', () => {
    expect(filterCourses([a, other], { teacher: 'ABC' })).toEqual([other])
    expect(filterCourses([a, other], { teacher: ' B*C ' })).toEqual([other])
    expect(filterCourses([a, other], { teacher: 'DEF*' })).toEqual([other])
  })

  it('指定校区、星期、节次时匹配同一教学片段，包含连续节次末尾', () => {
    const list = [a, other, online]
    expect(filterCourses(list, { campus: '01' })).toEqual([a])
    expect(filterCourses(list, { weekday: 2 })).toEqual([other])
    expect(filterCourses(list, { period: 4 })).toEqual([a, other])
    expect(filterCourses(list, { campus: '03', weekday: 4, period: 8 })).toEqual([other])
    expect(filterCourses(list, { campus: '02', weekday: 4 })).toEqual([])
    expect(filterCourses(list, { weekday: 1, period: 5 })).toEqual([])
    expect(filterCourses(list, { period: 9 })).toEqual([])
  })

  it('仅排除候选本身的硬冲突，忽略已选班自身、同课程号与跨区警告', () => {
    const adjacent = {
      ...other,
      slots: [{ ...other.slots[0], skxq: 1, skjc: 5 }]
    }
    const collision = { ...a, kxh: '02' }
    const list = [a, online, adjacent, collision]
    const query = { noHardConflict: true }
    expect(filterCourses(list, query, [a])).toEqual([a, online, adjacent])
    expect(filterCourses([online, adjacent], query, [a, collision])).toEqual([online, adjacent])
    expect(filterCourses(list, query)).toEqual(list)
  })

  it('按指定周预判，单双周、部分周次交集准确区分', () => {
    const candidate = { ...other, slots: [{ ...a.slots[2], skzc: '111111' }] }
    const even = { ...candidate, kxh: '03', slots: [{ ...a.slots[2], skzc: '01'.repeat(12) }] }
    const query = { noHardConflict: true }
    const list = [candidate, even]
    expect(filterCourses(list, query, [a])).toEqual([even])
    expect(filterCourses(list, query, [a], 5)).toEqual([even])
    expect(filterCourses(list, query, [a], 6)).toEqual(list)
    expect(filterCourses(list, query, [a], 7)).toEqual(list)
  })
})
