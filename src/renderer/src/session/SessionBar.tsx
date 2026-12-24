import { useEffect, useState, type ReactNode } from 'react'
import { BookOpenRegular } from '@fluentui/react-icons/headless/svg/book-open'
import { CalendarMonthRegular } from '@fluentui/react-icons/headless/svg/calendar-month'
import { ChevronDownRegular } from '@fluentui/react-icons/headless/svg/chevron-down'
import { HatGraduationRegular } from '@fluentui/react-icons/headless/svg/hat-graduation'
import { PersonRegular } from '@fluentui/react-icons/headless/svg/person'
import { productName } from '../../../shared/branding'
import type { BellPeriod, CourseSection, Semester, SessionStatus, TrainingPlan } from '../../../shared/types'
import { StudyWorkspace } from '../StudyWorkspace'
import type { ManagePlan, SaveSchedule } from '../plans'
import { AccountDialog } from './AccountDialog'
import { RepositoryLink } from './RepositoryLink'
import { Appearance } from '../Appearance'
import { SyncButton } from './SyncButton'
import { UpdateButton } from './UpdateButton'

interface WorkspaceProps {
  semester: Semester | null
  onSynced: () => Promise<void>
  disabled?: boolean
}

type View = 'study' | 'planner'

interface SessionBarProps extends Omit<WorkspaceProps, 'onSynced'> {
  view: View
  onView: (view: View) => void
  session: SessionStatus | null
  onConnect: () => void
  currentTerm: string | null
  onChoose: () => void
  children?: ReactNode
}

function LocalStatus({ semester, session, currentTerm, onChoose, disabled }: Pick<SessionBarProps,
  'semester' | 'session' | 'currentTerm' | 'onChoose' | 'disabled'>) {
  const choose = session?.authenticated
  if (!choose && !semester) return <span className="text-(color:--muted)">尚未同步本地课程</span>
  const title = semester?.zxjxjhm || semester?.zxjxjhh
  const synced = semester && (currentTerm || !choose) ? syncLabel(semester) : ''
  return <div className="min-w-0">
    {choose ? (
      <button className="flex max-w-full items-center gap-1" title={synced || '选择当前学期'}
        data-action="choose-term" onClick={onChoose} disabled={disabled}>
        <span className="truncate">{currentTerm ? title : '选择当前学期'}</span>
        <ChevronDownRegular fontSize={15} />
      </button>
    ) : <p className="truncate" title={synced}>本地课表 · {title}</p>}
    {synced && <time className="sr-only" dateTime={semester?.synced_at}>{synced}</time>}
  </div>
}

function syncLabel(semester: Semester) {
  const syncedAt = new Date(semester.synced_at)
  return '上次同步 ' + (Number.isNaN(syncedAt.valueOf()) ? '时间未知' : syncedAt.toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
  }))
}

export function SessionBar({ semester, disabled, view, onView, session, onConnect, currentTerm, onChoose, children }: SessionBarProps) {
  const label = !session ? '正在检测教务会话' : !session.authenticated ? '连接教务账号'
    : session.remembered === false ? '教务已连接，未能保存本地会话'
    : session.studentName ? '欢迎，' + session.studentName : '教务已连接'
  return (
    <header className="app-bar">
      <div className="app-name">
        <span className="brand-icon"><HatGraduationRegular fontSize={24} /></span>
        <h1>{productName}</h1>
      </div>
      <nav className="workspace-switch" aria-label="选课流程">
        <button data-action="study" disabled={disabled} aria-pressed={view === 'study'} onClick={() => onView('study')}>
          <BookOpenRegular fontSize={19} />培养方案
        </button>
        <button data-action="planner" disabled={disabled} aria-pressed={view === 'planner'} onClick={() => onView('planner')}>
          <CalendarMonthRegular fontSize={19} />排课工作台
        </button>
      </nav>
      <div className="catalog-status"><LocalStatus semester={semester} session={session}
        currentTerm={currentTerm} onChoose={onChoose} disabled={disabled} /></div>
      <div className="app-actions">
        <UpdateButton disabled={disabled} />
        <Appearance />
        <button className="account-button" data-action="connect" data-connected={!!session?.authenticated}
          disabled={disabled} onClick={onConnect} aria-label={label} title={label}>
          <PersonRegular fontSize={21} />
        </button>
        {children}
      </div>
    </header>
  )
}

export interface CourseAccess {
  authenticated: boolean
  currentTerm: string | null
  onSetup: () => void
}

