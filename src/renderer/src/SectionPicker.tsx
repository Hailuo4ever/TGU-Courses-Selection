import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CalendarClockRegular } from '@fluentui/react-icons/headless/svg/calendar-clock'
import { CheckmarkRegular } from '@fluentui/react-icons/headless/svg/checkmark'
import { DismissRegular } from '@fluentui/react-icons/headless/svg/dismiss'
import { EditRegular } from '@fluentui/react-icons/headless/svg/edit'
import { PinOffRegular } from '@fluentui/react-icons/headless/svg/pin-off'
import { PinRegular } from '@fluentui/react-icons/headless/svg/pin'
import { SearchRegular } from '@fluentui/react-icons/headless/svg/search'
import { detectConflicts } from '../../shared/conflictEngine'
import { courseNameKey, courseNameStem } from '../../shared/courseName'
import { projectedAreas, requiredAreas } from '../../shared/publicElectives'
import type { StudyContext } from '../../shared/scheduleReview'
import type { CourseChoice } from '../../shared/sectionCatalog'
import { pinId, sectionOptions, shortSections, type Pins, type SectionOption } from '../../shared/sectionOptions'
import type { StudyCourse } from '../../shared/studyPlan'
import type { BellPeriod } from '../../shared/types'
import type { SaveSchedule } from './plans'
import { ScheduleReview } from './ScheduleReview'
import type { EditRequest } from './TrainingCourseEditor'
import { primary, secondary } from './session/Dialog'
import { conflictDetails, formatReportWeeks, locationOf, slotWeeks, slotClock, slotTime, when } from './workspace'

interface PickerProps {
  study: StudyContext
  initial: string
  onSave: SaveSchedule
  bells: BellPeriod[]
  pins: Pins
  onPins: (pins: Pins) => void
  choices: CourseChoice[]
  edit: (request: EditRequest) => void
}

export function SectionPicker(props: PickerProps) {
  const { catalog, semester } = props.study
  if (catalog.status === 'ready') return <Choices {...props} />
  const message = {
    missing: '连接教务账号，选择当前学期并同步课程。',
    different: '本地课程库（' + semester?.zxjxjhm + '）与所选学期不一致，请切换学期并同步课程。',
    unspecified: '先选择有开课数据的学期，再从左侧“未指定学期”查找课程。'
  }
  return <section className="panel picker-empty" role="status">
    <div className="empty-icon"><CalendarClockRegular fontSize={30} /></div>
    <h3>暂时无法匹配班次</h3><p>{message[catalog.status]}</p>
  </section>
}

function statusOf(options: SectionOption[], nearName: boolean) {
  const available = options.filter(o => o.state === 'available').length
  const blocked = options.filter(o => o.state === 'blocked').length
  const unknown = options.length - available - blocked
  const label = available ? available + ' 班可选' : blocked ? '无可行班次' : unknown ? '时间待定'
    : nearName ? '课程号未匹配' : '未查到开课'
  return { available, blocked, unknown, label, nearName }
}

