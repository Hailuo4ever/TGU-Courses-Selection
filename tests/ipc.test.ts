import { existsSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  contextBridge, dialog, ipcMain, ipcRenderer, type BrowserWindow, type IpcMainInvokeEvent
} from 'electron'
import { expect, it, onTestFinished, vi } from 'vitest'
import { CourseDatabase } from '../src/main/db'
import { registerIpc } from '../src/main/ipc'
import { parseTrainingPlan } from '../src/main/jwxs/trainingPlan'
import { parseTrainingSnapshot } from '../src/shared/trainingSnapshot'
import { channels, type PlannerApi, type SyncProgress } from '../src/shared/types'
import '../src/preload'
import { sampleCourse } from './fixtures'

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    contextBridge: { exposeInMainWorld: vi.fn() },
    dialog: { showSaveDialog: vi.fn(), showOpenDialog: vi.fn() },
    ipcMain: { handle: vi.fn() },
    ipcRenderer: Object.assign(new EventEmitter(), { invoke: vi.fn() })
  }
})

const api: PlannerApi = vi.mocked(contextBridge.exposeInMainWorld).mock.calls[0][1]
const page = 'file:///D:/planner/index.html'

// 将真实的 preload 桥接到主进程处理器，只替换 Electron 的传输层和教务服务。
function setup() {
  const db = new CourseDatabase(':memory:')
  onTestFinished(() => {
    db.close()
    ipcRenderer.removeAllListeners()
  })
  const frame = { url: page + '?theme=light#plan', isDestroyed: () => false }
  const sender = {
    mainFrame: frame, isDestroyed: () => false,
    send: vi.fn((name: string, data: unknown) => ipcRenderer.emit(name, { sender: ipcRenderer }, data))
  }
  const win = { webContents: sender, isDestroyed: () => false }
  const auth = {
    busy: false, getSessionStatus: vi.fn(), openLoginWindow: vi.fn(),
    loginWithCookie: vi.fn(), logout: vi.fn()
  }
  const crawler = { running: false, fetchTrainingPlan: vi.fn(), startSync: vi.fn().mockResolvedValue(undefined), cancelSync: vi.fn() }
  const updater = {
    version: '0.3.0', check: vi.fn(), download: vi.fn(), cancel: vi.fn(), install: vi.fn()
  }
  vi.mocked(ipcMain.handle).mockClear()
  vi.mocked(dialog.showOpenDialog).mockReset()
  vi.mocked(dialog.showSaveDialog).mockReset()
  registerIpc(db, page, () => win as unknown as BrowserWindow, auth, crawler, updater)
  const handlers = new Map(vi.mocked(ipcMain.handle).mock.calls)
  const event = { sender, senderFrame: frame }
  vi.mocked(ipcRenderer.invoke).mockImplementation(async (name, ...args) =>
    handlers.get(name)!(event as unknown as IpcMainInvokeEvent, ...args))
  return { db, frame, win, sender, auth, crawler, updater, handlers, event }
}

it('更新只接收主窗口操作，不允许页面指定下载源或本地路径，同步时不重启', async () => {
  const { updater, crawler, frame } = setup()
  const listener = vi.fn()
  const stop = api.onUpdateProgress(listener)
  expect(await api.getAppVersion()).toBe('0.3.0')
  updater.download.mockImplementation(send => {
    send({ status: 'downloading', received: 1 })
    frame.url = 'about:blank'
    send({ status: 'downloading', received: 2 })
  })
  // @ts-expect-error preload 丢弃额外参数
  await api.downloadUpdate('https://example.org/', 'D:/')
  expect(updater.download).toHaveBeenCalledWith(expect.any(Function))
  expect(listener).toHaveBeenCalledTimes(1)
  stop()
  expect(ipcRenderer.listenerCount(channels.onUpdateProgress)).toBe(0)
  frame.url = page
  crawler.running = true
  expect(await api.installUpdate()).toMatchObject({ status: 'error' })
  expect(updater.install).not.toHaveBeenCalled()
})

