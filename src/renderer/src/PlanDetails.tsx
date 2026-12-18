import { useEffect, useState } from 'react'
import {
  ArrowLeft, ArrowRightLeft, ClockAlert, Copy, ListChecks, Minus, Search, ShieldCheck
} from 'lucide-react'
import type { ActiveWeek, BellPeriod, ConflictReport, CrossCampusWarning } from '../../shared/types'
import type { StudyContext } from '../../shared/scheduleReview'
import { courseTone, courseToneLabels } from './theme'
import { Dialog, primary, secondary } from './session/Dialog'
import {
  campuses, formatReportWeeks, locationOf, slotWeeks, sectionId, slotClock, slotTime, weekdays, when,
  type PlanSummary
} from './workspace'

const groups = [
  { type: 'HARD_TIME_CONFLICT', label: '硬时间冲突', Icon: ClockAlert },
  { type: 'DUPLICATE_COURSE_CODE', label: '同课程号重复选课', Icon: Copy },
  { type: 'CROSS_CAMPUS_WARNING', label: '跨校区连堂', Icon: ArrowRightLeft }
] as const

const breaks = { HIGH: '紧邻课间跨区', LUNCH: '午间跨区', EVENING: '傍晚跨区' }

function breakDuration(report: CrossCampusWarning, bells: BellPeriod[]) {
  const before = bells.find(b => b.period === report.startPeriod)
  const after = bells.find(b => b.period === report.endPeriod)
  if (!before || !after) return ''
  function minutes(clock: string) {
    const [hour, minute] = clock.split(':').map(Number)
    return hour * 60 + minute
  }
  const gap = minutes(after.start_time) - minutes(before.end_time)
  if (!Number.isFinite(gap) || gap < 0) return ''
  return report.risk === 'HIGH' ? ` · 课间仅 ${gap} 分钟` : ` · 间隔 ${gap} 分钟`
}

function reportNote(report: ConflictReport, bells: BellPeriod[] = []) {
  if (report.type === 'DUPLICATE_COURSE_CODE') return `同一课程号 ${report.courses[0].kch}`
  const { weeks, skxq, startPeriod, endPeriod } = report
  const weekLabel = formatReportWeeks(weeks)
  if (report.type === 'HARD_TIME_CONFLICT') return `${weekLabel} · ${when(skxq, startPeriod, endPeriod)}`
  const route = report.campuses.map(code => campuses[code] || code).join(' → ')
  const time = `${weekdays[skxq - 1]} 第${startPeriod}节 → 第${endPeriod}节`
  return `${breaks[report.risk]} · ${route}\n${weekLabel} · ${time}${breakDuration(report, bells)}`
}

export function reportDescription(report: ConflictReport) {
  const label = groups.find(group => group.type === report.type)!.label
  const names = report.courses.map(c => `${c.kcm}（${c.kch}-${c.kxh}）`)
  return `${label} · ${names.join(report.type === 'CROSS_CAMPUS_WARNING' ? ' → ' : ' 与 ')}\n${reportNote(report)}`
}

function ReportBody({ report, bells }: { report: ConflictReport, bells: BellPeriod[] }) {
  return (
    <>
      {report.courses.map(course => (
        <span key={sectionId(course)}>
          {course.kcm}<code>{course.kch}-{course.kxh}</code>
        </span>
      ))}
      <strong>{reportNote(report, bells)}</strong>
    </>
  )
}

interface DiagnosticsProps {
  activeWeek?: ActiveWeek
  missing?: number
  reports: ConflictReport[]
  bells?: BellPeriod[]
  onHighlight: (report: ConflictReport | null) => void
  onClose: () => void
}

