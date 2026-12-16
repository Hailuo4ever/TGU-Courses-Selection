import type { DatabaseSync } from 'node:sqlite'
import type { BellPeriod, SemesterSnapshot } from '../../shared/types'

// 读写使用同一组列，忽略旧版数据库中已停用的字段。
export const courseColumns = `
  zxjxjhh, kch, kxh, kcm, xf, kkxsh, kkxsm, kclbdm, kclbmc, kslxdm, kslxmc,
  teachers_norm, raw_jsm, xss, bjh, campuses_json, has_schedule
`

// 来源为 JWXS_API_SPEC §5。首次建库或本次未提供作息时使用。
const standardSchedule: readonly BellPeriod[] = [
  { period: 1, start_time: '08:20', end_time: '09:05', day_part: 'morning' },
  { period: 2, start_time: '09:15', end_time: '10:00', day_part: 'morning' },
  { period: 3, start_time: '10:20', end_time: '11:05', day_part: 'morning' },
  { period: 4, start_time: '11:15', end_time: '12:00', day_part: 'morning' },
  { period: 5, start_time: '14:00', end_time: '14:45', day_part: 'afternoon' },
  { period: 6, start_time: '14:55', end_time: '15:40', day_part: 'afternoon' },
  { period: 7, start_time: '16:00', end_time: '16:45', day_part: 'afternoon' },
  { period: 8, start_time: '16:55', end_time: '17:40', day_part: 'afternoon' },
  { period: 9, start_time: '18:30', end_time: '19:15', day_part: 'evening' },
  { period: 10, start_time: '19:25', end_time: '20:10', day_part: 'evening' }
]

export function writeSchedule(db: DatabaseSync, periods = standardSchedule): void {
  if (periods.length !== 10) throw new Error('作息时间表应包含 1 至 10 节')
  const insert = db.prepare(`
    INSERT INTO bell_schedule (period, start_time, end_time, day_part) VALUES (?, ?, ?, ?)
  `)
  for (const period of periods) {
    insert.run(period.period, period.start_time, period.end_time, period.day_part)
  }
}

// 调用方在同一个事务中更新当前学期、替换整个缓存并按需创建默认方案。
export function replaceCatalog(db: DatabaseSync, snapshot: SemesterSnapshot): void {
  db.exec(`
    DELETE FROM course_slots;
    DELETE FROM courses;
    DELETE FROM dictionaries;
    DELETE FROM bell_schedule;
    UPDATE semesters SET is_current = 0 WHERE is_current = 1;
  `)
  db.prepare(`
    INSERT INTO semesters (zxjxjhh, zxjxjhm, total_courses, synced_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(zxjxjhh) DO UPDATE SET
      zxjxjhm = excluded.zxjxjhm, total_courses = excluded.total_courses,
      synced_at = excluded.synced_at, is_current = 1
  `).run(
    snapshot.zxjxjhh, snapshot.zxjxjhm, snapshot.courses.length,
    snapshot.synced_at ?? new Date().toISOString()
  )
  writeSchedule(db, snapshot.bellSchedule)
  const insertDictionary = db.prepare(`
    INSERT INTO dictionaries (type, code, label, sort_order) VALUES (?, ?, ?, ?)
  `)
  for (const entry of snapshot.dictionaries) {
    insertDictionary.run(entry.type, entry.code, entry.label, entry.sort_order)
  }

  const insertCourse = db.prepare(`
    INSERT INTO courses (${courseColumns})
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertSlot = db.prepare(`
    INSERT INTO course_slots (
      zxjxjhh, kch, kxh, skzc, zcsm, skxq, skjc, cxjc, xqh, xqm, jxlm, jasm, jsm
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  for (const course of snapshot.courses) {
    const { zxjxjhh, kch, kxh, slots } = course
    if (zxjxjhh !== snapshot.zxjxjhh) throw new Error('教学班与目标学期不一致')
    // SQLite 的 TEXT 亲和性会静默把数值转为字符串，无法恢复丢失的前导零。
    if (typeof kxh !== 'string') throw new TypeError('课序号必须为字符串')
    const campuses = [...new Set(slots.map(slot => slot.xqh).filter(Boolean))]
    insertCourse.run(
      zxjxjhh, kch, kxh, course.kcm, course.xf, course.kkxsh, course.kkxsm,
      course.kclbdm, course.kclbmc, course.kslxdm, course.kslxmc, course.teachers_norm,
      course.raw_jsm, course.xss, course.bjh, JSON.stringify(campuses),
      slots.length > 0 ? 1 : 0
    )
    for (const slot of slots) {
      insertSlot.run(
        zxjxjhh, kch, kxh, slot.skzc, slot.zcsm, slot.skxq, slot.skjc, slot.cxjc,
        slot.xqh, slot.xqm, slot.jxlm, slot.jasm, slot.jsm
      )
    }
  }
}
