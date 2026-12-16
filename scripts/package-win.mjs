import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import electron from 'electron'
import pkg from '../package.json' with { type: 'json' }

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('请在 Windows x64 环境下打包。')
}
const root = resolve(import.meta.dirname, '..')
const runtime = dirname(electron)
const release = join(root, 'release')
const { name, productName, version, author, type, main } = pkg
const filename = `${productName}-v${version}-win-x64.zip`
mkdirSync(release, { recursive: true })
const staging = mkdtempSync(join(release, '.pack-'))
try {
  const target = join(staging, productName)
  cpSync(runtime, target, {
    recursive: true,
    filter: path => path !== electron && basename(path) !== 'default_app.asar'
  })
  copyFileSync(electron, join(target, productName + '.exe'))
  const app = join(target, 'resources', 'app')
  mkdirSync(app, { recursive: true })
  writeFileSync(join(app, 'package.json'), JSON.stringify({ name, productName, version, author, type, main }))
  // 只打包构建产物，不复制源码、个人配置、课程库或冒烟截图。
  for (const part of ['main', 'preload', 'renderer']) {
    cpSync(join(root, 'out', part), join(app, 'out', part), { recursive: true })
  }
  copyFileSync(join(root, 'node_modules/tailwindcss/LICENSE'), join(target, 'LICENSE.tailwindcss'))
  const archive = join(release, filename)
  execFileSync('tar.exe', ['-a', '-cf', archive, '-C', staging, productName], { windowsHide: true })
  const hash = createHash('sha256').update(readFileSync(archive)).digest('hex')
  writeFileSync(archive + '.sha256', `${hash}  ${filename}\n`)
  console.log(archive, hash)
} finally {
  rmSync(staging, { recursive: true, force: true, maxRetries: 3 })
}
