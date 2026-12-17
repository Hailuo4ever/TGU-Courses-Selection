import { normalizeCourse, normalizeKxh } from '../../shared/normalize'
import type {
  CourseSection, RawCourseDetails, RawCourseRecord, Semester, SyncProgress, TrainingPlan
} from '../../shared/types'
import type { CourseDatabase } from '../db'
import { JwxsHttp, TransientError, type JwxsFetch } from './http'
import { mergeDictionaries, parseBellSchedule, parseIndex } from './parse'
import { parseGuidance, parseGuidancePage, parseTrainingPlan } from './trainingPlan'

interface SyncOptions {
  concurrency?: number
  timeoutMs?: number
  retryDelayMs?: number
}

function backoff(ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel)
      resolve()
    }, ms)
    function cancel() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', cancel, { once: true })
  })
}

function readPage(json: unknown, term: string) {
  const { records, pageContext } = (json ?? {}) as {
    records?: RawCourseRecord[], pageContext?: { totalCount?: unknown }
  }
  const rawCount = pageContext?.totalCount
  const count = typeof rawCount === 'string' && /^\d+$/.test(rawCount) ? Number(rawCount) : rawCount
  if (!Array.isArray(records) || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
    throw new Error('教学班列表或总数无效')
  }
  for (const record of records) {
    if (record?.ZXJXJHH?.trim() !== term || !record.KCH?.trim() || !record.KCM?.trim()) {
      throw new Error('教学班学期或课程信息无效')
    }
    record.KCH = record.KCH.trim()
    record.KXH = normalizeKxh(record.KXH)
  }
  return { records, count }
}

function readDetails(json: unknown): RawCourseDetails {
  if (!Array.isArray(json) || (json.length && json[0] !== null && !Array.isArray(json[0]))) {
    throw new Error('教学班排课明细格式无效')
  }
  return json
}

export class JwxsCrawler {
  private readonly http: JwxsHttp
  private readonly concurrency: number
  private readonly retryDelayMs: number
  private active?: AbortController

  constructor(
    private readonly db: Pick<CourseDatabase, 'refreshSemester' | 'getCurrentSemester'>,
    fetcher: JwxsFetch, options: SyncOptions = {}
  ) {
    this.http = new JwxsHttp(fetcher, options.timeoutMs)
    this.concurrency = Math.min(16, Math.max(1, Math.floor(options.concurrency ?? 12) || 1))
    this.retryDelayMs = options.retryDelayMs ?? 500
  }

  get running(): boolean {
    return !!this.active
  }

  cancelSync(): boolean {
    if (!this.active || this.active.signal.aborted) return false
    this.active.abort(new Error('SYNC_CANCELLED'))
    return true
  }

