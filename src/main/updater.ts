import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync
} from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  checkComponent, componentNames, newer, unpackComponent, verifyDirectory, verifyManifest, writePointer,
  type Manifest
} from '../../scripts/update-format.mjs'
import { repositoryUrl } from '../shared/branding'
import type { UpdateInfo, UpdateState } from '../shared/updates'

interface Config {
  root: string
  current: string
  version: string
  runtime: string
  fetch: (url: string, init: RequestInit) => Promise<Response>
  restart: () => void
}

interface Candidate {
  bytes: Buffer
  signature: Buffer
  manifest: Manifest
  info: UpdateInfo
}

class UpdateError extends Error {}
const error = (message: string): UpdateState => ({ status: 'error', message })
const verificationFailed = '更新签名或文件校验失败，已停止更新。请稍后重试。'

async function download(config: Config, path: string, limit: number, signal?: AbortSignal,
  progress?: (count: number) => void) {
  const timeout = AbortSignal.timeout(signal ? 90000 : 20000)
  try {
    const response = await config.fetch(repositoryUrl + '/releases/' + path, {
      credentials: 'omit', cache: 'no-store', redirect: 'follow',
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout
    })
    if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
      await response.body?.cancel()
      throw new Error()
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
        throw new Error()
      }
      chunks.push(value)
      progress?.(value.byteLength)
    }
    return Buffer.concat(chunks, size)
  } catch {
    throw new UpdateError('无法从 GitHub 获取完整的更新文件，请检查网络后重试。')
  }
}

function describe(m: Manifest, current: string): UpdateInfo {
  const components = componentNames.flatMap(name => {
    const part = m.components[name]
    try {
      checkComponent(join(current, 'out', name), part)
      return []
    } catch {
      return [{ name, size: part.size }]
    }
  })
  return { version: m.version, notes: m.notes, components, total: components.reduce((n, c) => n + c.size, 0) }
}

export class Updater {
  private candidate?: Candidate
  private state: UpdateState = { status: 'current' }
  private task?: Promise<UpdateState>
  private controller?: AbortController
  private readonly versions: string
  private readonly publicKey?: Buffer
  readonly version: string

  constructor(private readonly config: Config) {
    this.version = config.version
    this.versions = join(config.root, 'versions')
    const keyPath = join(config.root, 'update-public.pem')
    if (existsSync(keyPath)) this.publicKey = readFileSync(keyPath)
  }

  private run(operation: () => Promise<UpdateState>): Promise<UpdateState> {
    this.task = operation().catch(reason => error(reason instanceof UpdateError ? reason.message :
      '无法写入更新。请检查安装目录的写入权限和磁盘可用空间。')).then(state => {
      this.state = state
      this.controller = undefined
      this.task = undefined
      return state
    })
    return this.task
  }

  check(): Promise<UpdateState> {
    if (this.task) return this.task
    if (this.state.status === 'ready' || this.state.status === 'installing') return Promise.resolve(this.state)
    return this.run(async () => {
      this.candidate = undefined
      if (!this.publicKey || !repositoryUrl || !existsSync(join(this.config.root, 'launch.mjs'))) {
        return error('当前构建不支持组件更新，请使用 GitHub 发布的 Windows 安装器。')
      }
      const [bytes, signature] = await Promise.all([
        download(this.config, 'latest/download/update.json', 256 * 1024),
        download(this.config, 'latest/download/update.json.sig', 64)
      ])
      let manifest: Manifest
      try {
        manifest = verifyManifest(bytes, signature, this.publicKey)
      } catch {
        return error(verificationFailed)
      }
      const { version, electronVersion, launcher } = manifest
      if (!newer(version, this.version)) return { status: 'current' }
      if (electronVersion !== this.config.runtime || launcher !== 1) return { status: 'incompatible', version }
      const info = describe(manifest, this.config.current)
      this.candidate = { bytes, signature, manifest, info }
      return { status: 'available', info }
    })
  }

  download(progress: (state: UpdateState) => void): Promise<UpdateState> {
    if (this.task) return this.task
    const candidate = this.candidate
    if (!candidate || this.state.status !== 'available') return Promise.resolve(this.state)
    this.controller = new AbortController()
    const { signal } = this.controller
    const { manifest, info } = candidate
    return this.run(async () => {
      mkdirSync(this.versions, { recursive: true })
      if (!lstatSync(this.versions).isDirectory()) throw new Error()
      const stage = mkdtempSync(join(this.versions, '.download-'))
      let received = 0
      try {
        for (const name of componentNames) {
          signal.throwIfAborted()
          const part = manifest.components[name]
          const dest = join(stage, 'out', name)
          if (info.components.some(c => c.name === name)) {
            const bytes = await download(this.config, 'download/v' + info.version + '/' + name + '.gz',
              part.size, signal, count => {
                received += count
                progress({ status: 'downloading', info, received })
              })
            signal.throwIfAborted()
            try {
              unpackComponent(bytes, part, dest)
            } catch (reason) {
              if (reason instanceof Error && 'code' in reason && ['EACCES', 'ENOSPC', 'EPERM'].includes(String(reason.code))) throw reason
              throw new UpdateError(verificationFailed)
            }
          } else {
            checkComponent(join(this.config.current, 'out', name), part, dest)
          }
        }
        writeFileSync(join(stage, 'update.json'), candidate.bytes)
        writeFileSync(join(stage, 'update.json.sig'), candidate.signature)
        verifyDirectory(stage, info.version, this.publicKey!, this.config.runtime)
        const target = join(this.versions, info.version)
        // 同一版本可能试启动失败。仅清理本更新器生成、且高于当前版本的候选目录。
        if (existsSync(target)) {
          if (!lstatSync(target).isDirectory() || !existsSync(join(target, 'update.json.sig'))) throw new Error()
          await rm(target, { recursive: true, maxRetries: 3 })
        }
        signal.throwIfAborted()
        renameSync(stage, target)
        writePointer(join(this.versions, 'pending.json'), { version: info.version })
        return { status: 'ready', info }
      } catch (reason) {
        await rm(stage, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
        if (signal.aborted) return { status: 'available', info }
        throw reason
      }
    })
  }

  cancel(): Promise<UpdateState> {
    this.controller?.abort()
    return this.task ?? Promise.resolve(this.state)
  }

  install(): UpdateState {
    if (this.state.status !== 'ready') return this.state
    const { info } = this.state
    try {
      verifyDirectory(join(this.versions, info.version), info.version, this.publicKey!, this.config.runtime)
      this.state = { status: 'installing', info }
      this.config.restart()
    } catch {
      this.state = error(verificationFailed)
    }
    return this.state
  }
}
