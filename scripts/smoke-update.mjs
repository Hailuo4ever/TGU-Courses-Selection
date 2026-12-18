import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createPublicKey, generateKeyPairSync, sign } from 'node:crypto'
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync
} from 'node:fs'
import { cp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const product = 'TGU-Courses-Selection'
const read = file => readFileSync(file, 'utf8')
const json = file => JSON.parse(read(file))

async function waitFor(check, label, timeout = 12000) {
  const deadline = Date.now() + timeout
  while (!await check()) {
    if (Date.now() > deadline) throw new Error('等待超时：' + label)
    await sleep(75)
  }
}

async function prepare(temp) {
  const { packComponent, verifyDirectory } = await import('./update-format.mjs')
  const release = resolve(import.meta.dirname, '../release')
  const install = join(temp, product)
  const app = join(install, 'resources', 'app')
  function unpack(name, dest) {
    execFileSync('tar.exe', ['-xf', join(release, name), '-C', dest], { windowsHide: true })
  }
  unpack(join('legacy', product + '-v0.3.0-win-x64.zip'), temp)
  assert.equal(json(join(app, 'package.json')).version, '0.3.0')
  assert.ok(!existsSync(join(app, 'launch.mjs')), '请保留原始的 v0.3.0 压缩包')
  renameSync(app, app + '-v0.3.0-backup')
  unpack(product + '-v0.3.0-win-x64-updater-patch.zip', install)
  assert.equal(json(join(app, 'package.json')).main, './launch.mjs')
  const manifest = readFileSync(join(app, 'update.json'))
  const publicPem = readFileSync(join(app, 'update-public.pem'))
  const trusted = createPublicKey(readFileSync(resolve(import.meta.dirname, '../update-public.pem')))
  assert.ok(trusted.equals(createPublicKey(publicPem)), '补丁公钥与项目不一致')
  const base = verifyDirectory(app, '0.3.0', trusted, read(join(install, 'version')).trim())

  // 仅更换临时副本的信任根。真实更新包和签名私钥都不参与模拟发布。
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  writeFileSync(join(app, 'update-public.pem'), publicKey.export({ type: 'spki', format: 'pem' }))
  writeFileSync(join(app, 'update.json.sig'), sign(null, manifest, privateKey))
  const launch = join(app, 'launch.mjs')
  copyFileSync(import.meta.filename, join(app, 'smoke.mjs'))
  writeFileSync(launch, "import './smoke.mjs'\n" + read(launch))

  const components = { ...base.components }
  async function publish(version, part, file, modify) {
    const folder = join(temp, version)
    const source = join(folder, part)
    await cp(join(app, 'out', part), source, { recursive: true })
    writeFileSync(join(source, file), modify(read(join(source, file))))
    const { bytes, descriptor } = packComponent(source)
    components[part] = descriptor
    const data = Buffer.from(JSON.stringify({ ...base, version, components, notes: '离线更新测试' }))
    writeFileSync(join(folder, part + '.gz'), bytes)
    writeFileSync(join(folder, 'update.json'), data)
    writeFileSync(join(folder, 'update.json.sig'), sign(null, data, privateKey))
  }
  await publish('0.3.2', 'renderer', 'index.html', html =>
    html.replace('</head>', '<meta name="update-probe" content="0.3.2"></head>'))
  await publish('0.3.3', 'main', 'index.js', () => `
    import { writeFileSync } from 'node:fs'
    writeFileSync(${JSON.stringify(join(temp, 'broken-started'))}, '0.3.3')
    throw new Error('模拟新版本启动失败')
  `)
}

async function launchTest() {
  assert.equal(process.platform, 'win32')
  const temp = mkdtempSync(join(resolve(tmpdir()), 'tgu-update-smoke-'))
  const dir = join(temp, product)
  const profile = join(temp, 'profile')
  let child
  try {
    await prepare(temp)
    mkdirSync(profile)
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.TGU_DB_PATH
    delete env.TGU_UPDATE_KEY
    child = spawn(join(dir, product + '.exe'), [
      '--user-data-dir=' + profile, '--no-error-dialogs', '--disable-background-networking',
      '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'
    ], { cwd: dir, windowsHide: true, env, stdio: 'ignore' })
    let failure
    child.on('error', error => { failure = error })
    // app.relaunch 会换进程，因此首个进程正常退出只是中间状态。
    await waitFor(() => {
      if (failure) throw failure
      if (existsSync(join(temp, 'failed'))) throw new Error(read(join(temp, 'failed')))
      if (child.exitCode) throw new Error('首次启动异常退出：' + child.exitCode)
      return existsSync(join(temp, 'passed'))
    }, '更新并回退', 100000)
    assert.equal(read(join(temp, 'broken-started')), '0.3.3')
    assert.ok(existsSync(join(profile, 'tgu_courses.sqlite')))
    console.log('过渡补丁、仅下载 renderer、重启生效、仅下载 main、启动失败回退及本地方案检查通过')
  } finally {
    if (child?.pid && child.exitCode === null) child.kill()
    assert.equal(dirname(temp), resolve(tmpdir()))
    assert.ok(/^tgu-update-smoke-[\w-]+$/.test(basename(temp)))
    await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
}

// 此分支仅在临时副本的 Electron 主进程内运行，覆盖网络边界，保留真实 UI、IPC 和重启。
async function instrument() {
  const { app, dialog, net } = await import('electron')
  const temp = resolve(import.meta.dirname, '../../..')
  const file = name => join(temp, name)
  const active = join(import.meta.dirname, 'versions', 'active.json')
  const initial = !existsSync(file('install-renderer'))
  const rollback = existsSync(file('install-main'))
  const target = initial ? '0.3.2' : '0.3.3'
  const part = initial ? 'renderer' : 'main'
  const requests = []
  const fail = error => {
    writeFileSync(file('failed'), error.stack || String(error))
    app.exit(1)
  }
  setTimeout(() => fail(new Error('启动或重启超时，目标版本 ' + target)), 25000).unref()
  if (relative(file('profile'), app.commandLine.getSwitchValue('user-data-dir'))) {
    return fail(new Error('应用重启时没有保留隔离的用户目录'))
  }
  app.on('session-created', session => {
    session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, done) => done({ cancel: true }))
  })
  dialog.showMessageBox = async () => ({ response: 0 })
  dialog.showMessageBoxSync = () => 0
  dialog.showErrorBox = (title, message) => fail(new Error(title + '\n' + message))
  net.fetch = async input => {
    const name = basename(new URL(input.url ?? input).pathname)
    requests.push(name)
    assert.ok(['update.json', 'update.json.sig', part + '.gz'].includes(name), '意外请求：' + name)
    const data = readFileSync(join(temp, target, name))
    return new Response(data, { headers: { 'Content-Length': String(data.length) } })
  }

  async function inspect(page) {
    const run = source => page.executeJavaScript(source)
    const click = action => run(`document.querySelector('[data-action="${action}"]:not(:disabled)').click()`)
    async function state(expected) {
      await waitFor(async () => {
        const status = await run(`document.querySelector('[data-update-state]')?.dataset.updateState`)
        if (status === 'error') throw new Error(await run("document.querySelector('dialog').innerText"))
        return status === expected
      }, expected)
    }
    assert.equal(relative(file('profile'), app.getPath('userData')), '')
    await waitFor(() => run(`!!document.querySelector('[data-state="ready"]')`), '界面加载')
    assert.equal(await run('window.api.getAppVersion()'), initial ? '0.3.0' : '0.3.2')
    if (initial) {
      assert.ok(!existsSync(active))
      const { DatabaseSync } = await import('node:sqlite')
      const db = new DatabaseSync(join(temp, 'profile', 'tgu_courses.sqlite'))
      try {
        db.exec("INSERT INTO semesters VALUES ('2026-1', '测试学期', 0, '2026-01-01', 1)")
      } finally {
        db.close()
      }
      await run("window.api.createPlan('更新前的方案')")
    } else {
      await waitFor(() => existsSync(active) && json(active).version === '0.3.2' &&
        !existsSync(join(dirname(active), 'trial.json')), '新版本启动确认')
      assert.ok(!existsSync(join(dirname(active), 'pending.json')))
      assert.equal(await run(`document.querySelector('meta[name="update-probe"]')?.content`), '0.3.2')
      assert.ok((await run('window.api.listPlans()')).some(plan => plan.name === '更新前的方案'))
    }
    assert.deepEqual(requests, [], '用户点击检查更新前不应发起请求')
    if (rollback) {
      assert.ok(existsSync(file('broken-started')), '故障包没有启动')
      app.once('quit', () => writeFileSync(file('passed'), 'ok'))
      app.quit()
      return
    }
    await click('check-update')
    await state('available')
    const summary = await run("document.querySelector('[data-update-state]').innerText")
    assert.ok(summary.includes(target) && summary.includes(initial ? '用户界面' : '核心功能'), summary)
    await click('download-update')
    await state('ready')
    assert.deepEqual(requests.sort(), ['update.json', 'update.json.sig', part + '.gz'].sort())
    writeFileSync(file('install-' + part), target)
    await click('install-update')
  }
  app.once('browser-window-created', (_, win) => {
    win.hide()
    win.webContents.once('did-finish-load', () => inspect(win.webContents).catch(fail))
  })
}

if (process.versions.electron) await instrument()
else await launchTest()
