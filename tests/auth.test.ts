import { EventEmitter, once } from 'node:events'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app, BrowserWindow, safeStorage, session, type Cookie, type Session } from 'electron'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { JwxsAuth, parseCookies } from '../src/main/jwxs/auth'
import type { JwxsFetch } from '../src/main/jwxs/http'

vi.mock('electron', () => ({
  app: { getPath: vi.fn() },
  safeStorage: {
    isAsyncEncryptionAvailable: vi.fn(), getSelectedStorageBackend: vi.fn(),
    encryptStringAsync: vi.fn(), decryptStringAsync: vi.fn()
  },
  session: { fromPartition: vi.fn() },
  BrowserWindow: vi.fn()
}))

const origin = 'https://jwxs.tiangong.edu.cn'
const html = readFileSync(new URL('./fixtures/index.html', import.meta.url), 'utf8')
const semesters = [
  { zxjxjhh: '2026-2027-1-1', zxjxjhm: '2026-2027学年秋' },
  { zxjxjhh: '2025-2026-2-1', zxjxjhm: '2025-2026学年春' }
]
const home = origin + '/student/home'
const expired = () => new Response(null, { status: 302, headers: { Location: '/login' } })
const valid: Cookie = {
  name: 'JSESSIONID', value: 'private-value', path: '/', httpOnly: true, sameSite: 'lax', session: true
}

function setup() {
  const jar = new Map<string, Cookie>()
  const cookies = {
    get: vi.fn<Session['cookies']['get']>().mockImplementation(async () => [...jar.values()]),
    set: vi.fn<Session['cookies']['set']>().mockImplementation(async cookie => {
      jar.set(cookie.name!, { ...valid, ...cookie, hostOnly: !cookie.domain })
    }),
    remove: vi.fn<Session['cookies']['remove']>().mockImplementation(async (_, name) => { jar.delete(name) })
  }
  const fetch = vi.fn<JwxsFetch>().mockImplementation(async () => new Response(html))
  const store = Object.assign(new EventEmitter(), {
    cookies, fetch, clearData: vi.fn(async () => jar.clear()),
    setPermissionCheckHandler: vi.fn(), setPermissionRequestHandler: vi.fn()
  })
  const legacy = {
    cookies: { get: vi.fn<Session['cookies']['get']>().mockResolvedValue([]) },
    clearData: vi.fn().mockResolvedValue(undefined)
  }
  vi.mocked(session.fromPartition).mockImplementation(partition =>
    (partition === 'jwxs' ? store : legacy) as unknown as Session)
  const auth = new JwxsAuth()
  expect(session.fromPartition).toHaveBeenCalledWith('jwxs', { cache: false })
  return { auth, store, cookies, fetch, jar, legacy }
}

