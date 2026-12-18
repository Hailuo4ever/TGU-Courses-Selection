import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, CalendarClock, ChevronDown, CircleCheck, FileUp, GraduationCap, Info, Search, X } from 'lucide-react'
import { calendarTerm, cohortFromName, gradeLabel, parseAcademicTerm } from '../../shared/academicTerm'
import { studyContext } from '../../shared/scheduleReview'
import type { SectionCatalog } from '../../shared/sectionCatalog'
import type { Pins } from '../../shared/sectionOptions'
import { groupRequirements, initialStudyTerm, studyOutline, studyTerms, type StudyCourse } from '../../shared/studyPlan'
import { parseTrainingSnapshot } from '../../shared/trainingSnapshot'
import type { BellPeriod, CourseSection, Semester, TrainingPlan } from '../../shared/types'
import { SectionPicker } from './SectionPicker'
import { GroupCredits } from './ScheduleReview'
import type { SaveSchedule } from './plans'
import { primary, secondary } from './session/Dialog'

interface StudyProps {
  plan: TrainingPlan | null
  semester: Semester | null
  useCurrentTerm: boolean
  courses: CourseSection[]
  bells: BellPeriod[]
  onPlan: (data: TrainingPlan) => void
  onFetch: () => void
  onSave: SaveSchedule
}

export function StudyWorkspace({ plan, semester, useCurrentTerm, courses, bells, onPlan, onFetch, onSave }: StudyProps) {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  async function openFile(file: File) {
    try {
      if (file.size > 4 * 1024 * 1024) throw new Error()
      const result = parseTrainingSnapshot(await file.text())
      onPlan(result)
      setError('')
    } catch {
      setError('无法读取文件。请选择 4 MiB 以内的个人培养方案 JSON，课表备份请在排课工作台导入。')
    }
  }

  const source = useRef<HTMLDetailsElement>(null)
  const actions = <div className="study-actions">
    <button className={plan ? secondary : primary} data-action="training-source"
      onClick={() => { if (source.current) source.current.open = false; setError(''); onFetch() }}>
      <GraduationCap size={16} />从教务获取
    </button>
    <button className={secondary} data-action="study-file"
      onClick={() => { if (source.current) source.current.open = false; input.current?.click() }}>
      <FileUp size={16} />打开本地方案
    </button>
  </div>

  return (
    <main className="study-workspace" aria-label="培养方案">
      <input type="file" accept=".json,application/json" ref={input} hidden aria-label="选择培养方案 JSON"
        onChange={event => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void openFile(file)
        }} />
      {error && <div role="alert" className="plan-notice">{error}
        <button className="icon-button" aria-label="关闭文件提示" onClick={() => setError('')}><X size={16} /></button>
      </div>}
      {plan
        ? <StudyPlanView plan={plan} semester={semester} useCurrentTerm={useCurrentTerm}
            actions={<details className="study-source" ref={source}
              onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false }}
              onKeyDown={e => {
                if (e.key === 'Escape') {
                  e.currentTarget.open = false
                  e.currentTarget.querySelector('summary')?.focus()
                }
              }}>
              <summary>更换方案<ChevronDown size={14} /></summary>
              {actions}
            </details>} courses={courses} bells={bells} onSave={onSave} />
        : <section className="study-intro panel">
            <h2>个人培养方案</h2>
            <p>查看各学期的课程和学分要求，选择班次并生成课表。</p>
            {actions}
            <small>培养方案仅在本次使用期间保留，支持打开本地 JSON 文件。</small>
          </section>}
    </main>
  )
}

function shortTerm(term: string) {
  const parsed = parseAcademicTerm(term)
  return parsed ? (parsed.startYear + Number(parsed.season === '春')) + ' 年' + parsed.season : term
}

const emptyPins: Pins = new Map()