export function Diagnostics({ reports, bells = [], activeWeek, missing = 0, onHighlight, onClose }: DiagnosticsProps) {
  const [pinned, setPinned] = useState<ConflictReport | null>(null)
  const [preview, setPreview] = useState<ConflictReport | null>(null)
  const active = preview ?? pinned

  useEffect(() => {
    // 方案变更会重新生成报告，不能继续高亮已移除的课程。
    onHighlight(active && reports.includes(active) ? active : null)
  }, [active, reports, onHighlight])

  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) {
        onHighlight(null)
        onClose()
      }
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [onClose, onHighlight])

  return (
    <section className="panel diagnostics" aria-label="冲突与预警">
      <div className="diagnosis-bar">
        <h2><ListChecks size={19} />冲突与预警</h2>
        <button className="text-button" data-action="close-diagnostics" title="返回课程检索 (Esc)"
          onClick={() => { onHighlight(null); onClose() }} autoFocus>
          <ArrowLeft size={15} />返回检索
        </button>
      </div>
      {missing > 0 && <p>有 {missing} 个班次停开或缺失，请核对课表底部收纳区。</p>}
      {reports.length ? (
        <>
          <p>{activeWeek ? `第 ${activeWeek} 周 · 同号警告按全方案计算。` : '悬停查看对应课程，点击可固定高亮。'}</p>
          <div className="diagnosis-list">
            {groups.map(({ type, label, Icon }) => {
              const entries = reports.filter(r => r.type === type)
              return entries.length > 0 && (
                <section key={type} data-issue={type}>
                  <h3><Icon size={16} />{label} · {entries.length}</h3>
                  {entries.map((report, i) => (
                    <button key={i} className="report-card" data-report={type}
                      aria-pressed={report === pinned}
                      onMouseEnter={() => setPreview(report)} onMouseLeave={() => setPreview(null)}
                      onFocus={() => setPreview(report)} onBlur={() => setPreview(null)}
                      onClick={() => setPinned(report === pinned ? null : report)}>
                      <ReportBody report={report} bells={bells} />
                    </button>
                  ))}
                </section>
              )
            })}
          </div>
        </>
      ) : (
        <div className="diagnosis-clear"><ShieldCheck size={30} />{activeWeek ? `第 ${activeWeek} 周` : '当前方案'}无冲突或预警</div>
      )}
    </section>
  )
}

interface PlanDetailsProps {
  study?: StudyContext | null
  entry: PlanSummary['entries'][number]
  bells: BellPeriod[]
  reports: ConflictReport[]
  pending: string | null
  onClose: () => void
  onAlternatives?: (kch: string) => void
  onRemove: () => void
}

export function PlanDetails({
  study, entry: { item, course }, bells, reports, pending, onClose, onAlternatives, onRemove
}: PlanDetailsProps) {
  const id = sectionId(item)
  const related = reports.filter(report => report.courses.some(c => sectionId(c) === id))
  return (
    <Dialog title={course?.kcm ?? '已停开教学班'} onClose={onClose}>
      <div className="plan-detail-body">
        <dl>
          <div><dt>课程号</dt><dd><code>{item.kch}</code></dd></div>
          <div><dt>课序号</dt><dd><code>{item.kxh}</code></dd></div>
          {course && <>
            <div><dt>授课教师</dt><dd>{course.teachers_norm || '待定'}</dd></div>
            <div><dt>课程性质</dt><dd>{courseToneLabels[courseTone(course, study)]} · {course.xf} 学分</dd></div>
          </>}
        </dl>
        {course ? (
          <>
            <h3>排课明细</h3>
            {course.slots.length ? (
              <ol>
                {course.slots.map((slot, i) => (
                  <li key={i}>
                    <b>{slotWeeks(slot)}</b>
                    <div>
                      {slotTime(slot)} {slotClock(slot, bells)}
                      <p>{locationOf(slot)} · {slot.jsm || course.teachers_norm || '教师待定'}</p>
                    </div>
                  </li>
                ))}
              </ol>
            ) : <p>无固定排课时间</p>}
            <details>
              <summary>更多教务信息</summary>
              <dl>
                <div><dt>学期</dt><dd>{item.zxjxjhh}</dd></div>
                <div><dt>开课院系</dt><dd>{course.kkxsm || course.kkxsh || '未指定'}</dd></div>
                <div><dt>课程类别</dt><dd>{course.kclbmc || course.kclbdm || '未指定'}</dd></div>
                <div><dt>考核方式</dt><dd>{course.kslxmc || course.kslxdm || '待定'}</dd></div>
                <div><dt>已选人数</dt><dd>{course.xss ?? '未知'}</dd></div>
                <div><dt>上课班级</dt><dd>{course.bjh || '未指定'}</dd></div>
              </dl>
            </details>
            {related.length > 0 && <h3>相关冲突与预警</h3>}
            {groups.map(({ type, label, Icon }) => related.filter(r => r.type === type).map((report, i) => (
              <div className="report-card" data-issue={type} key={type + i}>
                <strong><Icon size={15} />{label}</strong>
                <ReportBody report={report} bells={bells} />
              </div>
            )))}
          </>
        ) : <p>该班次在最新教务数据中已停开，不计入门数、学分和冲突统计。</p>}
      </div>
      <div className="plan-detail-actions">
        <button className={secondary} data-action="remove" disabled={!!pending} onClick={onRemove}>
          <Minus size={15} />移出当前方案
        </button>
        {onAlternatives && <button className={primary} data-action="alternatives" onClick={() => onAlternatives(item.kch)}>
          <Search size={15} />查看同课程号其他班次
        </button>}
      </div>
    </Dialog>
  )
}
