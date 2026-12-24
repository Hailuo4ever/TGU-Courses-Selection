import type { UpdateState } from './updates'

export interface Semester {
  zxjxjhh: string
  zxjxjhm: string
  total_courses: number
  synced_at: string
  is_current: boolean
}

export type SemesterOption = Pick<Semester, 'zxjxjhh' | 'zxjxjhm'>

export interface DictionaryEntry {
  type: 'kkxsh' | 'kclb'
  code: string
  label: string
  sort_order: number
}

export interface BellPeriod {
  period: number
  start_time: string
  end_time: string
  day_part: 'morning' | 'afternoon' | 'evening'
}

export interface CourseKey {
  zxjxjhh: string
  kch: string
  /** Opaque sequence code. '01' and '1' are distinct. */
  kxh: string
}

export interface CourseRef extends CourseKey {
  kcm: string
}

export interface CourseSlot {
  skzc: string
  zcsm: string
  skxq: number
  skjc: number
  cxjc: number
  xqh: string
  xqm: string
  jxlm: string
  jasm: string
  jsm: string
}

export interface CourseSection extends CourseRef {
  xf: number
  kkxsh: string
  kkxsm: string
  kclbdm: string
  kclbmc: string
  kslxdm: string
  kslxmc: string
  teachers_norm: string
  raw_jsm: string
  xss: number | null
  bjh: string | null
  campuses: string[]
  has_schedule: boolean
  slots: CourseSlot[]
}

export interface SemesterSnapshot {
  zxjxjhh: string
  zxjxjhm: string
  courses: readonly CourseSection[]
  dictionaries: readonly DictionaryEntry[]
  bellSchedule?: readonly BellPeriod[]
  synced_at?: string
}

export interface Plan {
  id: string
  zxjxjhh: string
  name: string
  created_at: string
  updated_at: string
}

export interface PlanItem extends CourseKey {
  plan_id: string
  color_seed: string | null
  added_at: string
  /** Derived at read time. A removed section remains part of the user's plan. */
  missing: boolean
}

export interface CourseFilters {
  keyword?: string
  kkxsh?: string
  kcm?: string
  kch?: string
  kxh?: string
  kclb?: string
  teacher?: string
  campus?: string
  weekday?: number
  period?: number
  noHardConflict?: boolean
}

export type ActiveWeek = number | null

interface TimeReport {
  courses: [CourseRef, CourseRef]
  weeks: number[]
  skxq: number
  startPeriod: number
  endPeriod: number
}

export interface HardTimeConflict extends TimeReport {
  type: 'HARD_TIME_CONFLICT'
}

export interface DuplicateCourseCode {
  type: 'DUPLICATE_COURSE_CODE'
  courses: [CourseRef, CourseRef]
}

export interface CrossCampusWarning extends TimeReport {
  type: 'CROSS_CAMPUS_WARNING'
  /** Earlier class first. The period pair straddles the break. */
  campuses: [string, string]
  risk: 'HIGH' | 'LUNCH' | 'EVENING'
}

export type ConflictReport = HardTimeConflict | DuplicateCourseCode | CrossCampusWarning

// The list and detail records have different casing and sources of truth.
export interface RawCourseRecord {
  ZXJXJHH: string
  ZXJXJHM?: string | null
  KCH: string
  KXH: string
  KCM: string
  KKXSH?: string | null
  KKXSM?: string | null
  XF?: number | string | null
  KSLXDM?: string | null
  KSLXMC?: string | null
  KCLBDM?: string | null
  KCLBMC?: string | null
  JSH?: string | null
  JSM?: string | null
  RN?: number
}

export interface RawCourseSlot {
  id?: {
    zxjxjhh?: string | null
    jsh?: string | null
    kch?: string | null
    kxh?: string | null
    skzc?: string | null
    skxq?: number | string | null
    skjc?: number | string | null
  } | null
  skxq?: number | string | null
  cxjc?: number | string | null
  zcsm?: string | null
  xqh?: string | null
  xqm?: string | null
  jxlm?: string | null
  jasm?: string | null
  jsm?: string | null
  xss?: number | null
  bjh?: string | null
}

export type RawCourseDetails = readonly (readonly (RawCourseSlot | null)[] | null)[]

export interface DatabaseHealth {
  ok: boolean
  sqliteVersion: string
  bellPeriods: number
}

export interface SessionStatus {
  authenticated: boolean
  studentName?: string
  semesters?: SemesterOption[]
  remembered?: boolean
  expired?: boolean
  cancelled?: boolean
  reason?: string
}

export interface TrainingGroup {
  id: string
  parentId: string | null
  name: string
  minimumCredits: number
  passedCredits: number | null
  studiedCount: number | null
  passedCount: number | null
  failedCount: number | null
  unstudiedRequiredCount: number | null
  completed: boolean | null
}

