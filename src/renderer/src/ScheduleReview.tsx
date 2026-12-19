import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CalendarMonthRegular } from '@fluentui/react-icons/headless/svg/calendar-month'
import { CheckmarkCircleRegular } from '@fluentui/react-icons/headless/svg/checkmark-circle'
import { ChevronDownRegular } from '@fluentui/react-icons/headless/svg/chevron-down'
import { ChevronRightRegular } from '@fluentui/react-icons/headless/svg/chevron-right'
import { SaveRegular } from '@fluentui/react-icons/headless/svg/save'
import { TextBulletListLtrRegular } from '@fluentui/react-icons/headless/svg/text-bullet-list-ltr'
import { WarningRegular } from '@fluentui/react-icons/headless/svg/warning'
import { scheduleDraft, type ScheduleDraft } from '../../shared/scheduleDraft'
import { reviewSchedule, type StudyContext } from '../../shared/scheduleReview'
import { scheduled, type Pins } from '../../shared/sectionOptions'
import type { groupRequirements } from '../../shared/studyPlan'
import type { ActiveWeek, BellPeriod, CourseKey, CourseSection } from '../../shared/types'
import { reportDescription } from './PlanDetails'
import { WeekPicker } from './WeekPicker'
import { TimetableGrid } from './TimetableGrid'
import type { SaveSchedule } from './plans'
import { Dialog, primary, secondary } from './session/Dialog'
import { layoutTimetable } from './timetable'
import { conflictDetails, locationOf, slotWeeks, sectionId, slotTime } from './workspace'

interface DraftActions {
  pins: Pins
  adjust: (code: string) => void
  onSave: SaveSchedule
}

type ReviewProps = {
  study: StudyContext
  bells: BellPeriod[]
  onClose: () => void
} & (
  | { draft: DraftActions, saved?: never }
  | { draft?: never, saved: { name: string, sections: CourseSection[], missing: CourseKey[] } }
)

type Audit = ReturnType<typeof reviewSchedule>

/** 父子课组分别核对，概览只计课组数量，避免重复累加学分差额。 */
export function GroupCredits({ groups }: { groups: ReturnType<typeof groupRequirements> | Audit['groups'] }) {
  const gaps = groups.map(group => 'gap' in group ? group.gap : group.remaining)
  const missing = gaps.filter(gap => gap !== null && gap > 0).length
  const unknown = gaps.filter(gap => gap === null).length
  const summary = [
    missing && missing + ' 组未达标',
    unknown && unknown + ' 组待确认'
  ].filter(Boolean).join(' · ')
  if (!groups.length) return <p>教务未列出课组最低学分。</p>
  return <details className="credit-groups">
    <summary>
      <span>课组明细</span>
      <b data-risk={!!summary}>{summary || '全部达标'}</b>
      <ChevronDownRegular fontSize={15} />
    </summary>
    {groups.map(group => {
      const projected = 'gap' in group
      const gap = projected ? group.gap : group.remaining
      return <div className="credit-progress" key={group.id}>
        <strong>{group.name}</strong>
        <p>已通过 {group.passedCredits ?? '未知'}{projected && ' · 预计新增 ' + group.planned} · 最低 {group.minimumCredits}</p>
        {!projected && group.passedCredits != null && <progress aria-label={group.name + '通过学分'}
          max={group.minimumCredits} value={group.passedCredits} />}
        <small data-risk={gap !== 0}>{gap == null ? '差额待确认' : gap ? '还差 ' + gap + ' 学分' : '学分已达标'}</small>
      </div>
    })}
  </details>
}

