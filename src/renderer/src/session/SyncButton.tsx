import { useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import type { SyncProgress } from '../../../shared/types'
import { Dialog, primary, secondary } from './Dialog'
import { observeSync, phaseLabel, progressPercent, sessionIssue } from './sync'

interface SyncButtonProps {
  disabled?: boolean
  onSynced: () => Promise<void>
  onExpired: () => void
  onConnect: () => void
}

function elapsedTime(ms: number) {
  const seconds = Math.floor(ms / 1000)
  return Math.floor(seconds / 60) + ' 分 ' + (seconds % 60) + ' 秒'
}

export function SyncButton({ disabled, onSynced, onExpired, onConnect }: SyncButtonProps) {
  const [progress, setProgress] = useState<SyncProgress | null>(null)
  const [issue, setIssue] = useState<ReturnType<typeof sessionIssue> | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [cancelError, setCancelError] = useState('')
  const [elapsed, setElapsed] = useState(0)
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => () => stop.current?.(), [])

  async function sync() {
    if (stop.current) return
    setCancelling(false)
    setCancelError('')
    setElapsed(0)
    setProgress({ phase: 'index', completed: 0, total: 0, elapsedMs: 0 })
    const start = Date.now()
    let saved = false
    try {
      const unsubscribe = observeSync(window.api, setProgress)
      const timer = window.setInterval(() => setElapsed(Date.now() - start), 1000)
      stop.current = () => {
        unsubscribe()
        window.clearInterval(timer)
      }
      await window.api.startSync()
      saved = true
      await onSynced()
    } catch (error) {
      const failure = saved
        ? { code: 'READ', message: '课程已保存，读取本地数据失败。请重新打开应用。' }
        : sessionIssue(error)
      if (failure.code === 'AUTH_EXPIRED') onExpired()
      setIssue(failure)
    } finally {
      stop.current?.()
      stop.current = null
      setProgress(null)
    }
  }

  async function cancel() {
    setCancelling(true)
    setCancelError('')
    try {
      await window.api.cancelSync()
      // 完成和取消可能同时到达。最终结果以 startSync 唯一的返回值为准。
    } catch {
      setCancelError('取消请求失败，请重试。')
      setCancelling(false)
    }
  }

  const percent = progress && progressPercent(progress)
  const done = progress?.phase === 'done'
  return (
    <>
      <button className={primary} data-action="sync" onClick={sync} disabled={disabled || !!progress}>
        <RefreshCw size={15} />同步最新学期课程
      </button>
      {progress && (
        <Dialog title="同步最新学期课程">
          <div className="mb-2 flex items-center justify-between font-medium">
            <span role="status">{phaseLabel[progress.phase]}</span>
            <span className="text-(color:--brand) tabular-nums">{percent}%</span>
          </div>
          <progress aria-label="同步进度" value={percent ?? 0} max={100}
            className="block h-2 w-full appearance-none overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-(--mint) [&::-webkit-progress-value]:bg-(--brand)" />
          <div className="mt-3 flex justify-between text-[13px] text-(color:--muted) tabular-nums">
            <span>排课明细 {progress.completed} / {progress.total || '—'}</span>
            <span>已耗时 {elapsedTime(Math.max(progress.elapsedMs, elapsed))}</span>
          </div>
          <div className="mt-5 flex items-center justify-between gap-2">
            <p className="truncate text-[13px] text-(color:--muted)">
              {done ? '正在刷新本地课程和方案…' : <>当前课程号 <code>{progress.currentCourse ?? '—'}</code></>}
            </p>
            {!done && <button data-action="cancel-sync" className={secondary + ' shrink-0'}
              onClick={cancel} disabled={cancelling}>{cancelling ? '正在取消…' : '取消同步'}</button>}
          </div>
          {cancelError && <p role="alert" className="mt-2 text-red-700">{cancelError}</p>}
        </Dialog>
      )}
      {issue && (
        <Dialog title={issue.code === 'SYNC_CANCELLED' ? '同步已取消' : '同步提示'} onClose={() => setIssue(null)}>
          <p role="alert" className="text-(color:--body)">{issue.message}</p>
          <div className="mt-5 flex justify-end gap-2.5">
            <button className={secondary} onClick={() => setIssue(null)}>关闭</button>
            {issue.code === 'AUTH_EXPIRED' && (
              <button className={primary} onClick={() => { setIssue(null); onConnect() }}>连接教务账号</button>
            )}
          </div>
        </Dialog>
      )}
    </>
  )
}
