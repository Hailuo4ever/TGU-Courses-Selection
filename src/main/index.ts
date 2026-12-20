import { existsSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, net, shell } from 'electron'
import { productName, repositoryUrl } from '../shared/branding'
import { CourseDatabase } from './db'
import { registerIpc } from './ipc'
import { JwxsAuth } from './jwxs/auth'
import { JwxsCrawler } from './jwxs/crawler'
import { repairRuntimeTimestamps } from './runtimeTimestamps'
import { Updater } from './updater'

// Electron 按产品名分配默认目录。老用户沿用已有课表、方案偏好和教务会话。
const databaseFile = 'tgu_courses.sqlite'
if (!app.commandLine.hasSwitch('user-data-dir')) {
  const previous = join(app.getPath('appData'), '天工大选课规划')
  if (existsSync(join(previous, databaseFile)) && !existsSync(join(app.getPath('userData'), databaseFile))) {
    app.setPath('userData', previous)
    app.setPath('sessionData', previous)
  }
}

const rendererUrl = import.meta.env.DEV && process.env.ELECTRON_RENDERER_URL
  ? new URL(process.env.ELECTRON_RENDERER_URL).href
  : pathToFileURL(join(import.meta.dirname, '../renderer/index.html')).href

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    title: productName,
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: '#ffffff',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (repositoryUrl && url === repositoryUrl) {
      void shell.openExternal(repositoryUrl).catch(error => console.error('无法打开 GitHub 仓库', error))
    }
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', event => event.preventDefault())
  return window
}

function startupFailed(error: unknown): void {
  console.error('应用启动失败', error)
  if (!app.emit('tgu-startup-failed')) app.exit(1)
}

app.whenReady().then(() => {
  const path = process.env.TGU_DB_PATH || join(app.getPath('userData'), databaseFile)
  const db = new CourseDatabase(path)
  const auth = new JwxsAuth()
  const crawler = new JwxsCrawler(db, auth.fetch)
  const root = app.getAppPath()
  const current = resolve(import.meta.dirname, '../..')
  // 仅在组件升级的试启动期间修复旧包。只读文件或占用中的文件不能阻止启动。
  if (process.platform === 'win32' && app.isPackaged && current !== root && existsSync(join(root, 'versions', 'trial.json'))) {
    void repairRuntimeTimestamps(dirname(process.execPath)).catch(() => console.warn('部分运行时文件的修改时间未能更新'))
  }
  const updater = new Updater({
    root, current, runtime: process.versions.electron,
    version: app.isPackaged && current !== root ? basename(current) : app.getVersion(),
    fetch: (url, init) => net.fetch(url, init),
    restart() {
      app.relaunch()
      setImmediate(() => app.quit())
    }
  })
  let mainWindow: BrowserWindow | null = null
  function openMainWindow() {
    mainWindow = createWindow()
    mainWindow.once('closed', () => {
      mainWindow = null
      crawler.cancelSync()
    })
    void mainWindow.loadURL(rendererUrl).catch(startupFailed)
  }
  app.once('will-quit', () => {
    void updater.cancel()
    crawler.cancelSync()
    db.close()
  })
  registerIpc(db, rendererUrl, () => mainWindow, auth, crawler, updater)
  openMainWindow()
  app.on('activate', () => {
    if (!mainWindow) openMainWindow()
  })
}).catch(startupFailed)

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
