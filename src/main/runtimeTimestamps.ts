import { lstat, readdir, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { productName } from '../shared/branding'

// 增量升级会保留旧免安装包的 Electron 文件。只处理随包文件，不能遍历用户放在旁边的其他文件。
const runtimeFiles = new Set([
  productName + '.exe', 'chrome_100_percent.pak', 'chrome_200_percent.pak',
  'd3dcompiler_47.dll', 'dxcompiler.dll', 'electron_wer.dll', 'ffmpeg.dll', 'icudtl.dat',
  'LICENSE', 'LICENSES.chromium.html', 'resources.pak', 'snapshot_blob.bin',
  'v8_context_snapshot.bin', 'version', 'vk_swiftshader_icd.json', 'vk_swiftshader.dll', 'vulkan-1.dll'
])

export async function repairRuntimeTimestamps(install: string) {
  // 用原始免安装包的打包时间，正常日期、软链接和硬链接均保留。
  const { mtime: built } = await lstat(join(install, 'resources', 'app', 'package.json'))
  if (built.getUTCFullYear() <= 1980) return

  async function repair(path: string) {
    const file = await lstat(path)
    if (!file.isFile() || file.nlink !== 1) return
    // 部分解压工具按本地时区解释 ZIP 日期。
    if (Math.abs(file.mtimeMs - Date.UTC(1980, 0, 1)) <= 86400000) {
      await utimes(path, file.atime, built)
    }
  }

  const entries = await readdir(install, { withFileTypes: true })
  const files = entries.filter(entry => entry.isFile() && runtimeFiles.has(entry.name))
    .map(entry => join(install, entry.name))
  if (entries.some(entry => entry.name === 'locales' && entry.isDirectory())) {
    const locales = join(install, 'locales')
    for (const name of await readdir(locales)) {
      if (/^[a-z]{2,3}(?:-(?:[A-Z]{2}|\d{3}))?\.pak$/.test(name)) files.push(join(locales, name))
    }
  }
  await Promise.all(files.map(repair))
}
