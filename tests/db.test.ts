import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CourseDatabase } from '../src/main/db'
import { encodeBackup } from '../src/main/planBackup'
import { normalizeCourse } from '../src/shared/normalize'
import type { CourseKey, SemesterSnapshot } from '../src/shared/types'
import { sampleCourse, sampleRecord } from './fixtures'

const course = sampleCourse()
const online = normalizeCourse({ ...sampleRecord, KXH: '666' }, [null])
const key = ({ zxjxjhh, kch, kxh }: CourseKey) => ({ zxjxjhh, kch, kxh })
const snapshot: SemesterSnapshot = {
  zxjxjhh: course.zxjxjhh,
  zxjxjhm: '2026-2027学年秋',
  synced_at: '2026-12-12T04:00:00.000Z',
  courses: [course, online],
  dictionaries: [
    { type: 'kkxsh', code: '16', label: '计算机', sort_order: 16 },
    { type: 'kclb', code: '10', label: '1专业课', sort_order: 1 }
  ]
}

describe('课程缓存与方案', () => {
  let db: CourseDatabase
  beforeEach(() => { db = new CourseDatabase(':memory:') })
  afterEach(() => { db.close() })

  it('首次启动只有本地标准作息，不预设教务学期', () => {
    expect(db.health()).toEqual({ ok: true, bellPeriods: 10, sqliteVersion: expect.stringMatching(/^3\./) })
    expect(db.getCurrentSemester()).toBeNull()
    expect(db.listPlans()).toEqual([])
    expect(() => db.createPlan('备选')).toThrow('尚无当前学期')
    expect(db.getBellSchedule().map(p => [p.period, p.start_time, p.end_time, p.day_part])).toEqual([
      [1, '08:20', '09:05', 'morning'], [2, '09:15', '10:00', 'morning'],
      [3, '10:20', '11:05', 'morning'], [4, '11:15', '12:00', 'morning'],
      [5, '14:00', '14:45', 'afternoon'], [6, '14:55', '15:40', 'afternoon'],
      [7, '16:00', '16:45', 'afternoon'], [8, '16:55', '17:40', 'afternoon'],
      [9, '18:30', '19:15', 'evening'], [10, '19:25', '20:10', 'evening']
    ])
  })

  it('按真实列表与明细样例完整回读分段排课、类别和无排课班次', () => {
    db.refreshSemester(snapshot)
    expect(db.getCurrentSemester()).toEqual({
      zxjxjhh: course.zxjxjhh, zxjxjhm: snapshot.zxjxjhm, synced_at: snapshot.synced_at,
      total_courses: 2, is_current: true
    })
    expect(db.getDictionaries()).toEqual(snapshot.dictionaries)
    const courses = db.listCourses()
    expect(courses).toEqual([course, online])
    expect(courses[0]).toMatchObject({
      kch: '11610123', kxh: '04', kcm: '高级语言程序设计', kclbdm: '10', kclbmc: '1专业课',
      teachers_norm: '', campuses: ['01'], xss: null, bjh: null
    })
    expect(courses[0].slots.map(s => [s.zcsm, s.jasm])).toEqual([
      ['4-14周', 'B405'], ['15-19周', 'C119'], ['5-14周单周', 'B407'], ['15-20周单周', 'C119']
    ])
    expect(courses[1]).toMatchObject({ kxh: '666', slots: [], has_schedule: false, xss: null })
  })

  it('以字符串区分 01、1 和 666，支持同课程多班对比并幂等加入', () => {
    const sections = [{ ...course, kxh: '01' }, { ...course, kxh: '1' }, online]
    db.refreshSemester({ ...snapshot, courses: sections })
    expect(db.listCourses()).toEqual(sections)
    const [plan] = db.listPlans()
    expect(plan.name).toBe('方案 A')
    for (const section of sections) expect(db.addPlanItem(plan.id, section, 'blue')).toBe(true)
    const items = db.getPlanItems(plan.id)
    expect(items.map(item => item.kxh)).toEqual(['01', '1', '666'])
    expect(db.addPlanItem(plan.id, sections[0], 'red')).toBe(false)
    expect(db.getPlanItems(plan.id)).toEqual(items)
  })

  it('核对后整批创建独立课表，按传入顺序保存原始班次号，重名也不覆盖旧方案', () => {
    const project = { ...online, kch: '00130S02', kxh: '01' }
    db.refreshSemester({ ...snapshot, courses: [course, project] })
    db.addPlanItem(db.listPlans()[0].id, course, 'green')
    const [old] = db.listPlans()
    const before = db.getPlanItems(old.id)
    const plan = db.createSchedule(old.name, snapshot.synced_at!, [key(project), key(course)])
    expect(plan.id).not.toBe(old.id)
    expect(plan.name).toBe(old.name + '（2）')
    expect(db.listPlans()).toEqual([old, plan])
    expect(db.getPlanItems(old.id)).toEqual(before)
    expect(db.getPlanItems(plan.id)).toEqual([project, course].map(row => ({
      ...key(row), plan_id: plan.id, added_at: plan.created_at, color_seed: null, missing: false
    })))
  })

  it('课程库已刷新、学期不符、班次不存在或同课程多班时回滚整份课表', () => {
    const first = key(course)
    const save = (other: CourseKey) => db.createSchedule('新课表', snapshot.synced_at!, [first, other])
    expect(() => save(key(online))).toThrow('尚无当前学期')
    db.refreshSemester(snapshot)
    db.addPlanItem(db.listPlans()[0].id, online)
    const plans = db.listPlans()
    const items = db.getPlanItems(plans[0].id)
    expect(() => save(key(online))).toThrow('重复课程号')
    expect(() => save({ ...first, kch: '未知' })).toThrow('教学班不存在')
    expect(() => save({ ...first, zxjxjhh: 'other' })).toThrow('学期不一致')
    db.refreshSemester({ ...snapshot, synced_at: '2026-12-13T04:00:00.000Z' })
    expect(() => db.createSchedule('过期', snapshot.synced_at!, [first])).toThrow('课程库已更新')
    expect(db.listPlans()).toEqual(plans)
    expect(db.getPlanItems(plans[0].id)).toEqual(items)
    expect(db.createSchedule('重试', db.getCurrentSemester()!.synced_at, [first])).toMatchObject({ name: '重试' })
  })

  it('创建、克隆、重命名、移除与删除互不影响，保留配色和条目顺序', () => {
    db.refreshSemester(snapshot)
    const source = db.createPlan('  方案 B  ')
    expect(source.name).toBe('方案 B')
    db.addPlanItem(source.id, online)
    db.addPlanItem(source.id, course, 'violet')
    const clone = db.clonePlan(source.id, '方案 C')
    expect(clone.id).not.toBe(source.id)
    expect(db.getPlanItems(clone.id)).toMatchObject([
      { plan_id: clone.id, kxh: '666', color_seed: null },
      { plan_id: clone.id, kxh: '04', color_seed: 'violet' }
    ])
    expect(db.renamePlan(clone.id, "A's 备选").name).toBe("A's 备选")
    expect(db.removePlanItem(clone.id, online)).toBe(true)
    expect(db.removePlanItem(clone.id, online)).toBe(false)
    expect(db.getPlanItems(source.id)).toHaveLength(2)
    expect(db.deletePlan(source.id)).toBe(true)
    expect(db.getPlanItems(source.id)).toEqual([])
    expect(db.getPlanItems(clone.id)).toMatchObject([{ kxh: '04' }])
    expect(db.listPlans().map(p => p.name)).toEqual(['方案 A', "A's 备选"])
  })

  it('即使存在其他学期方案，也不能删除本学期的最后一套方案', () => {
    db.refreshSemester(snapshot)
    const [old] = db.listPlans()
    db.refreshSemester({ ...snapshot, zxjxjhh: 'next', courses: [] })
    const [current] = db.listPlans()
    const extra = db.createPlan('备选')
    expect(db.deletePlan(old.id)).toBe(false)
    expect(db.deletePlan(extra.id)).toBe(true)
    expect(db.deletePlan(current.id)).toBe(false)
    expect(db.listPlans()).toEqual([current])
    expect(db.listPlans(old.zxjxjhh)).toEqual([old])
  })

  it('导入创建独立方案且保留条目顺序和配色，缺失班次在复课后恢复', () => {
    db.refreshSemester(snapshot)
    const [original] = db.listPlans()
    db.addPlanItem(original.id, online, 'blue')
    db.addPlanItem(original.id, course)
    const contents = encodeBackup(original, db.getPlanItems(original.id))
    db.refreshSemester({ ...snapshot, courses: [course] })
    const imported = db.importPlanJson(contents)
    expect(imported.id).not.toBe(original.id)
    expect(imported.name).toBe('方案 A（导入）')
    expect(db.importPlanJson(contents).name).toBe('方案 A（导入 2）')
    expect(db.getPlanItems(imported.id)).toMatchObject([
      { kxh: '666', missing: true, color_seed: 'blue' }, { kxh: '04', missing: false }
    ])
    expect(db.removePlanItem(imported.id, course)).toBe(true)
    db.refreshSemester(snapshot)
    expect(db.getPlanItems(imported.id)).toMatchObject([{ kxh: '666', missing: false }])
    expect(db.getPlanItems(original.id)).toHaveLength(2)
  })

  it('拒绝不同学期和中途出现无效班次的备份，不留下半成品', () => {
    db.refreshSemester(snapshot)
    const plans = db.listPlans()
    db.addPlanItem(plans[0].id, course)
    const items = db.getPlanItems(plans[0].id)
    const backup = JSON.parse(encodeBackup(plans[0], items))
    const before = db.listPlans()
    expect(() => db.importPlanJson(JSON.stringify({ ...backup, zxjxjhh: 'other' }))).toThrow('学期不一致')
    backup.items.push({ kch: course.kch, kxh: 1 })
    expect(() => db.importPlanJson(JSON.stringify(backup))).toThrow('课序号')
    expect(db.listPlans()).toEqual(before)
    expect(db.getPlanItems(plans[0].id)).toEqual(items)
    expect(db.createPlan('回滚后')).toMatchObject({ name: '回滚后' })
  })

  it('重刷同期只更新缓存，方案与条目保持原样，停开班次可恢复或手动移除', () => {
    db.refreshSemester(snapshot)
    const [plan] = db.listPlans()
    db.addPlanItem(plan.id, online, 'cyan')
    db.addPlanItem(plan.id, course, 'green')
    const other = db.clonePlan(plan.id, '方案 B')
    const plans = db.listPlans()
    const before = plans.map(p => db.getPlanItems(p.id))
    const changed = { ...course, slots: course.slots.slice(1), xss: 0 }
    const bells = db.getBellSchedule()
    bells[0].start_time = '08:15'
    const synced_at = '2026-12-13T04:00:00.000Z'
    db.refreshSemester({ ...snapshot, synced_at, courses: [changed], dictionaries: [], bellSchedule: bells })
    expect(db.getCurrentSemester()).toMatchObject({ synced_at, total_courses: 1 })
    expect(db.getDictionaries()).toEqual([])
    expect(db.getBellSchedule()).toEqual(bells)
    expect(db.listCourses()).toEqual([changed])
    expect(db.addPlanItem(plan.id, online, 'red')).toBe(false)
    expect(db.listPlans()).toEqual(plans)
    plans.forEach((p, index) => {
      const [first, second] = before[index]
      expect(db.getPlanItems(p.id)).toEqual([{ ...first, missing: true }, second])
    })
    expect(db.removePlanItem(other.id, online)).toBe(true)
    db.refreshSemester(snapshot)
    expect(db.getPlanItems(plan.id)).toEqual(before[0])
    expect(db.getPlanItems(other.id)).toEqual([before[1][1]])
  })

  it('切学期清除旧课程，仅列出新学期默认方案，并隔离跨学期同号班次', () => {
    db.refreshSemester(snapshot)
    const [old] = db.listPlans()
    db.addPlanItem(old.id, course)
    const next = { ...course, zxjxjhh: '2026-2027-2-1', kcm: '新学期课程' }
    db.refreshSemester({ ...snapshot, zxjxjhh: next.zxjxjhh, zxjxjhm: '2026-2027学年春', courses: [next] })
    expect(db.listCourses()).toEqual([next])
    expect(db.listPlans()).toMatchObject([{ name: '方案 A', zxjxjhh: next.zxjxjhh }])
    const [current] = db.listPlans()
    expect(db.getPlanItems(current.id)).toEqual([])
    expect(db.listPlans(course.zxjxjhh).map(p => p.id)).toEqual([old.id])
    expect(db.getPlanItems(old.id)).toMatchObject([{ kxh: '04', missing: true }])
    expect(() => db.addPlanItem(current.id, course)).toThrow('学期不一致')
    expect(() => db.addPlanItem(current.id, { ...next, kxh: '99' })).toThrow('教学班不存在')
    db.refreshSemester(snapshot)
    expect(db.listPlans().map(p => p.id)).toEqual([old.id])
    expect(db.getPlanItems(old.id)).toMatchObject([{ missing: false }])
  })

  it('批量写入中段失败时回滚学期、字典、作息、课程、时间片及方案状态', () => {
    db.refreshSemester(snapshot)
    const [plan] = db.listPlans()
    db.addPlanItem(plan.id, course)
    const plans = db.listPlans()
    const items = db.getPlanItems(plan.id)
    const bells = db.getBellSchedule()
    const semester = db.getCurrentSemester()
    const next = { ...course, zxjxjhh: '2026-2027-2-1' }
    expect(() => db.refreshSemester({
      ...snapshot, zxjxjhh: next.zxjxjhh, dictionaries: [],
      bellSchedule: [{ ...bells[0], start_time: '08:10' }, ...bells.slice(1)],
      courses: [next, next]
    })).toThrow(/UNIQUE/)
    expect(db.getCurrentSemester()).toEqual(semester)
    expect(db.getDictionaries()).toEqual(snapshot.dictionaries)
    expect(db.getBellSchedule()).toEqual(bells)
    expect(db.listCourses()).toEqual(snapshot.courses)
    expect(db.listPlans()).toEqual(plans)
    expect(db.listPlans(next.zxjxjhh)).toEqual([])
    expect(db.getPlanItems(plan.id)).toEqual(items)
  })

  it('拒绝混入其他学期或数字课序号，失败后仍可写入', () => {
    const mixed = { ...course, zxjxjhh: '2026-2027-2-1' }
    expect(() => db.refreshSemester({ ...snapshot, courses: [online, mixed] })).toThrow('学期不一致')
    // @ts-expect-error 模拟绕过类型系统的错误输入
    expect(() => db.refreshSemester({ ...snapshot, courses: [{ ...course, kxh: 4 }] })).toThrow('字符串')
    expect(db.getCurrentSemester()).toBeNull()
    db.refreshSemester(snapshot)
    expect(db.listCourses()).toEqual(snapshot.courses)
  })
})

