import { linkSync, mkdirSync, mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { repairRuntimeTimestamps } from '../src/main/runtimeTimestamps'
import { productName } from '../src/shared/branding'

it('升级只修复旧包运行时的占位时间，保留正常日期、硬链接和用户文件', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tgu-runtime-'))
  onTestFinished(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  const placeholder = new Date('1980-01-01T00:00:00Z')
  const built = new Date('2026-12-19T09:59:07Z')
  const valid = new Date('2025-12-01T00:00:00Z')
  function file(name: string, date = placeholder) {
    const path = join(dir, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, name)
    utimesSync(path, date, date)
    return path
  }
  file('resources/app/package.json', built)
  const exe = file(productName + '.exe')
  const locale = file('locales/zh-CN.pak', new Date('1979-12-31T16:00:00Z'))
  const dll = file('ffmpeg.dll', valid)
  const user = file('课表.json')
  const other = file('locales/notes.txt')
  const linked = file('version')
  linkSync(linked, join(dir, 'other-version'))

  await repairRuntimeTimestamps(dir)
  expect(statSync(exe).mtime).toEqual(built)
  expect(statSync(locale).mtime).toEqual(built)
  expect(readFileSync(exe, 'utf8')).toBe(productName + '.exe')
  expect(statSync(dll).mtime).toEqual(valid)
  for (const path of [user, other, linked]) expect(statSync(path).mtime).toEqual(placeholder)
})