function AuditPanel({ study, audit, sections, skipped, unavailable, adjust }: {
  study: StudyContext, audit: Audit, skipped: ScheduleDraft['skipped'], unavailable: CourseKey[]
  sections: CourseSection[]
  adjust?: DraftActions['adjust']
}) {
  const { outline, catalog } = study
  const { required, missing, uncertain, hard, cross, duplicates, untimed, groups, notes, gap } = audit
  const issues = [
    ...hard.map(reportDescription),
    ...unavailable.map(s => s.kch + ' · ' + s.kxh + ' 班已停开或本地缺失，未计入学分。'),
    ...duplicates.map(group => '重复选课 · ' + group.map(s => s.kcm + ' ' + s.kxh + ' 班').join('、') + '。学分只计一次。'),
    ...untimed.map(s => s.kcm + ' ' + s.kxh + ' 班时间待定，无法排除冲突。'),
    ...notes.map(n => n.name + ' · ' + n.reason)
  ]
  const urgent = cross.filter(report => report.risk === 'HIGH').length
  function reason(code: string) {
    const sections = catalog.groups.get(code)
    if (!sections?.length) return catalog.unmatched.has(code) ? '课程号未匹配' : '未查到开课'
    if (!sections.some(scheduled)) return '时间待定'
    return '未选入方案'
  }
  return <aside className="panel review-audit" aria-label="全学期核对">
    <header>
      <h3>全学期核对</h3>
      <span data-risk={hard.length ? 'conflict' : untimed.length || unavailable.length ? 'unknown' : 'clear'}>
        {hard.length ? '时间冲突 ' + hard.length + ' 组' : untimed.length || unavailable.length ? '时间待核实'
          : <><CheckmarkCircleRegular fontSize={15} />无时间冲突</>}
      </span>
    </header>
    <div className="review-stats">
      {!!required.length && <div title="本学期待修必修课中已排入课表的门数">已排必修<strong>{required.length - missing.length} / {required.length} <small>门</small></strong></div>}
      <div title="同一课程只计一次">课表合计<strong>{audit.credits} <small>学分</small></strong></div>
    </div>
    {gap !== null && gap > 0 && <p className="review-shortfall">距学期最低要求还差 {gap} 学分</p>}
    {missing.length > 0 && <section className="review-gaps">
      <h4><WarningRegular fontSize={16} />{missing.length} 门必修未排入</h4>
      {missing.map(row => {
        const conflict = skipped.some(item => item.code === row.kch && item.reason === 'conflict')
        const example = conflict && catalog.groups.get(row.kch)?.find(scheduled)
        const message = conflict ? '无法与已排课程错开' : reason(row.kch)
        return <div data-required-missing={row.kch} key={row.kch}>
          <b>{row.kcm} · {row.xf} 学分</b>
          {adjust ? <button onClick={() => adjust(row.kch)} title="回到选班查看课程">
            {message} <ChevronRightRegular fontSize={13} /></button> : <span>{message}</span>}
          {example && <small>{example.kxh} 班{conflictDetails(example, sections)[0]}</small>}
        </div>
      })}
    </section>}
    {issues.length > 0 && <section className="review-issues">
      <h4><WarningRegular fontSize={16} />待核对 {issues.length} 项</h4>
      {issues.map((issue, i) => <p key={i}>{issue}</p>)}
    </section>}
    {cross.length > 0 && <details className="review-unknown">
      <summary>跨校区连堂 {cross.length} 组 · 紧邻课间 {urgent} 组</summary>
      {cross.map((report, i) => <p key={i}>{reportDescription(report)}</p>)}
    </details>}
    {!!uncertain.length && <details className="review-unknown">
      <summary>性质或修读状态待确认 · {uncertain.length} 门</summary>
      {uncertain.map(row => <p key={row.kch}>{row.kcm} · {row.kind === '必修' ? '修读状态未知' : '性质待确认'}</p>)}
    </details>}
    <section className="review-credits">
      <h4>学期学分</h4>
      <div>本学期已通过 <b>{audit.earned} 学分</b></div>
      <div>本次预计新增 <b>{audit.additional} 学分</b></div>
      <div>学期最低要求 <b>{outline.minimumCredits === null ? '教务未明确' : outline.minimumCredits + ' 学分'}</b></div>
      {gap === 0 && <p>预计 {audit.projected} 学分，达到学期最低要求。</p>}
    </section>
    <GroupCredits groups={groups} />
    <p>按所选课程全部通过估算，已通过课程不重复计分。选课结果以教务为准。</p>
  </aside>
}