function Choices({ study, bells, initial, pins, onPins, onSave, choices, edit }: PickerProps) {
  const { outline: { courses: rows }, extra, catalog, electives } = study
  const [review, setReview] = useState(false)
  const [showExtras, setExtras] = useState(false)
  const extras = showExtras && extra.length > 0
  const [chosen, setChosen] = useState(initial)
  const [query, setQuery] = useState('')
  const [onlyAvailable, setOnlyAvailable] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const courses = extras ? extra : rows
  const projected = extras ? projectedAreas(electives, extra, pins) : 0
  const options = useMemo(() => {
    const codes = new Set([...courses.map(row => row.kch), ...pins.keys()])
    const sections = Array.from(codes).flatMap(code => catalog.groups.get(code) ?? [])
    return sectionOptions(sections, pins, catalog.aliases)
  }, [courses, pins, catalog])
  const names = useMemo(() => new Map([...rows, ...extra].map(row => [row.kch, row.kcm])), [rows, extra])
  const list = useMemo(() => courses.map(row => {
    const group = options.get(row.kch) ?? []
    const area = extras && !row.conflict ? electives.byCode.get(row.kch) : undefined
    const label = area !== undefined ? '公选' : row.kind === '待确认' ? row.kind : row.attribute
    return { ...row, area, kindLabel: label, group, ...statusOf(group, catalog.unmatched.has(row.kch)) }
  }), [courses, options, catalog, electives, extras])
  const keyword = courseNameKey(query)
  const stem = courseNameStem(query)
  const visible = list.filter(row => (!onlyAvailable || row.available) &&
    (courseNameKey(row.kcm).includes(stem) ||
      [row.kch, ...row.groups, row.area ?? ''].some(value => courseNameKey(value).includes(keyword))))
  const active = visible.find(row => row.kch === chosen) ?? visible.find(row => row.available) ?? visible[0]
  const related = useMemo(() => {
    if (!active) return []
    const name = courseNameStem(active.kcm)
    return choices.filter(c => (catalog.aliases.get(c.kch) ?? c.kch) !== active.kch &&
      courseNameKey(c.kcm).includes(name))
  }, [active, choices, catalog])
  const selected = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const current = selected.current
    if (!current?.parentElement) return
    const reveal = () => current.scrollIntoView({ block: 'nearest' })
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(current.parentElement)
    return () => observer.disconnect()
  }, [active?.kch, extras, query, onlyAvailable])

  function visit(code: string, other: boolean) {
    setExtras(other)
    setQuery('')
    setOnlyAvailable(false)
    setChosen(code)
  }

  function update(code: string, lock: string | null | undefined) {
    const next = new Map(pins)
    if (lock === undefined) next.delete(code)
    else next.set(code, lock)
    onPins(next)
  }

  return <>
    <div className="panel pin-bar">
      <strong><PinRegular fontSize={17} />临时固定{pins.size > 0 && ' ' + pins.size + ' 门'}</strong>
      {!pins.size ? <span>可固定整门课程或指定班次</span>
        : <>
          <div className="pin-list">
            {[...pins].map(([code, id]) => {
              const locked = options.get(code)?.find(o => pinId(code, o.section) === id)?.section
              const label = locked ? locked.kcm + ' · ' + locked.kxh + ' 班' : names.get(code) + ' · 任意班'
              return <div className="pin-chip" data-pin={code} key={code}>
                <button title={label} onClick={() => visit(code, !rows.some(row => row.kch === code))}>{label}</button>
                <button data-action="unpin" aria-label={'解除固定' + label} onClick={() => update(code, undefined)}>
                  <DismissRegular fontSize={14} />
                </button>
              </div>
            })}
          </div>
          <button className="text-button" data-action="clear-pins" onClick={() => onPins(new Map())}>
            <PinOffRegular fontSize={14} />全部解除
          </button>
        </>}
      <button data-action="generate-schedule" className={primary} onClick={() => setReview(true)}>
        <CalendarClockRegular fontSize={16} />生成课表
      </button>
    </div>
    {review && <ScheduleReview study={study} bells={bells} onClose={() => setReview(false)}
      draft={{ pins, onSave, adjust: code => {
        setReview(false)
        visit(code, !rows.some(row => row.kch === code))
      } }} />}
    <div className="picker-grid">
      <section className="panel picker-index">
        {!!extra.length && <nav aria-label="课程范围">
          <button aria-pressed={!extras} onClick={() => visit('', false)}>学期计划 · {rows.length}</button>
          <button aria-pressed={extras} onClick={() => visit('', true)}>未指定学期 · {extra.length}</button>
        </nav>}
        {extras && electives.byCode.size > 0 && <p className="picker-electives">
          公选已覆盖 {Math.min(electives.covered, requiredAreas)} / {requiredAreas} 个方面
          {electives.remaining > 0 && projected > electives.covered &&
            <b> · 固定后预计 {Math.min(projected, requiredAreas)} / {requiredAreas}</b>}
        </p>}
        <label className="study-search">
          <SearchRegular fontSize={18} /><input type="search" aria-label="查找待选课程" placeholder="课程名、课程号、课组"
            value={query} onChange={e => setQuery(e.target.value)} />
        </label>
        <div className="picker-count">
          <span aria-live="polite">{list.filter(row => row.available).length} / {list.length} 门可选</span>
          <label><input type="checkbox" checked={onlyAvailable}
            onChange={e => setOnlyAvailable(e.target.checked)} />仅看可选</label>
        </div>
        <div className="picker-courses">
          {visible.map(row => <button key={row.kch} data-pick-course={row.kch} ref={row === active ? selected : null}
            aria-pressed={row === active} onClick={() => setChosen(row.kch)}>
            <span>
              <b>{pins.has(row.kch) && <PinRegular fontSize={13} />}{row.kcm}</b>
              <small><code>{row.kch}</code> · {row.kindLabel} · {row.xf} 学分{row.status === '已修读及格' && ' · 已通过'}</small>
              {row.area !== undefined && <small>{row.area ?? '方面待确认'}{row.area && !!electives.areas.get(row.area) && ' · 已覆盖'}</small>}
            </span>
            <span data-available={!!row.available}>{typeof pins.get(row.kch) === 'string' ? '已固定班次' : row.label}</span>
          </button>)}
          {!visible.length && <p className="study-blank">没有符合条件的课程</p>}
        </div>
      </section>
      {active ? <SectionList key={active.kch} course={active} bells={bells} lock={pins.get(active.kch)}
        related={related} edit={choice => edit({ row: active, term: extras ? '' : study.term, choice,
          onApplied: code => visit(code, extras) })}
        showAll={showAll} setShowAll={setShowAll} choose={lock => update(active.kch, lock)} />
        : <section className="panel picker-empty">请调整课程范围或搜索条件</section>}
    </div>
  </>
}

