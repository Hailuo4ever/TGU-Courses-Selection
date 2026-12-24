import { useRef, useState, type FormEvent } from 'react'
import { ArrowSyncRegular } from '@fluentui/react-icons/headless/svg/arrow-sync'
import { OpenRegular } from '@fluentui/react-icons/headless/svg/open'
import { SignOutRegular } from '@fluentui/react-icons/headless/svg/sign-out'
import { SpinnerIosRegular } from '@fluentui/react-icons/headless/svg/spinner-ios'
import type { SessionStatus, TrainingPlan } from '../../../shared/types'
import { Dialog, primary, secondary } from './Dialog'
import { RepositoryLink } from './RepositoryLink'
import { sessionIssue, trainingPlanSummary } from './sync'

interface AccountDialogProps {
  session: SessionStatus | null
  onChange: (session: SessionStatus, logout?: boolean) => void
  onClose: () => void
  onPlan?: (plan: TrainingPlan) => void
  confirmDiscard?: () => boolean
}

const activity = {
  openLoginWindow: '请在教务窗口登录，关闭窗口可取消。',
  loginWithCookie: '正在验证 Cookie…',
  getSessionStatus: '正在检测当前会话…',
  fetchTrainingPlan: '正在获取培养方案…',
  logout: '正在注销本地会话…'
}

const expiredNotice = '教务会话已过期，请重新登录。'

