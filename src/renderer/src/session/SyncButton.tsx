import { useEffect, useRef, useState } from 'react'
import { ArrowSyncRegular } from '@fluentui/react-icons/headless/svg/arrow-sync'
import { SpinnerIosRegular } from '@fluentui/react-icons/headless/svg/spinner-ios'
import type { SemesterOption, SyncProgress, TrainingPlan } from '../../../shared/types'
import { Dialog, primary, secondary } from './Dialog'
import { observeSync, phaseLabel, progressPercent, sessionIssue } from './sync'

interface SyncButtonProps {
  disabled?: boolean
  currentTerm: string | null
  cachedTerm?: string
  syncTitle?: string
  options: SemesterOption[] | null
  hasPlan: boolean
  onChoose: (term: string, plan?: TrainingPlan) => void
  onDismiss: () => void
  onSynced: () => Promise<void>
  onExpired: () => void
  onConnect: () => void
}

export function SemesterPicker({ options, cachedTerm, currentTerm, hasPlan, onDismiss, onConfirm }: {
  options: SemesterOption[]
  cachedTerm?: string
  currentTerm: string | null
  hasPlan: boolean
  onDismiss: () => void
  onConfirm: (term: string) => void
}) {
  const [term, setTerm] = useState(currentTerm ?? '')
  const cached = term === cachedTerm
  return (
    <Dialog title="选择当前学期" onClose={onDismiss}>
      {options.length ? <form onSubmit={event => {
        event.preventDefault()
        if (term) onConfirm(term)
      }}>
        <select name="currentTerm" aria-label="当前学期" required autoFocus className="dialog-field"
          value={term} onChange={event => setTerm(event.target.value)}>
          <option value="" disabled>请选择学期</option>
          {options.map(option => <option key={option.zxjxjhh} value={option.zxjxjhh}>
            {option.zxjxjhm || option.zxjxjhh}{option.zxjxjhh === cachedTerm ? '（已同步）' : ''}
          </option>)}
        </select>
        {!hasPlan && <p className="mt-3 text-[13px] text-(color:--body)">确认后将读取个人培养方案。</p>}
        {term && !cached && cachedTerm && <p className="dialog-alert" role="status">
          同步将替换本地课程库，已保存的课表会保留。
        </p>}
        <div className="dialog-actions">
          <button type="button" className={secondary} onClick={onDismiss}>取消</button>
          <button type="submit" className={primary} data-action="confirm-term" disabled={!term}>
            {term && !cached ? '确认并同步' : '确认'}
          </button>
        </div>
      </form> : <p role="alert" className="dialog-alert">暂无可选学期，请重新检测当前会话。</p>}
    </Dialog>
  )
}

function elapsedTime(ms: number) {
  const seconds = Math.floor(ms / 1000)
  return Math.floor(seconds / 60) + ' 分 ' + (seconds % 60) + ' 秒'
}

export function SyncButton({
  disabled, currentTerm, cachedTerm, syncTitle, hasPlan, options, onChoose, onDismiss, onSynced, onExpired, onConnect
}: SyncButtonProps) {
  const [readingPlan, setReadingPlan] = useState(false)
  const [progress, setProgress] = useState<SyncProgress | null>(null)
  const [issue, setIssue] = useState<ReturnType<typeof sessionIssue> | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [cancelError, setCancelError] = useState('')
  const [elapsed, setElapsed] = useState(0)
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => () => stop.current?.(), [])

  async function sync(term: string, mode: 'choose' | 'refresh') {
    if (stop.current || readingPlan) return
    setCancelling(false)
    setCancelError('')
    setElapsed(0)
    let saved = false
    try {
      let plan: TrainingPlan | undefined
      if (!hasPlan) {
        setReadingPlan(true)
        plan = await window.api.fetchTrainingPlan()
        setReadingPlan(false)
      }
      if (mode === 'refresh' || term !== cachedTerm) {
        setProgress({ phase: 'index', completed: 0, total: 0, elapsedMs: 0 })
        const start = Date.now()
        const unsubscribe = observeSync(window.api, setProgress)
        const timer = window.setInterval(() => setElapsed(Date.now() - start), 1000)
        stop.current = () => {
          unsubscribe()
          window.clearInterval(timer)
        }
        await window.api.startSync(term)
        saved = true
        await onSynced()
      }
      // 只有培养方案与所选学期的目录都就绪后，才切换工作台。
      if (mode === 'choose') onChoose(term, plan)
    } catch (error) {
      const failure = saved
        ? { code: 'READ', message: '课程已保存，读取本地数据失败。请重新打开应用。' }
        : sessionIssue(error)
      if (failure.code === 'AUTH_EXPIRED') onExpired()
      setIssue(failure)
    } finally {
      stop.current?.()
      stop.current = null
      setReadingPlan(false)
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
      {currentTerm && <button className={primary} data-action="sync" title={syncTitle} onClick={() => sync(currentTerm, 'refresh')}
        disabled={disabled || !!progress || readingPlan}>
        <ArrowSyncRegular fontSize={17} />同步课程
      </button>}
      {options && !readingPlan && !progress && !issue && <SemesterPicker options={options}
        cachedTerm={cachedTerm} currentTerm={currentTerm} hasPlan={hasPlan} onDismiss={onDismiss}
        onConfirm={term => sync(term, 'choose')} />}
      {readingPlan && <Dialog title="读取个人培养方案">
        <div className="flex items-center gap-2">
          <SpinnerIosRegular className="animate-spin" fontSize={16} /><span role="status">正在获取方案内课程…</span>
          <button className={secondary + ' ml-auto'} onClick={cancel} disabled={cancelling}>
            {cancelling ? '正在取消…' : '取消'}
          </button>
        </div>
        {cancelError && <p role="alert" className="dialog-alert">{cancelError}</p>}
      </Dialog>}
      {progress && (
        <Dialog title="同步学期课程">
          <div className="mb-2 flex items-center justify-between font-medium">
            <span role="status">{phaseLabel[progress.phase]}</span>
            <span className="text-(color:--brand) tabular-nums">{percent}%</span>
          </div>
          <progress aria-label="同步进度" value={percent ?? 0} max={100} className="dialog-progress" />
          <div className="mt-3 flex justify-between text-[13px] text-(color:--body) tabular-nums">
            <span>{progress.total > 0 && <>排课明细 {progress.completed} / {progress.total}</>}</span>
            <span>耗时 {elapsedTime(Math.max(progress.elapsedMs, elapsed))}</span>
          </div>
          <div className="dialog-actions">
            {done && <p role="status" className="mr-auto text-[13px] text-(color:--muted)">正在刷新课表…</p>}
            {!done && progress.currentCourse && <p className="mr-auto truncate text-[13px] text-(color:--muted)">
              课程号 <code>{progress.currentCourse}</code>
            </p>}
            {!done && <button data-action="cancel-sync" className={secondary + ' shrink-0'}
              onClick={cancel} disabled={cancelling}>{cancelling ? '正在取消…' : '取消同步'}</button>}
          </div>
          {cancelError && <p role="alert" className="dialog-alert">{cancelError}</p>}
        </Dialog>
      )}
      {issue && (
        <Dialog title={issue.code === 'SYNC_CANCELLED' ? '同步已取消' : '同步提示'} onClose={() => setIssue(null)}>
          <p role="alert" className="text-(color:--body)">{issue.message}</p>
          <div className="dialog-actions">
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
