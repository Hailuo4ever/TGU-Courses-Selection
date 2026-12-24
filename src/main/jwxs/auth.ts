import { BrowserWindow, session } from 'electron'
import type { SessionStatus } from '../../shared/types'
import { INDEX_URL, JWXS_ORIGIN, JwxsHttp, type JwxsFetch } from './http'
import { parseSession } from './parse'
import { clearSession, loadSession, saveSession } from './savedSession'

const loginUrl = JWXS_ORIGIN + '/login'
const jwxsHost = new URL(JWXS_ORIGIN).hostname
const cookieFormat = '请粘贴 Cookie: k1=v1; k2=v2 或 k1=v1; k2=v2，不能只填裸值'

export function parseCookies(raw: string): Map<string, string> {
  const cookies = new Map<string, string>()
  const input = raw.trim().replace(/^Cookie:[ \t]*/i, '')
  if (/[\r\n]/.test(input)) throw new Error(cookieFormat)
  for (const piece of input.split(';')) {
    if (!piece.trim()) continue
    const equals = piece.indexOf('=')
    const name = piece.slice(0, equals).trim()
    const value = piece.slice(equals + 1).trim()
    if (equals <= 0 || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) || /[^\x21-\x7e]/.test(value)) {
      throw new Error(cookieFormat)
    }
    cookies.set(name, value)
  }
  if (!cookies.size) throw new Error(cookieFormat)
  return cookies
}

function schoolPage(raw: string): URL | null {
  if (!URL.canParse(raw)) return null
  const url = new URL(raw)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (url.hostname !== 'tiangong.edu.cn' && !url.hostname.endsWith('.tiangong.edu.cn')) return null
  return url
}

export class JwxsAuth {
  private readonly store = session.fromPartition('jwxs', { cache: false })
  readonly fetch: JwxsFetch = (url, init) => this.store.fetch(url, init)
  private readonly http = new JwxsHttp(this.fetch)
  private active?: { controller: AbortController, task: Promise<SessionStatus> }
  private clearing?: Promise<SessionStatus>

  constructor() {
    this.store.setPermissionCheckHandler(() => false)
    this.store.setPermissionRequestHandler((_contents, _permission, respond) => respond(false))
    this.store.on('will-download', event => event.preventDefault())
  }

  get busy(): boolean {
    return !!this.active || !!this.clearing
  }

  private async exclusive(
    action: 'check' | 'login', run: (controller: AbortController) => Promise<SessionStatus>
  ): Promise<SessionStatus> {
    if (this.busy) throw new Error('AUTH_BUSY')
    const controller = new AbortController()
    // 等待最终验证和保存完成再允许更新重启。登录窗口中途的导航探测不保存。
    const task = run(controller).then(async status => {
      if (!status.authenticated) return status
      if (controller.signal.aborted) return { authenticated: false, cancelled: true }
      const result = await this.remember(status, action)
      return controller.signal.aborted ? { authenticated: false, cancelled: true } : result
    })
    this.active = { controller, task }
    try {
      return await task
    } finally {
      this.active = undefined
    }
  }

  private async remember(status: SessionStatus, action: 'check' | 'login'): Promise<SessionStatus> {
    try {
      await saveSession(await this.store.cookies.get({ url: INDEX_URL }))
      return status
    } catch {
      // 仅复查时可保留原密文。切换账号后若写入失败，不能在下次启动时自动登录旧账号。
      if (action === 'login') {
        try {
          await clearSession()
        } catch {
          return { ...status, remembered: false, reason: '未能替换本机保存的账号，请注销本地会话后重试。' }
        }
      }
      return { ...status, remembered: false }
    }
  }

  private async probe(controller: AbortController): Promise<SessionStatus> {
    try {
      return parseSession(await this.http.index(controller))
    } catch (error) {
      if (error instanceof Error && error.message === 'AUTH_EXPIRED') return { authenticated: false, expired: true }
      return { authenticated: false, reason: '未能验证教务会话，请检查网络后重试' }
    }
  }

  getSessionStatus(): Promise<SessionStatus> {
    return this.exclusive('check', async controller => {
      const { cookies } = this.store
      let restoring = false
      try {
        // 手动检测和窗口重载时优先使用当前会话，避免用旧凭据覆盖服务器更新的值。
        if (!(await cookies.get({ url: INDEX_URL })).length) {
          const saved = await loadSession()
          if (!saved) return { authenticated: false }
          if (!saved.length) return this.expired()
          restoring = true
          for (const cookie of saved) {
            controller.signal.throwIfAborted()
            await cookies.set(cookie)
          }
        }
      } catch {
        // 下次检测应重新加载整组凭据，不能用写入到一半的 Cookie 判定会话失效。
        if (restoring) await this.store.clearData()
        return { authenticated: false, reason: '无法恢复本地教务会话，请重试或重新登录' }
      }
      const status = await this.probe(controller)
      return status.expired ? this.expired() : status
    })
  }

