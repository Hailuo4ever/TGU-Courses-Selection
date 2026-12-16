import { useEffect, useRef, useState } from 'react'
import {
  CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ClipboardList, CopyPlus,
  FileDown, FileUp, ImageDown, Pencil, Plus, Settings2, Trash2
} from 'lucide-react'
import type { ActiveWeek, BellPeriod, Plan, Semester } from '../../shared/types'
import { WEEK_COUNT } from '../../shared/weekBitmask'
import { Checklist } from './Checklist'
import { nextPlanName, type ManagePlan, type PlanCommand } from './plans'
import { renderPoster } from './poster'
import { Dialog, primary, secondary } from './session/Dialog'
import type { PlanSummary } from './workspace'

export interface PlanControls {
  plans: Plan[]
  semester: Semester | null
  onWeek: (week: ActiveWeek) => void
  managePlan: ManagePlan
}

interface ToolProps extends PlanControls {
  plan: Plan
  bells: BellPeriod[]
  summary: PlanSummary
  disabled: boolean
}

function WeekPicker({ week, onWeek }: { week: ActiveWeek, onWeek: PlanControls['onWeek'] }) {
  return (
    <div className="week-picker">
      <button data-action="prev-week" aria-label="上一周" title={week === 1 ? '返回全学期总览' : '上一周'}
        disabled={!week} onClick={() => onWeek(week && week > 1 ? week - 1 : null)}><ChevronLeft /></button>
      <select aria-label="教学周" value={week ?? ''}
        onChange={e => onWeek(Number(e.target.value) || null)}>
        <option value="">全学期总览</option>
        {Array.from({ length: WEEK_COUNT }, (_, i) => <option key={i} value={i + 1}>第 {i + 1} 周</option>)}
      </select>
      <button data-action="next-week" aria-label="下一周" title={week ? '下一周' : '第 1 周'}
        disabled={week === WEEK_COUNT} onClick={() => onWeek((week ?? 0) + 1)}><ChevronRight /></button>
    </div>
  )
}

const titles = {
  manage: '管理方案', create: '新建方案', rename: '重命名方案', delete: '删除方案', files: '导入与导出'
}

type Panel = keyof typeof titles | 'checklist'

function errorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : ''
  return message.match(/方案文件：([^\r\n]{1,100})$/)?.[1] ?? '操作未完成，请检查本地文件或重新读取方案。'
}

export function PlanTools({ plans, plan, semester, bells, summary, disabled, managePlan, onWeek }: ToolProps) {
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
    setPanel(next)
    setIssue('')
    setNotice('')
    if (next === 'create') setName(nextPlanName(plans))
    if (next === 'rename') setName(plan.name)
  }

  async function run(action: PlanCommand | 'png' | 'json') {
    if (disabled || busy) return
    setBusy(true)
    setIssue('')
    setNotice('')
    try {
      let done: boolean
      if (action === 'png' && semester) {
        const png = await renderPoster(semester, plan, bells, summary)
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
        <h2 title={plan.name}>
          <CalendarDays size={19} />
          <span>{plan.name}</span><ChevronDown size={15} />
          <select aria-label="切换方案" value={plan.id} disabled={disabled || busy}
            onChange={e => run({ type: 'switch', id: e.target.value })}>
            {plans.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </h2>
        <button data-action="manage-plans" aria-label="管理方案" title="新建、重命名或删除方案"
          disabled={disabled || busy} onClick={() => open('manage')}><Settings2 />管理</button>
        <button data-action="clone-plan" aria-label="克隆当前方案" title="克隆当前方案并切换到副本"
          disabled={disabled || busy} onClick={() => run({ type: 'clone' })}><CopyPlus />克隆</button>
        <WeekPicker week={week} onWeek={onWeek} />
        <button data-action="checklist" aria-label="抢课速查清单" disabled={disabled || busy}
          onClick={() => open('checklist')}><ClipboardList />抢课清单</button>
        <button data-action="files" aria-label="导入与导出" title="导出 PNG、导入或导出 JSON 备份"
          disabled={disabled || busy} onClick={() => open('files')}><FileDown />导入导出</button>
      </div>
      {!panel && (notice || issue) && (
        <button className="plan-toast" role={issue ? 'alert' : 'status'} onClick={() => open(null)}>
          {issue || notice}
        </button>
      )}
      {panel === 'checklist' ? <Checklist name={plan.name} summary={summary} onClose={() => open(null)} />
        : panel && (
          <Dialog title={titles[panel]} onClose={busy ? undefined : () => open(null)}>
            {panel === 'manage' ? (
              <div className="tool-list">
                <p>当前方案 <b>{plan.name}</b> · 本学期共 {plans.length} 套</p>
                <button data-action="create-plan" onClick={() => open('create')}><Plus />新建方案</button>
                <button data-action="rename-plan" onClick={() => open('rename')}><Pencil />重命名方案</button>
                <button data-action="delete-plan" disabled={plans.length <= 1} onClick={() => open('delete')}>
                  <Trash2 />删除方案{plans.length <= 1 && <small>本学期至少保留一套方案</small>}
                </button>
              </div>
            ) : panel === 'files' ? (
              <div className="tool-list">
                <p>{plan.name} · {semester?.zxjxjhm}</p>
                <button data-action="export-png" disabled={busy || !semester} onClick={() => run('png')}>
                  <ImageDown />导出课表 PNG<small>{week ? `第 ${week} 周` : '全学期总览'} · 2× 高清</small>
                </button>
                <button data-action="export-json" disabled={busy} onClick={() => run('json')}>
                  <FileDown />导出方案 JSON<small>备份整套方案</small>
                </button>
                <button data-action="import-json" disabled={busy} onClick={() => run({ type: 'import' })}>
                  <FileUp />导入方案 JSON<small>同学期 · 新建方案</small>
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
                  <p>确认删除「{plan.name}」及其中的 {summary.entries.length} 条记录？删除后无法恢复，其他方案不受影响。</p>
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
