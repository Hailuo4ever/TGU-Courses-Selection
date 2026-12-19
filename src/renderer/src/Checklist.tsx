import { useEffect, useRef, useState } from 'react'
import { CheckmarkRegular } from '@fluentui/react-icons/headless/svg/checkmark'
import { ClipboardRegular } from '@fluentui/react-icons/headless/svg/clipboard'
import { CopyRegular } from '@fluentui/react-icons/headless/svg/copy'
import { WarningRegular } from '@fluentui/react-icons/headless/svg/warning'
import { detectConflicts } from '../../shared/conflictEngine'
import type { CourseSection } from '../../shared/types'
import { Dialog, primary } from './session/Dialog'
import { sectionId, slotTime, slotWeeks, type PlanSummary } from './workspace'

const headings = ['课程名', '课程号 (KCH)', '课序号 (KXH)', '学分', '教师', '排课时间']

function times(course: CourseSection) {
  const slots = course.slots.toSorted((a, b) =>
    a.skxq - b.skxq || a.skjc - b.skjc || a.skzc.indexOf('1') - b.skzc.indexOf('1'))
  return [...new Set(slots.map(s => slotTime(s) + ' · ' + slotWeeks(s)))]
}

export function checklistText(courses: CourseSection[]) {
  const rows = courses.map(c => [
    c.kcm, c.kch, c.kxh, String(c.xf), c.teachers_norm || '教师待定', times(c).join('、') || '无固定排课'
  ])
  return [headings, ...rows].map(row => row.map(cell => cell.replace(/[\r\n\t]+/g, ' ')).join('\t')).join('\n')
}

export function Checklist({ name, summary, onClose }: {
  name: string, summary: PlanSummary, onClose: () => void
}) {
  const { selected, missing } = summary
  // 清单用于整学期选课，不能漏掉当前周之外的风险。
  const reports = summary.activeWeek === null ? summary.reports : detectConflicts(selected)
  const hard = reports.filter(r => r.type === 'HARD_TIME_CONFLICT').length
  const duplicate = summary.duplicate
  const [feedback, setFeedback] = useState('')
  const timer = useRef<number>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  async function copy(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value)
      setFeedback(key)
    } catch {
      setFeedback('error')
    }
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setFeedback(''), 1800)
  }

  function code(course: CourseSection, field: 'kch' | 'kxh') {
    const key = sectionId(course) + field
    const label = field === 'kch' ? '复制课程号' : '复制课序号'
    const copied = feedback === key
    return (
      <td>
        <button data-action={'copy-' + field} aria-label={label + ' ' + course[field]} title={label} data-copied={copied}
          onClick={() => copy(key, course[field])}>
          {copied ? <><CheckmarkRegular fontSize={14} />已复制</> : <><code>{course[field]}</code><CopyRegular fontSize={13} /></>}
        </button>
      </td>
    )
  }

  return (
    <Dialog title="选课清单" onClose={onClose}>
      <div className="checklist-info">
        <strong>{name}</strong> · {summary.uniqueCredits} 学分
      </div>
      {(hard > 0 || duplicate > 0) && (
        <div className="checklist-risk" role="alert">
          <WarningRegular fontSize={17} />全学期风险
          {hard > 0 && <b>硬时间冲突 {hard} 组</b>}
          {duplicate > 0 && <b>同课程号重复 {duplicate} 组</b>}
        </div>
      )}
      {missing > 0 && <p className="mb-3 text-(color:--warning)">已略过 {missing} 个停开或缺失的班次。</p>}
      <div className="checklist-table">
        {selected.length ? (
          <table aria-label="全学期选课清单">
            <thead><tr>{headings.map(label => <th key={label} scope="col" title={label}>{label.split(' ')[0]}</th>)}</tr></thead>
            <tbody>{selected.map(course => (
              <tr key={sectionId(course)} data-section={course.kch + '-' + course.kxh}>
                <th scope="row">{course.kcm}</th>
                {code(course, 'kch')}
                {code(course, 'kxh')}
                <td>{course.xf}</td>
                <td>{course.teachers_norm || '教师待定'}</td>
                <td>{course.slots.length
                  ? times(course).map(line => <p key={line}>{line}</p>) : '无固定排课'}</td>
              </tr>
            ))}</tbody>
          </table>
        ) : <p className="p-8 text-center text-(color:--muted)">当前方案还没有可列出的教学班。</p>}
      </div>
      <div className="checklist-footer">
        {feedback === 'error'
          ? <span role="alert" className="text-red-700">剪贴板不可用，请手动复制表格内容。</span>
          : <span role="status">{feedback ? '已复制到剪贴板' : ''}</span>}
        <button className={primary} disabled={!selected.length} data-action="copy-all"
          onClick={() => copy('all', checklistText(selected))}>
          {feedback === 'all' ? <><CheckmarkRegular fontSize={16} />已复制</> : <><ClipboardRegular fontSize={16} />复制清单</>}
        </button>
      </div>
    </Dialog>
  )
}
