import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, shell } from 'electron'
import { productName, releaseUrl, repositoryUrl } from '../shared/branding'
import { CourseDatabase } from './db'
import { registerIpc } from './ipc'
import { JwxsAuth } from './jwxs/auth'
import { JwxsCrawler } from './jwxs/crawler'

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
    backgroundColor: '#eff8f2',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url === repositoryUrl || url === releaseUrl) {
      void shell.openExternal(url).catch(error => console.error('无法打开 GitHub 页面', error))
    }
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', event => event.preventDefault())
  return window
}

function startupFailed(error: unknown): void {
  console.error('应用启动失败', error)
  app.exit(1)
}

app.whenReady().then(() => {
  const path = process.env.TGU_DB_PATH || join(app.getPath('userData'), databaseFile)
  const db = new CourseDatabase(path)
  const auth = new JwxsAuth()
  const crawler = new JwxsCrawler(db, auth.fetch)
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
    crawler.cancelSync()
    db.close()
  })
  registerIpc(db, rendererUrl, () => mainWindow, auth, crawler)
  openMainWindow()
  app.on('activate', () => {
    if (!mainWindow) openMainWindow()
  })
}).catch(startupFailed)

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
