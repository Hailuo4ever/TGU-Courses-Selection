import { createReadStream } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { buffer } from 'node:stream/consumers'
import { crc32 } from 'node:zlib'
import { dialog, type BrowserWindow } from 'electron'
import { parseTrainingSnapshot } from '../shared/trainingSnapshot'
import type { Plan, TrainingPlan } from '../shared/types'
import type { CourseDatabase } from './db'
import { encodeBackup, maxBackupBytes, PlanFileError } from './planBackup'

const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex')

// 只接收 Canvas 导出的字节，不接受渲染层指定路径、扩展名或 data URL。
export function checkedPng(bytes: unknown): Buffer {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > 32 * 1024 * 1024) {
    throw new PlanFileError('请提供不超过 32 MiB 的 PNG 图片。')
  }
  const png = Buffer.from(bytes)
  const invalid = new PlanFileError('无效的 PNG 图片。')
  if (png.length < 57 || !png.subarray(0, 8).equals(pngSignature)) throw invalid
  const width = png.readUInt32BE(16)
  const height = png.readUInt32BE(20)
  if (!width || !height || width > 12000 || height > 12000 || width * height > 32_000_000) {
    throw new PlanFileError('课表图片尺寸无效或过大。')
  }

  // 校验完整块边界与校验和，无需解压来自渲染进程的像素。
  let pixels = false
  for (let i = 8; i + 12 <= png.length;) {
    const length = png.readUInt32BE(i)
    const type = png.toString('latin1', i + 4, i + 8)
    const end = i + 8 + length
    if (end + 4 > png.length || crc32(png.subarray(i + 4, end)) !== png.readUInt32BE(end)) throw invalid
    if (i === 8 ? type !== 'IHDR' || length !== 13 : type === 'IHDR') throw invalid
    if (type === 'IDAT' && length > 0) pixels = true
    if (type === 'IEND') {
      if (!pixels || length || end + 4 !== png.length) throw invalid
      return png
    }
    i = end + 4
  }
  throw invalid
}

function checkExtension(filePath: string, extension: 'json' | 'png') {
  if (extname(filePath).toLowerCase() !== '.' + extension) {
    throw new PlanFileError('请选择扩展名为 .' + extension + ' 的文件。')
  }
}

export async function savePlanFile(
  win: BrowserWindow, db: CourseDatabase, id: string, format: 'json' | 'png', png?: Uint8Array
): Promise<boolean> {
  const plan = db.listPlans().find(p => p.id === id)
  if (!plan) throw new PlanFileError('找不到当前学期的方案。')
  const content = format === 'json' ? encodeBackup(plan, db.getPlanItems(id)) : checkedPng(png)
  const filter = format === 'png' ? 'PNG 课表图片' : 'JSON 方案备份'
  return saveFile(win, format, filter, '课表-' + plan.name, content)
}

export async function saveTrainingPlan(win: BrowserWindow, plan: TrainingPlan): Promise<boolean> {
  // 复用导入时的大小限制及字段白名单，文件中不保留额外的身份或成绩字段。
  let snapshot: TrainingPlan
  try {
    snapshot = parseTrainingSnapshot(JSON.stringify(plan))
  } catch {
    throw new PlanFileError('请检查个人培养方案格式，文件需在 4 MiB 以内。')
  }
  return saveFile(win, 'json', '个人培养方案', '培养方案-' + snapshot.name.slice(0, 64), JSON.stringify(snapshot))
}

async function saveFile(
  win: BrowserWindow, format: 'json' | 'png', filter: string, name: string, content: string | Buffer
): Promise<boolean> {
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: '导出' + filter,
    defaultPath: name.replace(/[<>:"/\\|?*]/g, '_') + '.' + format,
    filters: [{ name: filter, extensions: [format] }],
    properties: ['showOverwriteConfirmation']
  })
  if (canceled || !filePath) return false
  checkExtension(filePath, format)
  await writeFile(filePath, content)
  return true
}

export async function openPlanFile(win: BrowserWindow, db: CourseDatabase): Promise<Plan | null> {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: '导入为新方案',
    filters: [{ name: 'JSON 方案备份', extensions: ['json'] }],
    properties: ['openFile']
  })
  if (canceled || filePaths.length !== 1) return null
  checkExtension(filePaths[0], 'json')
  // end 包含末字节，多读一个字节即可发现超限，避免一次性加载任意大小的文件。
  const bytes = await buffer(createReadStream(filePaths[0], { end: maxBackupBytes }))
  if (bytes.length > maxBackupBytes) throw new PlanFileError('备份大小超过 1 MiB。')
  let source: string
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new PlanFileError('请使用 UTF-8 编码的 JSON 备份。')
  }
  return db.importPlanJson(source)
}