interface SectionListProps {
  course: StudyCourse & ReturnType<typeof statusOf> & { group: SectionOption[] }
  bells: BellPeriod[]
  lock: string | null | undefined
  showAll: boolean
  setShowAll: (show: boolean) => void
  choose: (lock?: string | null) => void
  related: CourseChoice[]
  edit: (choice?: CourseChoice) => void
}

function SectionList({ course, bells, lock, showAll, setShowAll, choose, related, edit }: SectionListProps) {
  const { kcm, kch, xf, group, available, blocked, unknown } = course
  const short = useMemo(() => shortSections(group.map(o => o.section)), [group])
  const [query, setQuery] = useState('')
  const keyword = courseNameKey(query)
  const stem = courseNameStem(query)
  const visible = group.filter(({ state, section: s }) => (showAll || state === 'available') &&
    (courseNameKey(s.kcm).includes(stem) ||
      [s.kch, s.kxh, s.teachers_norm, ...s.slots.map(slotTime)].some(value => courseNameKey(value).includes(keyword))))
  const list = useRef<HTMLDivElement>(null)
  const locked = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (locked.current) locked.current.scrollIntoView({ block: 'nearest' })
    else if (list.current) list.current.scrollTop = 0
  }, [query, showAll])
  return <section className="panel picker-detail">
    <div className="picker-heading">
      <div>
        <h3>{kcm} <code>{kch}</code>
          <button className="icon-button" title="编辑课程" aria-label={'编辑' + kcm}
            data-action="edit-picked-course" onClick={() => edit()}><EditRegular fontSize={17} /></button>
        </h3>
        <p>{xf} 学分
          {typeof lock === 'string'
            ? <b>{available > 1 ? (available - 1) + ' 个可换班次' : '已固定班次'}</b>
            : available > 0 && <b>{available} 个可选</b>}
          {blocked > 0 && <span>{blocked} 个冲突</span>}
          {unknown > 0 && <span>{unknown} 个时间待定</span>}
        </p>
      </div>
      <button className={lock === undefined ? primary : secondary} data-action="pin-course"
        disabled={!available} onClick={() => choose(lock === null ? undefined : null)}>
        {lock === null ? <PinOffRegular fontSize={15} /> : <PinRegular fontSize={15} />}
        {lock === null ? '解除固定' : lock === undefined ? '固定课程' : '放宽为任意班'}
      </button>
    </div>
    {!!related.length && <div className="related-courses">
      <span>相近课程 · 点击替换</span>
      <div>
        {related.map(item => <button key={JSON.stringify([item.kch, item.kcm, item.xf])}
          data-related-course={item.kch} title="查看并替换培养方案中的课程" onClick={() => edit(item)}>
          {item.kcm} · {item.kch} · {item.xf} 学分 · {item.count} 个班次
        </button>)}
      </div>
    </div>}
    {!!group.length && <div className="picker-tools">
      <label className="study-search">
        <SearchRegular fontSize={18} /><input type="search" aria-label="搜索班次" placeholder="教师、班号、星期、项目"
          value={query} onChange={e => setQuery(e.target.value)} />
      </label>
      <label><input type="checkbox" data-action="show-unavailable" checked={showAll}
        onChange={e => setShowAll(e.target.checked)} />显示冲突和待定</label>
    </div>}
    <div className="section-list" ref={list}>
      {!visible.length && <div className="study-blank" role="status">
        {!group.length ? course.nearName
          ? '原课程号没有开课记录。核对后可点击上方相近课程，替换个人培养方案中的课程。'
          : '未查到本学期班次，请核对开课通知和同步时间。'
          : !showAll && !available ? <>{blocked ? '暂无与固定课程兼容的班次。' : '教务尚未公布完整上课时间。'}
            <button className="text-button" onClick={() => setShowAll(true)}>查看全部班次</button></>
          : '没有匹配的班次，请调整搜索或显示条件。'}
      </div>}
      {visible.map(option => {
        const s = option.section
        const id = pinId(kch, s)
        const fixed = id === lock
        const enabled = option.state === 'available'
        return <article key={id} ref={fixed ? locked : null} data-pick-section={s.kch + '-' + s.kxh}
          data-state={option.state} data-fixed={fixed}>
          <header>
            <strong>{s.kxh} 班</strong>
            <b>{s.kcm !== kcm && <>{s.kcm} · </>}{s.teachers_norm || '教师待定'}
              {s.kch !== kch && <code> {s.kch}</code>}</b>
            <button data-action="pin-section" disabled={!enabled} onClick={() => choose(fixed ? undefined : id)}>
              {fixed && <CheckmarkRegular fontSize={14} />}
              {!enabled ? option.state === 'blocked' ? '时间冲突' : '时间待定'
                : fixed ? '已固定 · 解除' : typeof lock === 'string' ? '换到此班' : '固定此班'}
            </button>
          </header>
          {s.slots.map((slot, i) => <div key={i} className="section-time">
            <span>{slotTime(slot)} <small>{slotClock(slot, bells)}</small></span>
            <span>{slotWeeks(slot)}</span>
            <span>{locationOf(slot)}</span>
          </div>)}
          {short.has(s) && <p>全学期只排了 {short.get(s)} 节，明显少于同课其他班，请核实是否适用。</p>}
          <OptionNote option={option} />
        </article>
      })}
    </div>
    <footer>临时固定不修改已存课表。选课资格和余量以教务为准。</footer>
  </section>
}

function OptionNote({ option }: { option: SectionOption }) {
  const { section, state, blockers, partners } = option
  if (state === 'unknown') return <p>缺少完整的上课周次或节次，暂不能判断冲突。</p>
  if (state === 'blocked') {
    const detail = conflictDetails(section, blockers.slice(0, 1))[0]
    return <p>{detail ?? '没有能让全部固定课程都避开时间冲突的组合。'}
      {blockers.length > 1 && '，该课其余时间也冲突。'}</p>
  }
  if (!partners.length) return null
  const warnings = partners.flatMap(other => detectConflicts([section, other])
    .filter(r => r.type === 'CROSS_CAMPUS_WARNING')
    .map(r => other.kcm + ' ' + other.kxh + ' 班 · ' + formatReportWeeks(r.weeks) + ' · ' +
      when(r.skxq, r.startPeriod, r.endPeriod)))
  return <>
    {!!warnings.length && <p>此搭配需跨校区连堂，注意通行时间。{warnings.join('、')}</p>}
    <details>
      <summary>查看一种可行搭配</summary>
      {partners.map(other => other.kcm + ' ' + other.kxh + ' 班').join('、')}
    </details>
  </>
}
