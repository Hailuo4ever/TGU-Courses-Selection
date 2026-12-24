import { ipcMain, shell, type BrowserWindow } from 'electron'
import { repositoryUrl } from '../shared/branding'
import type { Updater } from './updater'
import { channels, type CourseKey, type PlannerApi } from '../shared/types'
import type { CourseDatabase } from './db'
import type { JwxsAuth } from './jwxs/auth'
import type { JwxsCrawler } from './jwxs/crawler'
import { PlanFileError } from './planBackup'
import { openPlanFile, savePlanFile, saveTrainingPlan } from './planFiles'

type RequestName = Exclude<keyof PlannerApi, 'onSyncProgress' | 'onUpdateProgress'>
type Handler<K extends RequestName> = (
  window: BrowserWindow, ...args: Parameters<PlannerApi[K]>
) => ReturnType<PlannerApi[K]> | Awaited<ReturnType<PlannerApi[K]>>

function required(value: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError('参数必须为非空字符串')
  return value.trim()
}

function courseKey(key: CourseKey): CourseKey {
  return {
    zxjxjhh: required(key?.zxjxjhh),
    kch: required(key?.kch),
    kxh: required(key?.kxh)
  }
}

export function registerIpc(
  db: CourseDatabase,
  rendererUrl: string,
  getMainWindow: () => BrowserWindow | null,
  auth: Pick<JwxsAuth, 'busy' | 'getSessionStatus' | 'openLoginWindow' | 'loginWithCookie' | 'logout'>,
  crawler: Pick<JwxsCrawler, 'running' | 'fetchTrainingPlan' | 'startSync' | 'cancelSync'>,
  updater: Pick<Updater, 'version' | 'check' | 'download' | 'cancel' | 'install'>
): void {
  const appPage = rendererUrl.split(/[?#]/, 1)[0]

  function trustedWindow(): BrowserWindow | null {
    const win = getMainWindow()
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return null
    const frame = win.webContents.mainFrame
    return !frame.isDestroyed() && frame.url.split(/[?#]/, 1)[0] === appPage ? win : null
  }

  function handle<K extends RequestName>(name: K, handler: Handler<K>): void {
    ipcMain.handle(channels[name], (event, ...args: Parameters<PlannerApi[K]>) => {
      const win = trustedWindow()
      if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
        throw new Error('拒绝来自非应用主窗口页面的请求')
      }
      return handler(win, ...args)
    })
  }

  handle('getAppVersion', () => updater.version)
  handle('checkForUpdates', () => updater.check())
  handle('downloadUpdate', win => updater.download(state => {
    if (trustedWindow() === win) win.webContents.send(channels.onUpdateProgress, state)
  }))
  handle('cancelUpdate', () => updater.cancel())
  handle('installUpdate', () => {
    if (auth.busy || crawler.running) return { status: 'error', message: '请等待登录或同步结束后再重启。' }
    return updater.install()
  })
  handle('openUpdatePage', async () => {
    if (repositoryUrl) await shell.openExternal(repositoryUrl + '/releases/latest')
  })
  handle('health', () => db.health())
  handle('getCurrentSemester', () => db.getCurrentSemester())
  handle('getDictionaries', () => db.getDictionaries())
  handle('getBellSchedule', () => db.getBellSchedule())
  handle('listCourses', () => db.listCourses())
  handle('listPlans', () => db.listPlans())
  handle('createPlan', (_, name) => db.createPlan(required(name)))
  handle('createSchedule', (_, ...args) => {
    if (args.length !== 3) throw new TypeError('创建课表的参数数量错误')
    return db.createSchedule(required(args[0]), required(args[1]), args[2])
  })
  handle('clonePlan', (_, id, name) => db.clonePlan(required(id), required(name)))
  handle('renamePlan', (_, id, name) => db.renamePlan(required(id), required(name)))
  handle('deletePlan', (_, id) => db.deletePlan(required(id)))
  handle('getPlanItems', (_, id) => db.getPlanItems(required(id)))
  handle('addPlanItem', (_, id, key, color) =>
    db.addPlanItem(required(id), courseKey(key), color == null ? null : required(color)))
  handle('removePlanItem', (_, id, key) => db.removePlanItem(required(id), courseKey(key)))

  // 只把可展示的错误传回页面，原始文件系统错误可能包含本地路径。
  function fileRequest<T>(args: unknown[], count: number, run: () => Promise<T>): Promise<T> {
    if (args.length !== count) throw new PlanFileError('参数数量错误。')
    return run().catch(error => {
      if (error instanceof PlanFileError) throw error
      throw new PlanFileError('操作失败，请检查文件位置、权限与可用空间。')
    })
  }

  handle('exportPlanPng', (win, ...args) =>
    fileRequest(args, 2, () => savePlanFile(win, db, required(args[0]), 'png', args[1])))
  handle('exportPlanJson', (win, ...args) =>
    fileRequest(args, 1, () => savePlanFile(win, db, required(args[0]), 'json')))
  handle('importPlanJson', (win, ...args) => fileRequest(args, 0, () => openPlanFile(win, db)))
  handle('exportTrainingPlan', (win, ...args) => fileRequest(args, 1, () => saveTrainingPlan(win, args[0])))

  handle('getSessionStatus', () => {
    if (crawler.running) throw new Error('SYNC_BUSY')
    return auth.getSessionStatus()
  })
  handle('openLoginWindow', win => {
    if (crawler.running) throw new Error('SYNC_BUSY')
    return auth.openLoginWindow(win)
  })
  handle('loginWithCookie', (_, rawCookie) => {
    if (crawler.running) throw new Error('SYNC_BUSY')
    if (typeof rawCookie !== 'string') throw new TypeError('Cookie 格式无效')
    return auth.loginWithCookie(rawCookie)
  })
  handle('logout', () => {
    crawler.cancelSync()
    return auth.logout()
  })
  async function handleSessionError(error: unknown): Promise<never> {
    if (error instanceof Error && error.message === 'AUTH_EXPIRED') {
      try {
        await auth.logout()
      } catch {
        throw new Error('AUTH_EXPIRED SESSION_CLEAR_FAILED')
      }
    }
    throw error
  }
  handle('fetchTrainingPlan', async (win, ...args) => {
    if (args.length) throw new TypeError('获取个人培养方案不接受参数')
    if (auth.busy) throw new Error('AUTH_BUSY')
    if (crawler.running) throw new Error('SYNC_BUSY')
    const frame = win.webContents.mainFrame
    const plan = await crawler.fetchTrainingPlan().catch(handleSessionError)
    if (trustedWindow() !== win || win.webContents.mainFrame !== frame) {
      throw new Error('拒绝向已变更的页面返回个人培养方案')
    }
    return plan
  })
  handle('startSync', (win, ...args) => {
    const [term] = args
    if (args.length > 1 || (term !== undefined && (typeof term !== 'string' || !term || term !== term.trim()))) {
      throw new Error('SEMESTER_UNAVAILABLE')
    }
    if (auth.busy) throw new Error('AUTH_BUSY')
    return crawler.startSync(progress => {
      // 同步期间页面可能关闭或跳转，发送前需重新核验接收方。
      if (trustedWindow() === win) win.webContents.send(channels.onSyncProgress, progress)
    }, term).catch(handleSessionError)
  })
  handle('cancelSync', () => crawler.cancelSync())
}
