import { generateKeyPairSync, sign } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import {
  checkComponent, newer, packComponent, unpackComponent, validVersion,
  verifyDirectory, verifyManifest, type Manifest
} from '../scripts/update-format.mjs'

// 使用独立的临时密钥，不依赖本地发布环境或真实签名私钥。
const keys = generateKeyPairSync('ed25519')
const publicKey = Buffer.from(keys.publicKey.export({ type: 'spki', format: 'pem' }))

function signed(manifest: Manifest) {
  const bytes = Buffer.from(JSON.stringify(manifest))
  return { bytes, signature: sign(null, bytes, keys.privateKey) }
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'tgu-update-'))
  onTestFinished(() => rm(root, { recursive: true, force: true, maxRetries: 3 }))
  const main = join(root, 'out/main')
  const preload = join(root, 'out/preload')
  const renderer = join(root, 'out/renderer')
  mkdirSync(main, { recursive: true })
  mkdirSync(preload, { recursive: true })
  mkdirSync(join(renderer, 'assets'), { recursive: true })
  writeFileSync(join(main, 'index.js'), 'main')
  writeFileSync(join(preload, 'index.cjs'), 'preload')
  writeFileSync(join(renderer, 'index.html'), '课表')
  writeFileSync(join(renderer, 'assets/plan.bin'), Buffer.from([0, 255, 42]))
  const manifest: Manifest = {
    format: 1, product: 'tgu-courses-selection', platform: 'win32-x64', launcher: 1,
    version: '0.3.1', electronVersion: '45.7.0', notes: '测试',
    components: {
      main: packComponent(main).descriptor,
      preload: packComponent(preload).descriptor,
      renderer: packComponent(renderer).descriptor
    }
  }
  return { root, main, renderer, manifest }
}

it('按数字段比较正式版本，拒绝非正式或畸形版本', () => {
  expect(newer('0.10.0', '0.9.99')).toBe(true)
  expect(newer('1.0.0', '0.10.1')).toBe(true)
  expect(newer('0.3.1', '0.3.0')).toBe(true)
  expect(newer('0.3.0', '0.3.0')).toBe(false)
  expect(newer('0.2.99', '0.3.0')).toBe(false)
  for (const v of [null, 1, 'v0.3.1', '0.3', '0.3.1-rc', '0.03.1', '0.3.-1', '../0.3.1']) {
    expect(validVersion(v)).toBe(false)
  }
})

it('清单验签绑定原始字节，拒绝改写、截断和未受信任的签名', () => {
  const { manifest } = fixture()
  const { bytes, signature } = signed(manifest)
  expect(verifyManifest(bytes, signature, publicKey)).toEqual(manifest)
  const modified = signed({ ...manifest, version: '0.3.2' }).bytes
  const other = sign(null, bytes, generateKeyPairSync('ed25519').privateKey)
  expect(() => verifyManifest(modified, signature, publicKey)).toThrow()
  expect(() => verifyManifest(bytes, signature.subarray(1), publicKey)).toThrow()
  expect(() => verifyManifest(bytes, other, publicKey)).toThrow()
})

it('即使有合法签名，也拒绝错误平台、缺失入口、Windows 危险路径、重名及超限文件', () => {
  const { manifest } = fixture()
  function reject(change: (m: Manifest) => void) {
    const copy = structuredClone(manifest)
    change(copy)
    const { bytes, signature } = signed(copy)
    expect(() => verifyManifest(bytes, signature, publicKey)).toThrow()
  }
  reject(m => { m.platform = 'win32-arm64' })
  reject(m => { m.components.main.files[0].path = 'other.js' })
  reject(m => { m.components.renderer.files[0].size = 32 * 1024 * 1024 })
  for (const path of ['../main/index.js', 'assets/../a', 'a\\b', '/abs', 'D:/x', 'app:stream',
    'assets/NUL.js', 'com1', 'aux', 'a.', 'assets//a', 'INDEX.HTML']) {
    reject(m => { m.components.renderer.files[0].path = path })
  }
})

it('组件归档忽略时间戳，解压和复用逐字节一致，并拒绝覆盖已有文件', () => {
  const { root, renderer } = fixture()
  const part = packComponent(renderer)
  utimesSync(join(renderer, 'index.html'), 1, 1)
  expect(packComponent(renderer)).toEqual(part)
  const stage = join(root, 'download')
  const copy = join(root, 'reuse')
  unpackComponent(part.bytes, part.descriptor, stage)
  checkComponent(stage, part.descriptor, copy)
  expect(readFileSync(join(copy, 'index.html'), 'utf8')).toBe('课表')
  expect(readFileSync(join(copy, 'assets/plan.bin'))).toEqual(Buffer.from([0, 255, 42]))
  expect(() => unpackComponent(part.bytes, part.descriptor, stage)).toThrow()
})

it('校验压缩数据、解压长度及单文件内容，限制实际解压量', () => {
  const { root, main } = fixture()
  const { bytes, descriptor } = packComponent(main)
  const badBytes = Buffer.from(bytes)
  badBytes[0] ^= 1
  expect(() => unpackComponent(badBytes, descriptor, join(root, 'compressed'))).toThrow()
  for (const size of [3, 5]) {
    const files = [{ ...descriptor.files[0], size }]
    expect(() => unpackComponent(bytes, { ...descriptor, files }, join(root, String(size)))).toThrow()
  }
  const files = [{ ...descriptor.files[0], sha256: '0'.repeat(64) }]
  expect(() => unpackComponent(bytes, { ...descriptor, files }, join(root, 'hash'))).toThrow()
})

it('启动时复核版本、运行环境及整个目录，拒绝夹带文件和等长篡改', () => {
  const { root, main, manifest } = fixture()
  const { bytes, signature } = signed(manifest)
  writeFileSync(join(root, 'update.json'), bytes)
  writeFileSync(join(root, 'update.json.sig'), signature)
  const check = (version = manifest.version, electron = manifest.electronVersion) =>
    verifyDirectory(root, version, publicKey, electron)
  expect(check()).toEqual(manifest)
  expect(() => check('0.3.0')).toThrow()
  expect(() => check(undefined, '45.7.1')).toThrow()
  writeFileSync(join(main, 'index.js'), 'evil')
  expect(() => check()).toThrow()
  expect(() => checkComponent(main, manifest.components.main, join(root, 'copy'))).toThrow()
  writeFileSync(join(main, 'index.js'), 'main')
  writeFileSync(join(main, 'extra.js'), '')
  expect(() => check()).toThrow()
})
