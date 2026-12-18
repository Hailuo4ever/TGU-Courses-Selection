import { useRef, useState, type FormEvent } from 'react'
import { ExternalLink, Github, LoaderCircle, LogOut, RefreshCw } from 'lucide-react'
import type { SessionStatus, TrainingPlan } from '../../../shared/types'
import { repositoryUrl } from '../../../shared/branding'
import { Dialog, primary, secondary } from './Dialog'
import { sessionIssue, trainingPlanSummary } from './sync'

interface AccountDialogProps {
  session: SessionStatus | null
  onChange: (session: SessionStatus) => void
  onClose: () => void
  onPlan?: (plan: TrainingPlan) => void
}

const activity = {
  openLoginWindow: '请在独立窗口中登录，关闭该窗口可取消登录。',
  loginWithCookie: '正在验证 Cookie…',
  getSessionStatus: '正在检测当前会话…',
  fetchTrainingPlan: '正在抓取个人培养方案…',
  logout: '正在注销本地会话…'
}

export function AccountDialog({ session, onChange, onClose, onPlan }: AccountDialogProps) {
  const [cookieMode, setCookieMode] = useState(false)
  const [busy, setBusy] = useState<keyof typeof activity | null>(null)
  const [notice, setNotice] = useState('')
  const [summary, setSummary] = useState('')
  const [cancelling, setCancelling] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  async function run(action: keyof typeof activity) {
    if (busy) return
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
        onChange(result)
        onClose()
        setCookieMode(false)
      } else if (result.cancelled) {
        setNotice('已关闭教务登录窗口。')
      } else {
        if (action === 'getSessionStatus' && !result.reason) onChange(result)
        setNotice(result.reason ?? '未检测到有效会话，请登录教务系统。')
      }
    } catch (error) {
      const issue = sessionIssue(error)
      if (issue.code === 'AUTH_EXPIRED') onChange({ authenticated: false })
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
  const title = connected ? '教务账号' : cookieMode ? '粘贴 Cookie 登录' : '连接教务账号'
  return (
    <Dialog title={title} onClose={busy ? undefined : onClose}>
      {cookieMode ? (
        <form onSubmit={submit} autoComplete="off">
          <ol className="mb-4 list-decimal space-y-1.5 pl-5 text-[13px] leading-6 text-(color:--body)">
            <li>在已登录教务系统的浏览器中，打开开发者工具的「网络（Network）」面板，刷新页面。</li>
            <li>选择任一教务请求，从请求标头中复制完整的 Cookie，需包含 JSESSIONID。请勿分享给他人。</li>
          </ol>
          <label className="block text-[13px] font-medium">
            Cookie
            <input ref={input} type="password" spellCheck={false} required autoFocus disabled={!!busy}
              placeholder="粘贴完整 Cookie" autoComplete="off"
              className="mt-1.5 block h-10 w-full rounded-lg border border-(--control-edge) px-3 font-normal" />
          </label>
          <div className="mt-5 flex justify-end gap-2.5">
            <button type="button" className={secondary} disabled={!!busy}
              onClick={() => { setCookieMode(false); setNotice('') }}>返回</button>
            <button type="submit" className={primary} disabled={!!busy} data-action="login-cookie">
              验证并登录
            </button>
          </div>
        </form>
      ) : (
        <>
          <p className="mb-5 text-[13px] leading-6 text-(color:--body)">
            {connected ? '注销仅清除本机的教务会话，已同步课程和本地方案会保留。'
              : '在教务独立窗口中完成登录。若此前已在本机登录，可直接检测当前会话。'}
          </p>
          {connected ? (
            <div className="mb-4">
              <button className={primary} disabled={!!busy} data-action="fetch-training-plan"
                onClick={() => run('fetchTrainingPlan')}>抓取个人培养方案</button>
              <p className="mt-2 text-xs text-(color:--muted)">培养方案仅在本次使用期间保留，注销或退出后清除。</p>
              {summary && <p role="status" data-testid="training-plan-summary"
                className="mt-3 rounded-lg bg-(--mint) p-3 text-[13px] leading-6 whitespace-pre-line">{summary}</p>}
              {summary && onPlan && <button className={secondary + ' mt-3'} onClick={onClose}
                data-action="view-study">查看学期清单</button>}
            </div>
          ) : (
            <div className="mb-4 flex gap-2.5">
              <button className={primary + ' grow'} disabled={!!busy} data-action="open-login"
                onClick={() => run('openLoginWindow')}><ExternalLink size={15} />打开教务登录窗口</button>
              <button className={secondary + ' grow'} disabled={!!busy} data-action="cookie"
                onClick={() => { setCookieMode(true); setNotice('') }}>粘贴 Cookie 登录</button>
            </div>
          )}
          <div className="flex items-center justify-between border-t border-(--edge) pt-4 text-[13px]">
            <button className="flex items-center gap-1.5 text-(color:--brand) disabled:opacity-55"
              data-action="check-session" disabled={!!busy} onClick={() => run('getSessionStatus')}>
              <RefreshCw size={14} />检测当前会话
            </button>
            {repositoryUrl && <a href={repositoryUrl} target="_blank" rel="noopener noreferrer"
              className="flex items-center gap-1 text-(color:--muted) hover:text-(color:--brand)">
              <Github size={14} />GitHub
            </a>}
            <button className="flex items-center gap-1.5 text-(color:--muted) hover:text-red-700 disabled:opacity-55"
              data-action="logout" disabled={!!busy} onClick={() => run('logout')}>
              <LogOut size={14} />注销本地会话
            </button>
          </div>
        </>
      )}
      {busy && <p role="status" className="mt-4 flex items-center gap-2 text-[13px] text-(color:--muted)">
        <LoaderCircle size={15} className="animate-spin" />{activity[busy]}
        {busy === 'fetchTrainingPlan' && <button className={secondary + ' ml-auto'}
          data-action="cancel-training-plan" disabled={cancelling} onClick={cancelTrainingPlan}>
          {cancelling ? '正在取消…' : '取消抓取'}
        </button>}
      </p>}
      {notice && <p role="alert" className="mt-4 text-[13px] text-amber-800">{notice}</p>}
    </Dialog>
  )
}