export interface TrainingCourse {
  groupId: string
  kch: string
  kcm: string
  xf: number
  termName: string | null
  attribute: string | null
  status: '已修读及格' | '已修读未及格' | '尚未修读' | null
}

export interface GuidanceTerm {
  zxjxjhh: string
  zxjxjhm: string
  studyCredits: number | null
  studyCount: number | null
  courses: Pick<TrainingCourse, 'kch' | 'kcm' | 'xf' | 'attribute'>[]
}

/** 课组树与指导计划覆盖范围不同，按来源分别保留，不合并同号的跨学期课程。 */
export interface TrainingPlan {
  name: string
  reportedCourseCount: number | null
  reportedCredits: number | null
  groups: TrainingGroup[]
  courses: TrainingCourse[]
  termMinimums: { termName: string, minimumCredits: number }[]
  guidance: { requiredCredits: number | null, terms: GuidanceTerm[] } | null
}

export interface SyncProgress {
  phase: 'index' | 'schedule' | 'list' | 'details' | 'saving' | 'done'
  completed: number
  total: number
  currentCourse?: string
  elapsedMs: number
}

export interface PlannerApi {
  getAppVersion(): Promise<string>
  checkForUpdates(): Promise<UpdateState>
  downloadUpdate(): Promise<UpdateState>
  cancelUpdate(): Promise<UpdateState>
  installUpdate(): Promise<UpdateState>
  openUpdatePage(): Promise<void>
  onUpdateProgress(callback: (state: UpdateState) => void): () => void
  health(): Promise<DatabaseHealth>
  getCurrentSemester(): Promise<Semester | null>
  getDictionaries(): Promise<DictionaryEntry[]>
  getBellSchedule(): Promise<BellPeriod[]>
  listCourses(): Promise<CourseSection[]>

  listPlans(): Promise<Plan[]>
  createPlan(name: string): Promise<Plan>
  createSchedule(name: string, syncedAt: string, courses: CourseKey[]): Promise<Plan>
  clonePlan(planId: string, name: string): Promise<Plan>
  renamePlan(planId: string, name: string): Promise<Plan>
  deletePlan(planId: string): Promise<boolean>
  getPlanItems(planId: string): Promise<PlanItem[]>
  addPlanItem(planId: string, key: CourseKey, colorSeed?: string | null): Promise<boolean>
  removePlanItem(planId: string, key: CourseKey): Promise<boolean>
  exportPlanPng(planId: string, png: Uint8Array): Promise<boolean>
  exportPlanJson(planId: string): Promise<boolean>
  importPlanJson(): Promise<Plan | null>
  exportTrainingPlan(plan: TrainingPlan): Promise<boolean>

  getSessionStatus(): Promise<SessionStatus>
  openLoginWindow(): Promise<SessionStatus>
  loginWithCookie(rawCookie: string): Promise<SessionStatus>
  logout(): Promise<SessionStatus>
  fetchTrainingPlan(): Promise<TrainingPlan>
  startSync(zxjxjhh?: string): Promise<Semester>
  cancelSync(): Promise<boolean>
  onSyncProgress(callback: (progress: SyncProgress) => void): () => void
}

export const channels = {
  getAppVersion: 'update:version',
  checkForUpdates: 'update:check',
  downloadUpdate: 'update:download',
  cancelUpdate: 'update:cancel',
  installUpdate: 'update:install',
  openUpdatePage: 'update:release',
  onUpdateProgress: 'update:progress',
  health: 'db:health',
  getCurrentSemester: 'db:semester',
  getDictionaries: 'db:dictionaries',
  getBellSchedule: 'db:bell-schedule',
  listCourses: 'db:courses',
  listPlans: 'plans:list',
  createPlan: 'plans:create',
  createSchedule: 'plans:create-schedule',
  clonePlan: 'plans:clone',
  renamePlan: 'plans:rename',
  deletePlan: 'plans:delete',
  getPlanItems: 'plans:items',
  addPlanItem: 'plans:add-item',
  removePlanItem: 'plans:remove-item',
  exportPlanPng: 'plans:export-png',
  exportPlanJson: 'plans:export-json',
  importPlanJson: 'plans:import-json',
  exportTrainingPlan: 'training:export-json',
  getSessionStatus: 'auth:status',
  openLoginWindow: 'auth:open-login',
  loginWithCookie: 'auth:cookie',
  logout: 'auth:logout',
  fetchTrainingPlan: 'jwxs:training-plan',
  startSync: 'sync:start',
  cancelSync: 'sync:cancel',
  onSyncProgress: 'sync:progress'
} as const satisfies Record<keyof PlannerApi, string>
