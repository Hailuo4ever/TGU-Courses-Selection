import { execFileSync } from 'node:child_process'
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto'
import {
  copyFileSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync,
  readFileSync, renameSync, statSync, utimesSync, writeFileSync
} from 'node:fs'
import { cp, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import electron from 'electron'
import pkg from '../package.json' with { type: 'json' }
import { componentNames, packComponent, verifyManifest } from './update-format.mjs'

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('请在 Windows x64 环境下打包。')
}
const root = resolve(import.meta.dirname, '..')
const runtime = dirname(electron)
const electronVersion = readFileSync(join(runtime, 'version'), 'utf8').trim()
const { name, productName, version, author, type, main } = pkg
const filename = `${productName}-v${version}-win-x64.zip`

function getSigningKey() {
  const path = process.env.TGU_UPDATE_KEY || join(homedir(), '.tgu-courses-selection', 'update-private.pem')
  if (!process.env.TGU_UPDATE_KEY && !existsSync(path)) return null
  const key = createPrivateKey(readFileSync(path))
  const expected = createPublicKey(readFileSync(join(root, 'update-public.pem')))
  if (key.asymmetricKeyType !== 'ed25519' || !createPublicKey(key).equals(expected)) {
    throw new Error('更新签名私钥与项目中的 Ed25519 公钥不匹配。')
  }
  return key
}

const key = getSigningKey()
// 无密钥的源码构建不覆盖已有正式发布文件，也不加载需要签名的启动器。
const release = join(root, 'release', key ? '' : 'unsigned')
if (!key) console.warn('未配置更新签名私钥，仅生成不支持组件更新的免安装包，见 release/unsigned。')
mkdirSync(release, { recursive: true })
const staging = mkdtempSync(join(release, '.pack-'))
const assets = join(staging, 'assets')

function createUpdates(app, privateKey) {
  for (const file of ['launch.mjs', 'update-format.mjs']) {
    copyFileSync(join(import.meta.dirname, file), join(app, file))
  }
  const publicKey = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' })
  writeFileSync(join(app, 'update-public.pem'), publicKey)
  const components = {}
  for (const part of componentNames) {
    const { bytes, descriptor } = packComponent(join(app, 'out', part))
    writeFileSync(join(assets, part + '.gz'), bytes)
    components[part] = descriptor
  }
  const notesPath = join(root, 'RELEASE_NOTES.md')
  const notes = existsSync(notesPath) ? readFileSync(notesPath, 'utf8').trim() : ''
  const manifest = Buffer.from(JSON.stringify({
    format: 1, product: name, platform: 'win32-x64', version, electronVersion, launcher: 1, notes, components
  }))
  const signature = sign(null, manifest, privateKey)
  verifyManifest(manifest, signature, publicKey)
  for (const folder of [app, assets]) {
    writeFileSync(join(folder, 'update.json'), manifest)
    writeFileSync(join(folder, 'update.json.sig'), signature)
  }
}

async function archive() {
  const path = join(assets, filename)
  execFileSync('tar.exe', ['-a', '-cf', path, '-C', staging, productName], { windowsHide: true })
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  writeFileSync(path + '.sha256', `${hash.digest('hex')}  ${filename}\n`)
}

try {
  mkdirSync(assets)
  const target = join(staging, productName)
  await cp(runtime, target, {
    recursive: true,
    filter: path => path !== electron && basename(path) !== 'default_app.asar'
  })
  copyFileSync(electron, join(target, productName + '.exe'))
  // Windows 复制文件时会保留 Electron 分发包的 1980 年占位时间。
  // 只调整暂存目录中的运行时副本，保留正常时间和原始依赖。
  const packagedAt = new Date()
  for (const entry of readdirSync(target, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    const { atime, mtime } = statSync(path)
    if (mtime.getUTCFullYear() <= 1980) utimesSync(path, atime, packagedAt)
  }

  const app = join(target, 'resources', 'app')
  mkdirSync(app, { recursive: true })
  writeFileSync(join(app, 'package.json'), JSON.stringify({
    name, productName, version, author, type, main: key ? './launch.mjs' : main
  }))
  // 只打包构建产物，不复制源码、个人配置、课程库或冒烟截图。
  for (const part of componentNames) {
    await cp(join(root, 'out', part), join(app, 'out', part), { recursive: true })
  }
  copyFileSync(join(root, 'node_modules/tailwindcss/LICENSE'), join(target, 'LICENSE.tailwindcss'))
  if (key) createUpdates(app, key)
  await archive()
  // 所有文件均成功生成后再替换发布附件。
  for (const file of readdirSync(assets)) {
    renameSync(join(assets, file), join(release, file))
    console.log(join(release, file))
  }
} finally {
  await rm(staging, { recursive: true, force: true, maxRetries: 3 })
}
