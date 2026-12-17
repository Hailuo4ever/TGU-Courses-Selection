import { net } from 'electron'
import { productName, releaseUrl, version } from '../shared/branding'
import type { UpdateResult } from '../shared/types'

// 只比较正式版的三个数字段，避免将 0.10.0 排在 0.2.0 之前。
function parseVersion(value: unknown) {
  if (typeof value !== 'string' || !/^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)) return null
  const parts = value.replace(/^v/, '').split('.').map(Number)
  return parts.every(Number.isSafeInteger) ? parts : null
}

async function requestRelease(): Promise<UpdateResult> {
  const current = parseVersion(version)
  const invalid = { status: 'error', reason: 'invalid' } as const
  if (!releaseUrl || !current) return invalid
  const endpoint = 'https://api.github.com/repos' + new URL(releaseUrl).pathname
  try {
    // 使用默认网络会话和系统代理，独立于教务登录分区。
    const response = await net.fetch(endpoint, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': productName },
      credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10_000)
    })
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      const limited = response.status === 429 || (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0')
      return { status: 'error', reason: limited ? 'rate-limit' : 'network' }
    }
    const release = await response.json()
    const latest = parseVersion(release?.tag_name)
    if (!latest || release.draft !== false || release.prerelease !== false) return invalid
    const index = latest.findIndex((part, i) => part !== current[i])
    return {
      status: index >= 0 && latest[index] > current[index] ? 'available' : 'current',
      latestVersion: latest.join('.')
    }
  } catch (error) {
    return error instanceof SyntaxError ? invalid : { status: 'error', reason: 'network' }
  }
}

let pending: Promise<UpdateResult> | undefined

export function checkForUpdates(): Promise<UpdateResult> {
  pending ??= requestRelease().finally(() => { pending = undefined })
  return pending
}
