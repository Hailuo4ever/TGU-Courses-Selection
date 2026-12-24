import { useMemo, useState } from 'react'
import { DndContext, PointerSensor, pointerWithin, useSensor, useSensors } from '@dnd-kit/core'
import { BookOpenRegular } from '@fluentui/react-icons/headless/svg/book-open'
import { CalendarMonthRegular } from '@fluentui/react-icons/headless/svg/calendar-month'
import { PersonRegular } from '@fluentui/react-icons/headless/svg/person'
import { parseAcademicTerm } from '../../shared/academicTerm'
import { studyContext } from '../../shared/scheduleReview'
import { plannedSections } from '../../shared/sectionCatalog'
import { studyTerms } from '../../shared/studyPlan'
import type { ActiveWeek, ConflictReport, CourseSection, TrainingPlan } from '../../shared/types'
import type { ManagePlan } from './plans'
import { CourseSearch } from './CourseSearch'
import { Diagnostics } from './PlanDetails'
import { PlanOverview, planTarget } from './PlanOverview'
import { ScheduleReview } from './ScheduleReview'
import { primary } from './session/Dialog'
import type { CourseAccess } from './session/SessionBar'
import { sectionId, summarizePlan, type ChangePlan, type Workspace } from './workspace'

interface PlannerProps {
  data: Workspace
  access: CourseAccess
  training: TrainingPlan | null
  pending: string | null
  changePlan: ChangePlan
  managePlan: ManagePlan
  saveFailed: boolean
}

export function Planner({ data, access, training, pending, changePlan, managePlan, saveFailed }: PlannerProps) {
  const { semester, plan, plans, courses, items, bells, dictionaries } = data
  const { authenticated, currentTerm, onSetup } = access
  const [activeWeek, setActiveWeek] = useState<ActiveWeek>(null)
  // 方案内教学班优先，其余本学期开课仍可检索。近似课名不改变课程归属。
  const candidates = useMemo(() => {
    if (!authenticated || !currentTerm || currentTerm !== semester?.zxjxjhh) return null
    const planned = training && plannedSections(currentTerm, training, courses)
    const codes = new Set(planned?.map(course => course.kch))
    const others = courses.filter(course => course.zxjxjhh === currentTerm && !codes.has(course.kch))
    return { courses: planned ? planned.concat(others) : others, planned }
  }, [authenticated, currentTerm, semester, training, courses])
  const catalog = useMemo(() => new Map(courses.map(c => [sectionId(c), c])), [courses])
  const study = useMemo(() => {
    if (!semester || !training) return null
    const term = parseAcademicTerm(semester.zxjxjhm) ?? parseAcademicTerm(semester.zxjxjhh)
    if (!term || !studyTerms(training).includes(term.key)) return null
    const context = studyContext(training, term.key, semester, courses)
    return context.catalog.status === 'ready' ? context : null
  }, [training, semester, courses])
  const [audit, setAudit] = useState(false)
  const summary = useMemo(() => summarizePlan(catalog, items, activeWeek, study?.catalog.aliases),
    [catalog, items, activeWeek, study])
  const [dragging, setDragging] = useState<CourseSection | null>(null)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))
  const [collapsed, setCollapsed] = useState(false)
  const [diagnosing, setDiagnosing] = useState(false)
  const [highlight, setHighlight] = useState<ConflictReport | null>(null)
  const [search, setSearch] = useState({ candidates, revision: 0, kch: '' })
  // 更换培养方案或课程库时，丢弃上一批教学班的分页、筛选和同号班次检索。
  if (search.candidates !== candidates) {
    setSearch({ candidates, revision: search.revision + 1, kch: '' })
  }

  function closeDiagnostics() {
    setDiagnosing(false)
    setHighlight(null)
  }

  function showAlternatives(kch: string) {
    closeDiagnostics()
    setCollapsed(false)
    // 开始一次新检索，连同折叠、分页、院系输入和所有附加条件一起重置。
    setSearch(previous => ({ candidates, kch, revision: previous.revision + 1 }))
  }

  return (
    <DndContext sensors={sensors} collisionDetection={pointerWithin} autoScroll={false}
      onDragStart={({ active }) => setDragging(catalog.get(String(active.id)) ?? null)}
      onDragCancel={() => setDragging(null)}
      onDragEnd={({ over }) => {
        if (dragging && over?.id === planTarget) changePlan(dragging, 'add')
        setDragging(null)
      }}>
      <main className="workspace" data-dragging={!!dragging} data-collapsed={collapsed}>
        <div className="search-pane" id="search-pane" hidden={collapsed}>
          {candidates ? (
            <CourseSearch key={search.revision} initialCode={search.kch} {...candidates} bells={bells}
              dictionaries={dictionaries} summary={summary} canEdit={!!plan}
              pending={pending} changePlan={changePlan} />
          ) : !diagnosing && (
            <section className="panel onboarding h-full" aria-label="课程列表">
              <div className="empty-icon"><BookOpenRegular fontSize={30} /></div>
              <h2>课程列表</h2>
              <p>{authenticated ? '选择学期后查看全部开课班次。' : '登录后选择学期，查看该学期的全部课程。'}</p>
              <button className={primary + ' mt-2'} onClick={onSetup} disabled={!!pending}>
                {authenticated ? <><CalendarMonthRegular fontSize={16} />选择当前学期</> : <><PersonRegular fontSize={16} />连接教务账号</>}
              </button>
            </section>
          )}
          {diagnosing && <Diagnostics reports={summary.reports} activeWeek={activeWeek} missing={summary.missing}
            bells={bells} catalog={catalog} onHighlight={setHighlight}
            onAlternatives={candidates ? showAlternatives : undefined}
            onClose={closeDiagnostics} />}
        </div>
        <PlanOverview collapsed={collapsed} study={study}
          toggleSearch={() => { closeDiagnostics(); setCollapsed(!collapsed) }}
          plan={plan} plans={plans} semester={semester} managePlan={managePlan}
          onAudit={study ? () => setAudit(true) : undefined}
          onWeek={setActiveWeek} bells={bells} summary={summary} changePlan={changePlan}
          pending={pending} saveFailed={saveFailed} dragging={dragging} onAlternatives={candidates ? showAlternatives : undefined}
          diagnosing={diagnosing} onDiagnostics={diagnosing ? closeDiagnostics : () => { setCollapsed(false); setDiagnosing(true) }}
          highlight={highlight && summary.reports.includes(highlight) ? highlight : null} />
        {audit && study && plan && <ScheduleReview study={study} bells={bells} onClose={() => setAudit(false)}
          saved={{ name: plan.name, sections: summary.selected, missing: items.filter(item => item.missing) }} />}
      </main>
    </DndContext>
  )
}
