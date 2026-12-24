import type { ComponentName } from '../shared/updates'

export type UpdateFetch = (url: string, init: RequestInit) => Promise<Response>
export class UpdateError extends Error {}
const networkError = () => new UpdateError('无法从 GitHub 获取完整的更新文件，请检查网络后重试。')

interface Release {
  tag: string
  assets: Map<string, number>
}

// 每次检查单独保存本次发布的附件 ID，不跨版本复用。
export class UpdateSource {
  private readonly web: string
  private readonly api: string
  private release?: Release

  constructor(repository: string, private readonly fetch: UpdateFetch) {
    this.web = repository + '/releases/'
    this.api = 'https://api.github.com/repos' + new URL(repository).pathname + '/releases/'
  }

  private async read(url: string, limit: number, signal: AbortSignal, progress?: (size: number) => void) {
    try {
      signal.throwIfAborted()
      const response = await this.fetch(url, {
        credentials: 'omit', cache: 'no-store', redirect: 'follow', signal,
        headers: { Accept: url.startsWith(this.api + 'assets/') ? 'application/octet-stream' : '*/*' }
      })
      if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
        await response.body?.cancel()
        throw networkError()
      }
      const reader = response.body.getReader()
      const chunks: Uint8Array[] = []
      let size = 0
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > limit) {
          await reader.cancel()
          throw networkError()
        }
        chunks.push(value)
        progress?.(size)
      }
      return Buffer.concat(chunks, size)
    } catch {
      throw networkError()
    }
  }

  private async lookup(signal: AbortSignal, tag?: string): Promise<Release> {
    const path = tag ? 'tags/' + tag : 'latest'
    const bytes = await this.read(this.api + path, 512 * 1024, signal)
    try {
      const data = JSON.parse(bytes.toString('utf8'))
      if (data.draft !== false || data.prerelease !== false || typeof data.tag_name !== 'string' ||
        (tag && data.tag_name !== tag) || !Array.isArray(data.assets)) throw networkError()
      const assets = new Map<string, number>()
      for (const { name, id } of data.assets) {
        if (typeof name !== 'string' || !Number.isSafeInteger(id) || id <= 0 || assets.has(name)) throw networkError()
        assets.set(name, id)
      }
      return { tag: data.tag_name, assets }
    } catch {
      throw networkError()
    }
  }

  private assetUrl(release: Release, name: string) {
    // 仅使用数值 ID 在当前仓库查找附件，不使用 API 响应中提供的下载链接。
    const id = release.assets.get(name)
    if (!id) throw networkError()
    return this.api + 'assets/' + id
  }

  private async pair(timeout: AbortSignal, release?: Release) {
    const controller = new AbortController()
    const signal = AbortSignal.any([timeout, controller.signal])
    const url = (name: string) => release ? this.assetUrl(release, name) : this.web + 'latest/download/' + name
    const json = url('update.json')
    const sig = url('update.json.sig')
    try {
      const [bytes, signature] = await Promise.all([
        this.read(json, 256 * 1024, signal), this.read(sig, 64, signal)
      ])
      return { bytes, signature, tag: release?.tag }
    } finally {
      controller.abort()
    }
  }

  async manifest() {
    // 保留原有的 20 秒总时限。任一请求失败时整对重取，验签失败不切换来源。
    const deadline = AbortSignal.timeout(20_000)
    try {
      return await this.pair(AbortSignal.timeout(5_000))
    } catch {
      this.release = await this.lookup(deadline)
      return this.pair(deadline, this.release)
    }
  }

  async component(version: string, name: ComponentName, size: number, signal: AbortSignal,
    progress: (size: number) => void) {
    const tag = 'v' + version
    const file = name + '.gz'
    const read = async (useApi: boolean) => {
      const timeout = AbortSignal.any([signal, AbortSignal.timeout(90_000)])
      if (useApi) this.release ??= await this.lookup(AbortSignal.any([timeout, AbortSignal.timeout(15_000)]), tag)
      const url = useApi ? this.assetUrl(this.release!, file) : this.web + 'download/' + tag + '/' + file
      const bytes = await this.read(url, size, timeout, progress)
      if (bytes.length !== size) throw networkError()
      return bytes
    }
    const preferApi = !!this.release
    try {
      return await read(preferApi)
    } catch {
      signal.throwIfAborted()
      return read(!preferApi)
    }
  }
}
