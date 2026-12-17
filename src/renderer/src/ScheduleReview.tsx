import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, CheckCircle2, ChevronRight, List, Save, TriangleAlert } from 'lucide-react'
import { scheduleDraft, type ScheduleDraft } from '../../shared/scheduleDraft'
import { reviewSchedule, type StudyContext } from '../../shared/scheduleReview'
import { scheduled, type Pins } from '../../shared/sectionOptions'
import type { BellPeriod, CourseKey, CourseSection } from '../../shared/types'
import { formatWeeks } from '../../shared/weekBitmask'
import { reportDescription } from './PlanDetails'
import { TimetableGrid } from './TimetableGrid'
import type { SaveSchedule } from './plans'
import { Dialog, primary, secondary } from './session/Dialog'
import { layoutTimetable } from './timetable'
import { conflictDetails, locationOf, sectionId, slotTime } from './workspace'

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
  return <aside className="review-audit" aria-label="全学期核对">
    <header>
      <h3>全学期核对</h3>
      <span data-risk={!!hard.length || !!untimed.length || !!unavailable.length}>
        {hard.length ? '时间冲突 ' + hard.length + ' 组' : untimed.length || unavailable.length ? '时间待核实' : '无时间冲突'}
      </span>
    </header>
    <div className="review-stats">
      <div>待修必修已排<strong>{required.length - missing.length} / {required.length} <small>门</small></strong></div>
      <div>课表去重合计<strong>{audit.credits} <small>学分</small></strong></div>
    </div>
    {missing.length > 0 && <section className="review-gaps">
      <h4><TriangleAlert size={15} />还有 {missing.length} 门必修未排入</h4>
      {missing.map(row => {
        const conflict = skipped.some(item => item.code === row.kch && item.reason === 'conflict')
        const example = conflict && catalog.groups.get(row.kch)?.find(scheduled)
        const message = conflict ? '无法与已排课程错开' : reason(row.kch)
        return <div data-required-missing={row.kch} key={row.kch}>
          <b>{row.kcm} · {row.xf} 学分</b>
          {adjust ? <button onClick={() => adjust(row.kch)} title="回到选班查看课程">
            {message} <ChevronRight size={13} /></button> : <span>{message}</span>}
          {example && <small>{example.kxh} 班{conflictDetails(example, sections)[0]}</small>}
        </div>
      })}
    </section>}
    {issues.length > 0 && <section className="review-issues">
      <h4><TriangleAlert size={15} />需核对 {issues.length} 项</h4>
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
      {gap !== null && <p data-risk={gap > 0}>预计 {audit.projected} 学分，{gap ? '还差 ' + gap + ' 学分' : '达到学期最低要求'}。</p>}
    </section>
    <section className="review-groups">
      <h4>跨学期课组</h4>
      {groups.map(group => <div key={group.id}>
        <b>{group.name}</b>
        <p>已通过 {group.passedCredits ?? '未知'} · 预计新增 {group.planned} · 最低 {group.minimumCredits}</p>
        <small>{group.gap == null ? '差额待确认' : group.gap ? '预计还差 ' + group.gap + ' 学分' : '预计满足要求'}</small>
      </div>)}
      {!groups.length && <p>教务未列出有最低学分要求的课组。</p>}
    </section>
    <p>按所选课程全部通过估算，已通过的课程不重复计分。选课资格、分班和余量请在教务系统核实。</p>
  </aside>
}

export function ScheduleReview({ study, bells, draft, saved, onClose }: ReviewProps) {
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
  const grid = useMemo(() => layoutTimetable(sections, null), [sections])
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
        <div>
          <button aria-pressed={detail === null} onClick={() => setDetail(null)}><CalendarDays size={15} />周课表</button>
          <button aria-pressed={detail !== null} onClick={() => setDetail('')}><List size={15} />班次清单 · {sections.length}</button>
        </div>
        {draft ? <>
          <span>已固定 {draft.pins.size} 门</span>
          <label><input type="checkbox" data-action="include-required" checked={include} disabled={saving}
            onChange={e => { setInclude(e.target.checked); setIssue('') }} />自动补齐待修必修课</label>
        </> : <span>{study.term} · {sections.length} 个教学班</span>}
      </div>
      <div className="review-body">
        <div className="review-preview">
          {!sections.length ? <div className="review-blank">
            <CalendarDays size={28} />
            <strong>{result?.invalidPins ? '固定的课无法同时排下' : '还没有排入班次'}</strong>
            <p>{draft ? '可返回选班调整固定条件，或检查必修课的开课情况。' : '请在排课工作台添加课程。'}</p>
          </div> : <>
            {detail === null && <TimetableGrid activeWeek={null} blocks={grid.blocks} lanesByDay={grid.lanesByDay}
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
                    <td>{s.slots.length ? s.slots.map((slot, i) => <div key={i}>{slotTime(slot)} · {slot.zcsm || formatWeeks(slot.skzc)}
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
          <label>方案名称<input value={name} maxLength={64} disabled={saving} aria-label="新课表名称"
            onChange={e => { setName(e.target.value); setIssue('') }} /></label>
          {issue ? <span role="alert">{issue}</span> : <span>{incomplete ? '仍有缺项，可先保存草稿。' : '仅新建本地方案，保留原课表。'}</span>}
          <button className={secondary} data-action="cancel-draft" disabled={saving} onClick={onClose}>返回选班</button>
          <button className={primary} data-action="save-schedule" disabled={noSave} onClick={save}>
            <Save size={15} />{saving ? '保存中…' : incomplete ? '另存为新草稿' : '保存为新方案'}
          </button>
        </> : <>
          <span>核对范围为全学期，切换教学周不会改变结果。</span>
          <button className={primary} data-action="close-audit" onClick={onClose}><CheckCircle2 size={15} />返回工作台</button>
        </>}
      </footer>
    </div>
  </Dialog>
}
