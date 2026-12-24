import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AddRegular } from '@fluentui/react-icons/headless/svg/add'
import { ArrowLeftRegular } from '@fluentui/react-icons/headless/svg/arrow-left'
import { CalendarClockRegular } from '@fluentui/react-icons/headless/svg/calendar-clock'
import { CheckmarkCircleRegular } from '@fluentui/react-icons/headless/svg/checkmark-circle'
import { ChevronDownRegular } from '@fluentui/react-icons/headless/svg/chevron-down'
import { ChevronRightRegular } from '@fluentui/react-icons/headless/svg/chevron-right'
import { DismissRegular } from '@fluentui/react-icons/headless/svg/dismiss'
import { DocumentArrowUpRegular } from '@fluentui/react-icons/headless/svg/document-arrow-up'
import { EditRegular } from '@fluentui/react-icons/headless/svg/edit'
import { SaveRegular } from '@fluentui/react-icons/headless/svg/save'
import { HatGraduationRegular } from '@fluentui/react-icons/headless/svg/hat-graduation'
import { InfoRegular } from '@fluentui/react-icons/headless/svg/info'
import { LayerRegular } from '@fluentui/react-icons/headless/svg/layer'
import { SearchRegular } from '@fluentui/react-icons/headless/svg/search'
import { calendarTerm, cohortFromName, gradeLabel, parseAcademicTerm } from '../../shared/academicTerm'
import { courseNameKey, courseNameStem } from '../../shared/courseName'
import { requiredAreas, type PublicElectives } from '../../shared/publicElectives'
import { studyContext, type StudyContext } from '../../shared/scheduleReview'
import { courseChoices } from '../../shared/sectionCatalog'
import type { Pins } from '../../shared/sectionOptions'
import { groupRequirements, initialStudyTerm, studyOutline, studyTerms, type StudyCourse } from '../../shared/studyPlan'
import { parseTrainingSnapshot } from '../../shared/trainingSnapshot'
import type { BellPeriod, CourseSection, Semester, TrainingPlan } from '../../shared/types'
import { SectionPicker } from './SectionPicker'
import { TrainingCourseEditor, type EditRequest } from './TrainingCourseEditor'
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
  onEdit: (data: TrainingPlan) => void
  dirty: boolean
  confirmDiscard: () => boolean
  onExported: (data: TrainingPlan) => void
  onFetch: () => void
  onSave: SaveSchedule
}

export function StudyWorkspace({ plan, semester, useCurrentTerm, courses, bells, onPlan, onFetch, onSave,
  onEdit, dirty, confirmDiscard, onExported }: StudyProps) {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  async function exportPlan() {
    if (!plan || saving) return
    setSaving(true)
    setError('')
    try {
      if (await window.api.exportTrainingPlan(plan)) {
        onExported(plan)
        setSaved(true)
      }
    } catch {
      setError('培养方案导出失败，请检查保存位置和写入权限。')
    } finally {
      setSaving(false)
    }
  }
  async function openFile(file: File) {
    try {
      if (file.size > 4 * 1024 * 1024) throw new Error()
      const result = parseTrainingSnapshot(await file.text())
      if (confirmDiscard()) onPlan(result)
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
        ? <StudyPlanView plan={plan} semester={semester} useCurrentTerm={useCurrentTerm} onEdit={data => {
            setSaved(false)
            setError('')
            onEdit(data)
          }}
            actions={<><details className="study-source" ref={source}
              onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false }}
              onKeyDown={e => {
                if (e.key === 'Escape') {
                  e.currentTarget.open = false
                  e.currentTarget.querySelector('summary')?.focus()
                }
              }}>
              <summary className={secondary}>更换方案<ChevronDownRegular fontSize={14} /></summary>
              {actions}
            </details>
            <button className={secondary} data-action="export-training" data-dirty={dirty}
              title={dirty ? '退出前请将修改保存到本地文件' : '将个人培养方案导出为 JSON'}
              onClick={exportPlan} disabled={saving}>
              <SaveRegular fontSize={16} />{saving ? '保存中…' : saved && !dirty ? '已保存 JSON' : '保存为 JSON'}
              {dirty && <span className="unsaved-dot" aria-label="有未保存的修改" />}
            </button></>} courses={courses} bells={bells} onSave={onSave} />
        : <section className="study-intro panel">
            <div className="empty-icon"><HatGraduationRegular fontSize={32} /></div>
            <h2>个人培养方案</h2>
            {actions}
            <small>可编辑个人培养方案，保存为 JSON 后可在下次打开</small>
          </section>}
    </main>
  )
}

function shortTerm(term: string) {
  const parsed = parseAcademicTerm(term)
  return parsed ? (parsed.startYear + Number(parsed.season === '春')) + ' 年' + parsed.season : term
}

