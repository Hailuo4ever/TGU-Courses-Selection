import { memo, useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, SearchX } from 'lucide-react'
import { filterCourses } from '../../shared/filterEngine'
import type { CourseFilters } from '../../shared/types'
import { CourseCard } from './CourseCard'
import { Filters } from './Filters'
import { coursePage, sectionId, type ChangePlan, type PlanSummary, type Workspace } from './workspace'

interface SearchProps extends Pick<Workspace, 'courses' | 'dictionaries' | 'bells'> {
  summary: PlanSummary
  canEdit: boolean
  pending: string | null
  changePlan: ChangePlan
}

interface Query {
  filters: CourseFilters
  page: number
}

export function CourseSearch({ dictionaries, initialCode, ...props }: SearchProps & { initialCode: string }) {
  const [query, setQuery] = useState<Query>(() => ({
    filters: initialCode ? { kch: initialCode } : {}, page: 1
  }))
  const deferred = useDeferredValue(query)
  return (
    <div className="course-search">
      <Filters filters={query.filters} dictionaries={dictionaries} bells={props.bells}
        setFilters={filters => setQuery({ filters, page: 1 })} />
      <Results {...props} query={deferred} setQuery={setQuery} />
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
      <button aria-label="首页" title="首页" disabled={page === 1} onClick={() => go(1)}><ChevronsLeft /></button>
      <button aria-label="上一页" title="上一页" disabled={page === 1} onClick={() => go(page - 1)}><ChevronLeft /></button>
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
        disabled={page === pages} onClick={() => go(page + 1)}><ChevronRight /></button>
      <button aria-label="末页" title="末页" disabled={page === pages} onClick={() => go(pages)}><ChevronsRight /></button>
    </nav>
  )
}

interface ResultsProps extends Omit<SearchProps, 'dictionaries'> {
  query: Query
  setQuery: (query: Query) => void
}

// 输入先更新表单。候选集只依赖本地目录、筛选条件和方案，不订阅教务进度。
const Results = memo(function Results({
  courses, bells, summary, query, setQuery, pending, canEdit, changePlan
}: ResultsProps) {
  const list = useRef<HTMLDivElement>(null)
  const { filters } = query
  const matches = useMemo(() => filterCourses(courses, filters, summary.selected, summary.activeWeek),
    [courses, filters, summary.selected, summary.activeWeek])
  const { rows, page, pages } = coursePage(matches, query.page)

  useLayoutEffect(() => {
    list.current?.scrollTo(0, 0)
    if (page !== query.page) setQuery({ filters, page })
  }, [filters, page, courses, query.page, setQuery])

  return (
    <>
      <div className="result-toolbar">
        <h2>课程列表</h2>
        <span data-results role="status">显示 <b>{matches.length}</b> / 共 {courses.length} 个教学班</span>
        {pages > 1 && <Pager page={page} pages={pages} go={page => setQuery({ filters, page })} />}
      </div>
      <div className="result-list" ref={list} role="region" aria-label="检索结果" tabIndex={0}>
        {rows.map(course => {
          const id = sectionId(course)
          return (
            <CourseCard key={id} course={course} bells={bells} summary={summary}
              disabled={!canEdit || !!pending} changePlan={changePlan} />
          )
        })}
        {!rows.length && (
          <section className="panel empty-results">
            <SearchX size={26} />
            <h3>{courses.length ? '没有符合条件的教学班' : '本学期未匹配到培养方案内的课程'}</h3>
            {courses.length > 0 && (
              <button className="text-button" onClick={() => setQuery({ filters: {}, page: 1 })}>重置筛选</button>
            )}
          </section>
        )}
      </div>
    </>
  )
})
