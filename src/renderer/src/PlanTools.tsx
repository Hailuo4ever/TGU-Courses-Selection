import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { AddRegular } from '@fluentui/react-icons/headless/svg/add'
import { ChevronDownRegular } from '@fluentui/react-icons/headless/svg/chevron-down'
import { ClipboardBulletListLtrRegular } from '@fluentui/react-icons/headless/svg/clipboard-bullet-list-ltr'
import { CopyAddRegular } from '@fluentui/react-icons/headless/svg/copy-add'
import { DeleteRegular } from '@fluentui/react-icons/headless/svg/delete'
import { DocumentArrowDownRegular } from '@fluentui/react-icons/headless/svg/document-arrow-down'
import { DocumentArrowUpRegular } from '@fluentui/react-icons/headless/svg/document-arrow-up'
import { EditRegular } from '@fluentui/react-icons/headless/svg/edit'
import { MoreHorizontalRegular } from '@fluentui/react-icons/headless/svg/more-horizontal'
import { PanelLeftContractRegular } from '@fluentui/react-icons/headless/svg/panel-left-contract'
import { PanelLeftExpandRegular } from '@fluentui/react-icons/headless/svg/panel-left-expand'
import { SaveImageRegular } from '@fluentui/react-icons/headless/svg/save-image'
import { TaskListLtrRegular } from '@fluentui/react-icons/headless/svg/task-list-ltr'
import type { ActiveWeek, BellPeriod, Plan, Semester } from '../../shared/types'
import type { StudyContext } from '../../shared/scheduleReview'
import { useTheme } from './Appearance'
import { WeekPicker } from './WeekPicker'
import { Checklist } from './Checklist'
import { nextPlanName, type ManagePlan, type PlanCommand } from './plans'
import { renderPoster } from './poster'
import { Dialog, primary, secondary } from './session/Dialog'
import type { PlanSummary } from './workspace'

export interface PlanControls {
  study: StudyContext | null
  collapsed: boolean
  toggleSearch: () => void
  plans: Plan[]
  semester: Semester | null
  onWeek: (week: ActiveWeek) => void
  managePlan: ManagePlan
}

interface ToolProps extends PlanControls {
  children: ReactNode
  onAudit?: () => void
  plan: Plan
  bells: BellPeriod[]
  summary: PlanSummary
  disabled: boolean
}

const titles = {
  create: '新建方案', rename: '重命名方案', delete: '删除方案', files: '导入与导出'
}

type Panel = keyof typeof titles | 'checklist'

function errorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : ''
  return message.match(/方案文件：([^\r\n]{1,100})$/)?.[1] ?? '操作未完成，请检查本地文件或重新读取方案。'
}