beforeEach(() => {
  vi.clearAllMocks()
  const dir = mkdtempSync(join(tmpdir(), 'tgu-auth-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  vi.mocked(app.getPath).mockReturnValue(dir)
  vi.mocked(safeStorage.isAsyncEncryptionAvailable).mockResolvedValue(true)
  // 文件只应包含系统加密 API 返回的字节。真实的系统加密和跨进程解密由冒烟测试覆盖。
  const encrypted = new Map<string, string>()
  vi.mocked(safeStorage.encryptStringAsync).mockImplementation(async plain => {
    const key = 'opaque-' + encrypted.size
    encrypted.set(key, plain)
    return Buffer.from(key)
  })
  vi.mocked(safeStorage.decryptStringAsync).mockImplementation(async buffer => {
    const result = encrypted.get(buffer.toString())
    if (!result) throw new Error('private-value')
    return { result, shouldReEncrypt: false }
  })
})

describe('手动 Cookie 登录', () => {
  it('支持可选请求头、值中的等号、空白及尾分号', () => {
    expect([...parseCookies(' Cookie: k1=a==; k2=two; ')]).toEqual([['k1', 'a=='], ['k2', 'two']])
    expect([...parseCookies('k1=one; k2=two')]).toEqual([['k1', 'one'], ['k2', 'two']])
  })

  it.each(['', 'Cookie: ', 'bareValue', 'a=b; broken', '=value', 'a=b\r\nX: y', 'x y=z'])(
    '格式无效时不写入、不发请求（%#）', async raw => {
      const { auth, cookies, fetch } = setup()
      expect(await auth.loginWithCookie(raw)).toMatchObject({
        authenticated: false, reason: expect.stringContaining('k1=v1')
      })
      expect(cookies.set).not.toHaveBeenCalled()
      expect(fetch).not.toHaveBeenCalled()
    })

  it('只写入教务域，在独立会话验证并按需复查，注销仅清理这个分区', async () => {
    const { auth, store, cookies, fetch } = setup()
    expect(fetch).not.toHaveBeenCalled()
    fetch.mockResolvedValueOnce(new Response('<header>欢迎您，测试姓名！</header>' + html))
    const result = await auth.loginWithCookie('Cookie: k1=a==; k2=b')
    expect(result).toEqual({ authenticated: true, studentName: '测试姓名', semesters })
    expect(cookies.set.mock.calls).toEqual([
      [{ url: origin, name: 'k1', value: 'a==', path: '/', httpOnly: true, secure: true }],
      [{ url: origin, name: 'k2', value: 'b', path: '/', httpOnly: true, secure: true }]
    ])
    expect(fetch).toHaveBeenCalledWith(origin + '/student/teachingResources/courseCurriculum/index',
      expect.objectContaining({ method: 'GET', redirect: 'manual', credentials: 'include', cache: 'no-store' }))
    expect(cookies.remove).not.toHaveBeenCalled()
    expect(await auth.getSessionStatus()).toEqual({ authenticated: true, semesters })
    expect(await auth.logout()).toEqual({ authenticated: false })
    expect(store.clearData).toHaveBeenCalledOnce()
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['302', expired], ['缺表单', () => new Response('<select name="zxjxjhh"></select>')],
    ['缺学期', () => new Response('<form name="ktkbform"></form>')],
    ['非 200', () => new Response(html, { status: 201 })],
    ['断网', () => { throw new Error('private-value') }]
  ] as const)('校验失败时仅回滚本次写入，不回显敏感内容（%s）', async (_, response) => {
    const { auth, fetch, store, cookies } = setup()
    cookies.get.mockResolvedValueOnce([
      { name: 'a', value: 'previous', hostOnly: true, path: '/', httpOnly: true, sameSite: 'lax' }
    ])
    fetch.mockImplementationOnce(async () => response())
    const status = await auth.loginWithCookie('a=private-value; b=new')
    expect(status).toMatchObject({ authenticated: false, reason: expect.any(String) })
    expect(status.reason).not.toContain('private-value')
    expect(cookies.set).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'a', value: 'previous' }))
    expect(cookies.remove.mock.calls).toEqual([[origin, 'b']])
    expect(store.clearData).not.toHaveBeenCalled()
  })

  it('写入中途失败也回滚，且不转发 Electron 原始错误', async () => {
    const { auth, fetch, cookies } = setup()
    cookies.set.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('private-value'))
    const status = await auth.loginWithCookie('a=x; b=private-value')
    expect(status).toEqual({ authenticated: false, reason: '教务 Cookie 写入失败' })
    expect(cookies.remove.mock.calls).toEqual([[origin, 'a']])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('不能借用已登录的旧会话通过验证，失败后恢复旧会话', async () => {
    const { auth, fetch, cookies } = setup()
    const jar = new Map([['JSESSIONID', 'previous']])
    cookies.get.mockResolvedValueOnce([
      { name: 'JSESSIONID', value: 'previous', hostOnly: true, path: '/', sameSite: 'lax' }
    ])
    cookies.set.mockImplementation(async ({ name, value, expirationDate }) => {
      if (expirationDate && expirationDate < Date.now() / 1000) jar.delete(name!)
      else jar.set(name!, value!)
    })
    cookies.remove.mockImplementation(async (_, name) => { jar.delete(name) })
    fetch.mockImplementationOnce(async () => jar.has('JSESSIONID') ? new Response(html) : expired())
    expect((await auth.loginWithCookie('unrelated=invalid')).authenticated).toBe(false)
    expect([...jar]).toEqual([['JSESSIONID', 'previous']])
  })

  it('注销打断校验且在回滚之后清空分区，期间不能开启新登录', async () => {
    const { auth, fetch, cookies, store } = setup()
    const started = new Promise<void>(resolve => {
      fetch.mockImplementationOnce(() => {
        resolve()
        return new Promise(() => {})
      })
    })
    const pending = auth.loginWithCookie('a=x')
    await started
    const logout = auth.logout()
    await expect(auth.loginWithCookie('b=y')).rejects.toThrow('AUTH_BUSY')
    expect((await pending).authenticated).toBe(false)
    await logout
    expect(cookies.remove).toHaveBeenCalledBefore(store.clearData)
    expect(auth.busy).toBe(false)
  })
})

