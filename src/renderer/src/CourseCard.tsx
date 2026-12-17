import { memo } from 'react'
import { useDraggable } from '@dnd-kit/core'
import { Clock3, GripVertical, MapPin, Minus, Plus, UserRound } from 'lucide-react'
import type { BellPeriod, CourseSection } from '../../shared/types'
import { formatWeeks, hasWeek } from '../../shared/weekBitmask'
import { locationOf, sectionId, slotClock, weekdays, type ChangePlan, type PlanSummary } from './workspace'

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

  // 同一时段、同一地点可能按任课教师返回多条记录。
  const meetings = new Map<string, { time: string, location: string }>()
  for (const slot of slots) {
    if (activeWeek !== null && !hasWeek(slot.skzc, activeWeek)) continue
    const clock = slotClock(slot, bells) || '时间待定'
    const time = `${weekdays[slot.skxq - 1]} ${clock} · ${slot.zcsm || formatWeeks(slot.skzc)}`
    const location = locationOf(slot)
    meetings.set(JSON.stringify([time, location]), { time, location })
  }

  return (
    <article className="panel course-card" data-course={kch + '-' + kxh} data-added={added}
      ref={setNodeRef} data-draggable={draggable} data-dragging={isDragging}
      onPointerDown={event => {
        if ((event.target as Element).closest('button')) return
        listeners?.onPointerDown(event)
      }}>
      <div className="course-heading">
        <h3>
          {draggable && <GripVertical className="drag-handle" size={16} aria-label="拖入课表预览" />}
          {kcm}
        </h3>
        <code>[{kch} - {kxh}]</code>
      </div>
      <div className="metadata">
        <span><UserRound size={14} />{teachers_norm || '教师待定'}</span>
        <span>{xf} 学分</span>
      </div>
      <button className="plan-button" data-action="toggle" disabled={disabled}
        onClick={() => changePlan(course, added ? 'remove' : 'add')}>
        {added ? <><Minus size={16} />移出方案</> : <><Plus size={16} />加入方案</>}
      </button>
      {Array.from(meetings, ([key, { time, location }]) => (
        <div className="schedule-line" key={key}>
          <span><Clock3 size={14} />{time}</span>
          <span><MapPin size={14} />{location}</span>
        </div>
      ))}
      {!meetings.size && (
        <div className="schedule-line">
          <span><Clock3 size={14} />{slots.length ? `第 ${activeWeek} 周无课` : '无固定排课时间'}</span>
        </div>
      )}
    </article>
  )
})
