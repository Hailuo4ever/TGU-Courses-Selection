import { Fragment, useLayoutEffect, useRef } from 'react'
import { ClockAlert, Moon, Sun, Sunrise } from 'lucide-react'
import type { ActiveWeek, BellPeriod, ConflictReport, CourseKey } from '../../shared/types'
import { compactSegments, courseTheme, matchesReport, type TimetableBlock } from './timetable'
import { reportDescription } from './PlanDetails'
import { locationOf, weekdays, when } from './workspace'

const dayParts = {
  morning: { label: '上午', Icon: Sunrise },
  afternoon: { label: '下午', Icon: Sun },
  evening: { label: '晚上', Icon: Moon }
}

interface GridProps {
  activeWeek: ActiveWeek
  blocks: TimetableBlock[]
  lanesByDay: number[]
  bells: BellPeriod[]
  highlight: ConflictReport | null
  inspect: (key: CourseKey) => void
}

function Block({ block, highlighted, inspect }: {
  block: TimetableBlock
  highlighted: boolean
  inspect: GridProps['inspect']
}) {
  const { course, day, start, end, slots, lane, laneCount, ghost, conflicts } = block
  const code = course.kch + '-' + course.kxh
  const title = [
    course.kcm + ' · ' + code, course.teachers_norm, when(day, start, end),
    ...slots.map(s => s.zcsm + ' · ' + locationOf(s)), ...conflicts.map(reportDescription)
  ].filter(Boolean).join('\n')
  const opponents = [...new Set(conflicts.map(c => c.courses[1].kcm + ' ' + c.courses[1].kxh + ' 班'))]
  const segments = compactSegments(slots)
  const copy = (
    <>
      <strong>{conflicts.length > 0 && <ClockAlert size={13} aria-label="时间冲突" />}{course.kcm}</strong>
      {ghost && opponents.length > 0
        ? <span className="opponent">与{opponents.join('、')}冲突</span>
        : segments.map(({ weeks, room }, i) => (
          <span className="segment" key={i}>
            <span>{weeks}</span> <span>{room}</span>
          </span>
        ))}
      <small>{course.teachers_norm || '教师待定'} · {course.kxh}班</small>
    </>
  )
  return (
    <div className="slot-block" title={title} data-theme={courseTheme(course)} data-lanes={laneCount}
      data-plan-course={ghost ? undefined : code} data-ghost={ghost ? code : undefined}
      data-conflict={!!conflicts.length} data-highlighted={highlighted}
      style={{
        gridColumn: day + 1, gridRow: `${start + 1} / ${end + 2}`,
        width: `calc(${100 / laneCount}% - 5px)`,
        marginInlineStart: `calc(${100 * lane / laneCount}% + 3px)`
      }}>
      {ghost ? <div className="slot-content">{copy}</div> : (
        <button data-action="inspect" className="slot-content" onClick={() => inspect(course)}
          aria-label={title}>{copy}</button>
      )}
    </div>
  )
}

export function TimetableGrid({ blocks, lanesByDay, bells, highlight, inspect, activeWeek }: GridProps) {
  const grid = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!highlight) return
    grid.current?.querySelector('[data-highlighted=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [highlight])
  // 密集日按并排的最多班次数分配空间。极端密度只横滚网格，冻结星期和作息列。
  const columns = lanesByDay.map((n, i) => {
    const daily = blocks.filter(b => b.day === i + 1)
    const weight = !daily.length ? 0.72 : daily.some(b => b.slots.length > 1) ? 1.12 * n : n
    return `minmax(${n * 54}px, ${weight}fr)`
  })
  return (
    <div className="timetable-scroll" ref={grid} role="region" aria-label={activeWeek ? `第 ${activeWeek} 周课表` : '全学期课表'}
      style={{ gridTemplateColumns: 'var(--clock-width) ' + columns.join(' ') }}>
      <div className="day-heading axis">节次</div>
      {weekdays.map((name, i) => (
        <div className="day-heading" key={name} data-weekend={i >= 5}>{name}</div>
      ))}
      {bells.map(({ period, start_time, end_time, day_part }) => {
        const { label, Icon } = dayParts[day_part]
        const first = period === 1 || period === 5 || period === 9
        return (
          <Fragment key={period}>
            <div className="bell axis" data-break={first && period !== 1} style={{ gridRow: period + 1 }}>
              <b>{first && <Icon size={13} aria-label={label} />}第 {period} 节</b>
              <span>{start_time}–{end_time}</span>
            </div>
            {weekdays.map((name, i) => (
              <div key={name} data-cell={`${i + 1}-${period}`} data-weekend={i >= 5}
                data-break={first && period !== 1} style={{ gridColumn: i + 2, gridRow: period + 1 }} />
            ))}
          </Fragment>
        )
      })}
      {blocks.map(block => <Block key={block.id} block={block}
        highlighted={matchesReport(block, highlight)} inspect={inspect} />)}
    </div>
  )
}