it('允许主页面查询参数和锚点变化，桥接数据库查询和方案读写', async () => {
  const { db, handlers, crawler } = setup()
  expect([...handlers.keys()].sort()).toEqual(
    Object.values(channels).filter(name => name !== channels.onSyncProgress && name !== channels.onUpdateProgress).sort())
  const course = sampleCourse()
  db.refreshSemester({
    zxjxjhh: course.zxjxjhh, zxjxjhm: '2026-2027学年秋', courses: [course], dictionaries: []
  })
  expect(await api.getCurrentSemester()).toEqual(db.getCurrentSemester())
  expect(await api.listCourses()).toEqual([course])
  const { id } = await api.createPlan(' B ')
  await api.addPlanItem(id, course, 'blue')
  const clone = await api.clonePlan(id, 'C')
  expect(await api.getPlanItems(clone.id)).toMatchObject([{ kxh: '04', color_seed: 'blue' }])
  expect((await api.renamePlan(clone.id, 'D')).name).toBe('D')
  expect(await api.removePlanItem(id, course)).toBe(true)
  expect(await api.deletePlan(id)).toBe(true)
  expect(await api.listPlans()).toEqual(db.listPlans())
  expect(crawler.startSync).not.toHaveBeenCalled()
})

it('所有请求都拦截同 URL 的其他窗口、子帧、外部页面和已销毁的窗口', async () => {
  const { event, frame, sender, handlers, win } = setup()
  const child = { ...sender, mainFrame: { ...frame } }
  for (const handler of handlers.values()) {
    for (const untrusted of [
      { sender: child, senderFrame: child.mainFrame }, { sender, senderFrame: { ...frame } }
    ]) {
      expect(() => handler(untrusted as unknown as IpcMainInvokeEvent)).toThrow('拒绝')
    }
  }
  event.senderFrame.url = 'https://jwxs.tiangong.edu.cn/login#' + page
  await expect(api.openLoginWindow()).rejects.toThrow('拒绝')
  frame.url = page
  win.isDestroyed = () => true
  await expect(api.health()).rejects.toThrow('拒绝')
})

it('拒绝来自无类型调用方的非法参数', async () => {
  const { auth } = setup()
  await expect(api.createPlan('  ')).rejects.toThrow('非空字符串')
  // @ts-expect-error 不能从数字课序号推断前导零
  await expect(api.addPlanItem('id', { ...sampleCourse(), kxh: 4 })).rejects.toThrow('非空字符串')
  // @ts-expect-error Cookie 输入须是字符串
  await expect(api.loginWithCookie({})).rejects.toThrow('Cookie 格式无效')
  expect(auth.loginWithCookie).not.toHaveBeenCalled()
})

it('批量创建课表只接收当前同步版本和教学班键，拒绝多余参数、错误类型和不合理条数', async () => {
  const { db } = setup()
  const course = sampleCourse()
  const { zxjxjhh, kch, kxh } = course
  const key = { zxjxjhh, kch, kxh }
  db.refreshSemester({ zxjxjhh, zxjxjhm: '2026-2027学年秋', courses: [course], dictionaries: [] })
  const syncedAt = db.getCurrentSemester()!.synced_at
  const before = db.listPlans()
  await expect(api.createSchedule(' ', syncedAt, [key])).rejects.toThrow('非空字符串')
  await expect(api.createSchedule('新课表', '', [key])).rejects.toThrow('非空字符串')
  // @ts-expect-error 不允许通过额外参数指定目标方案
  await expect(api.createSchedule('新课表', syncedAt, [key], before[0].id)).rejects.toThrow('参数数量')
  for (const rows of [[], Array(257).fill(key)]) {
    await expect(api.createSchedule('新课表', syncedAt, rows)).rejects.toThrow('1–256')
  }
  // @ts-expect-error 数值课序号已经丢失了前导零
  await expect(api.createSchedule('新课表', syncedAt, [{ ...key, kxh: 4 }])).rejects.toThrow('教学班键')
  await expect(api.createSchedule('新课表', syncedAt, [course])).rejects.toThrow('教学班键')
  expect(await api.listPlans()).toEqual(before)
  const plan = await api.createSchedule(' 新课表 ', syncedAt, [key])
  expect(plan).toMatchObject({ name: '新课表', zxjxjhh })
  expect(await api.getPlanItems(plan.id)).toMatchObject([{ ...key, missing: false }])
})

