import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeftRegular } from '@fluentui/react-icons/headless/svg/arrow-left'
import { ArrowSwapRegular } from '@fluentui/react-icons/headless/svg/arrow-swap'
import { CalendarMonthRegular } from '@fluentui/react-icons/headless/svg/calendar-month'
import { ChevronRightRegular } from '@fluentui/react-icons/headless/svg/chevron-right'
import { ClockWarningRegular } from '@fluentui/react-icons/headless/svg/clock-warning'
import { CopyRegular } from '@fluentui/react-icons/headless/svg/copy'
import { DismissRegular } from '@fluentui/react-icons/headless/svg/dismiss'
import { LocationRegular } from '@fluentui/react-icons/headless/svg/location'
import { PersonRegular } from '@fluentui/react-icons/headless/svg/person'
import { ShieldCheckmarkRegular } from '@fluentui/react-icons/headless/svg/shield-checkmark'
import type { ActiveWeek, BellPeriod, ConflictReport, CourseSection, CrossCampusWarning } from '../../shared/types'
import { endPeriod } from '../../shared/conflictEngine'
import { hasWeek } from '../../shared/weekBitmask'
import type { StudyContext } from '../../shared/scheduleReview'
import { courseTone, courseToneLabels } from './theme'
import { primary, secondary } from './session/Dialog'
import {
  campuses, formatReportWeeks, locationOf, slotWeeks, sectionId, slotClock, slotTime, weekdays, when,
  type PlanSummary
} from './workspace'

const groups = [
  { type: 'HARD_TIME_CONFLICT', label: '硬时间冲突', Icon: ClockWarningRegular },
  { type: 'DUPLICATE_COURSE_CODE', label: '同课程号重复选课', Icon: CopyRegular },
  { type: 'CROSS_CAMPUS_WARNING', label: '跨校区连堂', Icon: ArrowSwapRegular }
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
  catalog?: ReadonlyMap<string, CourseSection>
  reports: ConflictReport[]
  bells?: BellPeriod[]
  onHighlight: (report: ConflictReport | null) => void
  onAlternatives?: (kch: string) => void
  onClose: () => void
}

function ReportCourses({ report, catalog, onAlternatives }: Pick<DiagnosticsProps, 'catalog' | 'onAlternatives'> & {
  report: ConflictReport
}) {
  return report.courses.map((ref, index) => {
    const id = sectionId(ref)
    const course = catalog?.get(id)
    // 同一教学班可能分周换教室，只列出涉及时段的地点。
    const slots = !course || report.type === 'DUPLICATE_COURSE_CODE' ? [] : course.slots.filter(slot =>
      slot.skxq === report.skxq && slot.skjc <= report.endPeriod && endPeriod(slot) >= report.startPeriod &&
      report.weeks.some(week => hasWeek(slot.skzc, week)) &&
      (report.type !== 'CROSS_CAMPUS_WARNING' || slot.xqh === report.campuses[index]))
    const rooms = new Set(slots.map(slot => slot.jasm || slot.jxlm).filter(Boolean))
    return (
      <div className="report-course" key={id}>
        <h3>{ref.kcm}</h3>
        <p>{course?.teachers_norm || '教师待定'} · {ref.kxh} 班{rooms.size > 0 && ' · ' + [...rooms].join(' / ')}</p>
        <code>{ref.kch}</code>
        {onAlternatives && <button className="text-button" onClick={() => onAlternatives(ref.kch)}
          aria-label={`查看${ref.kcm}的其他班次`}>查看其他班次<ChevronRightRegular fontSize={15} /></button>}
      </div>
    )
  })
}

export function Diagnostics({
  reports, bells = [], activeWeek, missing = 0, onHighlight, onClose, catalog, onAlternatives
}: DiagnosticsProps) {
  const [pinned, setPinned] = useState<ConflictReport | null>(reports.length === 1 ? reports[0] : null)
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
        <button className="icon-button" data-action="close-diagnostics" title="返回课程检索 (Esc)" aria-label="返回检索"
          onClick={() => { onHighlight(null); onClose() }} autoFocus>
          <ArrowLeftRegular fontSize={21} />
        </button>
        <h2>冲突与预警</h2>
      </div>
      {missing > 0 && <p>{missing} 个班次停开或缺失，见课表底部。</p>}
      {reports.length ? (
        <>
          {activeWeek && <p>第 {activeWeek} 周 · 同号警告按全方案计算</p>}
          <div className="diagnosis-list">
            {groups.map(({ type, label, Icon }) => {
              const entries = reports.filter(r => r.type === type)
              return entries.length > 0 && (
                <section key={type} data-issue={type}>
                  {entries.map((report, i) => (
                    <article key={i} onMouseEnter={() => setPreview(report)} onMouseLeave={() => setPreview(null)}>
                      <button className="report-card" data-report={type} title="点击固定或取消高亮"
                        aria-pressed={report === pinned}
                        onFocus={() => setPreview(report)} onBlur={() => setPreview(null)}
                        onClick={() => setPinned(report === pinned ? null : report)}>
                        <strong><Icon fontSize={16} />{type === 'HARD_TIME_CONFLICT' ? '时间冲突' : label}
                          {entries.length > 1 && <small>{i + 1} / {entries.length}</small>}
                        </strong>
                        {reports.length > 1 || !catalog ? <ReportBody report={report} bells={bells} /> :
                          report.type === 'HARD_TIME_CONFLICT' ? (
                            <>
                              <span className="report-note">{when(report.skxq, report.startPeriod, report.endPeriod)}</span>
                              <span>{formatReportWeeks(report.weeks)}</span>
                            </>
                          ) : <span className="report-note">{reportNote(report, bells)}</span>}
                      </button>
                      {catalog && (reports.length === 1 || report === pinned) &&
                        <ReportCourses report={report} catalog={catalog} onAlternatives={onAlternatives} />}
                    </article>
                  ))}
                </section>
              )
            })}
          </div>
        </>
      ) : (
        <div className="diagnosis-clear"><ShieldCheckmarkRegular fontSize={30} />{activeWeek ? `第 ${activeWeek} 周` : '当前方案'}无冲突或预警</div>
      )}
    </section>
  )
}

