import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowLeftRegular } from '@fluentui/react-icons/headless/svg/arrow-left'
import { CalendarClockRegular } from '@fluentui/react-icons/headless/svg/calendar-clock'
import { CheckmarkCircleRegular } from '@fluentui/react-icons/headless/svg/checkmark-circle'
import { ChevronDownRegular } from '@fluentui/react-icons/headless/svg/chevron-down'
import { ChevronRightRegular } from '@fluentui/react-icons/headless/svg/chevron-right'
import { DismissRegular } from '@fluentui/react-icons/headless/svg/dismiss'
import { DocumentArrowUpRegular } from '@fluentui/react-icons/headless/svg/document-arrow-up'
import { HatGraduationRegular } from '@fluentui/react-icons/headless/svg/hat-graduation'
import { InfoRegular } from '@fluentui/react-icons/headless/svg/info'
import { LayerRegular } from '@fluentui/react-icons/headless/svg/layer'
import { SearchRegular } from '@fluentui/react-icons/headless/svg/search'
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
      <HatGraduationRegular fontSize={16} />从教务获取
    </button>
    <button className={secondary} data-action="study-file"
      onClick={() => { if (source.current) source.current.open = false; input.current?.click() }}>
      <DocumentArrowUpRegular fontSize={16} />打开本地方案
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
        <button className="icon-button" aria-label="关闭文件提示" onClick={() => setError('')}><DismissRegular fontSize={16} /></button>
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
              <summary className={secondary}>更换方案<ChevronDownRegular fontSize={14} /></summary>
              {actions}
            </details>} courses={courses} bells={bells} onSave={onSave} />
        : <section className="study-intro panel">
            <div className="empty-icon"><HatGraduationRegular fontSize={32} /></div>
            <h2>个人培养方案</h2>
            {actions}
            <small>培养方案仅在本次使用期间保留</small>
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
  const initialCohort = cohortFromName(plan.name)
  const [year, setYear] = useState(() => String(initialCohort ?? ''))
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
  const heading = initialCohort !== null
    ? plan.name.replace(/^\s*\d{4}\s*级\s*/, '') || plan.name : plan.name
  const selected = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    selected.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [plan, term])

  return (
    <>
      <div className="study-heading">
        <h2 title={plan.name}>{heading}</h2>
        <label title="编辑入学年份">
          <input aria-label="入学年份" inputMode="numeric" placeholder="入学年" value={year} maxLength={4}
            onChange={event => setYear(event.target.value.replace(/\D/g, ''))} />
          {year && '级'}
        </label>
        {actions}
        <button className={(picking === null ? primary : secondary) + ' shrink-0'} data-action="sections"
          onClick={() => setPicking(picking === null ? '' : null)}>
          {picking === null ? <><CalendarClockRegular fontSize={16} />选择班次{pins.size ? ' · 已固定 ' + pins.size : ''}</>
            : <><ArrowLeftRegular fontSize={16} />返回学期清单</>}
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
              {label ? <>
                <span aria-hidden="true">{label.replace(/学期$/, '')}</span>
                <span className="sr-only">{label} · {shortTerm(item)}</span>
              </> : item ? shortTerm(item) : '未指定学期'}
              {item === current && <small title="本学期（按本机日期估算）"><span className="sr-only">本学期</span></small>}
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
  const matched = catalog.status === 'ready'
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
            <SearchRegular fontSize={18} /><input aria-label="搜索培养方案课程" type="search" placeholder="课程名、课程号、课组"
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
            <thead><tr>
              <th>课程名称</th><th>性质</th><th>所属课组</th><th>学分</th><th>修读状态</th>{matched && <th>班次</th>}
            </tr></thead>
            <tbody>
              {rows.map(row => (
                <tr key={row.kch} data-study-course={row.kch} data-pinned={pins.has(row.kch)}>
                  <th scope="row" title={row.kcm + ' · ' + row.kch}>
                    {row.kcm}<code className={matched && !keyword ? 'sr-only' : undefined}>{row.kch}</code>
                  </th>
                  <td><span className="course-kind" data-type={row.kind} data-attribute={row.attribute}>{row.kind === '待确认' ? row.kind : row.attribute}</span>
                    {row.conflict && <small>记录不一致</small>}</td>
                  <td>{row.groups.join('、') || '未标注'}</td>
                  <td>{row.xf}</td>
                  <td><span className="study-status" data-status={row.status}>
                    {row.status === '已修读及格' && <CheckmarkCircleRegular fontSize={16} />}
                    {row.status === '已修读及格' ? '已通过' : row.status === '已修读未及格' ? '未通过'
                      : row.status === '尚未修读' ? '未修读' : row.status || '待确认'}
                  </span></td>
                  {matched && <td><button className="section-link" onClick={() => open(row.kch)}
                    aria-label={'查看' + row.kcm + '的班次'}>
                    {pins.has(row.kch) ? '已固定' : catalog.groups.has(row.kch)
                      ? catalog.groups.get(row.kch)!.length + ' 个班次' : '未匹配'}
                    <ChevronRightRegular fontSize={16} />
                  </button></td>}
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <p className="study-blank">{outline.courses.length
            ? '没有符合当前筛选条件的课程。' : '教务未列出这个学期的课程。'}</p>}
        </div>
        {(!term || outline.unknownCount > 0 || rows.length !== outline.courses.length) &&
          <div className="study-foot">
            <span>显示 {rows.length} / {outline.courses.length} 门</span>
            {!term ? <span>未指定学期的课程不计入本学期。</span>
              : outline.unknownCount > 0 && <span>待确认课程暂不计入必修或选修学分。</span>}
          </div>}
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
        <h3><LayerRegular fontSize={21} />学期学分</h3>
        <dl>
          {!unclassified && <div><dt>待修必修课</dt><dd>{outline.remainingRequiredCount} 门 · {outline.remainingRequiredCredits} 学分</dd></div>}
          <div><dt>最低要求</dt><dd>{outline.minimumCredits == null ? '教务未明确' : outline.minimumCredits + ' 学分'}</dd></div>
        </dl>
        {unclassified ? <p>教务尚未明确必修、选修课程，学分待确认。</p> : (
          <dl className="credit-totals">
            {!!outline.requiredCount && <div><dt>必修</dt><dd>{outline.requiredCredits} 学分</dd></div>}
            {!!outline.electiveCount && <div title="候选课程合计，最低要求见课组明细"><dt>选修候选</dt><dd>{outline.electiveCredits} 学分</dd></div>}
          </dl>
        )}
        {!!outline.unknownRequiredStatus && <p>另有 {outline.unknownRequiredStatus} 门必修的修读状态待确认。</p>}
      </section>}
      <section className="panel">
        <h3><LayerRegular fontSize={21} />跨学期要求</h3>
        <dl>
          <div><dt>总要求</dt><dd>{plan.guidance?.requiredCredits == null ? '待确认' : plan.guidance.requiredCredits + ' 学分'}</dd></div>
          {requirements.filter(group => group.parentId == null).map(group =>
            <div key={group.id}><dt>{group.name}</dt><dd>{group.minimumCredits} 学分</dd></div>)}
        </dl>
        <GroupCredits groups={requirements} />
      </section>
      {plan.reportedCourseCount != null && plan.reportedCourseCount !== plan.courses.length &&
        <p className="study-note"><InfoRegular fontSize={15} />教务概览为 {plan.reportedCourseCount} 门，课组树实际有 {plan.courses.length} 条课程记录。</p>}
    </aside>
  )
}