describe('记住最近一次验证通过的教务会话', () => {
  const file = () => join(app.getPath('userData'), 'jwxs-session.enc')

  it('空目录不访问教务，登录后只写密文，重启用教务返回的身份，注销后不再请求', async () => {
    const first = setup()
    expect(await first.auth.getSessionStatus()).toEqual({ authenticated: false })
    expect(first.fetch).not.toHaveBeenCalled()
    await first.auth.loginWithCookie('JSESSIONID=private-value')
    expect(readFileSync(file(), 'utf8')).toBe('opaque-0')
    const next = setup()
    next.fetch.mockResolvedValueOnce(new Response('<header>欢迎，张同学！</header>' + html))
    const result = await next.auth.getSessionStatus()
    expect(result).toEqual({ authenticated: true, studentName: '张同学', semesters })
    expect(next.cookies.set).toHaveBeenCalledWith(expect.objectContaining({
      name: valid.name, value: valid.value, url: origin, secure: true, httpOnly: true
    }))
    expect(next.cookies.set).toHaveBeenCalledBefore(next.fetch)
    expect(next.fetch).toHaveBeenCalledOnce()
    await next.auth.logout()
    expect(next.legacy.clearData).toHaveBeenCalled()
    expect(readdirSync(app.getPath('userData'))).toEqual([])
    const last = setup()
    expect(await last.auth.getSessionStatus()).toEqual({ authenticated: false })
    expect(last.fetch).not.toHaveBeenCalled()
  })

  it('迁移旧分区时限定到教务主机，保存校验后服务器更新的 Cookie', async () => {
    const first = setup()
    first.legacy.cookies.get.mockResolvedValueOnce([{ ...valid, domain: '.tiangong.edu.cn' }])
    first.fetch.mockImplementationOnce(async () => {
      first.jar.set(valid.name, { ...valid, value: 'rotated' })
      return new Response(html)
    })
    await first.auth.getSessionStatus()
    expect(first.legacy.cookies.get).toHaveBeenCalledWith({ url: origin + '/student/teachingResources/courseCurriculum/index' })
    expect(first.cookies.set.mock.calls[0][0]).not.toHaveProperty('domain')
    expect(first.legacy.clearData).toHaveBeenCalledOnce()
    const next = setup()
    await next.auth.getSessionStatus()
    expect(next.legacy.cookies.get).not.toHaveBeenCalled()
    expect(next.jar.get(valid.name)?.value).toBe('rotated')
  })

  it('本地有明确期限的 Cookie 到期后不再发送，清除过期文件', async () => {
    const first = setup()
    const now = Date.now()
    first.jar.set(valid.name, { ...valid, session: false, expirationDate: now / 1000 + 60 })
    await first.auth.getSessionStatus()
    const next = setup()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 61_000)
    try {
      expect(await next.auth.getSessionStatus()).toEqual({ authenticated: false, expired: true })
      expect(next.fetch).not.toHaveBeenCalled()
      expect(readdirSync(app.getPath('userData'))).toEqual([])
    } finally {
      clock.mockRestore()
    }
  })

  it('中途写入失败后可重试整个会话，不能用部分 Cookie 校验', async () => {
    await setup().auth.loginWithCookie('JSESSIONID=private-value; route=example')
    const { cookies, auth, jar, fetch } = setup()
    cookies.set.mockImplementationOnce(async () => { jar.set(valid.name, valid) })
      .mockRejectedValueOnce(new Error('private-value'))
    expect(await auth.getSessionStatus()).toEqual({ authenticated: false, reason: expect.any(String) })
    expect(jar.size).toBe(0)
    expect(fetch).not.toHaveBeenCalled()
    expect((await auth.getSessionStatus()).authenticated).toBe(true)
    expect([...jar.keys()]).toEqual([valid.name, 'route'])
  })

  it('失败的切换不替换原凭据，成功后仅恢复新账号', async () => {
    const first = setup()
    await first.auth.loginWithCookie('JSESSIONID=old')
    first.fetch.mockResolvedValueOnce(expired())
    expect((await first.auth.loginWithCookie('JSESSIONID=invalid')).authenticated).toBe(false)
    const next = setup()
    await next.auth.getSessionStatus()
    expect(next.jar.get(valid.name)?.value).toBe('old')
    await next.auth.loginWithCookie('JSESSIONID=new')
    const last = setup()
    await last.auth.getSessionStatus()
    expect(last.jar.get(valid.name)?.value).toBe('new')
  })

  it.each([expired, () => new Response(null, { status: 401 }), () => new Response('<title>教务登录</title>')])(
    '教务确认过期时清除已保存的凭据（%#）', async response => {
      await setup().auth.loginWithCookie('JSESSIONID=private-value')
      const next = setup()
      next.fetch.mockResolvedValueOnce(response())
      expect(await next.auth.getSessionStatus()).toEqual({ authenticated: false, expired: true })
      expect(next.jar.size).toBe(0)
      expect(readdirSync(app.getPath('userData'))).toEqual([])
    })

  it('临时断网、服务维护不冒充登录成功或抹掉凭据，可以重试', async () => {
    await setup().auth.loginWithCookie('JSESSIONID=private-value')
    const next = setup()
    next.fetch.mockRejectedValueOnce(new Error('private-value')).mockResolvedValueOnce(new Response('系统维护'))
    for (let i = 0; i < 2; i++) {
      const result = await next.auth.getSessionStatus()
      expect(result).toEqual({ authenticated: false, reason: expect.any(String) })
      expect(result.reason).not.toContain('private-value')
      expect(readFileSync(file(), 'utf8')).toBe('opaque-0')
    }
    expect((await setup().auth.getSessionStatus()).authenticated).toBe(true)
  })

  it('无法解密时可手动登录，无法加密时不回退到明文或上个账号', async () => {
    writeFileSync(file(), 'broken')
    const { auth, fetch } = setup()
    const result = await auth.getSessionStatus()
    expect(result.authenticated).toBe(false)
    expect(result.reason).not.toContain('private-value')
    expect(fetch).not.toHaveBeenCalled()
    vi.mocked(safeStorage.isAsyncEncryptionAvailable).mockResolvedValue(false)
    expect(await auth.loginWithCookie('JSESSIONID=new')).toEqual({ authenticated: true, semesters, remembered: false })
    expect(safeStorage.encryptStringAsync).not.toHaveBeenCalled()
    expect(readdirSync(app.getPath('userData'))).toEqual([])
  })

  it('复查后写入失败保留原密文，切换账号后写入失败清除原密文', async () => {
    await setup().auth.loginWithCookie('JSESSIONID=old')
    const { auth } = setup()
    vi.mocked(safeStorage.encryptStringAsync).mockRejectedValue(new Error('private-value'))
    expect(await auth.getSessionStatus()).toEqual({ authenticated: true, semesters, remembered: false })
    expect(readFileSync(file(), 'utf8')).toBe('opaque-0')
    expect(await auth.loginWithCookie('JSESSIONID=new')).toEqual({ authenticated: true, semesters, remembered: false })
    expect(readdirSync(app.getPath('userData'))).toEqual([])
  })

  it('保存期间阻止重启，注销会等待写入结束再删除', async () => {
    const { auth } = setup()
    let finish!: (result: Buffer) => void
    const writing = new Promise<void>(resolve => {
      vi.mocked(safeStorage.encryptStringAsync).mockImplementationOnce(async () => {
        resolve()
        return new Promise<Buffer>(done => { finish = done })
      })
    })
    const login = auth.loginWithCookie('JSESSIONID=private-value')
    await writing
    expect(auth.busy).toBe(true)
    const logout = auth.logout()
    finish(Buffer.from('encrypted'))
    expect(await login).toEqual({ authenticated: false, cancelled: true })
    await logout
    expect(auth.busy).toBe(false)
    expect(readdirSync(app.getPath('userData'))).toEqual([])
  })
})