export function StudyPlanView({ plan, semester, useCurrentTerm, actions, courses, bells, onSave }: {
  plan: TrainingPlan, semester: Semester | null, actions?: ReactNode, courses: CourseSection[], bells: BellPeriod[]
  onSave: SaveSchedule, useCurrentTerm: boolean
}) {
  const terms = useMemo(() => studyTerms(plan), [plan])
  const unassigned = plan.courses.some(c => !c.termName)
  const [year, setYear] = useState(() => String(cohortFromName(plan.name) ?? ''))
  const [term, setTerm] = useState(() => {
    const selected = useCurrentTerm && semester &&
      (parseAcademicTerm(semester.zxjxjhm) ?? parseAcademicTerm(semester.zxjxjhh))
    return selected && terms.includes(selected.key) ? selected.key : initialStudyTerm(terms, semester)
  })
  const [picking, setPicking] = useState<string | null>(null)
  const study = useMemo(() => studyContext(plan, term, semester, courses), [plan, term, semester, courses])
  const { outline, catalog } = study
  const version = JSON.stringify([semester?.zxjxjhh, semester?.synced_at])
  const [held, setHeld] = useState<{ version: string, pins: Pins } | null>(null)
  const pins = catalog.status === 'ready' && held?.version === version ? held.pins : emptyPins
  const cohort = /^\d{4}$/.test(year) ? Number(year) : null
  const current = calendarTerm(new Date())
  const selected = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    selected.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [plan, term])

  return (
    <>
      <div className="study-heading">
        <h2 title={plan.name}>{plan.name}</h2>
        <label>入学年份
          <input aria-label="入学年份" inputMode="numeric" placeholder="待填写" value={year} maxLength={4}
            onChange={event => setYear(event.target.value.replace(/\D/g, ''))} />
        </label>
        {actions}
        <button className={(picking === null ? primary : secondary) + ' shrink-0'} data-action="sections"
          onClick={() => setPicking(picking === null ? '' : null)}>
          {picking === null ? <><CalendarClock size={16} />选择班次{pins.size ? ' · 已固定 ' + pins.size : ''}</>
            : <><ArrowLeft size={16} />返回学期清单</>}
        </button>
      </div>
      <nav className="term-strip" aria-label="目标学期">
        {(unassigned ? [...terms, ''] : terms).map(item => {
          const label = gradeLabel(item, cohort)
          const active = item === term
          return (
            <button key={item} ref={active ? selected : null} data-term={item}
              className={active ? 'study-title' : undefined}
              title={item || '课组树未指定学期'} aria-pressed={active}
              onClick={() => {
                if (!active && picking !== null) setPicking('')
                setTerm(item)
              }}>
              {label ?? (item ? shortTerm(item) : '未指定学期')}
              {active && label && <span>{shortTerm(item)}</span>}
              {item === current && <small title="按本机日期估算">本学期</small>}
            </button>
          )
        })}
      </nav>
      <div className={picking === null ? 'study-panels' : 'hidden'}>
        <TermCourses key={term} plan={plan} outline={outline} term={term}
          catalog={catalog} pins={pins} open={setPicking} />
      </div>
      {picking !== null && <SectionPicker key={term} study={study} initial={picking} bells={bells}
        pins={pins} onPins={next => setHeld({ version, pins: next })} onSave={onSave} />}
    </>
  )
}

type Outline = ReturnType<typeof studyOutline>
type Filter = '全部' | StudyCourse['kind']

