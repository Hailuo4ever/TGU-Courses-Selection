import { useEffect, useRef, useState } from 'react'
import { Check, ClipboardCopy, Copy, TriangleAlert } from 'lucide-react'
import { detectConflicts } from '../../shared/conflictEngine'
import type { CourseSection } from '../../shared/types'
import { formatWeeks } from '../../shared/weekBitmask'
import { Dialog, primary } from './session/Dialog'
import { sectionId, slotTime, type PlanSummary } from './workspace'

const headings = ['课程名', '课程号 (KCH)', '课序号 (KXH)', '学分', '教师', '排课时间']

function times(course: CourseSection) {
  const slots = course.slots.toSorted((a, b) =>
    a.skxq - b.skxq || a.skjc - b.skjc || a.skzc.indexOf('1') - b.skzc.indexOf('1'))
  return [...new Set(slots.map(s => slotTime(s) + ' · ' + (s.zcsm || formatWeeks(s.skzc))))]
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
        <button data-action={'copy-' + field} aria-label={label} title={label} data-copied={copied}
          onClick={() => copy(key, course[field])}>
          {copied ? <><Check size={14} />已复制</> : <><code>{course[field]}</code><Copy size={13} /></>}
        </button>
      </td>
    )
  }

  return (
    <Dialog title="抢课速查清单" onClose={onClose}>
      <div className="checklist-info">
        <strong>{name}</strong> · 全学期 · {selected.length} 个教学班 · 去重后 {summary.courseCount} 门 · {summary.uniqueCredits} 学分
      </div>
      {(hard > 0 || duplicate > 0) && (
        <div className="checklist-risk" role="alert">
          <TriangleAlert size={17} />全学期风险
          {hard > 0 && <b>硬时间冲突 {hard} 组</b>}
          {duplicate > 0 && <b>同课程号重复 {duplicate} 组</b>}
          请在选课前核对班次。
        </div>
      )}
      {missing > 0 && <p className="mb-3 text-amber-800">已略过 {missing} 个停开或本地课程库中不存在的班次。</p>}
      <div className="checklist-table">
        {selected.length ? (
          <table>
            <thead><tr>{headings.map(label => <th key={label}>{label}</th>)}</tr></thead>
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
          : <span role="status">{feedback ? '已复制到剪贴板' : '点击课程号或课序号即可复制，前导零会保留。'}</span>}
        <button className={primary} disabled={!selected.length} data-action="copy-all"
          onClick={() => copy('all', checklistText(selected))}>
          {feedback === 'all' ? <><Check size={16} />已复制</> : <><ClipboardCopy size={16} />一键复制整份清单文本</>}
        </button>
      </div>
    </Dialog>
  )
}