  openLoginWindow(parent: BrowserWindow): Promise<SessionStatus> {
    return this.exclusive('login', ({ signal }) => new Promise(resolve => {
      const child = new BrowserWindow({
        parent, title: '教务系统登录', width: 1050, height: 780, autoHideMenuBar: true,
        webPreferences: {
          session: this.store, contextIsolation: true, nodeIntegration: false, sandbox: true,
          devTools: false, spellcheck: false
        }
      })
      const page = child.webContents
      let probe: AbortController | undefined
      let finished = false
      function finish(result: SessionStatus) {
        if (finished) return
        finished = true
        signal.removeEventListener('abort', cancel)
        parent.off('closed', cancel)
        probe?.abort()
        resolve(result)
        if (!child.isDestroyed()) child.destroy()
      }
      function cancel() {
        finish({ authenticated: false, cancelled: true })
      }
      signal.addEventListener('abort', cancel, { once: true })
      parent.once('closed', cancel)
      child.once('closed', cancel)
      page.setWindowOpenHandler(() => ({ action: 'deny' }))
      page.on('will-navigate', event => {
        if (!schoolPage(event.url)) event.preventDefault()
      })
      page.on('will-redirect', event => {
        if (event.isMainFrame && !schoolPage(event.url)) event.preventDefault()
      })

      // 只观察顶层导航。由用户在教务原生页面完成认证，应用不读取表单或注入脚本。
      const navigate = (raw: string) => {
        probe?.abort()
        const url = schoolPage(raw)
        if (finished || url?.hostname !== jwxsHost || /^\/login(?:\/|$)/i.test(url.pathname)) return
        const current = probe = new AbortController()
        void this.probe(current).then(result => {
          if (!current.signal.aborted && result.authenticated) finish(result)
        })
      }
      page.on('did-navigate', (_, url) => navigate(url))
      page.on('did-navigate-in-page', (_, url, main) => { if (main) navigate(url) })
      page.once('render-process-gone', cancel)
      void child.loadURL(loginUrl).catch(error => {
        // 页面在首次加载完成前再次跳转时，Electron 也会中断第一次加载。
        if (error?.code !== 'ERR_ABORTED') finish({ authenticated: false, reason: '教务登录页加载失败' })
      })
    }))
  }

  loginWithCookie(rawCookie: string): Promise<SessionStatus> {
    return this.exclusive('login', async controller => {
      let pairs
      try {
        pairs = parseCookies(rawCookie)
      } catch {
        return { authenticated: false, reason: cookieFormat }
      }
      const { cookies } = this.store
      const url = JWXS_ORIGIN
      const previous = await cookies.get({ url: INDEX_URL })
      const backup = previous.map(cookie => ({
        url, name: cookie.name, value: cookie.value, path: cookie.path,
        domain: cookie.hostOnly ? undefined : cookie.domain, httpOnly: cookie.httpOnly,
        sameSite: cookie.sameSite, secure: cookie.secure, expirationDate: cookie.expirationDate
      }))
      const written: string[] = []
      let reason = '教务 Cookie 写入失败'
      try {
        // 校验只能使用新粘贴的凭据。旧会话仍有效时，不能让它替无效输入通过探测。
        for (const old of backup) {
          controller.signal.throwIfAborted()
          if (!old.domain && old.path === '/' && pairs.has(old.name)) continue
          await cookies.set({ ...old, value: '', expirationDate: 1 })
        }
        for (const [name, value] of pairs) {
          controller.signal.throwIfAborted()
          await cookies.set({ url, name, value, path: '/', httpOnly: true, secure: true })
          written.push(name)
        }
        const status = await this.probe(controller)
        if (status.authenticated) return status
        reason = status.reason ?? 'Cookie 无效或已过期，请重新登录教务系统'
      } catch {
        // 不回传可能包含 Cookie 内容的底层错误。
      }

      // 部分写入、探测失败时仅撤销本次修改，保留原有会话和其他站点数据。
      const added = written.filter(name => !backup.some(c => c.name === name && !c.domain && c.path === '/'))
      const cleanup = await Promise.allSettled(added.map(name => cookies.remove(url, name)))
      const restore = await Promise.allSettled(backup.map(old => cookies.set(old)))
      if ([...cleanup, ...restore].some(result => result.status === 'rejected')) {
        reason = 'Cookie 清理失败，请执行本地注销'
      }
      return { authenticated: false, reason }
    })
  }

  private async expired(): Promise<SessionStatus> {
    try {
      await clearSession(this.store)
      return { authenticated: false, expired: true }
    } catch {
      return { authenticated: false, expired: true, reason: '教务会话已过期，清理失败，请重试注销本地会话。' }
    }
  }

  logout(): Promise<SessionStatus> {
    if (this.clearing) return this.clearing
    this.active?.controller.abort()
    // 先等尚在写入或回滚的 Cookie 结束，以免注销后又恢复旧值。
    this.clearing = (async () => {
      await this.active?.task.catch(() => {})
      await clearSession(this.store)
      return { authenticated: false }
    })().finally(() => { this.clearing = undefined })
    return this.clearing
  }
}
