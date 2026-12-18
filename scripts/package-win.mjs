import { execFileSync } from 'node:child_process'
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto'
import {
  copyFileSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync,
  readFileSync, renameSync, writeFileSync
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

async function archive(name, folder, ...files) {
  const path = join(assets, name)
  execFileSync('tar.exe', ['-a', '-cf', path, '-C', folder, ...files], { windowsHide: true })
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  writeFileSync(path + '.sha256', `${hash.digest('hex')}  ${name}\n`)
}

async function createPatch(target) {
  const instructions = [
    `${productName} 免安装版过渡补丁（仅适用于 Windows x64 原版 v0.3.0）`,
    '此补丁为 v0.3.0 增加组件更新功能，版本号保持不变。如果已有“检查更新”按钮，请勿重复安装。',
    '',
    '1. 退出应用，先将这个补丁完整解压到单独的新文件夹。',
    `2. 打开原来放有 ${productName}.exe 的文件夹，确认其中的 version 文件内容是 45.7.0。`,
    '3. 打开原程序的 resources 文件夹，将其中的 app 文件夹改名为 app-v0.3.0-backup 留作备份。',
    '4. 将补丁中的 resources\\app 文件夹复制到原程序的 resources 文件夹内，确认其中有 app\\launch.mjs。',
    '5. 双击原来的程序，确认出现“检查更新”按钮且显示当前版本为 v0.3.0。以后可在这里下载组件并重启更新。',
    '',
    '如果启动失败，退出程序，将新 app 改名为 app-failed，再把 app-v0.3.0-backup 改回 app。',
    '无需移动或删除个人课表数据库。'
  ]
  // Windows tar.exe 的非 ASCII 文件名会被部分解压器按错误的编码解释。
  writeFileSync(join(target, 'README.txt'), '\uFEFF' + instructions.join('\r\n'))
  await archive(`${productName}-v${version}-win-x64-updater-patch.zip`, target, 'resources/app', 'README.txt')
}

try {
  mkdirSync(assets)
  const target = join(staging, productName)
  await cp(runtime, target, {
    recursive: true,
    filter: path => path !== electron && basename(path) !== 'default_app.asar'
  })
  copyFileSync(electron, join(target, productName + '.exe'))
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
  await archive(filename, staging, productName)
  if (key && version === '0.3.0' && electronVersion === '45.7.0') await createPatch(target)
  // 完整包、补丁和清单均成功生成后再替换发布附件。
  for (const file of readdirSync(assets)) {
    renameSync(join(assets, file), join(release, file))
    console.log(join(release, file))
  }
} finally {
  await rm(staging, { recursive: true, force: true, maxRetries: 3 })
}