const emptyPins: Pins = new Map()

export function StudyPlanView({ plan, semester, useCurrentTerm, actions, courses, bells, onSave, onEdit }: {
  plan: TrainingPlan, semester: Semester | null, actions?: ReactNode, courses: CourseSection[], bells: BellPeriod[]
  onSave: SaveSchedule, useCurrentTerm: boolean, onEdit: (data: TrainingPlan) => void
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
  const [editor, setEditor] = useState<EditRequest | null>(null)
  const study = useMemo(() => studyContext(plan, term, semester, courses), [plan, term, semester, courses])
  const { catalog } = study
  const source = semester && (catalog.status === 'ready' || !term) ? semester : null
  const choices = useMemo(() => source ? courseChoices(source.zxjxjhh, courses) : [], [source, courses])
  const version = JSON.stringify([semester?.zxjxjhh, semester?.synced_at])
  const [held, setHeld] = useState<{ version: string, pins: Pins } | null>(null)
  const pins = catalog.status === 'ready' && held?.version === version ? held.pins : emptyPins
  function applyEdit(next: TrainingPlan, code: string) {
    if (!editor) return
    const old = editor.row?.kch
    if (old && old !== code && held?.pins.has(old) && (editor.term === '' || catalog.status === 'ready')) {
      const kept = new Map(held.pins)
      kept.delete(old)
      setHeld({ ...held, pins: kept })
    }
    const nextTerms = studyTerms(next)
    if (term ? !nextTerms.includes(term) : !next.courses.some(c => !c.termName)) {
      setTerm(initialStudyTerm(nextTerms, semester))
      setPicking(null)
    }
    editor.onApplied?.(code)
    setEditor(null)
    onEdit(next)
  }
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
        {picking === null && <button className={secondary} data-action="add-training"
          onClick={() => setEditor({ term, row: null })}>
          <AddRegular fontSize={16} />添加课程
        </button>}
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
        <TermCourses key={term} study={study} pins={pins} open={setPicking} edit={setEditor} />
      </div>
      {picking !== null && <SectionPicker key={term} study={study} initial={picking} bells={bells}
        pins={pins} onPins={next => setHeld({ version, pins: next })} onSave={onSave} choices={choices} edit={setEditor} />}
      {editor && <TrainingCourseEditor plan={plan} request={editor} choices={choices}
        catalogTerm={source?.zxjxjhm || source?.zxjxjhh} onClose={() => setEditor(null)} onApply={applyEdit} />}
    </>
  )
}

type Outline = ReturnType<typeof studyOutline>
type Filter = '全部' | '公选' | StudyCourse['kind']