function open() {
  const context = setup()
  context.jar.set(valid.name, valid)
  const parent = new EventEmitter()
  const page = Object.assign(new EventEmitter(), { setWindowOpenHandler: vi.fn() })
  const child = Object.assign(new EventEmitter(), {
    webContents: page, loadURL: vi.fn().mockResolvedValue(undefined),
    isDestroyed: () => false, destroy: vi.fn(() => child.emit('closed'))
  })
  vi.mocked(BrowserWindow).mockImplementation(function () { return child as unknown as BrowserWindow })
  const result = context.auth.openLoginWindow(parent as unknown as BrowserWindow)
  return { ...context, parent, child, page, result }
}

describe('独立教务登录窗口', () => {
  it('无应用 preload，阻止无关导航和弹窗，只在进入教务内页后探测并自动关闭', async () => {
    const { parent, child, page, store, fetch, result } = open()
    const options = vi.mocked(BrowserWindow).mock.calls[0][0]!
    expect(options.parent).toBe(parent)
    expect(options.webPreferences).toMatchObject({
      session: store, contextIsolation: true, nodeIntegration: false, sandbox: true
    })
    expect(options.webPreferences).not.toHaveProperty('preload')
    expect(child.loadURL).toHaveBeenCalledWith(origin + '/login')
    expect(page.setWindowOpenHandler.mock.calls[0][0]({})).toEqual({ action: 'deny' })
    const preventDefault = vi.fn()
    for (const url of [origin + '/login?redirect=1', 'https://sso.tiangong.edu.cn/auth']) {
      page.emit('will-navigate', { url, preventDefault })
      page.emit('did-navigate', {}, url)
    }
    page.emit('did-navigate-in-page', {}, home, false)
    expect(preventDefault).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    page.emit('will-navigate', { url: 'file:///test.html', preventDefault })
    page.emit('will-redirect', { url: origin + '.example.org', isMainFrame: true, preventDefault })
    expect(preventDefault).toHaveBeenCalledTimes(2)
    page.emit('did-navigate', {}, home)
    expect(await result).toEqual({ authenticated: true, semesters })
    expect(fetch).toHaveBeenCalledOnce()
    expect(fetch).toHaveBeenCalledWith(origin + '/student/teachingResources/courseCurriculum/index',
      expect.objectContaining({ redirect: 'manual', credentials: 'include' }))
    expect(child.destroy).toHaveBeenCalledOnce()
    expect(parent.listenerCount('closed')).toBe(0)
  })

  it('探测未通过时允许继续登录，后续顶层导航可再次验证', async () => {
    const { page, child, fetch, result } = open()
    fetch.mockResolvedValueOnce(expired())
    page.emit('did-navigate', {}, home)
    await new Promise(resolve => setImmediate(resolve))
    expect(child.destroy).not.toHaveBeenCalled()
    page.emit('did-navigate-in-page', {}, home + '#next', true)
    expect(await result).toEqual({ authenticated: true, semesters })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it.each(['手动关闭', '父窗退出', '注销'])('%s时取消待处理探测并及时返回', async action => {
    const { auth, child, page, parent, fetch, result } = open()
    fetch.mockImplementationOnce(() => new Promise(() => {}))
    page.emit('did-navigate', {}, home)
    const closed = once(child, 'closed')
    if (action === '手动关闭') child.emit('closed')
    if (action === '父窗退出') parent.emit('closed')
    if (action === '注销') await auth.logout()
    await closed
    expect(await result).toEqual({ authenticated: false, cancelled: true })
    expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true)
    expect(auth.busy).toBe(false)
  })
})
