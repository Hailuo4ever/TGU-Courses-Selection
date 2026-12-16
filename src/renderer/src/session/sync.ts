import type { PlannerApi, SyncProgress } from '../../../shared/types'

const messages = new Map([
  ['AUTH_EXPIRED', '教务会话已失效，请重新连接教务账号后再同步。'],
  ['SYNC_CANCELLED', '已取消同步，本地课程和方案未更改。'],
  ['URP_203', '教务系统拒绝了查询，请检查账号权限或稍后重试。'],
  ['AUTH_BUSY', '正在处理教务登录或注销，请稍后重试。'],
  ['SYNC_BUSY', '已有同步任务正在运行，请等待任务结束。']
])

export function sessionIssue(error: unknown) {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  const detail = raw.replace(/^(?:Error(?: invoking remote method '[^']+')?:\s*)+/, '')
  const code = detail.split(/[\s:]/, 1)[0]
  const message = messages.get(code)
  if (message) return { code, message }
  // 不回显未经筛选的 IPC 异常，其中可能含有请求参数。
  if (/^教务(?:请求超时|网络请求失败|响应读取失败)/.test(detail)) {
    return { code: 'NETWORK', message: '无法连接教务系统，请检查校园网连接后重试。' }
  }
  if (/^(?:教学班|教务返回|教务课程课表)/.test(detail)) {
    return { code: 'DATA', message: '教务返回的课程数据不完整，请稍后重新同步。' }
  }
  return { code: 'UNKNOWN', message: '操作未完成，请稍后重试。' }
}

export const phaseLabel = {
  index: '校验学期', schedule: '同步作息', list: '拉取课程列表',
  details: '并发拉取排课明细', saving: '写入数据库', done: '同步完成'
} satisfies Record<SyncProgress['phase'], string>

export function progressPercent({ phase, completed, total }: SyncProgress) {
  // 前三步各占 1%，按教学班总数分配明细进度。只有事务提交后才到 100%。
  if (phase === 'details') return 3 + (total ? Math.floor(95 * completed / total) : 0)
  return { index: 0, schedule: 1, list: 2, saving: 99, done: 100 }[phase]
}

/** 高频明细每帧合并一次，阶段切换立即显示，避免旧帧覆盖写入或完成状态。 */
export function observeSync(api: Pick<PlannerApi, 'onSyncProgress'>, update: (p: SyncProgress) => void) {
  let pending: SyncProgress | undefined
  let frame: number | undefined
  function clear() {
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
    pending = undefined
  }
  const unsubscribe = api.onSyncProgress(progress => {
    if (progress.phase !== 'details') {
      clear()
      update(progress)
      return
    }
    pending = progress
    frame ??= requestAnimationFrame(() => {
      frame = undefined
      if (pending) update(pending)
      pending = undefined
    })
  })
  return () => {
    unsubscribe()
    clear()
  }
}
