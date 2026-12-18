// 启动器随免安装版固定分发。更新只写入新的版本目录，绝不覆盖正在运行的文件。
import { app, BrowserWindow, dialog } from 'electron'
import { existsSync, lstatSync, readFileSync, renameSync, unlinkSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { newer, verifyDirectory } from './update-format.mjs'

const base = import.meta.dirname
const versions = join(base, 'versions')
const active = join(versions, 'active.json')
const pending = join(versions, 'pending.json')
const trial = join(versions, 'trial.json')
const baseVersion = app.getVersion()
const key = readFileSync(join(base, 'update-public.pem'))

function loadTarget(file, current) {
  const { version } = JSON.parse(readFileSync(file, 'utf8'))
  if (!newer(version, current)) throw new Error('更新版本无效')
  const dir = join(versions, version)
  verifyDirectory(dir, version, key, process.versions.electron)
  return { dir, version }
}

function warn(message) {
  void app.whenReady().then(() => dialog.showMessageBox({ type: 'warning', message }))
}

// 仅在新版本本地页面中执行，等待 React 完成第一次数据库读取。
function waitForWorkspace() {
  return new Promise(resolve => {
    function poll() {
      const state = document.querySelector('[data-state]')?.dataset.state
      if (state === 'ready' || state === 'error') resolve(state === 'ready')
      else setTimeout(poll, 100)
    }
    poll()
  })
}

function watchStartup(target, previous) {
  let finished = false
  const timeout = setTimeout(rollback, 45000)
  function rollback() {
    if (finished) return
    finished = true
    // active 在成功前一直指向上一版。即使进程被强制终止，下次也不会再次试启动。
    app.relaunch()
    app.exit(1)
  }
  app.once('tgu-startup-failed', rollback)
  app.once('browser-window-created', (_, win) => {
    const page = win.webContents
    const url = pathToFileURL(join(target.dir, 'out', 'renderer', 'index.html')).href
    page.once('preload-error', rollback)
    page.once('render-process-gone', rollback)
    page.once('did-fail-load', rollback)
    page.once('did-finish-load', async () => {
      try {
        if (page.getURL() !== url) return rollback()
        const ready = await page.executeJavaScript('(' + waitForWorkspace + ')()')
        if (!ready || finished) return rollback()
        renameSync(trial, active)
        finished = true
        clearTimeout(timeout)
        app.removeListener('tgu-startup-failed', rollback)
        // 保留随包基础版。仅清理经验证、成功换下来的组件版本。
        if (previous.dir !== base) void rm(previous.dir, { recursive: true, maxRetries: 3 }).catch(() => {})
      } catch {
        rollback()
      }
    })
  })
  return rollback
}

async function start() {
  if (!app.requestSingleInstanceLock()) return app.quit()
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win?.isMinimized()) win.restore()
    win?.focus()
  })
  let current = { dir: base, version: baseVersion }
  if (existsSync(versions)) {
    try {
      if (!lstatSync(versions).isDirectory()) throw new Error('版本目录无效')
      if (existsSync(active)) {
        try {
          current = loadTarget(active, baseVersion)
        } catch {
          // 损坏的旧目录不能阻止下一次重新下载并激活已修复的组件。
          warn('已安装的组件校验失败，已恢复随包版本。请重新检查更新。')
        }
      }
      if (existsSync(trial)) {
        unlinkSync(trial)
        warn('上次更新未正常启动，已恢复到 v' + current.version + '。')
      }
      if (existsSync(pending)) {
        renameSync(pending, trial)
        let target
        try {
          target = loadTarget(trial, current.version)
        } catch (error) {
          unlinkSync(trial)
          throw error
        }
        const rollback = watchStartup(target, current)
        try {
          await import(pathToFileURL(join(target.dir, 'out/main/index.js')).href)
        } catch {
          rollback()
        }
        return
      }
    } catch {
      warn('更新文件不完整或不可用，将继续运行 v' + current.version + '。')
    }
  }
  await import(pathToFileURL(join(current.dir, 'out/main/index.js')).href)
}

await start()