it('登录使用主窗口作为父窗口，与同步互斥，注销先停止同步', async () => {
  const { auth, crawler, win } = setup()
  await api.openLoginWindow()
  expect(auth.openLoginWindow).toHaveBeenCalledWith(win)
  auth.busy = true
  await expect(api.installUpdate()).resolves.toMatchObject({ status: 'error' })
  await expect(api.startSync()).rejects.toThrow('AUTH_BUSY')
  expect(crawler.startSync).not.toHaveBeenCalled()
  auth.busy = false
  crawler.running = true
  await expect(api.getSessionStatus()).rejects.toThrow('SYNC_BUSY')
  await expect(api.openLoginWindow()).rejects.toThrow('SYNC_BUSY')
  await expect(api.loginWithCookie('a=b')).rejects.toThrow('SYNC_BUSY')
  await api.logout()
  expect(crawler.cancelSync).toHaveBeenCalledBefore(auth.logout)
})

it.each(['startSync', 'fetchTrainingPlan'] as const)('%s 只在教务会话过期时清除凭据', async action => {
  const { auth, crawler } = setup()
  crawler[action].mockRejectedValueOnce(new Error('教务网络请求失败')).mockRejectedValueOnce(new Error('AUTH_EXPIRED'))
  await expect(api[action]()).rejects.toThrow('教务网络请求失败')
  expect(auth.logout).not.toHaveBeenCalled()
  await expect(api[action]()).rejects.toThrow('AUTH_EXPIRED')
  expect(auth.logout).toHaveBeenCalledOnce()
})

it('清理失败仍通知页面登录已失效，不回传底层错误', async () => {
  const { auth, crawler } = setup()
  crawler.startSync.mockRejectedValueOnce(new Error('AUTH_EXPIRED'))
  auth.logout.mockRejectedValueOnce(new Error('private-value'))
  await expect(api.startSync()).rejects.toThrow(/^AUTH_EXPIRED SESSION_CLEAR_FAILED$/)
})

it('同步只允许省略学期或传入一个有效的学期号，保留前导零', async () => {
  const { crawler } = setup()
  for (const invalid of ['', ' ', ' 01', 1, null, {}]) {
    // @ts-expect-error 模拟无类型调用方
    await expect(api.startSync(invalid)).rejects.toThrow('SEMESTER_UNAVAILABLE')
  }
  // @ts-expect-error 不接受额外学期
  await expect(api.startSync('01', '02')).rejects.toThrow('SEMESTER_UNAVAILABLE')
  expect(crawler.startSync).not.toHaveBeenCalled()
  await api.startSync('01')
  expect(crawler.startSync).toHaveBeenCalledWith(expect.any(Function), '01')
})

it('独立获取个人培养方案，只允许无参数调用，与登录和课程同步互斥', async () => {
  const { auth, crawler } = setup()
  // @ts-expect-error 渲染层不能指定教务地址或学生身份
  await expect(api.fetchTrainingPlan('https://example.org/')).rejects.toThrow('不接受参数')
  auth.busy = true
  await expect(api.fetchTrainingPlan()).rejects.toThrow('AUTH_BUSY')
  auth.busy = false
  crawler.running = true
  await expect(api.fetchTrainingPlan()).rejects.toThrow('SYNC_BUSY')
  expect(crawler.fetchTrainingPlan).not.toHaveBeenCalled()
  crawler.running = false
  const plan = { courses: [{ kch: '00130292' }] }
  crawler.fetchTrainingPlan.mockResolvedValue(plan)
  await expect(api.fetchTrainingPlan()).resolves.toEqual(plan)
  expect(crawler.fetchTrainingPlan.mock.calls).toEqual([[]])
  expect(crawler.startSync).not.toHaveBeenCalled()
})

it('获取个人培养方案期间主窗口跳转，拒绝返回个人数据', async () => {
  const { crawler, frame } = setup()
  crawler.fetchTrainingPlan.mockResolvedValue({ courses: [] })
  const pending = api.fetchTrainingPlan()
  frame.url = 'https://example.org/'
  await expect(pending).rejects.toThrow('拒绝')
})

