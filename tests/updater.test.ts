import { generateKeyPairSync, sign } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { packComponent, type Manifest } from '../scripts/update-format.mjs'
import { Updater } from '../src/main/updater'
import { repositoryUrl } from '../src/shared/branding'

function fixture(overrides: Partial<Manifest> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'tgu-updater-'))
  onTestFinished(() => rm(root, { recursive: true, force: true, maxRetries: 3 }))
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  writeFileSync(join(root, 'update-public.pem'), publicKey.export({ type: 'spki', format: 'pem' }))
  writeFileSync(join(root, 'launch.mjs'), '')
  function part(name: string, file: string) {
    const dir = join(root, 'out', name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, file), name)
    return packComponent(dir)
  }
  const main = part('main', 'index.js')
  const preload = part('preload', 'index.cjs')
  const renderer = part('renderer', 'index.html')
  // 磁盘上的界面与新版等长，确保客户端按内容判断是否需要下载。
  writeFileSync(join(root, 'out/renderer/index.html'), 'previous')
  const runtime = '45.7.0'
  const manifest: Manifest = {
    format: 1, product: 'tgu-courses-selection', platform: 'win32-x64', launcher: 1,
    version: '0.3.1', electronVersion: runtime, notes: '界面更新',
    components: { main: main.descriptor, preload: preload.descriptor, renderer: renderer.descriptor },
    ...overrides
  }
  const bytes = Buffer.from(JSON.stringify(manifest))
  const signature = sign(null, bytes, privateKey)
  const base = repositoryUrl + '/releases/'
  const componentUrl = base + 'download/v' + manifest.version + '/renderer.gz'
  const fetch = vi.fn(async (url: string, _init: RequestInit) => {
    if (url === base + 'latest/download/update.json') return new Response(new Uint8Array(bytes))
    if (url === base + 'latest/download/update.json.sig') return new Response(new Uint8Array(signature))
    if (url === componentUrl) return new Response(new Uint8Array(renderer.bytes))
    return new Response(null, { status: 404 })
  })
  const restart = vi.fn()
  const updater = new Updater({ root, current: root, version: '0.3.0', runtime, fetch, restart })
  const versions = join(root, 'versions')
  const target = join(versions, manifest.version)
  return { updater, root, versions, target, restart, fetch, signature, componentUrl, component: renderer.bytes }
}

it.each([
  [{ version: '0.3.0' }, 'current'],
  [{ version: '0.2.9' }, 'current'],
  [{ electronVersion: '46.0.0' }, 'incompatible'],
  [{ launcher: 2 }, 'incompatible']
] as const)('无需更新或不兼容时不下载组件 %j', async (override, expected) => {
  const { updater, fetch, restart } = fixture(override)
  const result = await updater.check()
  expect(result.status).toBe(expected)
  expect(await updater.download(vi.fn())).toEqual(result)
  expect(fetch).toHaveBeenCalledTimes(2)
  updater.install()
  expect(restart).not.toHaveBeenCalled()
})

it('网络或签名出错时丢弃旧候选，重试成功后再允许下载', async () => {
  const { updater, fetch, signature } = fixture()
  expect((await updater.check()).status).toBe('available')
  fetch.mockRejectedValueOnce(new Error('本地请求详情'))
  expect(await updater.check()).toMatchObject({ status: 'error', message: expect.stringContaining('网络') })
  expect((await updater.download(vi.fn())).status).toBe('error')
  signature[0] ^= 1
  expect(await updater.check()).toMatchObject({ status: 'error', message: expect.stringContaining('签名') })
  signature[0] ^= 1
  expect((await updater.check()).status).toBe('available')
})

it('只拉取变更的组件，合并并发请求，复用本地文件并且只重启一次', async () => {
  const { updater, root, target, versions, restart, fetch, component, componentUrl } = fixture()
  const check = updater.check()
  expect(updater.check()).toBe(check)
  const info = {
    version: '0.3.1', notes: '界面更新', total: component.length,
    components: [{ name: 'renderer', size: component.length }]
  }
  expect(await check).toEqual({ status: 'available', info })
  const progress = vi.fn()
  const download = updater.download(progress)
  expect(updater.download(progress)).toBe(download)
  expect(await download).toEqual({ status: 'ready', info })
  expect(progress).toHaveBeenLastCalledWith({ status: 'downloading', info, received: info.total })
  expect(await updater.check()).toEqual({ status: 'ready', info })
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(fetch.mock.calls[2][0]).toBe(componentUrl)
  for (const [, init] of fetch.mock.calls) expect(init.credentials).toBe('omit')
  expect(readFileSync(join(root, 'out/renderer/index.html'), 'utf8')).toBe('previous')
  expect(readFileSync(join(target, 'out/renderer/index.html'), 'utf8')).toBe('renderer')
  expect(readFileSync(join(target, 'out/main/index.js'), 'utf8')).toBe('main')
  expect(JSON.parse(readFileSync(join(versions, 'pending.json'), 'utf8'))).toEqual({ version: info.version })
  expect(restart).not.toHaveBeenCalled()
  expect(updater.install().status).toBe('installing')
  updater.install()
  expect(restart).toHaveBeenCalledOnce()
})

it('取消会中断传输并清空临时文件，可以直接重新下载', async () => {
  const { updater, fetch, versions } = fixture()
  const available = await updater.check()
  fetch.mockImplementationOnce((_, { signal }) => new Promise((_, reject) => {
    signal!.addEventListener('abort', () => reject(signal!.reason), { once: true })
  }))
  const download = updater.download(vi.fn())
  expect(await updater.cancel()).toEqual(available)
  expect(await download).toEqual(available)
  expect(readdirSync(versions)).toEqual([])
  expect((await updater.download(vi.fn())).status).toBe('ready')
})

it('拒绝损坏或超出声明长度的组件，重启前再次校验本地候选', async () => {
  const { updater, fetch, component, versions, target, restart } = fixture()
  for (const size of [component.length, component.length + 1]) {
    await updater.check()
    fetch.mockResolvedValueOnce(new Response(new Uint8Array(size)))
    expect((await updater.download(vi.fn())).status).toBe('error')
    expect(readdirSync(versions)).toEqual([])
  }
  await updater.check()
  expect((await updater.download(vi.fn())).status).toBe('ready')
  writeFileSync(join(target, 'out/main/index.js'), 'oops')
  expect(updater.install().status).toBe('error')
  expect(restart).not.toHaveBeenCalled()
})