export function WorkspaceViews({ semester, courses, bells, disabled, onSynced, managePlan, children }: WorkspaceProps & {
  children: (training: TrainingPlan | null, generation: number, access: CourseAccess) => ReactNode
  courses: CourseSection[], bells: BellPeriod[], managePlan: ManagePlan
}) {
  const [view, setView] = useState<View>(semester ? 'planner' : 'study')
  const [session, setSession] = useState<SessionStatus | null>(null)
  const [account, setAccount] = useState<'account' | 'training' | null>(null)
  const [choosing, setChoosing] = useState<View | 'training' | null>(null)
  const [currentTerm, setCurrentTerm] = useState<string | null>(null)
  const [snapshot, setSnapshot] = useState<{ plan: TrainingPlan, revision: number, local: boolean, dirty: boolean } | null>(null)
  const [generation, setGeneration] = useState(0)

  useEffect(() => {
    // 只在初始状态恢复账号，不覆盖手动注销，也不打断本地操作或代选学期。
    let active = true
    void window.api.getSessionStatus()
      .catch(() => ({ authenticated: false, reason: '未能检测教务会话，请稍后重试。' }))
      .then(result => {
        if (active) setSession(current => current ?? result)
      })
    return () => { active = false }
  }, [])

  const saveSchedule: SaveSchedule = async command => {
    if (!await managePlan(command)) return false
    // 新方案从全学期开始，避免沿用上一个方案的单周视图或诊断状态。
    setGeneration(value => value + 1)
    setView('planner')
    return true
  }

  function showPlan(plan: TrainingPlan, local = false, destination: View = 'study') {
    setSnapshot(previous => ({ plan, revision: (previous?.revision ?? 0) + 1, local, dirty: false }))
    setView(destination)
  }

  function changeSession(next: SessionStatus, logout = false) {
    if (!next.authenticated) {
      // 主动注销清空当前账户的方案。会话过期时把未保存的修改留在本次窗口内，仍可导出。
      if (snapshot?.dirty && !logout) setSnapshot({ ...snapshot, local: true })
      else if (logout || session?.authenticated || !snapshot?.local) setSnapshot(null)
      setCurrentTerm(null)
      setChoosing(null)
    } else if (!session?.authenticated || !next.semesters?.some(term => term.zxjxjhh === currentTerm)) {
      setCurrentTerm(null)
      setChoosing(account === 'training' ? 'training' : 'planner')
    }
    setSession(next)
  }

  function chooseTerm(term: string, plan?: TrainingPlan) {
    const destination = choosing === 'training' ? 'study' : choosing ?? 'planner'
    if (plan) showPlan(plan, false, destination)
    else setView(destination)
    setCurrentTerm(term)
    setChoosing(null)
  }

  const connect = () => setAccount('account')
  const confirmDiscard = () => !snapshot?.dirty || window.confirm('培养方案有未导出的修改。继续会丢失这些修改，仍要继续吗？')
  const authenticated = !!session?.authenticated
  const access = { authenticated, currentTerm, onSetup: authenticated ? () => setChoosing('planner') : connect }
  return (
    <>
      <SessionBar semester={semester} disabled={disabled} view={view} onView={setView}
        session={session} onConnect={connect} currentTerm={currentTerm} onChoose={() => setChoosing(view)}>
        <SyncButton disabled={disabled} onExpired={() => changeSession({ authenticated: false, expired: true })} onConnect={connect}
          syncTitle={semester && currentTerm ? syncLabel(semester) : undefined}
          currentTerm={currentTerm} cachedTerm={semester?.zxjxjhh} hasPlan={!!snapshot && choosing !== 'training'}
          options={choosing ? session?.semesters ?? [] : null} onDismiss={() => setChoosing(null)}
          onChoose={chooseTerm} onSynced={onSynced} />
      </SessionBar>
      {account && <AccountDialog session={session} onChange={changeSession}
        onPlan={showPlan} confirmDiscard={confirmDiscard} onClose={() => setAccount(null)} />}
      <div className={view === 'study' ? 'contents' : 'hidden'}>
        <StudyWorkspace key={snapshot?.revision + ':' + currentTerm} plan={snapshot?.plan ?? null}
          useCurrentTerm={!!currentTerm} semester={semester}
          courses={courses} bells={bells} onPlan={plan => showPlan(plan, true)}
          dirty={!!snapshot?.dirty} confirmDiscard={confirmDiscard}
          onEdit={plan => setSnapshot(previous => previous && { ...previous, plan, dirty: true })}
          onExported={plan => setSnapshot(previous => previous?.plan === plan ? { ...previous, dirty: false } : previous)}
          onSave={saveSchedule} onFetch={() => {
            if (authenticated || confirmDiscard()) setAccount('training')
          }} />
      </div>
      <div className={view === 'planner' ? 'contents' : 'hidden'}>{children(snapshot?.plan ?? null, generation, access)}</div>
      <RepositoryLink />
    </>
  )
}
