// 打包、下载和启动使用同一份格式。gzip 内只串联原始字节，文件名、长度和哈希全部来自已签名清单。
import { createHash, verify } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'

export const componentNames = ['main', 'preload', 'renderer']
const entries = { main: 'index.js', preload: 'index.cjs', renderer: 'index.html' }
const maxBytes = 32 * 1024 * 1024
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const validHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const validSize = n => Number.isSafeInteger(n) && n >= 0 && n <= maxBytes

function ensure(valid) {
  if (!valid) throw new Error('更新文件校验失败')
}

export function validVersion(v) {
  return typeof v === 'string' && /^(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/.test(v)
}

export function newer(a, b) {
  ensure(validVersion(a) && validVersion(b))
  const parts = b.split('.')
  const diff = a.split('.').map((part, i) => Number(part) - Number(parts[i]))
  return (diff.find(n => n !== 0) ?? 0) > 0
}

function validateComponent(name, part) {
  ensure(validSize(part.size) && part.size > 0 && validHash(part.sha256))
  ensure(Array.isArray(part.files) && part.files.length <= 512)
  let length = 0
  const seen = new Set()
  for (const file of part.files) {
    ensure(typeof file.path === 'string' && file.path.length <= 180)
    const path = file.path.toLowerCase()
    ensure(!seen.has(path) && path.split('/').every(segment =>
      /^[a-z0-9_-][a-z0-9._-]*$/.test(segment) && !segment.endsWith('.') &&
      !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/.test(segment)))
    seen.add(path)
    length += file.size
    ensure(validSize(file.size) && validSize(length) && validHash(file.sha256))
  }
  ensure(part.files.some(file => file.path === entries[name] && file.size > 0))
}

export function verifyManifest(bytes, signature, publicKey) {
  ensure(bytes.length <= 256 * 1024 && signature.length === 64 && verify(null, bytes, publicKey, signature))
  const m = JSON.parse(bytes.toString('utf8'))
  ensure(m.format === 1 && m.product === 'tgu-courses-selection' && m.platform === 'win32-x64')
  ensure(validVersion(m.version) && validVersion(m.electronVersion) && Number.isSafeInteger(m.launcher))
  ensure(typeof m.notes === 'string' && m.notes.length <= 4096)
  ensure(Object.keys(m.components).length === componentNames.length)
  for (const name of componentNames) validateComponent(name, m.components[name])
  return m
}

function listFiles(dir, prefix = '') {
  ensure(lstatSync(dir).isDirectory())
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    if (entry.isDirectory()) return listFiles(join(dir, entry.name), prefix + entry.name + '/')
    ensure(entry.isFile())
    return [prefix + entry.name]
  }).sort()
}

export function packComponent(dir) {
  const data = []
  const files = listFiles(dir).map(path => {
    const content = readFileSync(join(dir, path))
    data.push(content)
    return { path, size: content.length, sha256: hash(content) }
  })
  const bytes = gzipSync(Buffer.concat(data), { level: 9 })
  return { bytes, descriptor: { size: bytes.length, sha256: hash(bytes), files } }
}

function writeFile(root, file, data) {
  ensure(data.length === file.size && hash(data) === file.sha256)
  const dest = join(root, file.path)
  mkdirSync(dirname(dest), { recursive: true })
  writeFileSync(dest, data, { flag: 'wx' })
}

export function unpackComponent(bytes, part, dir) {
  ensure(bytes.length === part.size && hash(bytes) === part.sha256)
  const length = part.files.reduce((total, file) => total + file.size, 0)
  const data = gunzipSync(bytes, { maxOutputLength: length })
  ensure(data.length === length)
  let offset = 0
  for (const file of part.files) {
    writeFile(dir, file, data.subarray(offset, offset + file.size))
    offset += file.size
  }
}

// 逐文件比对实际内容，复制时重验，不能仅信任上个版本的清单。
export function checkComponent(dir, part, copyTo) {
  const paths = listFiles(dir)
  ensure(paths.length === part.files.length)
  for (const [index, file] of part.files.entries()) {
    ensure(paths[index] === file.path)
    const path = join(dir, file.path)
    ensure(lstatSync(path).size === file.size)
    const data = readFileSync(path)
    if (copyTo) writeFile(copyTo, file, data)
    else ensure(hash(data) === file.sha256)
  }
}

export function verifyDirectory(dir, version, publicKey, electronVersion) {
  ensure(lstatSync(dir).isDirectory() && lstatSync(join(dir, 'out')).isDirectory())
  const m = verifyManifest(readFileSync(join(dir, 'update.json')), readFileSync(join(dir, 'update.json.sig')), publicKey)
  ensure(m.version === version && m.electronVersion === electronVersion && m.launcher === 1)
  for (const name of componentNames) checkComponent(join(dir, 'out', name), m.components[name])
  return m
}

export function writePointer(path, data) {
  const tmp = path + '.tmp'
  writeFileSync(tmp, JSON.stringify(data), { flush: true })
  renameSync(tmp, path)
}