it('进度只传数据，取消订阅仅移除对应监听，主窗跳转后停止推送', async () => {
  const { crawler, sender, frame } = setup()
  const progress: SyncProgress = { phase: 'details', completed: 1, total: 2, elapsedMs: 20 }
  const first = vi.fn()
  const second = vi.fn()
  const unsubscribe = api.onSyncProgress(first)
  api.onSyncProgress(second)
  crawler.startSync.mockImplementation(async (send: (p: SyncProgress) => void) => {
    send(progress)
    expect(unsubscribe()).toBeUndefined()
    send(progress)
    frame.url = 'https://example.org/'
    send(progress)
  })
  await api.startSync()
  expect(first.mock.calls).toEqual([[progress]])
  expect(second.mock.calls).toEqual([[progress], [progress]])
  expect(sender.send).toHaveBeenCalledTimes(2)
})

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
)

function setupFiles() {
  const ipc = setup()
  const course = sampleCourse()
  ipc.db.refreshSemester({
    zxjxjhh: course.zxjxjhh, zxjxjhm: '2026-2027学年秋', courses: [course], dictionaries: []
  })
  const [plan] = ipc.db.listPlans()
  ipc.db.addPlanItem(plan.id, course)
  const dir = mkdtempSync(join(tmpdir(), 'tgu-io-'))
  const jsonPath = join(dir, 'plan.json')
  const pngPath = join(dir, 'plan.png')
  onTestFinished(() => {
    for (const file of [jsonPath, pngPath]) if (existsSync(file)) unlinkSync(file)
    rmdirSync(dir)
  })
  return { ...ipc, id: plan.id, dir, jsonPath, pngPath }
}

it('文件对话框绑定主窗口，真实磁盘 PNG、JSON 保存及导入新方案', async () => {
  const { win, id, pngPath, jsonPath } = setupFiles()
  vi.mocked(dialog.showSaveDialog)
    .mockResolvedValueOnce({ canceled: false, filePath: pngPath })
    .mockResolvedValueOnce({ canceled: false, filePath: jsonPath })
  vi.mocked(dialog.showOpenDialog).mockResolvedValue({ canceled: false, filePaths: [jsonPath] })
  expect(await api.exportPlanPng(id, new Uint8Array(png))).toBe(true)
  expect(dialog.showSaveDialog).toHaveBeenCalledWith(win, expect.objectContaining({
    filters: [expect.objectContaining({ extensions: ['png'] })]
  }))
  expect(readFileSync(pngPath)).toEqual(png)
  expect(await api.exportPlanJson(id)).toBe(true)
  expect(JSON.parse(readFileSync(jsonPath, 'utf8')).items).toEqual([
    { kch: '11610123', kxh: '04', color_seed: null }
  ])
  const imported = await api.importPlanJson()
  expect(dialog.showOpenDialog).toHaveBeenCalledWith(win, expect.objectContaining({
    filters: [expect.objectContaining({ extensions: ['json'] })], properties: ['openFile']
  }))
  expect(imported?.id).not.toBe(id)
  expect(await api.getPlanItems(imported!.id)).toMatchObject([{ kxh: '04', missing: false }])
})

it('取消文件选择不写盘、不新建，后端拒绝删除末套方案', async () => {
  const { id } = setupFiles()
  vi.mocked(dialog.showSaveDialog).mockResolvedValue({ canceled: true, filePath: '' })
  vi.mocked(dialog.showOpenDialog).mockResolvedValue({ canceled: true, filePaths: [] })
  expect(await api.exportPlanPng(id, png)).toBe(false)
  expect(await api.exportPlanJson(id)).toBe(false)
  expect(await api.importPlanJson()).toBeNull()
  expect(await api.deletePlan(id)).toBe(false)
  expect(await api.listPlans()).toHaveLength(1)
})

