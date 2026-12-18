import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown, RotateCcw, Search, SlidersHorizontal } from 'lucide-react'
import type { BellPeriod, CourseFilters, DictionaryEntry } from '../../shared/types'
import { campuses, weekdays } from './workspace'

interface DepartmentProps {
  options: DictionaryEntry[]
  value: string
  onChange: (code: string) => void
}

function DepartmentSelect({ options, value, onChange }: DepartmentProps) {
  const id = useId()
  const list = useRef<HTMLUListElement>(null)
  const [query, setQuery] = useState<string | null>(null)
  const [active, setActive] = useState(0)
  const open = query !== null
  const text = query?.trim().toLowerCase()
  const visible = text
    ? options.filter(d => (d.code + d.label).toLowerCase().includes(text))
    : [{ code: '', label: '全部' }, ...options]
  const current = options.find(d => d.code === value)?.label ?? '全部'

  function edit(input: string) {
    setActive(0)
    setQuery(input)
    list.current?.scrollTo(0, 0)
  }
  function choose(code: string) {
    onChange(code)
    setQuery(null)
  }
  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') setQuery(null)
    if (event.key === 'Enter' && open && visible[active]) choose(visible[active].code)
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      if (!open) return edit('')
      const next = Math.max(0, Math.min(visible.length - 1, active + (event.key === 'ArrowUp' ? -1 : 1)))
      setActive(next)
      list.current?.children[next]?.scrollIntoView({ block: 'nearest' })
    }
  }

  return (
    <div className="field department">
      <label htmlFor={id}>开课院系</label>
      <div className="control">
        <input id={id} name="kkxsh" role="combobox" autoComplete="off" aria-autocomplete="list"
          aria-expanded={open} aria-controls={id + '-list'}
          aria-activedescendant={open && visible[active] ? id + active : undefined}
          value={query ?? current} placeholder="输入院系或代码"
          onFocus={() => edit('')} onClick={() => { if (!open) edit('') }}
          onChange={e => edit(e.target.value)} onBlur={() => setQuery(null)} onKeyDown={handleKey} />
        <ChevronDown size={15} />
      </div>
      {open && (
        <ul ref={list} className="dept-list" id={id + '-list'} role="listbox" aria-label="开课院系">
          {visible.map((entry, i) => (
            <li key={entry.code} id={id + i} role="option" aria-selected={value === entry.code}
              className={active === i ? 'highlight' : ''}
              onMouseDown={event => event.preventDefault()} onClick={() => choose(entry.code)}
              onMouseMove={() => setActive(i)}>
              {entry.label}
              {entry.code && <small>{entry.code}</small>}
              {entry.code === value && <Check size={14} />}
            </li>
          ))}
          {!visible.length && <li role="presentation">未找到院系</li>}
        </ul>
      )}
    </div>
  )
}

interface FiltersProps {
  filters: CourseFilters
  dictionaries: DictionaryEntry[]
  bells: BellPeriod[]
  setFilters: (next: CourseFilters) => void
}

export function Filters({ filters, dictionaries, bells, setFilters }: FiltersProps) {
  const [expanded, setExpanded] = useState(!!filters.kch)
  const activeCount = Object.entries(filters).filter(([key, value]) =>
    key !== 'keyword' && key !== 'noHardConflict' && (typeof value === 'string' ? value.trim() : value)).length
  function update(changes: CourseFilters) {
    setFilters({ ...filters, ...changes })
  }

  function search(name: 'kcm' | 'kch' | 'kxh' | 'teacher', label: string, hint: string) {
    return (
      <label className="field">
        {label}
        <span className="control">
          <input type="search" name={name} placeholder={hint} value={filters[name] ?? ''}
            onChange={event => update({ [name]: event.target.value })} />
        </span>
      </label>
    )
  }
  function select(name: 'kclb' | 'campus' | 'weekday' | 'period', label: string,
    options: { code: string | number, label: string, hint?: string }[]) {
    return (
      <label className="field">
        {label}
        <span className="control">
          <select name={name} value={filters[name] ?? ''} onChange={e => {
            const value = e.target.value
            update({ [name]: name === 'weekday' || name === 'period' ? Number(value) || undefined : value })
          }}>
            <option value="">全部</option>
            {options.map(o => <option key={o.code} value={o.code} title={o.hint}>{o.label}</option>)}
          </select>
          <ChevronDown size={15} />
        </span>
      </label>
    )
  }

  return (
    <section className="filters" aria-label="课程检索">
      <div className="control quick-search">
        <Search className="prefix" size={16} />
        <input type="search" name="keyword" aria-label="搜索课程名、课程号或教师"
          placeholder="搜索课程名、课程号或教师" value={filters.keyword ?? ''}
          onChange={event => update({ keyword: event.target.value })} />
      </div>
      <div className="filter-heading">
        <button className="fold-button" data-action="filters" aria-expanded={expanded} aria-controls="conditions"
          onClick={() => setExpanded(!expanded)}>
          <SlidersHorizontal size={14} />更多筛选{activeCount > 0 && <b>{activeCount}</b>}
        </button>
        <label className="conflict-switch">
          <input type="checkbox" role="switch" name="noHardConflict" checked={!!filters.noHardConflict}
            onChange={e => update({ noHardConflict: e.target.checked })} />
          仅看无冲突
        </label>
        <button className="text-button ml-auto" data-action="reset" title="重置全部筛选条件"
          onClick={() => setFilters({})}><RotateCcw size={13} />重置</button>
      </div>
      <div id="conditions" hidden={!expanded}>
        {search('kcm', '课程名', '输入名称')}
        {search('kch', '课程号', '输入课号')}
        {search('kxh', '课序号', '如 01')}
        <DepartmentSelect options={dictionaries.filter(d => d.type === 'kkxsh')}
          value={filters.kkxsh ?? ''} onChange={kkxsh => update({ kkxsh })} />
        {select('kclb', '课程类别', dictionaries.filter(d => d.type === 'kclb'))}
        {search('teacher', '教师姓名', '搜索教师')}
        {select('campus', '校区', Object.entries(campuses).map(([code, label]) => ({ code, label })))}
        {select('weekday', '星期', weekdays.map((label, i) => ({ code: i + 1, label })))}
        {select('period', '节次', bells.map(b => ({
          code: b.period, label: '第 ' + b.period + ' 节', hint: b.start_time + '–' + b.end_time
        })))}
      </div>
    </section>
  )
}
