import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useDroppable } from '@dnd-kit/core'
import {
  ArrowRightLeft, CalendarDays, CheckCheck, ChevronRight, CircleCheck, ClockAlert, Copy,
  Inbox, MousePointer2, TriangleAlert, X
} from 'lucide-react'
import type { BellPeriod, ConflictReport, CourseKey, CourseSection, Plan } from '../../shared/types'
import { PlanDetails } from './PlanDetails'
import { PlanTools, type PlanControls } from './PlanTools'
import { TimetableGrid } from './TimetableGrid'
import { layoutTimetable } from './timetable'
import { sectionId, type ChangePlan, type PlanSummary } from './workspace'
import campus from './campus.svg?no-inline'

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
  const { hard, duplicate, crossCampus } = summary
  return (
    <button className="risks" data-action="diagnostics" onClick={onDiagnostics} aria-expanded={diagnosing}>
      {summary.reports.length ? (
        <>
          <span data-issue="HARD_TIME_CONFLICT" data-empty={!hard}><ClockAlert />时间冲突 <b>{hard}</b></span>
          <span data-issue="DUPLICATE_COURSE_CODE" data-empty={!duplicate}><Copy />同号警告 <b>{duplicate}</b></span>
          <span data-issue="CROSS_CAMPUS_WARNING" data-empty={!crossCampus}><ArrowRightLeft />跨校区连堂 <b>{crossCampus}</b></span>
        </>
      ) : summary.missing ? <span className="missing-plan"><TriangleAlert />停开或缺失 {summary.missing} 班</span>
        : <span className="clear-plan" data-health={summary.health}><CircleCheck />{summary.health}</span>}
      {diagnosing ? '返回检索' : '查看诊断'}<ChevronRight />
    </button>
  )
}

interface ShelfProps extends Pick<OverviewProps, 'summary' | 'pending' | 'changePlan' | 'highlight'> {
  preview: boolean
  inspect: (key: CourseKey) => void
}

function Shelf({ summary, preview, pending, inspect, changePlan, highlight }: ShelfProps) {
  const entries = summary.entries.filter(({ course }) => !course?.slots.length)
  const shelf = useRef<HTMLUListElement>(null)
  useLayoutEffect(() => {
    if (highlight) shelf.current?.querySelector('[data-highlighted=true]')?.scrollIntoView({ block: 'nearest' })
  }, [highlight])
  return (
    <section className="plan-shelf" data-preview={preview}>
      <h3><Inbox size={17} />无固定排课 / 其他已选</h3>
      {preview ? <span>松手加入无固定排课课程</span> : !entries.length
        ? <span>可从左侧拖入课程</span>
        : (
          <ul ref={shelf}>
            {entries.map(({ item, course }) => {
              const name = course?.kcm || item.kch
              const id = sectionId(item)
              const lit = highlight?.courses.some(c => sectionId(c) === id)
              return (
                <li key={id} data-plan-course={item.kch + '-' + item.kxh} data-highlighted={!!lit}>
                  <button data-action="inspect" onClick={() => inspect(item)}
                    title={course ? name + ' · 无固定排课时间' : '教务最新数据中已停开'}>
                    {!course && <b>已停开 · </b>}{name} · {item.kxh} 班
                  </button>
                  <button className="icon-button" data-action="remove" disabled={!!pending}
                    aria-label={`移出${name} ${item.kxh} 班`} onClick={() => changePlan(item, 'remove')}>
                    <X size={14} />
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
  diagnosing, onDiagnostics, plans, semester, onWeek, managePlan, onAudit
}: OverviewProps) {
  const { isOver, setNodeRef } = useDroppable({ id: planTarget, disabled: !plan || !!pending })
  const [detail, setDetail] = useState<string | null>(null)
  const entry = summary.entries.find(e => sectionId(e.item) === detail)
  const inspect = (key: CourseKey) => setDetail(sectionId(key))
  const { activeWeek } = summary
  const { blocks, lanesByDay, shelfPreview, offWeek } = useMemo(
    () => layoutTimetable(summary.selected, dragging, activeWeek), [summary.selected, dragging, activeWeek])
  const rivals = new Set(blocks.filter(b => b.ghost).flatMap(b =>
    b.conflicts.map(c => c.courses[1].kcm + ' ' + c.courses[1].kxh + ' 班')))
  return (
    <aside className="panel overview" aria-label="课表规划工作台" ref={setNodeRef} data-over={isOver}>
      {plan && <PlanTools plan={plan} plans={plans} semester={semester} bells={bells} summary={summary}
        onWeek={onWeek} managePlan={managePlan} disabled={!!pending || !!dragging} />}
      <div className="plan-hero">
        <img src={campus} alt="" />
        <div className="plan-heading">
          {!plan && <h2><CalendarDays size={20} />我的课表</h2>}
          <span>已选 <b>{summary.courseCount}</b> 门</span>
          <span title="同一门课的多个班次只计一次，已修读情况请查看培养方案核对">共 <b>{summary.uniqueCredits}</b> 学分</span>
          <span data-hours={summary.hours} title={activeWeek ? `第 ${activeWeek} 周实际上课节数`
            : '全学期按教学班、星期和节次去重汇总。切换单周查看实际节数。'}>
            {activeWeek ? '本周' : '周学时'} <b>{summary.hours}</b> 节
          </span>
          {plan && (summary.reports.length > 0 || summary.missing > 0) && <span className="plan-health" data-health={summary.health}
            title={summary.missing ? `有 ${summary.missing} 个停开或缺失的教学班，请核对底部收纳区` : undefined}>
            {summary.health}
          </span>}
          {plan && <span className="save-state" role="status">
            {pending ? '保存中…' : saveFailed ? <><TriangleAlert size={15} />未确认保存</>
              : <><CheckCheck size={16} aria-label="已保存到本地" /><span>已保存到本地</span></>}
          </span>}
          {plan && onAudit && <button className="text-button audit-button" data-action="audit-schedule"
            disabled={!!pending || !!dragging} onClick={onAudit}>核对培养方案<ChevronRight size={14} /></button>}
        </div>
        {dragging ? (
          <div className="drop-instruction" role="status">
            <MousePointer2 size={15} /><span>{offWeek
              ? `该课程在第 ${activeWeek} 周无课，松手仍可加入当前方案`
              : `${isOver ? '松手加入' : '拖入课表'}《${dragging.kcm}》`}</span>
            {rivals.size > 0 && <strong>与{[...rivals].join('、')}时间冲突，仍可加入</strong>}
            <kbd>Esc 取消</kbd>
          </div>
        ) : plan ? (
          <RiskSummary summary={summary} diagnosing={diagnosing} onDiagnostics={onDiagnostics} />
        ) : <p>同步后可将左侧课程拖入课表</p>}
      </div>
      <TimetableGrid activeWeek={activeWeek} blocks={blocks} lanesByDay={lanesByDay} bells={bells}
        inspect={inspect} highlight={highlight} />
      <Shelf summary={summary} inspect={inspect} changePlan={changePlan}
        highlight={highlight} pending={pending} preview={shelfPreview} />
      {entry && (
        <PlanDetails entry={entry} bells={bells} reports={summary.reports} pending={pending}
          onClose={() => setDetail(null)}
          onAlternatives={onAlternatives && (code => { setDetail(null); onAlternatives(code) })}
          onRemove={() => { setDetail(null); changePlan(entry.item, 'remove') }} />
      )}
    </aside>
  )
}