it('保存修改后的个人培养方案，只写入可重新导入的字段，不访问教务或更改课表', async () => {
  const { win, crawler, jsonPath, pngPath, id } = setupFiles()
  const before = await api.getPlanItems(id)
  const plan = parseTrainingPlan(readFileSync(new URL('./fixtures/planCompletion.html', import.meta.url), 'utf8'))
  plan.name = '计算机/示例'
  plan.courses[0] = { ...plan.courses[0], kch: '00123', kcm: '概率论与数理统计', xf: 3.5 }
  const data = { ...plan, studentId: 'DEMO_ONLY', courses: plan.courses.map(row => ({ ...row, score: 90 })) }
  // @ts-expect-error 不允许页面附带保存路径
  await expect(api.exportTrainingPlan(data, jsonPath)).rejects.toThrow('参数数量')
  await expect(api.exportTrainingPlan({ ...data, courses: [] })).rejects.toThrow('个人培养方案格式')
  expect(dialog.showSaveDialog).not.toHaveBeenCalled()
  vi.mocked(dialog.showSaveDialog)
    .mockResolvedValueOnce({ canceled: true, filePath: jsonPath })
    .mockResolvedValueOnce({ canceled: false, filePath: pngPath })
    .mockResolvedValueOnce({ canceled: false, filePath: jsonPath })
  expect(await api.exportTrainingPlan(data)).toBe(false)
  await expect(api.exportTrainingPlan(data)).rejects.toThrow('扩展名')
  expect(existsSync(jsonPath) || existsSync(pngPath)).toBe(false)
  expect(await api.exportTrainingPlan(data)).toBe(true)
  expect(dialog.showSaveDialog).toHaveBeenCalledWith(win, expect.objectContaining({
    defaultPath: '培养方案-计算机_示例.json',
    filters: [expect.objectContaining({ extensions: ['json'] })],
    properties: ['showOverwriteConfirmation']
  }))
  const saved = readFileSync(jsonPath, 'utf8')
  expect(JSON.parse(saved)).toEqual(plan)
  expect(parseTrainingSnapshot(saved)).toEqual(plan)
  expect(crawler.fetchTrainingPlan).not.toHaveBeenCalled()
  expect(await api.getPlanItems(id)).toEqual(before)
})

it('拒绝任意路径参数、非当前方案、非法字节及损坏 PNG，校验失败不调用对话框', async () => {
  const { id, handlers, event, jsonPath } = setupFiles()
  const invoke = handlers.get(channels.importPlanJson)!
  expect(() => invoke(event as unknown as IpcMainInvokeEvent, jsonPath)).toThrow('参数数量')
  await expect(api.exportPlanJson('stale')).rejects.toThrow('当前学期')
  // @ts-expect-error 非法 ID
  await expect(api.exportPlanJson(42)).rejects.toThrow('非空字符串')
  // @ts-expect-error 不接受渲染层指定路径
  await expect(api.exportPlanPng(id, jsonPath)).rejects.toThrow('PNG')
  const huge = Buffer.from(png)
  huge.writeUInt32BE(20000, 16)
  const corrupt = Buffer.from(png)
  corrupt[49] ^= 1
  for (const bad of [huge, corrupt, png.subarray(0, -1), Buffer.concat([png, png]), Buffer.alloc(57)]) {
    await expect(api.exportPlanPng(id, bad)).rejects.toThrow('方案文件')
  }
  expect(dialog.showSaveDialog).not.toHaveBeenCalled()
  expect(dialog.showOpenDialog).not.toHaveBeenCalled()
})

it('拒绝错误后缀、非法 UTF-8、超大文件，隔离底层读写异常与路径', async () => {
  const { id, jsonPath, pngPath } = setupFiles()
  vi.mocked(dialog.showSaveDialog).mockResolvedValue({ canceled: false, filePath: jsonPath })
  await expect(api.exportPlanPng(id, png)).rejects.toThrow('扩展名')
  expect(existsSync(jsonPath)).toBe(false)
  vi.mocked(dialog.showOpenDialog)
    .mockResolvedValueOnce({ canceled: false, filePaths: [pngPath] })
    .mockResolvedValue({ canceled: false, filePaths: [jsonPath] })
  await expect(api.importPlanJson()).rejects.toThrow('扩展名')
  await expect(api.importPlanJson()).rejects.toThrow(/^方案文件：操作失败，请检查文件位置、权限与可用空间。$/)
  writeFileSync(jsonPath, new Uint8Array([255]))
  await expect(api.importPlanJson()).rejects.toThrow('UTF-8')
  writeFileSync(jsonPath, Buffer.alloc(1024 * 1024 + 1))
  await expect(api.importPlanJson()).rejects.toThrow('1 MiB')
  expect(await api.listPlans()).toHaveLength(1)
})
