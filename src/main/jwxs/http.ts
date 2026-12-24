// 学校将 HTTP 请求重定向到 HTTPS，手动处理跳转的会话校验与同步请求必须直连 HTTPS。
export const JWXS_ORIGIN = 'https://jwxs.tiangong.edu.cn'
const curriculum = '/student/teachingResources/courseCurriculum'
const guidance = '/student/integratedQuery/instructionPlanQuery'
const paths = {
  index: curriculum + '/index',
  schedule: '/ajax/student/getSectionAndTime',
  list: curriculum + '/search',
  details: curriculum + '/searchCurriculum/callback',
  trainingPlan: '/student/integratedQuery/planCompletion/index',
  guidanceIndex: guidance + '/detail/index',
  guidanceDetails: guidance + '/:token/detail/callback'
} as const
export const INDEX_URL = JWXS_ORIGIN + paths.index

export type JwxsFetch = (url: string, init: RequestInit) => Promise<Response>
export class TransientError extends Error {}

// 识别到过期的同一时刻停止整个任务，不能等 Promise.all 的 catch 再停队列。
function expired(task: AbortController): never {
  task.abort(new Error('AUTH_EXPIRED'))
  throw task.signal.reason
}

async function readResponse(
  fetcher: JwxsFetch, url: string, init: RequestInit, task: AbortController
): Promise<string> {
  let response: Response
  try {
    response = await fetcher(url, init)
  } catch (error) {
    init.signal?.throwIfAborted()
    // Electron 45 的 Session.fetch 在 manual 模式下拒绝重定向，不提供 Location。
    if (error instanceof Error && error.message === 'Redirect was cancelled') {
      expired(task)
    }
    throw new TransientError('教务网络请求失败')
  }
  init.signal?.throwIfAborted()
  const { status } = response
  if (status !== 200) {
    void response.body?.cancel().catch(() => {})
    // 只读接口均无正常跳转。绝不跟随跳转发送会话信息。
    if ((status >= 300 && status < 400) || status === 401) expired(task)
    if (status >= 500 && status < 600) throw new TransientError(`HTTP ${status}`)
    throw new Error(`HTTP ${status}`)
  }
  try {
    return await response.text()
  } catch {
    throw new TransientError('教务响应读取失败')
  }
}

/** 仅提供规范中的只读资源，调用方不能传入任意网址或请求头。 */
export class JwxsHttp {
  constructor(private readonly fetcher: JwxsFetch, private readonly timeoutMs = 15_000) {}

  index(task: AbortController): Promise<string> {
    return this.request('index', {}, task)
  }

  trainingPlan(task: AbortController): Promise<string> {
    return this.request('trainingPlan', {}, task)
  }

  guidanceIndex(task: AbortController): Promise<string> {
    return this.request('guidanceIndex', {}, task)
  }

  async guidanceDetails(token: string, fajhh: string, task: AbortController): Promise<unknown> {
    if (!/^[\w-]+$/.test(token) || !/^\d+$/.test(fajhh)) throw new Error('TRAINING_PLAN_INVALID')
    const body = await this.request('guidanceDetails', { fajhh, showMode: 'all' }, task, token)
    return this.readJson(body, task)
  }

  async json(
    resource: 'schedule' | 'list' | 'details', params: Record<string, string>, task: AbortController
  ): Promise<unknown> {
    return this.readJson(await this.request(resource, params, task), task)
  }

  private readJson(body: string, task: AbortController): unknown {
    let json
    try {
      json = JSON.parse(body)
    } catch {
      if (/<title[^>]*>[^<]*登录/i.test(body)) expired(task)
      throw new Error('教务返回了无效的 JSON')
    }
    if (String(json?.status) === '203') throw new Error('URP_203 教务业务错误或无访问权限')
    return json
  }

  private async request(
    resource: keyof typeof paths, params: Record<string, string>, task: AbortController, token = ''
  ): Promise<string> {
    task.signal.throwIfAborted()
    const url = new URL(paths[resource].replace(':token', token), JWXS_ORIGIN)
    const post = resource === 'schedule' || resource === 'list' || resource === 'guidanceDetails'
    const html = resource === 'index' || resource === 'trainingPlan' || resource === 'guidanceIndex'
    const referrer = resource === 'guidanceDetails' ? JWXS_ORIGIN + paths.guidanceIndex : INDEX_URL
    const form = new URLSearchParams(params).toString()
    if (!post) url.search = form

    // 一次超时覆盖建立连接和读取响应体。即使底层未及时响应 abort 也能释放队列。
    const timeout = new AbortController()
    const signal = AbortSignal.any([task.signal, timeout.signal])
    const timer = setTimeout(() => timeout.abort(new TransientError('教务请求超时')), this.timeoutMs)
    let stop!: () => void
    const stopped = new Promise<never>((_, reject) => { stop = () => reject(signal.reason) })
    signal.addEventListener('abort', stop, { once: true })
    try {
      return await Promise.race([stopped, readResponse(this.fetcher, url.href, {
        method: post ? 'POST' : 'GET',
        body: post ? form : undefined,
        redirect: 'manual',
        credentials: 'include',
        cache: 'no-store',
        signal,
        referrer,
        headers: {
          'Cache-Control': 'no-cache, no-store',
          ...(html ? { Accept: 'text/html' } : {
            Accept: 'application/json, text/javascript, */*; q=0.01',
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'X-Requested-With': 'XMLHttpRequest',
            Origin: JWXS_ORIGIN,
            Referer: referrer
          })
        }
      }, task)])
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
    }
  }
}
