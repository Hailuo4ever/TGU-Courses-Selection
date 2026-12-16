import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SessionBar } from '../src/renderer/src/session/SessionBar'
import { observeSync, progressPercent, sessionIssue } from '../src/renderer/src/session/sync'
import type { SyncProgress } from '../src/shared/types'

describe('教务同步栏', () => {
  it('无缓存时提示首次同步，有缓存时仅依靠本地学期就能展示状态', () => {
    const onSynced = vi.fn()
    const empty = renderToStaticMarkup(<SessionBar semester={null} onSynced={onSynced} />)
    expect(empty).toContain('尚未同步本地课程')
    expect(empty).toContain('连接教务账号')
    const semester = {
      zxjxjhh: '2026-2027-1-1', zxjxjhm: '2026-2027学年秋', total_courses: 2725,
      is_current: true, synced_at: '2026-12-16T03:17:00.000Z'
    }
    const cache = renderToStaticMarkup(<SessionBar semester={semester} onSynced={onSynced} />)
    expect(cache).toContain(semester.zxjxjhm)
    expect(cache).toContain(semester.zxjxjhh)
    expect(cache).toContain(semester.synced_at)
    expect(cache).toContain('2,725 个教学班')
    expect(cache).not.toContain('教务已连接')
    expect(onSynced).not.toHaveBeenCalled()
  })

  it.each([
    ['AUTH_EXPIRED', '失效'],
    ['SYNC_CANCELLED', '取消'],
    ['URP_203 教务业务错误或无访问权限', '账号权限'],
    ['AUTH_BUSY', '登录或注销'],
    ['SYNC_BUSY', '正在运行'],
    ['教务请求超时', '校园网']
  ])('将 Electron 前缀和 %s 转换为中文', (raw, expected) => {
    const error = new Error("Error invoking remote method 'sync:start': Error: " + raw)
    const issue = sessionIssue(error)
    expect(issue.message).toContain(expected)
    expect(issue.message).not.toContain('Error')
  })

  it('未知 IPC 异常不回显潜在敏感内容', () => {
    expect(sessionIssue(new Error('Cookie: sample=demo')).message).not.toContain('sample')
  })
})

function event(phase: SyncProgress['phase'], completed = 0, total = 2725): SyncProgress {
  return { phase, completed, total, elapsedMs: completed * 10 }
}

describe('进度订阅', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('阶段进度非递减，在提交完成后才达到 100%，也能处理空列表', () => {
    const phases = [event('index'), event('schedule'), event('list'), event('details', 0, 0),
      event('details', 1000), event('details', 2725), event('saving'), event('done')]
    const values = phases.map(progressPercent)
    expect(values).toEqual(values.toSorted((a, b) => a - b))
    expect(Math.max(...values.slice(0, -1))).toBeLessThan(100)
    expect(values.at(-1)).toBe(100)
  })

  it('每帧只推送最新明细，终态立即覆盖待绘制进度，卸载时清理订阅和动画帧', () => {
    const request = vi.fn((_callback: FrameRequestCallback) => 7)
    const cancel = vi.fn()
    vi.stubGlobal('requestAnimationFrame', request)
    vi.stubGlobal('cancelAnimationFrame', cancel)
    const unsubscribe = vi.fn()
    const onSyncProgress = vi.fn((_callback: (value: SyncProgress) => void) => unsubscribe)
    const update = vi.fn()
    const stop = observeSync({ onSyncProgress }, update)
    const emit = onSyncProgress.mock.calls[0][0]
    for (let i = 1; i <= 2724; i++) emit(event('details', i))
    expect(request).toHaveBeenCalledTimes(1)
    expect(update).not.toHaveBeenCalled()
    request.mock.calls[0][0](0)
    expect(update).toHaveBeenCalledWith(event('details', 2724))
    emit(event('details', 2725))
    emit(event('done', 2725))
    expect(cancel).toHaveBeenCalledWith(7)
    expect(update).toHaveBeenLastCalledWith(event('done', 2725))
    stop()
    expect(unsubscribe).toHaveBeenCalledOnce()
  })
})