  private async retry<T>(signal: AbortSignal, request: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted()
      try {
        return await request()
      } catch (error) {
        signal.throwIfAborted()
        if (!(error instanceof TransientError) || attempt >= 3) throw error
        await backoff(this.retryDelayMs * 2 ** attempt, signal)
      }
    }
  }

  private async schedule(planNumber: string, task: AbortController) {
    try {
      const data = await this.http.json('schedule', { planNumber, ff: 'f', xqh: '01' }, task)
      return parseBellSchedule(data)
    } catch {
      task.signal.throwIfAborted()
      return undefined // 可选资源失败时使用数据库内置的十节作息。
    }
  }

  private async list(zxjxjhh: string, task: AbortController): Promise<RawCourseRecord[]> {
    const page = async (pageNum: number, pageSize: number) => {
      const json = await this.retry(task.signal, () => this.http.json('list', {
        zxjxjhh, kkxsh: '', kcm: '', kch: '', kxh: '', kclb: '',
        pageNum: String(pageNum), pageSize: String(pageSize)
      }, task))
      return readPage(json, zxjxjhh)
    }
    const { records, count } = await page(1, 100000000)
    const unique = new Map<string, RawCourseRecord>()
    function collect(rows: RawCourseRecord[]) {
      for (const row of rows) unique.set(JSON.stringify([row.KCH, row.KXH]), row)
    }
    if (records.length >= count) {
      collect(records)
    } else {
      // totalCount 包含重复班次。分页从第一页重拉，截断的首批数据不参与计数。
      let received = 0
      for (let n = 1; n <= Math.ceil(count / 500); n++) {
        const next = await page(n, 500)
        if (next.count !== count) throw new Error('教学班总数已变化，请重新同步')
        if (!next.records.length) throw new Error('教学班列表不完整，已中止同步')
        received += next.records.length
        collect(next.records)
      }
      if (received < count) throw new Error('教学班列表不完整，已中止同步')
    }
    return [...unique.values()]
  }

  private async run<T>(work: (controller: AbortController) => Promise<T>): Promise<T> {
    if (this.active) throw new Error('SYNC_BUSY')
    const controller = this.active = new AbortController()
    try {
      return await work(controller)
    } catch (error) {
      // 首个永久错误也要取消其他工作者的在途请求和退避等待。
      controller.abort(error)
      throw controller.signal.reason
    } finally {
      this.active = undefined
    }
  }

  fetchTrainingPlan(): Promise<TrainingPlan> {
    return this.run(async controller => {
      const { signal } = controller
      const html = await this.retry(signal, () => this.http.trainingPlan(controller))
      const plan = parseTrainingPlan(html)
      try {
        const index = await this.retry(signal, () => this.http.guidanceIndex(controller))
        const { token, fajhh } = parseGuidancePage(index)
        const details = await this.retry(signal, () => this.http.guidanceDetails(token, fajhh, controller))
        plan.guidance = parseGuidance(details, fajhh, plan.name)
      } catch (error) {
        // 指导性教学计划仅提供补充字段。缺失或与课组树不匹配时保留主页面结果。
        signal.throwIfAborted()
        if (error instanceof Error && error.message === 'AUTH_EXPIRED') throw error
      }
      signal.throwIfAborted()
      return plan
    })
  }

  startSync(onProgress?: (progress: SyncProgress) => void, term?: string): Promise<Semester> {
    return this.run(async controller => {
      const { signal } = controller
      const started = Date.now()
      let completed = 0
      let total = 0
      function report(phase: SyncProgress['phase'], currentCourse?: string) {
        onProgress?.({ phase, completed, total, currentCourse, elapsedMs: Date.now() - started })
      }

      report('index')
      const index = parseIndex(await this.retry(signal, () => this.http.index(controller)), term)
      const { zxjxjhh, zxjxjhm } = index
      report('schedule')
      const bellSchedule = await this.schedule(zxjxjhh, controller)
      report('list')
      const records = await this.list(zxjxjhh, controller)
      const dictionaries = mergeDictionaries(index.dictionaries, records)
      total = records.length
      report('details')

      // 工作者只在上一项完成后领取下一项，按原始索引保存以免并发乱序。
      const courses: CourseSection[] = new Array(total)
      let cursor = 0
      const worker = async () => {
        while (cursor < total) {
          signal.throwIfAborted()
          const i = cursor++
          const record = records[i]
          const json = await this.retry(signal, () => this.http.json('details', {
            planCode: zxjxjhh, courseCode: record.KCH, courseSequenceCode: record.KXH
          }, controller))
          signal.throwIfAborted()
          courses[i] = normalizeCourse(record, readDetails(json))
          completed++
          report('details', record.KCH + '-' + record.KXH)
        }
      }
      await Promise.all(Array.from({ length: Math.min(this.concurrency, total) }, worker))
      signal.throwIfAborted()
      report('saving')
      signal.throwIfAborted()
      this.db.refreshSemester({ zxjxjhh, zxjxjhm, courses, dictionaries, bellSchedule })
      report('done')
      return this.db.getCurrentSemester()!
    })
  }
}