it.each(['当前版', '旧版'])('重开%s数据库后原样恢复教学班、方案条目与更新过的作息', version => {
  const directory = mkdtempSync(join(tmpdir(), 'tgu-test-'))
  const path = join(directory, 'tgu_courses.sqlite')
  try {
    const db = new CourseDatabase(path)
    try {
      const bells = db.getBellSchedule()
      bells[0].start_time = '08:10'
      db.refreshSemester({ ...snapshot, bellSchedule: bells })
      db.addPlanItem(db.listPlans()[0].id, course, 'blue')
    } finally {
      db.close()
    }
    if (version === '旧版') {
      const legacy = new DatabaseSync(path)
      try {
        legacy.exec('ALTER TABLE courses ADD COLUMN bkskyl INTEGER; UPDATE courses SET bkskyl = 0')
      } finally {
        legacy.close()
      }
    }
    const reopened = new CourseDatabase(path)
    try {
      expect(reopened.listCourses()).toEqual(snapshot.courses)
      expect(reopened.getBellSchedule()[0].start_time).toBe('08:10')
      reopened.refreshSemester(snapshot)
      expect(reopened.listCourses()).toEqual(snapshot.courses)
      expect(reopened.getPlanItems(reopened.listPlans()[0].id)).toMatchObject([
        { kxh: '04', color_seed: 'blue', missing: false }
      ])
    } finally {
      reopened.close()
    }
  } finally {
    unlinkSync(path)
    rmdirSync(directory)
  }
})
