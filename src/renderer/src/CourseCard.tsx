import { memo, useId, useState } from 'react'
import { useDraggable } from '@dnd-kit/core'
import { Check, ChevronDown, Clock3, ClockAlert, GripVertical, MapPin, Minus, Plus, UserRound, UsersRound } from 'lucide-react'
import type { BellPeriod, CourseSection } from '../../shared/types'
import { hasWeek } from '../../shared/weekBitmask'
import { conflictDetails, locationOf, sectionId, slotClock, slotTime, type ChangePlan, type PlanSummary } from './workspace'

interface CardProps {
  course: CourseSection
  bells: BellPeriod[]
  summary: PlanSummary
  disabled: boolean
  changePlan: ChangePlan
}

function Details({ course, bells, conflicts, id }: Pick<CardProps, 'course' | 'bells'> & {
  conflicts: string[], id: string
}) {
  return (
    <div id={id} className="course-details" data-details>
      {conflicts.length > 0 && (
        <div className="conflicts" data-conflicts>
          {conflicts.map((text, i) => <p key={i}>{text}</p>)}
        </div>
      )}
      <p><b>上课班级</b>{course.bjh || '未指定'}</p>
      {course.slots.map((slot, i) => (
        <div key={i} className="meeting">
          <span>{slot.zcsm}</span>
          <span>{slotTime(slot)} <small>{slotClock(slot, bells)}</small></span>
          <span>{locationOf(slot)}</span>
          <span>{slot.jsm || course.teachers_norm || '教师待定'}</span>
        </div>
      ))}
    </div>
  )
}

export const CourseCard = memo(function CourseCard({ course, bells, summary, disabled, changePlan }: CardProps) {
  const [expanded, setExpanded] = useState(false)
  const id = useId()
  const { added, duplicate, conflict } = summary.statusOf(course)
  const { kcm, kch, kxh, xf, teachers_norm, kkxsm, kclbmc, kslxmc, slots } = course
  const { activeWeek } = summary
  const first = activeWeek === null ? slots[0] : slots.find(s => hasWeek(s.skzc, activeWeek))
  const draggable = !disabled && !added
  const { listeners, setNodeRef, isDragging } = useDraggable({ id: sectionId(course), disabled: !draggable })

  return (
    <article className="panel course-card" data-course={kch + '-' + kxh} data-added={added}
      ref={setNodeRef} data-draggable={draggable} data-dragging={isDragging}
      onPointerDown={event => {
        if ((event.target as Element).closest('button')) return
        listeners?.onPointerDown(event)
      }}>
      <div className="card-main">
        <div className="course-heading">
          {draggable && <GripVertical className="drag-handle" size={16} aria-label="拖入课表预览" />}
          <h3>{kcm}</h3>
          <code>[{kch} - {kxh}]</code>
          {added && <span className="badge added"><Check size={13} />已加入当前方案</span>}
          {conflict && (
            <button className="badge collision" onClick={() => setExpanded(!expanded)}
              aria-expanded={expanded} aria-controls={id} title="查看冲突课程与具体周次">
              <ClockAlert size={13} />时间冲突
            </button>
          )}
          {duplicate.length > 0 && <span className="badge duplicate">同课程号已选 {duplicate.join('、')} 班</span>}
        </div>
        <div className="metadata">
          <span><UserRound size={14} />{teachers_norm || '教师待定'}</span>
          <span>{xf} 学分</span>
          <span>{kslxmc || '考核待定'}</span>
          <span>{kkxsm || course.kkxsh || '院系待定'}</span>
          <span>{kclbmc || course.kclbdm || '类别待定'}</span>
        </div>
        <div className="schedule-line">
          <span><Clock3 size={14} />{first ? slotTime(first) + ' · ' + first.zcsm
            : slots.length ? `第 ${activeWeek} 周无课` : '无固定排课时间'}</span>
          {first && <span><MapPin size={14} />{locationOf(first)}</span>}
          <button data-action="details" className="details-button" aria-expanded={expanded}
            aria-controls={id} onClick={() => setExpanded(!expanded)}>
            {expanded ? '收起详情' : slots.length > 1 ? '共 ' + slots.length + ' 段' : '查看详情'}
            <ChevronDown size={14} />
          </button>
        </div>
      </div>
      <div className="card-side">
        <div className="enrollment"><UsersRound size={14} />已选人数 {course.xss ?? '未知'}</div>
        <button className="plan-button" data-action="toggle" disabled={disabled}
          onClick={() => changePlan(course, added ? 'remove' : 'add')}>
          {added ? <><Minus size={16} />移出方案</> : <><Plus size={16} />加入方案</>}
        </button>
      </div>
      {expanded && <Details id={id} course={course} bells={bells}
        conflicts={conflict ? conflictDetails(course, summary.selected, activeWeek) : []} />}
    </article>
  )
})
