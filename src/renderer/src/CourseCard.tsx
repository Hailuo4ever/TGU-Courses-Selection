import { memo } from 'react'
import { useDraggable } from '@dnd-kit/core'
import { Minus, Plus } from 'lucide-react'
import type { BellPeriod, CourseSection } from '../../shared/types'
import { hasWeek } from '../../shared/weekBitmask'
import { campuses, locationOf, slotWeeks, sectionId, slotClock, weekdays, type ChangePlan, type PlanSummary } from './workspace'

interface CardProps {
  course: CourseSection
  bells: BellPeriod[]
  summary: PlanSummary
  disabled: boolean
  changePlan: ChangePlan
}

export const CourseCard = memo(function CourseCard({ course, bells, summary, disabled, changePlan }: CardProps) {
  const added = summary.hasSection(course)
  const { kcm, kch, kxh, xf, teachers_norm, slots } = course
  const { activeWeek } = summary
  const draggable = !disabled && !added
  const { listeners, setNodeRef, isDragging } = useDraggable({ id: sectionId(course), disabled: !draggable })

  const meetings = new Map<string, { time: string, rooms: Set<string>, details: Set<string> }>()
  for (const slot of slots) {
    if (activeWeek !== null && !hasWeek(slot.skzc, activeWeek)) continue
    const time = weekdays[slot.skxq - 1] + ' ' + (slotClock(slot, bells) || '时间待定')
    const id = [slot.skxq, slot.skjc, slot.cxjc].join('-')
    const entry = meetings.get(id) ?? { time, rooms: new Set<string>(), details: new Set<string>() }
    const campus = slot.xqm || campuses[slot.xqh]
    entry.rooms.add([campus, slot.jasm || slot.jxlm].filter(Boolean).join(' ') || '地点待定')
    entry.details.add([slotWeeks(slot), locationOf(slot)].join(' · '))
    meetings.set(id, entry)
  }

  return (
    <article className="course-card" data-course={kch + '-' + kxh} data-added={added}
      ref={setNodeRef} data-draggable={draggable} data-dragging={isDragging}
      onPointerDown={event => {
        if ((event.target as Element).closest('button')) return
        listeners?.onPointerDown(event)
      }}>
      <div className="course-heading">
        <h3>{kcm}</h3>
        <code>{kch} - {kxh}</code>
      </div>
      <div className="metadata">
        <span>{teachers_norm || '教师待定'}</span>
        <span>{xf} 学分</span>
      </div>
      <button className="plan-button" data-action="toggle" disabled={disabled}
        title={added ? '移出方案' : '加入方案'} aria-label={(added ? '移出方案 ' : '加入方案 ') + kcm + ' ' + kxh + ' 班'}
        onClick={() => changePlan(course, added ? 'remove' : 'add')}>
        {added ? <Minus size={16} /> : <Plus size={16} />}
      </button>
      {Array.from(meetings, ([id, { time, rooms, details }]) => (
        <div className="schedule-line" key={id} title={time + '\n' + [...details].join('\n')}>
          <span>{time}</span>
          <span>{[...rooms].join(' / ')}</span>
        </div>
      ))}
      {!meetings.size && <div className="schedule-line">
        <span>{slots.length ? `第 ${activeWeek} 周无课` : '无固定排课时间'}</span>
      </div>}
    </article>
  )
})
