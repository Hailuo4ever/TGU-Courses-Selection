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
  return { updater, root, versions, target, restart, fetch, bytes, signature, componentUrl, component: renderer.bytes }
}

const api = 'https://api.github.com/repos' + new URL(repositoryUrl!).pathname + '/releases/'

function apiFixture() {
  const context = fixture()
  const { fetch, bytes, signature, component } = context
  const web = fetch.getMockImplementation()!
  const release = {
    tag_name: 'v0.3.1', draft: false, prerelease: false,
    assets: ['update.json', 'update.json.sig', 'renderer.gz'].map((name, i) => ({
      name, id: 101 + i, url: 'https://example.org/' + name, browser_download_url: 'https://example.org/' + name
    }))
  }
  fetch.mockImplementation(async (url, init) => {
    if (url === api + 'latest' || url === api + 'tags/v0.3.1') return Response.json(release)
    if (url === api + 'assets/101') return new Response(new Uint8Array(bytes))
    if (url === api + 'assets/102') return new Response(new Uint8Array(signature))
    if (url === api + 'assets/103') return new Response(new Uint8Array(component))
    return web(url, init)
  })
  return { ...context, release, urls: () => fetch.mock.calls.map(([url]) => url) }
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
  fetch.mockClear()
  expect(await updater.check()).toMatchObject({ status: 'error', message: expect.stringContaining('签名') })
  expect(fetch).toHaveBeenCalledTimes(2)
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

function pendingRequest(_: string, { signal }: RequestInit) {
  return new Promise<Response>((_, reject) => {
    signal!.addEventListener('abort', () => reject(signal!.reason), { once: true })
  })
}

it('取消会中断传输且不切换通道，清空临时文件后可以直接重新下载', async () => {
  const { updater, fetch, versions } = fixture()
  const available = await updater.check()
  fetch.mockImplementationOnce(pendingRequest)
  const download = updater.download(vi.fn())
  expect(await updater.cancel()).toEqual(available)
  expect(await download).toEqual(available)
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(readdirSync(versions)).toEqual([])
  expect((await updater.download(vi.fn())).status).toBe('ready')
})

it('拒绝损坏或超出声明长度的组件，重启前再次校验本地候选', async () => {
  const { updater, fetch, component, versions, target, restart } = fixture()
  for (const size of [component.length, component.length + 1]) {
    await updater.check()
    fetch.mockClear()
    fetch.mockResolvedValueOnce(new Response(new Uint8Array(size)))
    expect((await updater.download(vi.fn())).status).toBe('error')
    if (size === component.length) expect(fetch).toHaveBeenCalledOnce()
    expect(readdirSync(versions)).toEqual([])
  }
  await updater.check()
  expect((await updater.download(vi.fn())).status).toBe('ready')
  writeFileSync(join(target, 'out/main/index.js'), 'oops')
  expect(updater.install().status).toBe('error')
  expect(restart).not.toHaveBeenCalled()
})

it.each([
  ['主站连接中断', async () => { throw new Error('reset') }],
  ['HTTP 503', async () => new Response(null, { status: 503 })],
  ['清单过大', async () => new Response(new Uint8Array(256 * 1024 + 1))]
] as const)('%s 时通过官方 API 成对重取清单和签名，按附件 ID 下载组件', async (_, fail) => {
  const { updater, fetch, urls, target } = apiFixture()
  fetch.mockImplementationOnce(fail)
  expect((await updater.check()).status).toBe('available')
  expect((await updater.download(vi.fn())).status).toBe('ready')
  expect(urls().slice(2)).toEqual([api + 'latest', api + 'assets/101', api + 'assets/102', api + 'assets/103'])
  for (const [url, init] of fetch.mock.calls) {
    expect(init.credentials).toBe('omit')
    if (url.startsWith(api + 'assets/')) {
      expect(new Headers(init.headers).get('Accept')).toBe('application/octet-stream')
    }
  }
  expect(readFileSync(join(target, 'out/renderer/index.html'), 'utf8')).toBe('renderer')
})

it('主站等待 5 秒后中断两个未完成的请求，改用官方 API 检查', async () => {
  const { updater, fetch, urls } = apiFixture()
  const deadline = new AbortController()
  const timeout = AbortSignal.timeout.bind(AbortSignal)
  const spy = vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => ms === 5000 ? deadline.signal : timeout(ms))
  onTestFinished(() => { spy.mockRestore() })
  fetch.mockImplementationOnce(pendingRequest).mockImplementationOnce(pendingRequest)
  const checking = updater.check()
  expect(fetch).toHaveBeenCalledTimes(2)
  deadline.abort()
  for (const [, init] of fetch.mock.calls) expect(init.signal?.aborted).toBe(true)
  expect((await checking).status).toBe('available')
  expect(urls()[2]).toBe(api + 'latest')
})

it.each(['草稿', '预发布', '版本不匹配', '签名错误', '非法附件 ID'])('官方 API 返回%s时拒绝更新', async reason => {
  const { updater, fetch, release, signature, urls } = apiFixture()
  fetch.mockRejectedValueOnce(new Error('reset'))
  if (reason === '草稿') release.draft = true
  if (reason === '预发布') release.prerelease = true
  if (reason === '版本不匹配') release.tag_name = 'v0.3.2'
  if (reason === '签名错误') signature[0] ^= 1
  if (reason === '非法附件 ID') release.assets[0].id = -1
  expect((await updater.check()).status).toBe('error')
  expect((await updater.download(vi.fn())).status).toBe('error')
  expect(urls()[2]).toBe(api + 'latest')
  if (reason === '非法附件 ID') expect(fetch).toHaveBeenCalledTimes(3)
})

it('组件只收到部分数据时按已验签的版本查询 API，重试进度不重复累加', async () => {
  const { updater, fetch, componentUrl, urls, component } = apiFixture()
  expect((await updater.check()).status).toBe('available')
  fetch.mockResolvedValueOnce(new Response(new Uint8Array(component.subarray(0, 3))))
  const progress = vi.fn()
  expect((await updater.download(progress)).status).toBe('ready')
  expect(urls().slice(2)).toEqual([componentUrl, api + 'tags/v0.3.1', api + 'assets/103'])
  expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({ received: component.length }))
})

it('通过 API 检查后若下载组件失败，可重试主站的同版本附件', async () => {
  const { updater, fetch, componentUrl, urls } = apiFixture()
  fetch.mockRejectedValueOnce(new Error('reset'))
  expect((await updater.check()).status).toBe('available')
  fetch.mockClear()
  fetch.mockResolvedValueOnce(new Response(null, { status: 403 }))
  expect((await updater.download(vi.fn())).status).toBe('ready')
  expect(urls()).toEqual([api + 'assets/103', componentUrl])
})
