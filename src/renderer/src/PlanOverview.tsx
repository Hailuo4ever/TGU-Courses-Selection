import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useDroppable } from '@dnd-kit/core'
import { CalendarMonthRegular } from '@fluentui/react-icons/headless/svg/calendar-month'
import { ClockWarningRegular } from '@fluentui/react-icons/headless/svg/clock-warning'
import { CursorRegular } from '@fluentui/react-icons/headless/svg/cursor'
import { DismissRegular } from '@fluentui/react-icons/headless/svg/dismiss'
import { MailInboxRegular } from '@fluentui/react-icons/headless/svg/mail-inbox'
import { WarningRegular } from '@fluentui/react-icons/headless/svg/warning'
import type { BellPeriod, ConflictReport, CourseKey, CourseSection, Plan } from '../../shared/types'
import { PlanDetails } from './PlanDetails'
import { PlanTools, type PlanControls } from './PlanTools'
import { TimetableGrid } from './TimetableGrid'
import { layoutTimetable } from './timetable'
import { sectionId, type ChangePlan, type PlanSummary } from './workspace'

export const planTarget = 'timetable'

interface OverviewProps extends PlanControls {
  plan: Plan | null
  summary: PlanSummary
  bells: BellPeriod[]
  pending: string | null
  saveFailed: boolean
  changePlan: ChangePlan
  dragging: CourseSection | null
  diagnosing: boolean
  onDiagnostics: () => void
  highlight: ConflictReport | null
  onAlternatives?: (kch: string) => void
  onAudit?: () => void
}

function RiskSummary({ summary, diagnosing, onDiagnostics }: Pick<OverviewProps,
  'summary' | 'diagnosing' | 'onDiagnostics'>) {
  const { hard, duplicate, crossCampus, missing } = summary
  if (!diagnosing && !summary.reports.length && !missing) return null
  const warnings = duplicate + crossCampus + missing
  const description = [hard && `时间冲突 ${hard}`, duplicate && `同号 ${duplicate}`,
    crossCampus && `跨校区 ${crossCampus}`, missing && `停开或缺失 ${missing}`].filter(Boolean).join('，')
  const label = diagnosing ? '返回检索' : description + '，查看诊断'
  return (
    <button className="risks" data-action="diagnostics" onClick={onDiagnostics} aria-expanded={diagnosing}
      aria-label={label} title={label}>
      {hard > 0 && <span data-issue="HARD_TIME_CONFLICT"><ClockWarningRegular />冲突 {hard}</span>}
      {warnings > 0 && <span><WarningRegular />预警 {warnings}</span>}
      {!hard && !warnings && '返回检索'}
    </button>
  )
}

function PlanStats({ summary }: { summary: PlanSummary }) {
  const id = useId()
  const { hours, activeWeek, courseCount, uniqueCredits } = summary
  const time = activeWeek ? `第 ${activeWeek} 周 ${hours} 节` : `周学时 ${hours} 节`
  return <>
    <button className="plan-stats" popoverTarget={id} data-hours={hours} title={time}
      aria-label={`${courseCount} 门课，${uniqueCredits} 学分，${time}`}>
      <span>{courseCount} 门课 · </span>{uniqueCredits} 学分
    </button>
    <div popover="auto" className="stats-popover" id={id}>
      <strong>{courseCount} 门课 · {uniqueCredits} 学分</strong>
      <p>{time}</p>
    </div>
  </>
}


interface ShelfProps extends Pick<OverviewProps, 'summary' | 'pending' | 'changePlan' | 'highlight'> {
  preview: boolean
  inspect: (key: CourseKey, anchor: HTMLElement) => void
}