export function ScheduleReview({ study, bells, draft, saved, onClose }: ReviewProps) {
  const [activeWeek, setActiveWeek] = useState<ActiveWeek>(null)
  const [include, setInclude] = useState(true)
  const [editedName, setName] = useState<string | null>(null)
  const [detail, setDetail] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [issue, setIssue] = useState('')
  const pins = draft?.pins
  const result = useMemo(() => pins ? scheduleDraft(study.catalog, study.outline.courses, pins, include) : null,
    [study, pins, include])
  const sections = saved ? saved.sections : result!.sections
  const audit = useMemo(() => reviewSchedule(study, sections), [study, sections])
  // 周次仅筛选左侧网格，右侧核对、班次清单与保存操作始终使用整学期。
  const grid = useMemo(() => layoutTimetable(sections, null, activeWeek), [sections, activeWeek])
  const focused = useRef<HTMLTableRowElement>(null)
  useLayoutEffect(() => { focused.current?.scrollIntoView({ block: 'center' }) }, [detail])
  const incomplete = audit.missing.length > 0 || !!audit.gap
  const name = editedName ?? study.term + (incomplete ? ' · 草稿' : ' · 课表')
  const noSave = !name.trim() || !sections.length || !!audit.hard.length || !!audit.duplicates.length || saving

  async function save() {
    if (!draft || noSave || !study.semester) return
    setSaving(true)
    setIssue('')
    try {
      const ok = await draft.onSave({
        type: 'schedule', name, syncedAt: study.semester.synced_at,
        courses: sections.map(({ zxjxjhh, kch, kxh }) => ({ zxjxjhh, kch, kxh }))
      })
      if (ok) onClose()
      else setIssue('仍有变更正在保存，请稍后重试。')
    } catch (error) {
      setIssue(error instanceof Error && /课程库已更新|教学班不存在/.test(error.message)
        ? '开课数据已变动，请重新读取课程后再生成。' : '未能创建方案，请检查名称和本地课程库。')
    } finally {
      setSaving(false)
    }
  }

  return <Dialog title={draft ? '生成课表 · ' + study.term : '核对培养方案 · ' + saved.name}
    onClose={saving ? undefined : onClose}>
    <div className="schedule-review">
      <div className="review-toolbar">
        <div hidden={detail !== null}>
          <WeekPicker week={activeWeek} onWeek={setActiveWeek} disabled={saving} />
        </div>
        <button className={secondary + ' review-toggle'} disabled={!sections.length && detail === null}
          onClick={() => setDetail(detail === null ? '' : null)}>
          {detail !== null ? <><CalendarMonthRegular fontSize={17} />返回课表</> : <><TextBulletListLtrRegular fontSize={17} />班次清单{sections.length > 0 && ' · ' + sections.length}</>}
        </button>
        {draft ? <>
          {draft.pins.size > 0 && <span>已固定 {draft.pins.size} 门</span>}
          <label><input type="checkbox" data-action="include-required" checked={include} disabled={saving}
            onChange={e => { setInclude(e.target.checked); setIssue('') }} />自动补齐待修必修课</label>
        </> : <span>{study.term}</span>}
      </div>
      <div className="review-body">
        <div className="panel review-preview">
          {!sections.length ? <div className="review-blank">
            <CalendarMonthRegular fontSize={28} />
            <strong>{result?.invalidPins ? '固定的课无法同时排下' : '还没有排入班次'}</strong>
            <p>{draft ? '返回选班调整固定条件，或检查必修课是否开课。' : '请在排课工作台添加课程。'}</p>
          </div> : <>
            {detail === null && <TimetableGrid study={study} activeWeek={activeWeek} blocks={grid.blocks} lanesByDay={grid.lanesByDay}
              bells={bells} highlight={null} inspect={key => setDetail(sectionId(key))} />}
            <div className="review-table" hidden={detail === null}>
              <table aria-label="课表班次清单">
                <thead><tr><th>课程 / 教学班</th><th>周次与时间</th><th>学分</th><th>{draft ? '选班方式' : '性质'}</th></tr></thead>
                <tbody>{sections.map(s => {
                  const code = study.catalog.aliases.get(s.kch) ?? s.kch
                  const course = audit.rows.get(code)
                  const source = !pins?.has(code) ? '自动补齐' : pins.get(code) === null ? '固定课程' : '指定班次'
                  const active = detail === sectionId(s)
                  return <tr key={sectionId(s)} ref={active ? focused : null} data-active={active}
                    data-review-section={s.kch + '-' + s.kxh}>
                    <th>{s.kcm}<code>{s.kch} · {s.kxh} 班</code><small>{s.teachers_norm || '教师待定'}</small></th>
                    <td>{s.slots.length ? s.slots.map((slot, i) => <div key={i}>{slotTime(slot)} · {slotWeeks(slot)}
                      <small>{locationOf(slot)}</small></div>) : '上课时间待定'}</td>
                    <td>{s.xf}</td>
                    <td>{draft ? <>{source}<button disabled={saving} onClick={() => draft.adjust(code)}>调整班次</button></>
                      : course?.kind ?? '清单外'}</td>
                  </tr>
                })}</tbody>
              </table>
            </div>
          </>}
        </div>
        <AuditPanel study={study} audit={audit} sections={sections} skipped={result?.skipped ?? []}
          unavailable={saved?.missing ?? []} adjust={saving ? undefined : draft?.adjust} />
      </div>
      <footer>
        {draft ? <>
          <label>方案名称<input className="dialog-field" value={name} maxLength={64} disabled={saving} aria-label="新课表名称"
            onChange={e => { setName(e.target.value); setIssue('') }} /></label>
          {issue ? <span role="alert">{issue}</span> : <span>{incomplete ? '仍有缺项，可先保存草稿。' : '仅新建本地方案，保留原课表。'}</span>}
          <button className={secondary} data-action="cancel-draft" disabled={saving} onClick={onClose}>返回选班</button>
          <button className={primary} data-action="save-schedule" disabled={noSave} onClick={save}>
            <SaveRegular fontSize={15} />{saving ? '保存中…' : incomplete ? '另存为新草稿' : '保存为新方案'}
          </button>
        </> : <>
          <span>切换周次仅影响课表预览。</span>
          <button className={primary} data-action="close-audit" onClick={onClose}><CheckmarkCircleRegular fontSize={15} />返回工作台</button>
        </>}
      </footer>
    </div>
  </Dialog>
}
