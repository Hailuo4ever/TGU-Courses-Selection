import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CourseDatabase } from '../src/main/db'
import { JwxsCrawler } from '../src/main/jwxs/crawler'
import type { SyncProgress } from '../src/shared/types'
import { sampleCourse, sampleDetails, sampleRecord } from './fixtures'
import databaseDetails from './fixtures/11610503-02.json'
import poetryDetails from './fixtures/00130292-01.json'
import guidance from './fixtures/guidance.json'

const origin = 'https://jwxs.tiangong.edu.cn'
const base = origin + '/student/teachingResources/courseCurriculum'
const index = base + '/index'
const schedule = origin + '/ajax/student/getSectionAndTime'
const list = base + '/search'
const details = base + '/searchCurriculum/callback'
const html = readFileSync(new URL('./fixtures/index.html', import.meta.url), 'utf8')
const term = sampleRecord.ZXJXJHH
let db: CourseDatabase

beforeEach(() => { db = new CourseDatabase(':memory:') })
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  db.close()
})

function page(records: unknown[], totalCount = records.length): Response {
  return Response.json({ records, pageContext: { totalCount } })
}

function sections(n: number) {
  return Array.from({ length: n }, (_, i) => ({ ...sampleRecord, KXH: String(i + 1).padStart(2, '0') }))
}

const expired = () => new Response(null, { status: 302, headers: { Location: '/login' } })
const unavailable = () => new Response(null, { status: 503 })