function TermCourses({ study, pins, open, edit }: {
  study: StudyContext, pins: Pins, open: (code: string) => void, edit: (request: EditRequest) => void
}) {
  const { plan, outline, term, catalog } = study
  const electives = !term && study.electives.byCode.size ? study.electives : null
  const [filter, setFilter] = useState<Filter>('全部')
  const [area, setArea] = useState('')
  const [search, setSearch] = useState('')
  const [hidePassed, setHidePassed] = useState(false)
  const kind = (row: StudyCourse) => electives?.byCode.has(row.kch) && !row.conflict ? '公选' : row.kind
  const counts = { 全部: outline.courses.length, 必修: 0, 选修: 0, 公选: 0, 待确认: 0 }
  for (const row of outline.courses) counts[kind(row)]++
  const keyword = courseNameKey(search)
  const stem = courseNameStem(search)
  const matched = catalog.status === 'ready'
  const rows = outline.courses.filter(row =>
    (filter === '全部' || kind(row) === filter) && (!hidePassed || row.status !== '已修读及格') &&
    (!area || electives?.byCode.get(row.kch) === area) &&
    (courseNameKey(row.kcm).includes(stem) ||
      [row.kch, ...row.groups, electives?.byCode.get(row.kch) ?? ''].some(value => courseNameKey(value).includes(keyword))))
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { if (list.current) list.current.scrollTop = 0 }, [filter, area, search, hidePassed, plan])

  return (
    <>
      <section className="panel study-courses">
        <div className="study-toolbar">
          <label className="study-search">
            <SearchRegular fontSize={18} /><input aria-label="搜索培养方案课程" type="search"
              placeholder={electives ? '课程名、课程号、方面' : '课程名、课程号、课组'}
              value={search} onChange={event => setSearch(event.target.value)} />
          </label>
          <div className="study-filters">
            {(Object.keys(counts) as Filter[]).map(key => (key === '全部' || counts[key] > 0 && counts.公选 !== counts.全部) && (
              <button key={key} data-kind={key} aria-pressed={!area && filter === key}
                onClick={() => { setFilter(key); setArea('') }}>
                {key} <b>{counts[key]}</b>
              </button>
            ))}
            {area && <button className="area-filter" aria-label={'取消筛选' + area} onClick={() => setArea('')}>
              <span>{area}</span><DismissRegular fontSize={14} />
            </button>}
            <label><input type="checkbox" checked={hidePassed}
              onChange={event => setHidePassed(event.target.checked)} />隐藏已通过</label>
          </div>
        </div>
        <div className="study-table" ref={list}>
          <table aria-label="学期课程清单" data-electives={!!electives}>
            <thead><tr>
              <th>课程名称</th><th>性质</th><th>{electives ? '所属方面' : '所属课组'}</th><th>学分</th><th>修读状态</th>{matched && <th>班次</th>}
              <th className="edit-cell">编辑</th>
            </tr></thead>
            <tbody>
              {rows.map(row => (
                <tr key={row.kch} data-study-course={row.kch} data-pinned={pins.has(row.kch)}>
                  <th scope="row" title={row.kcm + ' · ' + row.kch}>
                    {row.kcm}<code>{row.kch}</code>
                  </th>
                  <td><span className="course-kind" data-type={kind(row)} data-attribute={row.attribute}>
                    {kind(row) === '公选' ? '公选' : row.kind === '待确认' ? row.kind : row.attribute}
                  </span>
                    {row.conflict && <small>记录不一致</small>}</td>
                  <td title={row.groups.join('、')}>{electives?.byCode.has(row.kch)
                    ? electives.byCode.get(row.kch) ?? '方面待确认' : row.groups.join('、') || '未标注'}</td>
                  <td>{row.xf}</td>
                  <td><span className="study-status" data-status={row.status}>
                    {row.status === '已修读及格' && <CheckmarkCircleRegular fontSize={16} />}
                    {row.status === '已修读及格' ? '已通过' : row.status === '已修读未及格' ? '未通过'
                      : row.status === '尚未修读' ? '未修读' : row.status || '待确认'}
                  </span></td>
                  {matched && <td><button className="section-link" onClick={() => open(row.kch)}
                    aria-label={'查看' + row.kcm + '的班次'}>
                    {pins.has(row.kch) ? '已固定' : catalog.groups.has(row.kch)
                      ? catalog.groups.get(row.kch)!.length + ' 个班次' : catalog.unmatched.has(row.kch) ? '有相近课' : '未匹配'}
                    <ChevronRightRegular fontSize={16} />
                  </button></td>}
                  <td className="edit-cell"><button className="icon-button" data-action="edit-training"
                    title="编辑课程" aria-label={'编辑' + row.kcm} onClick={() => edit({ term, row,
                      onApplied: code => {
                        if (code && code !== row.kch) setSearch('')
                      }
                    })}>
                    <EditRegular fontSize={17} />
                  </button></td>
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
            {!term ? <span>请切换到开课学期，在“选择班次”中查看这些课程。</span>
              : outline.unknownCount > 0 && <span>待确认课程暂不计入必修或选修学分。</span>}
          </div>}
      </section>
      <CreditPanel plan={plan} outline={outline} assigned={!!term}>
        {electives && <ElectiveProgress electives={electives} area={area} select={name => {
          setFilter('全部')
          setArea(name === area ? '' : name)
        }} />}
      </CreditPanel>
    </>
  )
}

function ElectiveProgress({ electives, area, select }: {
  electives: PublicElectives, area: string, select: (area: string) => void
}) {
  const { areas, passed, covered, remaining, uncertain } = electives
  return <section className="panel elective-progress">
    <h3><LayerRegular fontSize={21} />公共选修课<b>{Math.min(covered, requiredAreas)} / {requiredAreas}</b></h3>
    <p>选 {requiredAreas} 个不同方面，每个至少通过 1 门。</p>
    <div className="elective-summary">
      已通过 {passed} 门
      <strong data-complete={!remaining}>{remaining ? '还差 ' + remaining + ' 个方面' : '已达标'}</strong>
    </div>
    {[...areas].map(([name, count]) =>
      <button key={name} data-area={name} aria-pressed={name === area} onClick={() => select(name)}
        title={name === area ? '取消筛选' : '筛选' + name}>
        <span>{name}</span>
        <small data-passed={!!count}>
          {count ? <><CheckmarkCircleRegular fontSize={15} />{count} 门</> : remaining ? '未覆盖' : '可选'}
        </small>
      </button>)}
    {!!uncertain && <p>另有 {uncertain} 门课的方面或记录待确认，暂未计入。</p>}
  </section>
}

function CreditPanel({ plan, outline, assigned, children }: {
  plan: TrainingPlan, outline: Outline, assigned: boolean, children: ReactNode
}) {
  const requirements = groupRequirements(plan)
  const unclassified = !outline.requiredCount && !outline.electiveCount
  return (
    <aside className="study-credits">
      {children}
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
