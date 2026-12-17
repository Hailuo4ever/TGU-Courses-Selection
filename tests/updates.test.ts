import { net } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import { checkForUpdates } from '../src/main/updates'
import { releaseUrl } from '../src/shared/branding'

vi.mock('electron', () => ({ net: { fetch: vi.fn() } }))
vi.mock('../package.json', () => ({
  githubUrl: 'https://github.com/example/course-planner/',
  productName: 'CoursePlanner', version: '0.2.9'
}))

const fetch = vi.mocked(net.fetch)
afterEach(() => { fetch.mockReset() })

function release(tag_name: unknown, extra = {}) {
  return Response.json({ tag_name, draft: false, prerelease: false, ...extra })
}

it.each([
  ['v0.2.9', 'current'], ['v0.2.8', 'current'], ['v0.1.99', 'current'],
  ['0.2.10', 'available'], ['v0.10.0', 'available'], ['v1.0.0', 'available']
])('按数字段比较正式版 %s', async (tag, status) => {
  fetch.mockResolvedValueOnce(release(tag))
  expect(await checkForUpdates()).toEqual({ status, latestVersion: tag.replace(/^v/, '') })
})

it('并发检查共用请求，只访问配置的仓库，忽略远端链接和正文', async () => {
  fetch.mockResolvedValueOnce(release('v0.3.0', { html_url: 'https://example.org/', body: '<script>' }))
  const first = checkForUpdates()
  expect(checkForUpdates()).toBe(first)
  expect(await first).toEqual({ status: 'available', latestVersion: '0.3.0' })
  expect(fetch).toHaveBeenCalledOnce()
  expect(fetch).toHaveBeenCalledWith('https://api.github.com/repos/example/course-planner/releases/latest',
    expect.objectContaining({ credentials: 'omit', redirect: 'error', cache: 'no-store', signal: expect.any(AbortSignal) }))
  expect(releaseUrl).toBe('https://github.com/example/course-planner/releases/latest')
})

it('草稿、预发布、无效版本和异常响应不能作为正式版', async () => {
  for (const response of [
    release('v1.0.0', { draft: true }), release('v1.0.0', { prerelease: true }),
    release('1.0.0-beta.1'), release('v1.0'), release('v01.0.0'), release('v999999999999999999.0.1'),
    release(123), release('v1.0.0/other'), Response.json(null), new Response('<html>')
  ]) {
    fetch.mockResolvedValueOnce(response)
    expect(await checkForUpdates()).toEqual({ status: 'error', reason: 'invalid' })
  }
})

it('超时、限流或服务不可用时不会误报最新版本，失败后允许重试', async () => {
  fetch.mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 403, headers: { 'X-RateLimit-Remaining': '0' } }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(release('v0.2.10'))
  for (const reason of ['network', 'network', 'rate-limit', 'rate-limit']) {
    expect(await checkForUpdates()).toEqual({ status: 'error', reason })
  }
  expect(await checkForUpdates()).toEqual({ status: 'available', latestVersion: '0.2.10' })
})
