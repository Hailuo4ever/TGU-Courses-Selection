import { memo, useId } from 'react'
import { useDraggable } from '@dnd-kit/core'
import { AddRegular } from '@fluentui/react-icons/headless/svg/add'
import { SubtractRegular } from '@fluentui/react-icons/headless/svg/subtract'
import type { BellPeriod, CourseSection } from '../../shared/types'
import { endPeriod } from '../../shared/conflictEngine'
import { hasWeek } from '../../shared/weekBitmask'
import { campuses, locationOf, slotWeeks, sectionId, slotClock, weekdays, type ChangePlan, type PlanSummary } from './workspace'

interface CardProps {
  course: CourseSection
  bells: BellPeriod[]
  summary: PlanSummary
  disabled: boolean
  showCode?: boolean
  changePlan: ChangePlan
}

export const CourseCard = memo(function CourseCard({ course, bells, summary, disabled, showCode, changePlan }: CardProps) {
  const added = summary.hasSection(course)
  const infoId = useId()
  const { kcm, kch, kxh, xf, teachers_norm, slots } = course
  const { activeWeek } = summary
  const draggable = !disabled && !added
  const { listeners, setNodeRef, isDragging } = useDraggable({ id: sectionId(course), disabled: !draggable })

  const meetings = new Map<string, { time: string, periods: string, rooms: Set<string>, details: Set<string> }>()
  for (const slot of slots) {
    if (activeWeek !== null && !hasWeek(slot.skzc, activeWeek)) continue
    const clock = slotClock(slot, bells)
    const time = weekdays[slot.skxq - 1] + ' ' + (clock || '时间待定')
    const id = [slot.skxq, slot.skjc, slot.cxjc].join('-')
    const end = endPeriod(slot)
    const periods = clock && `${weekdays[slot.skxq - 1]} ${slot.skjc}${end === slot.skjc ? '' : '–' + end} 节`
    const entry = meetings.get(id) ?? { time, periods, rooms: new Set<string>(), details: new Set<string>() }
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
      <div className="course-info" id={infoId}>
        <div className="course-heading" title={kcm + ' · ' + kch + '-' + kxh}>
          <h3>{kcm}</h3>
          <code className={showCode ? undefined : 'sr-only'}>{kch} - {kxh}</code>
        </div>
        <div className="metadata">
          <span>{teachers_norm || '教师待定'}</span> · {kxh} 班 · <span>{xf} 学分</span>
        </div>
        {Array.from(meetings, ([id, { time, periods, rooms, details }]) => (
          <div className="schedule-line" key={id} title={time + '\n' + [...details].join('\n')}>
            {periods && <span className="periods">{periods}</span>}
            <span className={periods ? 'sr-only' : undefined}>{time}</span>
            <span className="sr-only">{[...rooms].join(' / ')}</span>
          </div>
        ))}
        {!meetings.size && <div className="schedule-line">
          <span>{slots.length ? `第 ${activeWeek} 周无课` : '无固定排课时间'}</span>
        </div>}
      </div>
      <button className="plan-button" data-action="toggle" disabled={disabled} aria-describedby={infoId}
        title={added ? '移出方案' : '加入方案'} aria-label={(added ? '移出方案 ' : '加入方案 ') + kcm + ' ' + kxh + ' 班'}
        onClick={() => changePlan(course, added ? 'remove' : 'add')}>
        {added ? <SubtractRegular fontSize={16} /> : <AddRegular fontSize={16} />}
      </button>
    </article>
  )
})
