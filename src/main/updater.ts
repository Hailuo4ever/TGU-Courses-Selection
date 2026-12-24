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
import { UpdateError, UpdateSource, type UpdateFetch } from './updateSource'

interface Config {
  root: string
  current: string
  version: string
  runtime: string
  fetch: UpdateFetch
  restart: () => void
}

interface Candidate {
  source: UpdateSource
  bytes: Buffer
  signature: Buffer
  manifest: Manifest
  info: UpdateInfo
}

const error = (message: string): UpdateState => ({ status: 'error', message })
const verificationFailed = '更新签名或文件校验失败，已停止更新。请稍后重试。'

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
      const source = new UpdateSource(repositoryUrl, this.config.fetch)
      const { bytes, signature, tag } = await source.manifest()
      let manifest: Manifest
      try {
        manifest = verifyManifest(bytes, signature, this.publicKey)
      } catch {
        return error(verificationFailed)
      }
      const { version, electronVersion, launcher } = manifest
      if (tag !== undefined && tag !== 'v' + version) return error(verificationFailed)
      if (!newer(version, this.version)) return { status: 'current' }
      if (electronVersion !== this.config.runtime || launcher !== 1) return { status: 'incompatible', version }
      const info = describe(manifest, this.config.current)
      this.candidate = { bytes, signature, manifest, info, source }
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
      let completed = 0
      try {
        for (const name of componentNames) {
          signal.throwIfAborted()
          const part = manifest.components[name]
          const dest = join(stage, 'out', name)
          if (info.components.some(c => c.name === name)) {
            const bytes = await candidate.source.component(info.version, name, part.size, signal, size => {
              progress({ status: 'downloading', info, received: completed + size })
            })
            completed += bytes.length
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
