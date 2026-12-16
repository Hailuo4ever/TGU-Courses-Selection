import { useMemo, useState } from 'react'
import { DndContext, PointerSensor, pointerWithin, useSensor, useSensors } from '@dnd-kit/core'
import { BookOpen } from 'lucide-react'
import type { ActiveWeek, ConflictReport, CourseSection } from '../../shared/types'
import type { ManagePlan } from './plans'
import { CourseSearch } from './CourseSearch'
import { Diagnostics } from './PlanDetails'
import { PlanOverview, planTarget } from './PlanOverview'
import { sectionId, summarizePlan, type ChangePlan, type Workspace } from './workspace'

interface PlannerProps {
  data: Workspace
  pending: string | null
  changePlan: ChangePlan
  managePlan: ManagePlan
  saveFailed: boolean
}

export function Planner({ data, pending, changePlan, managePlan, saveFailed }: PlannerProps) {
  const { semester, plan, plans, courses, items, bells, dictionaries } = data
  const [activeWeek, setActiveWeek] = useState<ActiveWeek>(null)
  const catalog = useMemo(() => new Map(courses.map(c => [sectionId(c), c])), [courses])
  const summary = useMemo(() => summarizePlan(catalog, items, activeWeek), [catalog, items, activeWeek])
  const [dragging, setDragging] = useState<CourseSection | null>(null)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))
  const [diagnosing, setDiagnosing] = useState(false)
  const [highlight, setHighlight] = useState<ConflictReport | null>(null)
  const [search, setSearch] = useState({ revision: 0, kch: '' })

  function closeDiagnostics() {
    setDiagnosing(false)
    setHighlight(null)
  }

  function showAlternatives(kch: string) {
    closeDiagnostics()
    // 开始一次新检索，连同折叠、分页、院系输入和所有附加条件一起重置。
    setSearch(previous => ({ kch, revision: previous.revision + 1 }))
  }

  return (
    <DndContext sensors={sensors} collisionDetection={pointerWithin} autoScroll={false}
      onDragStart={({ active }) => setDragging(catalog.get(String(active.id)) ?? null)}
      onDragCancel={() => setDragging(null)}
      onDragEnd={({ over }) => {
        if (dragging && over?.id === planTarget) changePlan(dragging, 'add')
        setDragging(null)
      }}>
      <main className="workspace" data-dragging={!!dragging}>
        {semester ? (
          <div className="search-pane">
            <CourseSearch key={semester.synced_at + ':' + search.revision} initialCode={search.kch} courses={courses} bells={bells}
              dictionaries={dictionaries} summary={summary} canEdit={!!plan}
              pending={pending} changePlan={changePlan} />
            {diagnosing && <Diagnostics reports={summary.reports} activeWeek={activeWeek} missing={summary.missing}
              bells={bells} onHighlight={setHighlight}
              onClose={closeDiagnostics} />}
          </div>
        ) : (
          <section className="panel onboarding">
            <div className="empty-icon"><BookOpen size={30} /></div>
            <h2>首次同步课程</h2>
            <p>连接教务账号后，点击「同步最新学期课程」。</p>
            <p>同步后可离线查课、检查冲突和规划课表。</p>
          </section>
        )}
        <PlanOverview plan={plan} plans={plans} semester={semester} managePlan={managePlan}
          onWeek={setActiveWeek} bells={bells} summary={summary} changePlan={changePlan}
          pending={pending} saveFailed={saveFailed} dragging={dragging} onAlternatives={showAlternatives}
          diagnosing={diagnosing} onDiagnostics={diagnosing ? closeDiagnostics : () => setDiagnosing(true)}
          highlight={highlight && summary.reports.includes(highlight) ? highlight : null} />
      </main>
    </DndContext>
  )
}
