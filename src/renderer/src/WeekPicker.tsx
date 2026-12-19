import { useState } from 'react'
import { ChevronLeftRegular } from '@fluentui/react-icons/headless/svg/chevron-left'
import { ChevronRightRegular } from '@fluentui/react-icons/headless/svg/chevron-right'
import type { ActiveWeek } from '../../shared/types'
import { WEEK_COUNT } from '../../shared/weekBitmask'

interface WeekPickerProps {
  week: ActiveWeek
  onWeek: (week: ActiveWeek) => void
  disabled?: boolean
}

export function WeekPicker({ week, onWeek, disabled }: WeekPickerProps) {
  const [lastWeek, setLastWeek] = useState(1)
  return (
    <div className="week-picker">
      <div role="group" aria-label="课表视图" className="week-modes">
        <button type="button" data-action="semester-mode" aria-pressed={week === null}
          disabled={disabled} onClick={() => {
            if (week !== null) { setLastWeek(week); onWeek(null) }
          }}>学期课表</button>
        <button type="button" data-action="week-mode" aria-pressed={week !== null}
          disabled={disabled} onClick={() => onWeek(week ?? lastWeek)}>周课表</button>
      </div>
      {week !== null && <div className="week-jump">
        <button type="button" data-action="prev-week" aria-label="上一周" disabled={disabled || week <= 1}
          onClick={() => onWeek(week - 1)}><ChevronLeftRegular fontSize={16} /></button>
        <select aria-label="教学周" value={week} disabled={disabled}
          onChange={e => onWeek(Number(e.target.value))}>
          {Array.from({ length: WEEK_COUNT }, (_, i) => <option key={i} value={i + 1}>第 {i + 1} 周</option>)}
        </select>
        <button type="button" data-action="next-week" aria-label="下一周" disabled={disabled || week >= WEEK_COUNT}
          onClick={() => onWeek(week + 1)}><ChevronRightRegular fontSize={16} /></button>
      </div>}
    </div>
  )
}