interface PlanDetailsProps {
  anchor?: HTMLElement | null
  study?: StudyContext | null
  entry: PlanSummary['entries'][number]
  bells: BellPeriod[]
  reports: ConflictReport[]
  pending: string | null
  onClose: () => void
  onAlternatives?: (kch: string) => void
  onRemove: () => void
}

// 弹层在课块右侧打开，右边空间不足时翻到左侧。展开教务信息后重新计算高度和指针位置。
function useDetailDialog(anchor?: HTMLElement | null) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    if (!anchor) return () => dialog.close()
    const place = () => {
      const box = anchor.getBoundingClientRect()
      const { width, height } = dialog.getBoundingClientRect()
      const gap = 14
      const flip = box.right + gap + width > window.innerWidth - gap
      const x = flip ? box.left - gap - width : box.right + gap
      const top = Math.max(gap, Math.min(box.top, window.innerHeight - gap - height))
      if (x < gap || !box.width || !box.height) {
        delete dialog.dataset.side
        return
      }
      dialog.dataset.side = flip ? 'left' : 'right'
      dialog.style.setProperty('--detail-x', x + 'px')
      dialog.style.setProperty('--detail-y', top + 'px')
      const tip = box.top - top + Math.min(53, box.height / 2)
      dialog.style.setProperty('--detail-tip', Math.min(height - 20, Math.max(20, tip)) + 'px')
    }
    anchor.dataset.detailOpen = 'true'
    place()
    const observer = new ResizeObserver(place)
    observer.observe(dialog)
    observer.observe(anchor)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
      delete anchor.dataset.detailOpen
      dialog.close()
    }
  }, [anchor])
  return ref
}

export function PlanDetails({
  study, entry: { item, course }, bells, reports, pending, onClose, onAlternatives, onRemove, anchor
}: PlanDetailsProps) {
  const ref = useDetailDialog(anchor)
  const title = course?.kcm ?? '已停开教学班'
  const id = sectionId(item)
  const related = reports.filter(report => report.courses.some(c => sectionId(c) === id))
  return (
    <dialog ref={ref} className="plan-detail" aria-label={title} closedby="any"
      onCancel={event => { event.preventDefault(); onClose() }}>
      <div className="plan-detail-heading">
        <h2>{title}</h2>
        {course && <span>{courseToneLabels[courseTone(course, study)]}</span>}
        <button className="icon-button" aria-label="关闭" onClick={onClose}><DismissRegular fontSize={18} /></button>
      </div>
      <dl className="plan-detail-id">
        <div><dt className="sr-only">课程号</dt><dd><code>{item.kch}</code></dd></div>
        <div><dt className="sr-only">课序号</dt><dd><code>{item.kxh}</code> 班</dd></div>
        {course && <div><dt className="sr-only">学分</dt><dd>{course.xf} 学分</dd></div>}
      </dl>
      <div className="plan-detail-body">
        {course ? (
          <>
            <div className="detail-fact"><PersonRegular fontSize={17} /><span>{course.teachers_norm || '教师待定'}</span></div>
            {course.slots.length ? (
              <ol>
                {course.slots.map((slot, i) => (
                  <li key={i}>
                    <div className="detail-fact">
                      <CalendarMonthRegular fontSize={17} />
                      <span>{slotWeeks(slot)} · {slotTime(slot)} <small>{slotClock(slot, bells)}</small></span>
                    </div>
                    <div className="detail-fact">
                      <LocationRegular fontSize={17} />
                      <span>{locationOf(slot)}{slot.jsm && slot.jsm !== course.teachers_norm && ' · ' + slot.jsm}</span>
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
                <strong><Icon fontSize={15} />{label}</strong>
                <ReportBody report={report} bells={bells} />
              </div>
            )))}
          </>
        ) : <p>该班次已停开，不计入门数、学分和冲突统计。</p>}
      </div>
      <div className="plan-detail-actions">
        <button className={secondary} data-action="remove" disabled={!!pending} onClick={onRemove}>
          移出<span className="sr-only">当前</span>方案
        </button>
        {onAlternatives && <button className={primary} data-action="alternatives" onClick={() => onAlternatives(item.kch)}>
          查看<span className="sr-only">同课程号</span>其他班次
        </button>}
      </div>
    </dialog>
  )
}
