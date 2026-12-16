import { useState } from 'react'
import { Clock3, Github, GraduationCap, UserRound } from 'lucide-react'
import { author, productName, repositoryUrl } from '../../../shared/branding'
import type { Semester, SessionStatus } from '../../../shared/types'
import { AccountDialog } from './AccountDialog'
import { secondary } from './Dialog'
import { SyncButton } from './SyncButton'

interface SessionBarProps {
  semester: Semester | null
  onSynced: () => Promise<void>
  disabled?: boolean
}

function LocalStatus({ semester }: { semester: Semester | null }) {
  if (!semester) {
    return (
      <div className="min-w-0">
        <p className="font-semibold">尚未同步本地课程</p>
        <p className="mt-1 truncate text-xs text-(color:--muted)">首次使用请连接教务账号，再同步最新学期课程。</p>
      </div>
    )
  }
  const syncedAt = new Date(semester.synced_at)
  const timeLabel = Number.isNaN(syncedAt.valueOf()) ? '时间未知' : syncedAt.toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
  })
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-2.5">
        <span className="truncate font-semibold" title={semester.zxjxjhm}>{semester.zxjxjhm}</span>
        <code className="rounded bg-(--mint) px-1.5 py-0.5 text-xs text-(color:--brand-deep)">{semester.zxjxjhh}</code>
        <span className="text-[13px] text-(color:--body)">{semester.total_courses.toLocaleString('zh-CN')} 个教学班</span>
      </div>
      <p className="mt-1 flex items-center gap-1.5 text-xs text-(color:--muted)">
        <Clock3 size={13} />上次同步 <time dateTime={semester.synced_at}>{timeLabel}</time>
      </p>
    </div>
  )
}

export function SessionBar({ semester, disabled, onSynced }: SessionBarProps) {
  // 本地缓存与教务会话相互独立，首次启动不探测登录状态。
  const [session, setSession] = useState<SessionStatus | null>(null)
  const [accountOpen, setAccountOpen] = useState(false)
  const label = !session?.authenticated ? '连接教务账号'
    : session.studentName ? '欢迎，' + session.studentName : '教务已连接'
  return (
    <header className="flex shrink-0 items-center border-b border-(--edge) bg-white px-[var(--gutter)] whitespace-nowrap">
      <div className="flex shrink-0 items-center gap-2.5">
        <span className="brand-icon">
          <GraduationCap size={26} />
        </span>
        <div>
          <h1 className="text-[18px] leading-6 font-bold tracking-tight">{productName}</h1>
          <div className="byline">
            <span>Developed by <strong>{author}</strong></span>
            {repositoryUrl && (
              <a href={repositoryUrl} target="_blank" rel="noopener noreferrer" title={repositoryUrl}>
                <Github size={13} />GitHub
              </a>
            )}
          </div>
        </div>
      </div>
      <span className="mx-6 h-9 w-px shrink-0 bg-(--edge) max-[1100px]:mx-4" />
      <LocalStatus semester={semester} />
      <div className="ml-auto flex shrink-0 items-center gap-2.5 pl-4">
        <button className={secondary} data-action="connect" data-connected={!!session?.authenticated}
          disabled={disabled} onClick={() => setAccountOpen(true)} title={label}>
          {session?.authenticated ? <span className="size-2 rounded-full bg-emerald-500" /> : <UserRound size={16} />}
          <span className="max-w-32 truncate">{label}</span>
        </button>
        <SyncButton disabled={disabled} onExpired={() => setSession(null)} onConnect={() => setAccountOpen(true)}
          onSynced={async () => {
            setSession(previous => previous?.authenticated ? previous : { authenticated: true })
            await onSynced()
          }} />
      </div>
      {accountOpen && <AccountDialog session={session} onChange={setSession} onClose={() => setAccountOpen(false)} />}
    </header>
  )
}