function pending(signal: AbortSignal) {
  return new Promise<Response>((_, reject) => {
    signal.throwIfAborted()
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
}

// 只接受规范列出的只读地址，记录真实 Request 以核对表单、请求头及取消信号。
type Route = (request: Request) => Response | Promise<Response>
function setup(routes: Record<string, Route> = {}, options?: ConstructorParameters<typeof JwxsCrawler>[2]) {
  const handlers: Record<string, Route> = {
    [index]: () => new Response(html),
    [schedule]: () => Response.json({ status: '203' }),
    [list]: () => page([sampleRecord]),
    [details]: () => Response.json([null]),
    ...routes
  }
  const requests: Request[] = []
  const crawler = new JwxsCrawler(db, async (url, init) => {
    const request = new Request(url, init)
    requests.push(request)
    return handlers[request.url.split('?')[0]](request)
  }, options)
  return { crawler, requests }
}

describe('独立抓取个人培养方案', () => {
  const root = origin + '/student/integratedQuery/'
  const tree = root + 'planCompletion/index'
  const guide = root + 'instructionPlanQuery/detail/index'
  const callback = root + 'instructionPlanQuery/ExampleV1/detail/callback'
  const planHtml = readFileSync(new URL('./fixtures/planCompletion.html', import.meta.url), 'utf8')
  const guideHtml = readFileSync(new URL('./fixtures/instructionPlan.html', import.meta.url), 'utf8')
  const routes = {
    [tree]: () => new Response(planHtml),
    [guide]: () => new Response(guideHtml),
    [callback]: () => Response.json(guidance)
  }

  it('只请求课组树和同一方案的指导计划，不同步教学班或改动课表', async () => {
    const { crawler, requests } = setup(routes)
    const refresh = vi.spyOn(db, 'refreshSemester')
    expect(requests).toHaveLength(0)
    const plan = await crawler.fetchTrainingPlan()
    expect(plan.courses).toHaveLength(3)
    expect(plan.guidance?.requiredCredits).toBe(120)
    expect(requests.map(r => [r.method, r.url])).toEqual([
      ['GET', tree], ['GET', guide], ['POST', callback]
    ])
    for (const request of requests) {
      expect(request.credentials).toBe('include')
      expect(request.redirect).toBe('manual')
      expect(request.cache).toBe('no-store')
    }
    expect(requests[2].headers.get('Referer')).toBe(guide)
    expect(Object.fromEntries(await requests[2].formData())).toEqual({ fajhh: guidance.planNum, showMode: 'all' })
    expect(refresh).not.toHaveBeenCalled()
    expect(crawler.running).toBe(false)
  })

  it.each([
    [tree, expired, 'AUTH_EXPIRED'],
    [tree, () => new Response('<html>课组树缺失</html>'), 'TRAINING_PLAN_INVALID'],
    [tree, () => Response.json({ status: 203 }), 'URP_203'],
    [guide, () => new Response('<title>登录</title>'), 'AUTH_EXPIRED'],
    [callback, expired, 'AUTH_EXPIRED']
  ] as const)('在 %s 返回错误时中断，不用部分结果掩盖会话失效', async (url, handle, error) => {
    const { crawler, requests } = setup({ ...routes, [url]: handle })
    await expect(crawler.fetchTrainingPlan()).rejects.toThrow(error)
    expect(requests.at(-1)?.url).toBe(url)
    expect(crawler.running).toBe(false)
  })

  it('指导计划入口不符合固定路径时不发出回调，保留主页面数据', async () => {
    const { crawler, requests } = setup({
      ...routes, [guide]: () => new Response(guideHtml.replace('ExampleV1', '../other'))
    })
    const plan = await crawler.fetchTrainingPlan()
    expect(plan.groups).toHaveLength(2)
    expect(plan.guidance).toBeNull()
    expect(requests).toHaveLength(2)
  })

  it('主页面遇到暂时故障时重试，指导计划与方案不符时不混入', async () => {
    let attempts = 0
    const { crawler } = setup({
      ...routes, [tree]: () => ++attempts === 1 ? unavailable() : new Response(planHtml),
      [callback]: () => Response.json({ ...guidance, famc: '其他方案' })
    }, { retryDelayMs: 1 })
    expect((await crawler.fetchTrainingPlan()).guidance).toBeNull()
    expect(attempts).toBe(2)
  })

  it('抓取期间互斥，补充查询中取消时立即停止并释放锁', async () => {
    const { crawler, requests } = setup({ ...routes, [callback]: req => pending(req.signal) })
    const result = crawler.fetchTrainingPlan()
    await expect(crawler.fetchTrainingPlan()).rejects.toThrow('SYNC_BUSY')
    await expect(crawler.startSync()).rejects.toThrow('SYNC_BUSY')
    await vi.waitFor(() => expect(requests).toHaveLength(3))
    expect(crawler.cancelSync()).toBe(true)
    await expect(result).rejects.toThrow('SYNC_CANCELLED')
    expect(requests[2].signal.aborted).toBe(true)
    expect(crawler.running).toBe(false)
  })
})

describe('同步指定或默认学期', () => {
  it('按所选学期请求作息、教学班及排课明细，使用教务选项中的名称入库', async () => {
    const spring = '2025-2026-2-1'
    const { crawler, requests } = setup({
      [list]: () => page([{ ...sampleRecord, ZXJXJHH: spring }])
    })
    await expect(crawler.startSync(undefined, spring)).resolves.toMatchObject({
      zxjxjhh: spring, zxjxjhm: '2025-2026学年春', total_courses: 1
    })
    expect((await requests[1].formData()).get('planNumber')).toBe(spring)
    expect((await requests[2].formData()).get('zxjxjhh')).toBe(spring)
    expect(new URL(requests[3].url).searchParams.get('planCode')).toBe(spring)
    expect(db.listCourses()[0].zxjxjhh).toBe(spring)
  })

  it('合并样例 A/B/C 与无排课班次，进度到达终点且仅写库一次', async () => {
    // §4 样例 B/C 的明细按规范还原。为测试字典补齐，额外构造同码跨类型和空白字段。
    const records = [
      sampleRecord,
      { ZXJXJHH: term, KCH: '11610503', KXH: '02', KCM: '数据库原理及应用' },
      { ZXJXJHH: term, KCH: '00130292', KXH: '01', KCM: '中华诗词之美（尔雅）', KKXSH: ' ', KKXSM: '忽略' },
      ...['666', '777', '04'].map(KXH => ({
        ZXJXJHH: term, KCH: '00999001', KXH, KCM: '实训', KKXSH: '90', KKXSM: '实践中心',
        KCLBDM: '90', KCLBMC: '实践课'
      }))
    ]
    const samples: Record<string, unknown> = {
      '11610123-04': sampleDetails, '11610503-02': databaseDetails, '00130292-01': poetryDetails,
      '00999001-666': [null], '00999001-777': [], '00999001-04': [[]]
    }
    const bells = db.getBellSchedule()
    bells[0].start_time = '08:10'
    const sectionTime = JSON.stringify(bells.map(p => ({
      period: p.period, startTime: p.start_time, endTime: p.end_time
    })))
    const { crawler, requests } = setup({
      [schedule]: () => Response.json({ status: 200, data: { sectionTime } }),
      [list]: () => page(records),
      [details]: req => {
        const query = new URL(req.url).searchParams
        return Response.json(samples[query.get('courseCode') + '-' + query.get('courseSequenceCode')])
      }
    })
    const refresh = vi.spyOn(db, 'refreshSemester')
    const progress: SyncProgress[] = []
    expect(requests).toHaveLength(0)
    const semester = await crawler.startSync(p => progress.push(p))
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(semester).toEqual(db.getCurrentSemester())
    expect(semester).toMatchObject({ zxjxjhh: term, zxjxjhm: '2026-2027学年秋', total_courses: 6 })
    expect(db.getBellSchedule()).toEqual(bells)
    expect(db.getDictionaries().map(d => [d.type, d.code, d.label])).toEqual([
      ['kkxsh', '01', '纺织'], ['kkxsh', '16', '计算机'], ['kkxsh', '90', '实践中心'],
      ['kclb', '10', '1专业课'], ['kclb', '8', '2公共必修课'], ['kclb', '9', '3通识选修课'], ['kclb', '90', '实践课']
    ])
    const [language, database, poetry, ...others] = db.listCourses()
    expect(language).toEqual(sampleCourse())
    expect(database).toMatchObject({
      teachers_norm: '', campuses: ['03'], xss: null,
      slots: [{ skxq: 2, skjc: 3 }, { skxq: 4, skjc: 7, skzc: '010101010101010100000000' }]
    })
    expect(poetry).toMatchObject({
      kch: '00130292', kxh: '01', bjh: null, xss: null, slots: [{ zcsm: '第2周', skjc: 9, jasm: 'A209' }]
    })
    for (const course of others) expect(course).toMatchObject({ slots: [], has_schedule: false })
    expect([...new Set(progress.map(p => p.phase))]).toEqual(['index', 'schedule', 'list', 'details', 'saving', 'done'])
    expect(progress.some(p => p.phase === 'details' && p.currentCourse && p.completed > 0)).toBe(true)
    expect(progress.at(-1)).toMatchObject({ completed: 6, total: 6, elapsedMs: expect.any(Number) })

    expect(requests.slice(3).map(r => [r.method, Object.fromEntries(new URL(r.url).searchParams)]))
      .toEqual(records.map(r => ['GET', { planCode: term, courseCode: r.KCH, courseSequenceCode: r.KXH }]))
  })

  it('四步请求携带动态选中的学期、标准表单和 AJAX 请求头，禁止自动跟随跳转', async () => {
    const body = html.replace(' selected>', '>').replace('2025-2026-2-1">', 'next" selected>')
    const { crawler, requests } = setup({
      [index]: () => new Response(body),
      [list]: () => page([{ ...sampleRecord, ZXJXJHH: 'next' }])
    })
    await expect(crawler.startSync()).resolves.toMatchObject({ zxjxjhh: 'next', zxjxjhm: '2025-2026学年春' })
    expect(requests.slice(0, 3).map(r => [r.method, r.url])).toEqual([
      ['GET', index], ['POST', schedule], ['POST', list]
    ])
    for (const request of requests) {
      expect(request.redirect).toBe('manual')
      expect(request.credentials).toBe('include')
      if (request.url === index) continue
      expect(request.headers.get('Accept')).toBe('application/json, text/javascript, */*; q=0.01')
      expect(request.headers.get('X-Requested-With')).toBe('XMLHttpRequest')
      expect(request.headers.get('Origin')).toBe(origin)
      expect(request.headers.get('Referer')).toBe(index)
      expect(request.headers.get('Content-Type')).toMatch(/^application\/x-www-form-urlencoded; charset=UTF-8$/i)
    }
    expect(Object.fromEntries(await requests[1].formData())).toEqual({ planNumber: 'next', ff: 'f', xqh: '01' })
    expect(Object.fromEntries(await requests[2].formData())).toEqual({
      zxjxjhh: 'next', kkxsh: '', kcm: '', kch: '', kxh: '', kclb: '', pageNum: '1', pageSize: '100000000'
    })
    expect(new URL(requests[3].url).searchParams.get('planCode')).toBe('next')
  })

  it.each([
    ['网络故障', () => { throw new TypeError('offline') }],
    ['业务错误', () => Response.json({ status: 203 })],
    ['不足十节', () => Response.json({ status: 200, data: { sectionTime: '[]' } })]
  ] as const)('作息接口%s时交由 SQLite 使用标准作息', async (_, response) => {
    const standard = db.getBellSchedule()
    const refresh = vi.spyOn(db, 'refreshSemester')
    const { crawler } = setup({ [schedule]: response }, { retryDelayMs: 1 })
    await crawler.startSync()
    expect(refresh.mock.calls[0][0].bellSchedule).toBeUndefined()
    expect(db.getBellSchedule()).toEqual(standard)
  })

  it('全量原始条数已达总数时不补页，重复教学班只拉取并保存一次', async () => {
    const { crawler, requests } = setup({ [list]: () => page([sampleRecord, sampleRecord]) })
    await expect(crawler.startSync()).resolves.toMatchObject({ total_courses: 1 })
    expect(requests.filter(r => r.url === list)).toHaveLength(1)
    expect(requests.filter(r => r.url.startsWith(details))).toHaveLength(1)
  })

  it('全量结果截断后按 500 条重拉各页，重叠班次计入原始总数且只请求一次明细', async () => {
    const records = sections(501)
    const pages: string[][] = []
    const { crawler, requests } = setup({
      [list]: async request => {
        const params = new URLSearchParams(await request.text())
        const size = params.get('pageSize')!
        const num = params.get('pageNum')!
        pages.push([size, num])
        if (size !== '500') return page(records.slice(0, 1), 502)
        return page(num === '1' ? records.slice(0, 500) : records.slice(499), 502)
      }
    })
    await crawler.startSync()
    expect(pages).toEqual([['100000000', '1'], ['500', '1'], ['500', '2']])
    const queries = requests.filter(r => r.url.startsWith(details))
    expect(queries).toHaveLength(501)
    expect(db.listCourses().map(c => c.kxh)).toEqual(records.map(r => r.KXH))
  })

  it.each([[undefined, 12], [50, 16], [3, 3]])('请求并发配置 %s 时实际峰值为 %i', async (concurrency, expected) => {
    let active = 0
    let peak = 0
    const { crawler } = setup({
      [list]: () => page(sections(25)),
      [details]: async () => {
        peak = Math.max(peak, ++active)
        await new Promise(resolve => setImmediate(resolve))
        active--
        return Response.json([])
      }
    }, { concurrency })
    await crawler.startSync()
    expect(peak).toBe(expected)
  })

  it('瞬时断网和 5xx 使用三次指数退避，恢复后只写入一份', async () => {
    vi.useFakeTimers()
    const attempts: number[] = []
    const { crawler } = setup({
      [details]: () => {
        attempts.push(Date.now())
        if (attempts.length === 1) throw new TypeError('offline')
        return attempts.length < 4 ? unavailable() : Response.json(sampleDetails)
      }
    }, { retryDelayMs: 10 })
    const result = crawler.startSync()
    await vi.advanceTimersByTimeAsync(100)
    await result
    expect(attempts.map(t => t - attempts[0])).toEqual([0, 10, 30, 70])
    expect(db.listCourses()).toEqual([sampleCourse()])
  })
})

describe('同步失败时保留旧学期、课程、字典、作息和方案', () => {
  function readAll() {
    return {
      semester: db.getCurrentSemester(), courses: db.listCourses(), dictionaries: db.getDictionaries(),
      bells: db.getBellSchedule(), plans: db.listPlans().map(p => ({ ...p, items: db.getPlanItems(p.id) }))
    }
  }

  let initial: ReturnType<typeof readAll>
  beforeEach(() => {
    const course = { ...sampleCourse(), zxjxjhh: 'old' }
    db.refreshSemester({
      zxjxjhh: 'old', zxjxjhm: '上学期', courses: [course],
      dictionaries: [{ type: 'kclb', code: '12', label: '旧类别', sort_order: 1 }]
    })
    db.addPlanItem(db.listPlans()[0].id, course, 'blue')
    initial = readAll()
    vi.spyOn(db, 'refreshSemester')
  })
  afterEach(() => {
    expect(db.refreshSemester).not.toHaveBeenCalled()
    expect(readAll()).toEqual(initial)
  })

  it('已选学期不再可用时不回退到默认学期，不请求作息或课程', async () => {
    const { crawler, requests } = setup()
    await expect(crawler.startSync(undefined, 'old')).rejects.toThrow('SEMESTER_UNAVAILABLE')
    expect(requests.map(r => r.url)).toEqual([index])
  })

  it.each([
    ['主页重定向', index, expired, 'AUTH_EXPIRED'],
    ['主页缺少表单', index, () => new Response('<title>登录</title>'), 'AUTH_EXPIRED'],
    ['作息重定向', schedule, expired, 'AUTH_EXPIRED'],
    ['Electron 拒绝重定向', details, () => { throw new Error('Redirect was cancelled') }, 'AUTH_EXPIRED'],
    ['列表报错', list, () => Response.json({ status: '203', msg: '无权查询' }), 'URP_203'],
    ['明细报错', details, () => Response.json({ status: 203, msg: '无权查询' }), 'URP_203']
  ] as const)('%s时立即停止且不重试', async (_, url, response, code) => {
    const { crawler, requests } = setup({ [url]: response }, { retryDelayMs: 1 })
    await expect(crawler.startSync()).rejects.toThrow(code)
    const sequence = [index, schedule, list, details]
    expect(requests.map(r => r.url.split('?')[0])).toEqual(sequence.slice(0, sequence.indexOf(url) + 1))
  })

  it.each([
    ['分页原始条数仍不足总数', () => page([sampleRecord, sampleRecord], 3)],
    ['混入其他学期', () => page([{ ...sampleRecord, ZXJXJHH: 'old' }])],
    ['课序号为数值', () => page([{ ...sampleRecord, KXH: 4 }])]
  ] as const)('列表%s时拒绝发起明细请求', async (_, response) => {
    const { crawler, requests } = setup({ [list]: response })
    await expect(crawler.startSync()).rejects.toThrow()
    expect(requests.some(r => r.url.startsWith(details))).toBe(false)
  })

  it.each([
    ['HTTP 400', 1, () => new Response(null, { status: 400 })],
    ['无效明细结构', 1, () => Response.json({})],
    ['持续断网', 4, () => { throw new TypeError('offline') }],
    ['持续超时', 4, (req: Request) => pending(req.signal)]
  ] as const)('%s 共发起 %i 次明细请求', async (_, expected, handler) => {
    const { crawler, requests } = setup({ [details]: handler }, { timeoutMs: 15, retryDelayMs: 1 })
    await expect(crawler.startSync()).rejects.toThrow()
    expect(requests.slice(3)).toHaveLength(expected)
  })

  it('并发中途 302 立即中止其他请求，不再派发新任务', async () => {
    const { crawler, requests } = setup({
      [list]: () => page(sections(8)),
      [details]: req => new URL(req.url).searchParams.get('courseSequenceCode') === '02' ? expired() : pending(req.signal)
    }, { concurrency: 2 })
    await expect(crawler.startSync()).rejects.toThrow('AUTH_EXPIRED')
    expect(requests.slice(3)).toHaveLength(2)
    expect(requests[3].signal.aborted).toBe(true)
  })

  it('302 与其他工作者的成功响应相邻时，识别过期后不能再发新请求', async () => {
    let detected = false
    let dispatchedAfterExpiry = 0
    const { crawler } = setup({
      [list]: () => page(sections(8)),
      [details]: async req => {
        if (detected) dispatchedAfterExpiry++
        if (!req.url.endsWith('01')) return Response.json([null])
        await Promise.resolve()
        await Promise.resolve()
        return Object.defineProperty(expired(), 'status', {
          get: () => { detected = true; return 302 }
        })
      }
    }, { concurrency: 3 })
    await expect(crawler.startSync()).rejects.toThrow('AUTH_EXPIRED')
    expect(detected).toBe(true)
    expect(dispatchedAfterExpiry).toBe(0)
  })

  it('中断退避等待后不遗留重试定时器', async () => {
    vi.useFakeTimers()
    const { crawler, requests } = setup({ [details]: unavailable }, { retryDelayMs: 5000 })
    const result = crawler.startSync()
    await vi.advanceTimersByTimeAsync(1)
    expect(requests.slice(3)).toHaveLength(1)
    expect(crawler.cancelSync()).toBe(true)
    await expect(result).rejects.toThrow('SYNC_CANCELLED')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('收到保存进度时取消，已抓齐的教学班也不入库', async () => {
    const { crawler } = setup()
    const result = crawler.startSync(p => {
      if (p.phase === 'saving') crawler.cancelSync()
    })
    await expect(result).rejects.toThrow('SYNC_CANCELLED')
  })

  it('拒绝重入，手动取消后中止全部在途明细并释放锁', async () => {
    const { crawler, requests } = setup({
      [list]: () => page(sections(8)),
      [details]: req => new URL(req.url).searchParams.get('courseSequenceCode') === '01' ? Response.json([]) : pending(req.signal)
    }, { concurrency: 2 })
    const result = crawler.startSync()
    await vi.waitFor(() => expect(requests.slice(3)).toHaveLength(3))
    await expect(crawler.startSync()).rejects.toThrow('SYNC_BUSY')
    expect(crawler.cancelSync()).toBe(true)
    await expect(result).rejects.toThrow('SYNC_CANCELLED')
    expect(requests.slice(3)).toHaveLength(3)
    expect(requests.slice(-2).every(req => req.signal.aborted)).toBe(true)
    expect(crawler.running).toBe(false)
    expect(crawler.cancelSync()).toBe(false)
  })
})