export function PlanTools({ children, onAudit, plans, plan, semester, bells, summary, disabled, managePlan, onWeek,
  study, collapsed, toggleSearch }: ToolProps) {
  const { theme } = useTheme()
  const menu = useId()
  const more = useRef<HTMLDivElement>(null)
  const toggleLabel = collapsed ? '展开课程检索' : '收起课程检索'
  const [panel, setPanel] = useState<Panel | null>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [issue, setIssue] = useState('')
  const [notice, setNotice] = useState('')
  const timer = useRef<number>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const week = summary.activeWeek
  const duplicate = plans.some(p => p.name === name.trim() && (panel !== 'rename' || p.id !== plan.id))

  function open(next: Panel | null) {
    more.current?.hidePopover()
    setPanel(next)
    setIssue('')
    setNotice('')
    if (next === 'create') setName(nextPlanName(plans))
    if (next === 'rename') setName(plan.name)
  }

  async function run(action: PlanCommand | 'png' | 'json') {
    if (disabled || busy) return
    more.current?.hidePopover()
    setBusy(true)
    setIssue('')
    setNotice('')
    try {
      let done: boolean
      if (action === 'png' && semester) {
        const png = await renderPoster(semester, plan, bells, summary, theme, study)
        done = await window.api.exportPlanPng(plan.id, png)
      } else if (action === 'json') {
        done = await window.api.exportPlanJson(plan.id)
      } else if (typeof action !== 'string') {
        done = await managePlan(action)
      } else return
      if (done) {
        open(null)
        const message = action === 'png' ? '已导出课表图片' : action === 'json' ? '已导出方案备份'
          : action.type === 'import' ? '已导入并切换到新方案' : action.type === 'clone' ? '已克隆并切换到新方案' : ''
        if (message) {
          setNotice(message)
          clearTimeout(timer.current)
          timer.current = window.setTimeout(() => setNotice(''), 2200)
        }
      }
    } catch (error) {
      setIssue(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="plan-tools">
        <button className="icon-button" data-action="toggle-search" disabled={disabled || busy}
          title={toggleLabel} aria-label={toggleLabel} aria-expanded={!collapsed}
          aria-controls="search-pane" onClick={toggleSearch}>
          {collapsed ? <PanelLeftExpandRegular fontSize={20} /> : <PanelLeftContractRegular fontSize={20} />}
        </button>
        <h2 title={plan.name}>
          <span>{plan.name}</span><ChevronDownRegular fontSize={15} />
          <select aria-label="切换方案" value={plan.id} disabled={disabled || busy}
            onChange={e => run({ type: 'switch', id: e.target.value })}>
            {plans.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </h2>
        {children}
        <WeekPicker week={week} onWeek={onWeek} disabled={disabled || busy} />
        <button data-action="checklist" aria-label="选课清单" title="选课清单" disabled={disabled || busy}
          onClick={() => open('checklist')}><ClipboardBulletListLtrRegular fontSize={17} /><span>选课清单</span></button>
        <button className="icon-button" data-action="manage-plans" aria-label="更多方案操作"
          title="更多方案操作与导入导出" popoverTarget={menu} disabled={disabled || busy}><MoreHorizontalRegular fontSize={20} /></button>
        <div id={menu} ref={more} popover="auto" className="plan-menu" aria-label="方案操作">
          {onAudit && <button data-action="audit-schedule" disabled={disabled || busy} onClick={() => {
            more.current?.hidePopover()
            onAudit()
          }}><TaskListLtrRegular />核对培养方案</button>}
          <button data-action="create-plan" onClick={() => open('create')}><AddRegular />新建方案</button>
          <button data-action="clone-plan" onClick={() => run({ type: 'clone' })}><CopyAddRegular />克隆当前方案</button>
          <button data-action="rename-plan" onClick={() => open('rename')}><EditRegular />重命名方案</button>
          <button data-action="files" onClick={() => open('files')}><DocumentArrowDownRegular />导入导出</button>
          <button data-action="delete-plan" disabled={plans.length <= 1} onClick={() => open('delete')}
            title={plans.length <= 1 ? '本学期至少保留一套方案' : undefined}><DeleteRegular />删除方案</button>
        </div>
      </div>
      {!panel && (notice || issue) && (
        <button className="plan-toast" role={issue ? 'alert' : 'status'} onClick={() => open(null)}>
          {issue || notice}
        </button>
      )}
      {panel === 'checklist' ? <Checklist name={plan.name} summary={summary} onClose={() => open(null)} />
        : panel && (
          <Dialog title={titles[panel]} onClose={busy ? undefined : () => open(null)}>
            {panel === 'files' ? (
              <div className="tool-list">
                <p>{plan.name} · {semester?.zxjxjhm}</p>
                <button data-action="export-png" disabled={busy || !semester} onClick={() => run('png')}>
                  <SaveImageRegular />导出课表 PNG<small>{week ? `第 ${week} 周` : '全学期总览'} · 2× 高清</small>
                </button>
                <button data-action="export-json" disabled={busy} onClick={() => run('json')}>
                  <DocumentArrowDownRegular />导出方案 JSON<small>备份整套方案</small>
                </button>
                <button data-action="import-json" disabled={busy} onClick={() => run({ type: 'import' })}>
                  <DocumentArrowUpRegular />导入方案 JSON<small>同学期 · 新建方案</small>
                </button>
                {busy && <p role="status">正在处理方案文件…</p>}
              </div>
            ) : (
              <form className="plan-form" onSubmit={e => {
                e.preventDefault()
                if (panel === 'delete') void run({ type: 'delete' })
                else if (name.trim() && !duplicate) void run({ type: panel, name })
              }}>
                {panel === 'delete' ? (
                  <p>删除「{plan.name}」及其中的 {summary.entries.length} 条记录？此操作无法撤销。</p>
                ) : (
                  <label>方案名称
                    <input aria-label="方案名称" autoFocus maxLength={64} required value={name}
                      onFocus={e => e.target.select()} onChange={e => setName(e.target.value)} />
                    {duplicate && <span role="alert">本学期已有同名方案，请换一个名称。</span>}
                  </label>
                )}
                <div className="mt-5 flex justify-end gap-2">
                  <button type="button" className={secondary} disabled={busy} onClick={() => open(null)}>取消</button>
                  <button data-action="confirm-plan" className={primary} data-danger={panel === 'delete'}
                    disabled={busy || (panel === 'delete' ? plans.length <= 1 : !name.trim() || duplicate)}>
                    {panel === 'delete' ? '确认删除' : '保存方案'}
                  </button>
                </div>
              </form>
            )}
            {issue && <p role="alert" className="mt-3 text-red-700">{issue}</p>}
          </Dialog>
        )}
    </>
  )
}