function Shelf({ summary, preview, pending, inspect, changePlan, highlight }: ShelfProps) {
  const entries = summary.entries.filter(({ course }) => !course?.slots.length)
  const shelf = useRef<HTMLUListElement>(null)
  useLayoutEffect(() => {
    if (highlight) shelf.current?.querySelector('[data-highlighted=true]')?.scrollIntoView({ block: 'nearest' })
  }, [highlight])
  if (!preview && !entries.length) return null
  return (
    <section className="plan-shelf" data-preview={preview}>
      <h3><MailInboxRegular fontSize={16} />{summary.missing ? '其他已选' : '无固定排课'}</h3>
      {preview ? <span>松手加入无固定排课课程</span> : (
          <ul ref={shelf}>
            {entries.map(({ item, course }) => {
              const name = course?.kcm || item.kch
              const id = sectionId(item)
              const lit = highlight?.courses.some(c => sectionId(c) === id)
              return (
                <li key={id} data-plan-course={item.kch + '-' + item.kxh} data-highlighted={!!lit}>
                  <button data-action="inspect" onClick={event => inspect(item, event.currentTarget)}
                    title={course ? name + ' · 无固定排课时间' : '教务最新数据中已停开'}>
                    {!course && <b>已停开 · </b>}{name} · {item.kxh} 班
                  </button>
                  <button className="icon-button" data-action="remove" disabled={!!pending}
                    aria-label={`移出${name} ${item.kxh} 班`} onClick={() => changePlan(item, 'remove')}>
                    <DismissRegular fontSize={14} />
                  </button>
                </li>
              )
            })}
          </ul>
        )}
    </section>
  )
}

export function PlanOverview({
  plan, summary, pending, saveFailed, changePlan, bells, dragging, highlight, onAlternatives,
  diagnosing, onDiagnostics, plans, semester, onWeek, managePlan, onAudit, study, collapsed, toggleSearch
}: OverviewProps) {
  const { isOver, setNodeRef } = useDroppable({ id: planTarget, disabled: !plan || !!pending })
  const [detail, setDetail] = useState<{ id: string, anchor: HTMLElement } | null>(null)
  const entry = summary.entries.find(e => sectionId(e.item) === detail?.id)
  const inspect = (key: CourseKey, anchor: HTMLElement) => setDetail({ id: sectionId(key), anchor })
  const { activeWeek } = summary
  const { blocks, lanesByDay, shelfPreview, offWeek } = useMemo(
    () => layoutTimetable(summary.selected, dragging, activeWeek), [summary.selected, dragging, activeWeek])
  const rivals = new Set(blocks.filter(b => b.ghost).flatMap(b =>
    b.conflicts.map(c => c.courses[1].kcm + ' ' + c.courses[1].kxh + ' 班')))
  return (
    <aside className="panel overview" aria-label="课表规划工作台" ref={setNodeRef} data-over={isOver}>
      {plan ? <PlanTools plan={plan} plans={plans} semester={semester} bells={bells} summary={summary}
        study={study} collapsed={collapsed} toggleSearch={toggleSearch}
        onWeek={onWeek} managePlan={managePlan} disabled={!!pending || !!dragging} onAudit={onAudit}>
        <div className="plan-heading" data-health={summary.health}>
          <PlanStats summary={summary} />
          <RiskSummary summary={summary} diagnosing={diagnosing} onDiagnostics={onDiagnostics} />
        </div>
      </PlanTools> : <div className="plan-heading empty-plan"><h2><CalendarMonthRegular fontSize={19} />我的课表</h2></div>}
      {pending && <span className="sr-only" role="status">保存中…</span>}
      {saveFailed && !pending && <span className="save-state" role="alert">未确认保存</span>}
      {dragging && <div className="drop-instruction" role="status">
        <CursorRegular fontSize={17} /><span>{offWeek
          ? `该课程在第 ${activeWeek} 周无课，松手仍可加入当前方案`
          : `${isOver ? '松手加入' : '拖入课表'}《${dragging.kcm}》`}</span>
        {rivals.size > 0 && <strong>与{[...rivals].join('、')}时间冲突，仍可加入</strong>}
        <kbd>Esc 取消</kbd>
      </div>}
      <TimetableGrid study={study} activeWeek={activeWeek} blocks={blocks} lanesByDay={lanesByDay} bells={bells}
        inspect={inspect} highlight={highlight} />
      <Shelf summary={summary} inspect={inspect} changePlan={changePlan}
        highlight={highlight} pending={pending} preview={shelfPreview} />
      {entry && (
        <PlanDetails anchor={detail?.anchor} study={study} entry={entry} bells={bells} reports={summary.reports} pending={pending}
          onClose={() => setDetail(null)}
          onAlternatives={onAlternatives && (code => { setDetail(null); onAlternatives(code) })}
          onRemove={() => { setDetail(null); changePlan(entry.item, 'remove') }} />
      )}
    </aside>
  )
}
