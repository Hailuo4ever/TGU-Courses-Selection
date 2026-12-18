import { useEffect, useRef, useState } from 'react'
import { CircleArrowUp, CircleCheck, Download, ExternalLink, LoaderCircle, RefreshCw, TriangleAlert } from 'lucide-react'
import type { ComponentName, UpdateState } from '../../../shared/updates'
import { Dialog, primary, secondary } from './Dialog'

const names: Record<ComponentName, string> = { main: '核心功能', preload: '进程通信', renderer: '用户界面' }
type Action = 'checkForUpdates' | 'downloadUpdate' | 'installUpdate' | 'cancelUpdate' | 'openUpdatePage'

function size(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  const megabytes = bytes >= 1024 ** 2
  const value = bytes / (megabytes ? 1024 ** 2 : 1024)
  return Math.round(value * 10) / 10 + (megabytes ? ' MB' : ' KB')
}

function title(state: UpdateState) {
  switch (state.status) {
    case 'checking': return '正在检查更新…'
    case 'current': return '已是最新版本'
    case 'error': return '更新未完成'
    case 'incompatible': return 'v' + state.version + ' 需要新的运行环境'
    case 'available': return '发现新版本 v' + state.info.version
    case 'downloading': return '正在下载 v' + state.info.version
    case 'ready': return 'v' + state.info.version + ' 已就绪'
    case 'installing': return '正在重启并更新…'
  }
}

interface UpdateDialogProps {
  state: UpdateState
  version: string
  cancelling: boolean
  onAction: (action: Action) => void
  onClose: () => void
}

export function UpdateDialog({ state, version, cancelling, onAction, onClose }: UpdateDialogProps) {
  const { status } = state
  const downloading = status === 'downloading'
  const locked = downloading || status === 'installing'
  const busy = locked || status === 'checking'
  const Icon = busy ? LoaderCircle : status === 'error' ? TriangleAlert
    : status === 'current' || status === 'ready' ? CircleCheck : CircleArrowUp
  return <Dialog title="检查更新" onClose={locked ? undefined : onClose}>
    <div data-update-state={status} className="space-y-4 text-[13px] text-(color:--body)">
      <div role="status" className="flex items-center gap-3 rounded-lg bg-(--soft) p-3.5">
        <Icon size={22} className={busy ? 'animate-spin text-(color:--brand)'
          : status === 'error' ? 'text-(color:--warning)' : 'text-(color:--brand)'} />
        <div>
          <p className="text-sm font-semibold text-(color:--ink)">{title(state)}</p>
          {version && <p className="mt-0.5 text-xs text-(color:--muted)">当前版本 v{version}</p>}
        </div>
      </div>
      {status === 'error' && <p role="alert">{state.message}</p>}
      {status === 'incompatible' && <p>请下载新版 Windows 免安装包，退出应用后解压到新文件夹。已保存的课表会保留。</p>}
      {status === 'available' && <>
        {state.info.notes && <p className="max-h-32 overflow-y-auto leading-6 whitespace-pre-wrap wrap-anywhere">{state.info.notes}</p>}
        <dl className="grid grid-cols-[1fr_auto] gap-y-1.5">
          <div className="contents font-semibold">
            <dt>本次下载</dt><dd className="text-right text-(color:--brand)">{size(state.info.total)}</dd>
          </div>
          {state.info.components.map(component => <div key={component.name} className="contents">
            <dt>{names[component.name]}</dt><dd className="text-right">{size(component.size)}</dd>
          </div>)}
        </dl>
      </>}
      {downloading && <div>
        <progress aria-label="更新下载进度" value={state.received} max={state.info.total || 1}
          className="block h-2 w-full appearance-none overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-(--mint) [&::-webkit-progress-value]:bg-(--brand)" />
        <div className="mt-2 flex justify-between tabular-nums">
          <span>{size(state.received)} / {size(state.info.total)}</span>
          <span>{Math.floor(100 * state.received / (state.info.total || 1))}%</span>
        </div>
      </div>}
      {status === 'ready' && <p>重启应用后更新生效。请先保存正在编辑的课表，或稍后再点“检查更新”继续。</p>}
    </div>
    {!busy && <div className="mt-5 flex justify-end gap-2.5">
      <button className={secondary} onClick={onClose}>
        {status === 'ready' ? '稍后重启' : status === 'available' ? '稍后再说' : '关闭'}
      </button>
      {status === 'available' && <button className={primary} data-action="download-update" onClick={() => onAction('downloadUpdate')}>
        <Download size={15} />下载更新
      </button>}
      {status === 'ready' && <button className={primary} data-action="install-update" onClick={() => onAction('installUpdate')}>
        <RefreshCw size={15} />重启并更新
      </button>}
      {status === 'error' && <button className={primary} data-action="retry-update" onClick={() => onAction('checkForUpdates')}>
        <RefreshCw size={15} />重试
      </button>}
      {status === 'incompatible' && <button className={primary} data-action="open-release" onClick={() => onAction('openUpdatePage')}>
        <ExternalLink size={15} />前往 GitHub 下载
      </button>}
    </div>}
    {downloading && <div className="mt-5 flex justify-end">
      <button className={secondary} data-action="cancel-update" disabled={cancelling} onClick={() => onAction('cancelUpdate')}>
        {cancelling ? '正在取消…' : '取消下载'}
      </button>
    </div>}
  </Dialog>
}

export function UpdateButton({ disabled }: { disabled?: boolean }) {
  const [state, setState] = useState<UpdateState | null>(null)
  const [version, setVersion] = useState('')
  const [cancelling, setCancelling] = useState(false)
  const request = useRef(0)
  const open = !!state
  useEffect(() => {
    if (!open) return
    // 运行时读取版本号，单独更新主进程时无需为版本号重新下载界面。
    void window.api.getAppVersion().then(setVersion).catch(() => {})
    return window.api.onUpdateProgress(next => {
      setState(current => current?.status === 'downloading' ? next : current)
    })
  }, [open])

  async function run(action: Action) {
    // 关闭对话框或取消下载后，较早发出的请求可能稍后才完成。
    const id = ++request.current
    setCancelling(action === 'cancelUpdate')
    if (action === 'checkForUpdates') setState({ status: 'checking' })
    if (action === 'downloadUpdate' && state?.status === 'available') {
      setState({ status: 'downloading', info: state.info, received: 0 })
    }
    if (action === 'installUpdate' && state?.status === 'ready') setState({ status: 'installing', info: state.info })
    try {
      const next = await window.api[action]()
      if (id === request.current && next) setState(next)
    } catch {
      if (id === request.current) setState({ status: 'error', message: '无法完成操作，请稍后重试。' })
    } finally {
      if (id === request.current) setCancelling(false)
    }
  }

  return <>
    <button className="icon-button" data-action="check-update" disabled={disabled} aria-label="检查更新"
      title="检查更新" onClick={() => run('checkForUpdates')}>
      <CircleArrowUp size={18} />
    </button>
    {state && <UpdateDialog state={state} version={version} cancelling={cancelling} onAction={run}
      onClose={() => { request.current++; setState(null) }} />}
  </>
}