export function AccountDialog({ session, onChange, onClose, onPlan, confirmDiscard }: AccountDialogProps) {
  const [cookieMode, setCookieMode] = useState(false)
  const [busy, setBusy] = useState<keyof typeof activity | null>(null)
  const [notice, setNotice] = useState('')
  const [summary, setSummary] = useState('')
  const [cancelling, setCancelling] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  async function run(action: keyof typeof activity) {
    if (busy) return
    if ((action === 'fetchTrainingPlan' || action === 'logout') && confirmDiscard && !confirmDiscard()) return
    setBusy(action)
    setNotice('')
    setSummary('')
    try {
      if (action === 'fetchTrainingPlan') {
        const plan = await window.api.fetchTrainingPlan()
        setSummary(trainingPlanSummary(plan))
        onPlan?.(plan)
        return
      }
      // 凭据只从表单直接传给预加载桥，提交后立即清空，不进入 React 状态。
      const request = action === 'loginWithCookie'
        ? window.api.loginWithCookie(input.current!.value)
        : window.api[action]()
      if (input.current) input.current.value = ''
      const result = await request
      if (result.authenticated || action === 'logout') {
        onChange(result, action === 'logout')
        onClose()
        setCookieMode(false)
      } else if (result.cancelled) {
        setNotice('已关闭教务登录窗口。')
      } else {
        if (action === 'getSessionStatus' && (result.expired || !result.reason)) onChange(result)
        setNotice(result.reason ?? (result.expired ? expiredNotice : '未检测到有效会话，请登录教务系统。'))
      }
    } catch (error) {
      const issue = sessionIssue(error)
      if (issue.code === 'AUTH_EXPIRED') onChange({ authenticated: false, expired: true })
      if (issue.code === 'SESSION_CLEAR_FAILED') onChange({ authenticated: false, reason: issue.message }, true)
      setNotice(issue.message)
    } finally {
      setBusy(null)
      setCancelling(false)
    }
  }

  async function cancelTrainingPlan() {
    setCancelling(true)
    setNotice('')
    try {
      await window.api.cancelSync()
    } catch {
      setNotice('取消请求失败，请重试。')
      setCancelling(false)
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void run('loginWithCookie')
  }

  const connected = session?.authenticated
  const title = connected ? '教务账号' : cookieMode ? 'Cookie 登录' : '连接教务账号'
  const warning = session?.reason ?? (session?.remembered === false && connected
    ? '本次登录有效，但未能保存到本机。下次启动可能需要重新登录。'
    : session?.expired ? expiredNotice : '')
  const message = notice || (!busy && !cookieMode && warning)
  return (
    <Dialog title={title} onClose={busy ? undefined : onClose}>
      {cookieMode ? (
        <form onSubmit={submit} autoComplete="off">
          <label className="block font-medium">
            Cookie
            <input ref={input} type="password" spellCheck={false} required autoFocus disabled={!!busy}
              placeholder="粘贴完整 Cookie" autoComplete="off" aria-describedby="cookie-hint"
              className="dialog-field mt-1.5" />
          </label>
          <p id="cookie-hint" className="mt-2 text-[13px] text-(color:--body)">
            需包含 JSESSIONID。请勿向他人分享 Cookie。
          </p>
          <details className="mt-3 text-[13px] text-(color:--body)">
            <summary className="cursor-pointer font-medium text-(color:--brand)">如何获取 Cookie</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              <li>登录教务系统，打开开发者工具的「网络」面板并刷新页面。</li>
              <li>选中教务请求，复制请求标头中完整的 Cookie。</li>
            </ol>
          </details>
          <div className="dialog-actions">
            <button type="button" className={secondary} disabled={!!busy}
              onClick={() => { setCookieMode(false); setNotice('') }}>返回</button>
            <button type="submit" className={primary} disabled={!!busy} data-action="login-cookie">
              验证并登录
            </button>
          </div>
        </form>
      ) : (
        <>
          {!session ? (
            !busy && <p role="status" className="flex items-center gap-2 text-(color:--body)">
              <SpinnerIosRegular fontSize={15} className="animate-spin" />正在检测本机保存的教务会话…
            </p>
          ) : connected ? (
            <div>
              <div className="flex items-center justify-between gap-3">
                <span className="flex min-w-0 items-center gap-2 font-medium">
                  <span className="size-2 shrink-0 rounded-full bg-(--brand)" />
                  <span className="truncate" title={session.studentName}>{session.studentName || '教务已连接'}</span>
                </span>
                <button className={primary} disabled={!!busy} data-action="fetch-training-plan"
                  onClick={() => run('fetchTrainingPlan')}>抓取个人培养方案</button>
              </div>
              <p className="mt-3 text-[13px] leading-5 text-(color:--body)">
                注销或退出后会清除当前培养方案，请先保存修改。已同步课程和本地课表会保留。
              </p>
              {summary && <p role="status" data-testid="training-plan-summary"
                className="mt-3 rounded-md bg-(--soft) p-3 leading-6 whitespace-pre-line">{summary}</p>}
              {summary && onPlan && <button className={secondary + ' mt-3'} onClick={onClose}
                data-action="view-study">查看学期清单</button>}
            </div>
          ) : (
            <div className="flex gap-2.5">
              <button className={primary + ' grow'} disabled={!!busy} data-action="open-login"
                onClick={() => run('openLoginWindow')}><OpenRegular fontSize={16} />教务系统登录</button>
              <button className={secondary + ' grow'} disabled={!!busy} data-action="cookie"
                onClick={() => { setCookieMode(true); setNotice('') }}>Cookie 登录</button>
            </div>
          )}
          {session && session.remembered !== false && (
            <p className="mt-3 text-[13px] leading-5 text-(color:--body)">
              本机会加密保存教务 Cookie，重启或更新后自动恢复有效会话。注销可清除已保存的 Cookie。
            </p>
          )}
          <div className="account-links">
            <button className="text-button"
              data-action="check-session" disabled={!!busy || !session} onClick={() => run('getSessionStatus')}>
              <ArrowSyncRegular fontSize={14} />检测当前会话
            </button>
            <RepositoryLink />
            <button className="text-button"
              data-action="logout" disabled={!!busy} onClick={() => run('logout')}>
              <SignOutRegular fontSize={14} />注销本地会话
            </button>
          </div>
        </>
      )}
      {busy && <p role="status" className="mt-4 flex items-center gap-2 text-[13px] text-(color:--muted)">
        <SpinnerIosRegular fontSize={15} className="animate-spin" />{activity[busy]}
        {busy === 'fetchTrainingPlan' && <button className={secondary + ' ml-auto'}
          data-action="cancel-training-plan" disabled={cancelling} onClick={cancelTrainingPlan}>
          {cancelling ? '正在取消…' : '取消抓取'}
        </button>}
      </p>}
      {message && <p role="alert" className="dialog-alert">{message}</p>}
    </Dialog>
  )
}
