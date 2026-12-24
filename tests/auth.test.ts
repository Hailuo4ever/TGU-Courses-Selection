import { EventEmitter, once } from 'node:events'
import { readFileSync } from 'node:fs'
import { BrowserWindow, session, type Session } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { JwxsAuth, parseCookies } from '../src/main/jwxs/auth'
import type { JwxsFetch } from '../src/main/jwxs/http'

vi.mock('electron', () => ({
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

function setup() {
  const cookies = {
    get: vi.fn<Session['cookies']['get']>().mockResolvedValue([]),
    set: vi.fn<Session['cookies']['set']>().mockResolvedValue(undefined),
    remove: vi.fn<Session['cookies']['remove']>().mockResolvedValue(undefined)
  }
  const fetch = vi.fn<JwxsFetch>().mockImplementation(async () => new Response(html))
  const store = Object.assign(new EventEmitter(), {
    cookies, fetch, clearData: vi.fn(),
    setPermissionCheckHandler: vi.fn(), setPermissionRequestHandler: vi.fn()
  })
  vi.mocked(session.fromPartition).mockReturnValue(store as unknown as Session)
  const auth = new JwxsAuth()
  expect(session.fromPartition).toHaveBeenCalledWith('persist:jwxs', { cache: false })
  return { auth, store, cookies, fetch }
}

beforeEach(() => { vi.clearAllMocks() })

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
      [{ url: origin, name: 'k1', value: 'a==', path: '/', httpOnly: true }],
      [{ url: origin, name: 'k2', value: 'b', path: '/', httpOnly: true }]
    ])
    expect(fetch).toHaveBeenCalledWith(origin + '/student/teachingResources/courseCurriculum/index',
      expect.objectContaining({ method: 'GET', redirect: 'manual', credentials: 'include', cache: 'no-store' }))
    expect(cookies.remove).not.toHaveBeenCalled()
    fetch.mockResolvedValueOnce(expired())
    expect(await auth.getSessionStatus()).toEqual({ authenticated: false })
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

function open() {
  const context = setup()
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