function TermCourses({ plan, outline, term, catalog, pins, open }: {
  plan: TrainingPlan, outline: Outline, term: string
  catalog: SectionCatalog, pins: Pins, open: (code: string) => void
}) {
  const [filter, setFilter] = useState<Filter>('全部')
  const [search, setSearch] = useState('')
  const [hidePassed, setHidePassed] = useState(false)
  const counts = { 全部: outline.courses.length, 必修: outline.requiredCount, 选修: outline.electiveCount, 待确认: outline.unknownCount }
  const keyword = search.trim().toLowerCase()
  const rows = outline.courses.filter(row =>
    (filter === '全部' || row.kind === filter) && (!hidePassed || row.status !== '已修读及格') &&
    [row.kcm, row.kch, ...row.groups].some(value => value.toLowerCase().includes(keyword)))
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { if (list.current) list.current.scrollTop = 0 }, [filter, search, hidePassed, plan])

  return (
    <>
      <section className="panel study-courses">
        <div className="study-toolbar">
          <label className="study-search">
            <Search size={15} /><input aria-label="搜索培养方案课程" type="search" placeholder="课程名、课程号、课组"
              value={search} onChange={event => setSearch(event.target.value)} />
          </label>
          <div className="study-filters">
            {(Object.keys(counts) as Filter[]).map(kind => (kind === '全部' || counts[kind] > 0) && (
              <button key={kind} data-kind={kind} aria-pressed={filter === kind} onClick={() => setFilter(kind)}>
                {kind} <b>{counts[kind]}</b>
              </button>
            ))}
            <label><input type="checkbox" checked={hidePassed}
              onChange={event => setHidePassed(event.target.checked)} />隐藏已通过</label>
          </div>
        </div>
        <div className="study-table" ref={list}>
          <table aria-label="学期课程清单">
            <thead><tr><th>课程名称 / 课程号</th><th>性质</th><th>所属课组</th><th>学分</th><th>修读状态</th></tr></thead>
            <tbody>
              {rows.map(row => (
                <tr key={row.kch} data-study-course={row.kch}>
                  <th scope="row">{row.kcm}<code>{row.kch}
                    {catalog.status === 'ready' && <button className="section-link" onClick={() => open(row.kch)}
                      aria-label={'查看' + row.kcm + '的班次'}>
                      {pins.has(row.kch) ? '已固定' : catalog.groups.has(row.kch)
                        ? catalog.groups.get(row.kch)!.length + ' 个班次' : '未匹配'}
                    </button>}
                  </code></th>
                  <td><span className="course-kind" data-type={row.kind} data-attribute={row.attribute}>{row.kind === '待确认' ? row.kind : row.attribute}</span>
                    {row.conflict && <small>记录不一致</small>}</td>
                  <td>{row.groups.join('、') || '未标注'}</td>
                  <td><b>{row.xf}</b></td>
                  <td><span className="study-status" data-status={row.status}>
                    {row.status === '已修读及格' && <CircleCheck size={14} />}
                    {row.status === '已修读及格' ? '已通过' : row.status === '已修读未及格' ? '未通过' : row.status || '待确认'}
                  </span></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <p className="study-blank">{outline.courses.length
            ? '没有符合当前筛选条件的课程。' : '教务未列出这个学期的课程。'}</p>}
        </div>
        <div className="study-foot">
          <span>显示 {rows.length} / {outline.courses.length} 门</span>
          {!term ? <span>未指定学期的课程单独列出，不自动计入本学期。</span>
            : outline.unknownCount > 0 && <span>性质待确认的课程暂不计入必修或选修学分。</span>}
        </div>
      </section>
      <CreditPanel plan={plan} outline={outline} assigned={!!term} />
    </>
  )
}

function CreditPanel({ plan, outline, assigned }: { plan: TrainingPlan, outline: Outline, assigned: boolean }) {
  const requirements = groupRequirements(plan)
  const unclassified = !outline.requiredCount && !outline.electiveCount
  return (
    <aside className="study-credits">
      {assigned && <section className="panel credit-term">
        <h3>学期学分</h3>
        <dl>
          {!unclassified && <div><dt>待修必修课</dt><dd>{outline.remainingRequiredCount} 门 · {outline.remainingRequiredCredits} 学分</dd></div>}
          <div><dt>学期最低要求</dt><dd>{outline.minimumCredits == null ? '教务未明确' : outline.minimumCredits + ' 学分'}</dd></div>
        </dl>
        {unclassified ? <p>教务尚未明确必修、选修课程，学分待确认。</p> : (
          <dl className="credit-totals">
            {!!outline.requiredCount && <div><dt>必修 · {outline.requiredCount} 门</dt><dd>{outline.requiredCredits} 学分</dd></div>}
            {!!outline.electiveCount && <div><dt>选修候选 · {outline.electiveCount} 门</dt><dd>{outline.electiveCredits} 学分</dd></div>}
          </dl>
        )}
        {!!outline.unknownRequiredStatus && <p>另有 {outline.unknownRequiredStatus} 门必修的修读状态待确认。</p>}
        {!!outline.electiveCount && <p>选修候选按可选课程合计，最低要求见课组规定。</p>}
      </section>}
      <section className="panel">
        <h3>跨学期要求</h3>
        <dl><div><dt>培养方案总要求</dt><dd>{plan.guidance?.requiredCredits == null ? '待确认' : plan.guidance.requiredCredits + ' 学分'}</dd></div></dl>
        <GroupCredits groups={requirements} />
      </section>
      {plan.reportedCourseCount != null && plan.reportedCourseCount !== plan.courses.length &&
        <p className="study-note"><Info size={15} />教务概览为 {plan.reportedCourseCount} 门，课组树实际有 {plan.courses.length} 条课程记录。</p>}
    </aside>
  )
}
