import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type {
  BellPeriod, CourseKey, CourseSection, CourseSlot, DatabaseHealth, DictionaryEntry,
  Plan, PlanItem, Semester, SemesterSnapshot
} from '../../shared/types'
import { decodeBackup, importedName, planName, PlanFileError, uniquePlanName } from '../planBackup'
import { courseColumns, replaceCatalog, writeSchedule } from './catalog'
import { schema } from './schema'

type CourseRow = Omit<CourseSection, 'campuses' | 'slots' | 'has_schedule'> & {
  rowid: number
  campuses_json: string
  has_schedule: number
}

export class CourseDatabase {
  private readonly db: DatabaseSync

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
    this.db = new DatabaseSync(path, { enableForeignKeyConstraints: true })
    try {
      this.transaction(() => {
        this.db.exec(schema)
        if (!this.db.prepare('SELECT 1 FROM bell_schedule LIMIT 1').get()) writeSchedule(this.db)
        // 旧版 IPC 曾允许删除末套方案，升级重开时修复已有空方案列表。
        const current = this.getCurrentSemester()
        if (current && !this.listPlans(current.zxjxjhh).length) this.insertPlan(current.zxjxjhh, '方案 A')
      })
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  close(): void {
    this.db.close()
  }

  private transaction<T>(write: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = write()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  private query<Row>(sql: string, ...args: string[]): Row[] {
    return this.db.prepare(sql).all(...args) as Row[]
  }

  health(): DatabaseHealth {
    const { sqliteVersion, bellPeriods } = this.query<Omit<DatabaseHealth, 'ok'>>(`
      SELECT sqlite_version() AS sqliteVersion, count(*) AS bellPeriods FROM bell_schedule
    `)[0]!
    return { ok: bellPeriods === 10, sqliteVersion, bellPeriods }
  }

  getCurrentSemester(): Semester | null {
    const row = this.query<Omit<Semester, 'is_current'>>(`
      SELECT zxjxjhh, zxjxjhm, total_courses, synced_at FROM semesters WHERE is_current = 1
    `)[0]
    return row ? { ...row, is_current: true } : null
  }

  refreshSemester(snapshot: SemesterSnapshot): void {
    this.transaction(() => {
      replaceCatalog(this.db, snapshot)
      if (!this.listPlans(snapshot.zxjxjhh).length) {
        this.insertPlan(snapshot.zxjxjhh, '方案 A')
      }
    })
  }

  getBellSchedule(): BellPeriod[] {
    return this.query('SELECT * FROM bell_schedule ORDER BY period')
  }

  getDictionaries(): DictionaryEntry[] {
    return this.query('SELECT * FROM dictionaries ORDER BY type DESC, sort_order, code')
  }

  // 缓存只包含最新学期。两次批量读取保留无排课教学班，并按原始顺序还原各段排课。
  listCourses(): CourseSection[] {
    const courses = new Map<number, CourseSection>()
    const rows = this.query<CourseRow>(`SELECT rowid, ${courseColumns} FROM courses ORDER BY rowid`)
    for (const { rowid, campuses_json, has_schedule, ...course } of rows) {
      courses.set(rowid, {
        ...course, campuses: JSON.parse(campuses_json), has_schedule: Boolean(has_schedule), slots: []
      })
    }
    const slots = this.query<CourseSlot & { courseId: number }>(`
      SELECT c.rowid AS courseId, skzc, zcsm, skxq, skjc, cxjc, xqh, xqm, jxlm, jasm, jsm
      FROM course_slots AS s JOIN courses AS c USING (zxjxjhh, kch, kxh) ORDER BY s.id
    `)
    for (const { courseId, ...slot } of slots) courses.get(courseId)!.slots.push(slot)
    return [...courses.values()]
  }

  listPlans(zxjxjhh = this.getCurrentSemester()?.zxjxjhh): Plan[] {
    if (!zxjxjhh) return []
    return this.query('SELECT * FROM plans WHERE zxjxjhh = ? ORDER BY rowid', zxjxjhh)
  }

  private requirePlan(planId: string): Plan {
    const plan = this.query<Plan>('SELECT * FROM plans WHERE id = ?', planId)[0]
    if (!plan) throw new Error('方案不存在')
    return plan
  }

  private insertPlan(zxjxjhh: string, name: string): Plan {
    const id = randomUUID()
    const now = new Date().toISOString()
    this.db.prepare(`
      INSERT INTO plans (id, zxjxjhh, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
    `).run(id, zxjxjhh, planName(name.trim()), now, now)
    return this.requirePlan(id)
  }

  createPlan(name: string): Plan {
    const semester = this.getCurrentSemester()
    if (!semester) throw new Error('尚无当前学期')
    return this.insertPlan(semester.zxjxjhh, name)
  }

  createSchedule(name: string, syncedAt: string, courses: readonly CourseKey[]): Plan {
    // 保持与方案备份的条数上限一致。只接受教学班键，课程信息以数据库为准。
    if (!Array.isArray(courses) || !courses.length || courses.length > 256) {
      throw new TypeError('每份课表须包含 1–256 个教学班')
    }
    return this.transaction(() => {
      const semester = this.getCurrentSemester()
      if (!semester) throw new Error('尚无当前学期')
      if (!syncedAt || syncedAt !== semester.synced_at) throw new Error('课程库已更新，请重新核对课表。')
      const title = uniquePlanName(planName(name.trim()), this.listPlans(semester.zxjxjhh))
      const plan = this.insertPlan(semester.zxjxjhh, title)
      const insert = this.db.prepare(`
        INSERT INTO plan_items (plan_id, zxjxjhh, kch, kxh, added_at)
        SELECT ?, zxjxjhh, kch, kxh, ? FROM courses WHERE zxjxjhh = ? AND kch = ? AND kxh = ?
      `)
      const seen = new Set<string>()
      for (const key of courses) {
        if (!key || typeof key !== 'object' || Array.isArray(key) || Object.keys(key).length !== 3 ||
            [key.zxjxjhh, key.kch, key.kxh].some(v => typeof v !== 'string' || !v.trim() || v !== v.trim())) {
          throw new TypeError('教学班键只能包含学期号、课程号和课序号三个非空字符串')
        }
        if (key.zxjxjhh !== semester.zxjxjhh) throw new Error('教学班与当前学期不一致')
        if (seen.has(key.kch)) throw new Error('课表中存在重复课程号')
        seen.add(key.kch)
        if (!insert.run(plan.id, plan.created_at, key.zxjxjhh, key.kch, key.kxh).changes) {
          throw new Error('教学班不存在，请重新核对课表。')
        }
      }
      return plan
    })
  }

  clonePlan(planId: string, name: string): Plan {
    return this.transaction(() => {
      const clone = this.insertPlan(this.requirePlan(planId).zxjxjhh, name)
      this.db.prepare(`
        INSERT INTO plan_items (plan_id, zxjxjhh, kch, kxh, color_seed, added_at)
        SELECT ?, zxjxjhh, kch, kxh, color_seed, ? FROM plan_items
        WHERE plan_id = ? ORDER BY rowid
      `).run(clone.id, clone.created_at, planId)
      return clone
    })
  }

  renamePlan(planId: string, name: string): Plan {
    this.db.prepare('UPDATE plans SET name = ?, updated_at = ? WHERE id = ?')
      .run(planName(name.trim()), new Date().toISOString(), planId)
    return this.requirePlan(planId)
  }

  deletePlan(planId: string): boolean {
    return this.db.prepare(`
      DELETE FROM plans WHERE id = ? AND EXISTS (
        SELECT 1 FROM plans AS other WHERE other.zxjxjhh = plans.zxjxjhh AND other.id <> plans.id
      )
    `).run(planId).changes === 1
  }

  importPlanJson(source: string): Plan {
    const backup = decodeBackup(source)
    return this.transaction(() => {
      if (backup.zxjxjhh !== this.getCurrentSemester()?.zxjxjhh) {
        throw new PlanFileError('备份学期与当前本地学期不一致。')
      }
      const name = importedName(backup.name, this.listPlans(backup.zxjxjhh))
      const plan = this.insertPlan(backup.zxjxjhh, name)
      // 与克隆一样保留所有班次，getPlanItems 根据最新课程库计算 missing。
      const insert = this.db.prepare(`
        INSERT INTO plan_items (plan_id, zxjxjhh, kch, kxh, color_seed, added_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
      for (const item of backup.items) {
        insert.run(plan.id, plan.zxjxjhh, item.kch, item.kxh, item.color_seed, plan.created_at)
      }
      return plan
    })
  }

  getPlanItems(planId: string): PlanItem[] {
    const rows = this.query<Omit<PlanItem, 'missing'> & { missing: number }>(`
      SELECT i.*, c.kch IS NULL AS missing
      FROM plan_items AS i LEFT JOIN courses AS c USING (zxjxjhh, kch, kxh)
      WHERE i.plan_id = ? ORDER BY i.rowid
    `, planId)
    return rows.map(row => ({ ...row, missing: Boolean(row.missing) }))
  }

  private updateItems(planId: string, key: CourseKey, write: (now: string) => boolean): boolean {
    if (typeof key.kxh !== 'string') throw new TypeError('课序号必须为字符串')
    return this.transaction(() => {
      if (this.requirePlan(planId).zxjxjhh !== key.zxjxjhh) throw new Error('教学班与方案学期不一致')
      const now = new Date().toISOString()
      if (!write(now)) return false
      this.db.prepare('UPDATE plans SET updated_at = ? WHERE id = ?').run(now, planId)
      return true
    })
  }

  addPlanItem(planId: string, key: CourseKey, colorSeed: string | null = null): boolean {
    return this.updateItems(planId, key, now => {
      const { zxjxjhh, kch, kxh } = key
      // 停开后仍保留的方案条目也应幂等，不覆盖原有颜色或加入时间。
      const existing = this.db.prepare(`
        SELECT 1 FROM plan_items WHERE plan_id = ? AND zxjxjhh = ? AND kch = ? AND kxh = ?
      `).get(planId, zxjxjhh, kch, kxh)
      if (existing) return false
      const result = this.db.prepare(`
        INSERT INTO plan_items (plan_id, zxjxjhh, kch, kxh, color_seed, added_at)
        SELECT ?, zxjxjhh, kch, kxh, ?, ? FROM courses WHERE zxjxjhh = ? AND kch = ? AND kxh = ?
      `).run(planId, colorSeed, now, zxjxjhh, kch, kxh)
      if (!result.changes) throw new Error('教学班不存在')
      return true
    })
  }

  removePlanItem(planId: string, key: CourseKey): boolean {
    return this.updateItems(planId, key, () => {
      return this.db.prepare(`
        DELETE FROM plan_items WHERE plan_id = ? AND zxjxjhh = ? AND kch = ? AND kxh = ?
      `).run(planId, key.zxjxjhh, key.kch, key.kxh).changes === 1
    })
  }
}
