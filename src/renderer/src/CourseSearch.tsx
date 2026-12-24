import { memo, useDeferredValue, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { ChevronDoubleLeftRegular } from '@fluentui/react-icons/headless/svg/chevron-double-left'
import { ChevronDoubleRightRegular } from '@fluentui/react-icons/headless/svg/chevron-double-right'
import { ChevronLeftRegular } from '@fluentui/react-icons/headless/svg/chevron-left'
import { ChevronRightRegular } from '@fluentui/react-icons/headless/svg/chevron-right'
import { SearchInfoRegular } from '@fluentui/react-icons/headless/svg/search-info'
import { courseNameStem } from '../../shared/courseName'
import { filterCourses } from '../../shared/filterEngine'
import { CourseCard } from './CourseCard'
import { Filters, type SearchFilters } from './Filters'
import { coursePage, sectionId, type ChangePlan, type PlanSummary, type Workspace } from './workspace'

interface SearchProps extends Pick<Workspace, 'courses' | 'dictionaries' | 'bells'> {
  planned: Workspace['courses'] | null
  summary: PlanSummary
  canEdit: boolean
  pending: string | null
  changePlan: ChangePlan
}

interface Query {
  filters: SearchFilters
  page: number
}

export function CourseSearch({ dictionaries, initialCode, ...props }: SearchProps & { initialCode: string }) {
  const [query, setQuery] = useState<Query>(() => ({
    filters: initialCode ? { kch: initialCode } : {}, page: 1
  }))
  const deferred = useDeferredValue(query)
  return (
    <div className="panel course-search">
      <Filters filters={query.filters} hasPlan={!!props.planned} dictionaries={dictionaries} bells={props.bells}
        setFilters={filters => setQuery({ filters, page: 1 })} />
      <Results {...props} query={deferred} noHardConflict={!!query.filters.noHardConflict} setQuery={setQuery} />
    </div>
  )
}

interface PagerProps {
  page: number
  pages: number
  go: (page: number) => void
}

function Pager({ page, pages, go }: PagerProps) {
  return (
    <nav className="pager" aria-label="课程列表翻页">
      {pages > 2 && <button aria-label="首页" title="首页" disabled={page === 1} onClick={() => go(1)}><ChevronDoubleLeftRegular /></button>}
      <button aria-label="上一页" title="上一页" disabled={page === 1} onClick={() => go(page - 1)}><ChevronLeftRegular /></button>
      <input key={page} aria-label="跳转到页码" title="输入页码后按回车跳转" inputMode="numeric"
        defaultValue={page} onFocus={e => e.target.select()} onBlur={e => { e.target.value = String(page) }}
        onKeyDown={e => {
          if (e.key === 'Enter' && /^\d+$/.test(e.currentTarget.value)) {
            go(Math.max(1, Math.min(pages, Number(e.currentTarget.value))))
            e.currentTarget.blur()
          } else if (e.key === 'Escape') e.currentTarget.blur()
        }} />
      <span>/ {pages}</span>
      <button aria-label="下一页" title="下一页" data-action="next-page"
        disabled={page === pages} onClick={() => go(page + 1)}><ChevronRightRegular /></button>
      {pages > 2 && <button aria-label="末页" title="末页" disabled={page === pages} onClick={() => go(pages)}><ChevronDoubleRightRegular /></button>}
    </nav>
  )
}

interface ResultsProps extends Omit<SearchProps, 'dictionaries'> {
  query: Query
  noHardConflict: boolean
  setQuery: Dispatch<SetStateAction<Query>>
}

// 输入先更新表单。候选集只依赖本地目录、筛选条件和方案，不订阅教务进度。
const Results = memo(function Results({
  courses, planned, bells, summary, query, noHardConflict, setQuery, pending, canEdit, changePlan
}: ResultsProps) {
  const list = useRef<HTMLDivElement>(null)
  const { filters } = query
  const source = filters.plannedOnly && planned ? planned : courses
  const matches = useMemo(() => filterCourses(source, filters, summary.selected, summary.activeWeek),
    [source, filters, summary.selected, summary.activeWeek])
  const { rows, page, pages } = coursePage(matches, query.page)
  const ambiguous = useMemo(() => {
    const codes = new Map<string, string>()
    const names = new Set<string>()
    for (const { kch, kcm } of courses) {
      const name = courseNameStem(kcm)
      if (codes.has(name) && codes.get(name) !== kch) names.add(name)
      else codes.set(name, kch)
    }
    return names
  }, [courses])
  const codeFilter = (filters.kch?.trim() || filters.keyword?.trim())?.normalize('NFKC').toLowerCase()

  useLayoutEffect(() => {
    list.current?.scrollTo(0, 0)
    if (page !== query.page) setQuery({ filters, page })
  }, [filters, page, courses, query.page, setQuery])

  return (
    <>
      <div className="result-toolbar" title={`${matches.length} / ${courses.length} 个教学班`}>
        <label className="conflict-switch">
          <input type="checkbox" role="switch" name="noHardConflict" checked={noHardConflict}
            onChange={event => {
              const checked = event.target.checked
              setQuery(prev => ({ filters: { ...prev.filters, noHardConflict: checked }, page: 1 }))
            }} />
          仅看无冲突
        </label>
        <span data-results role="status" className={pages > 1 ? 'sr-only' : undefined}>
          <b>{matches.length}</b> / {courses.length} 个教学班
        </span>
        {pages > 1 && <Pager page={page} pages={pages} go={page => setQuery({ filters, page })} />}
      </div>
      <div className="result-list" ref={list} role="region" aria-label="检索结果" tabIndex={0}>
        {rows.map(course => {
          const id = sectionId(course)
          return (
            <CourseCard key={id} course={course} bells={bells} summary={summary}
              showCode={ambiguous.has(courseNameStem(course.kcm)) || (!!codeFilter && course.kch.toLowerCase().includes(codeFilter))}
              disabled={!canEdit || !!pending} changePlan={changePlan} />
          )
        })}
        {!rows.length && (
          <section className="empty-results">
            <SearchInfoRegular fontSize={26} />
            <h3>{courses.length ? '没有符合条件的教学班' : '本学期暂无已同步的教学班'}</h3>
            {courses.length > 0 && (
              <button className="text-button" onClick={() => setQuery({ filters: {}, page: 1 })}>重置筛选</button>
            )}
          </section>
        )}
      </div>
    </>
  )
})
