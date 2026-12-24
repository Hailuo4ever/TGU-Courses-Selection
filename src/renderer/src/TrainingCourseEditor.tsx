import { useMemo, useState } from 'react'
import { CheckmarkRegular } from '@fluentui/react-icons/headless/svg/checkmark'
import { DeleteRegular } from '@fluentui/react-icons/headless/svg/delete'
import { SearchRegular } from '@fluentui/react-icons/headless/svg/search'
import { findCourseChoices, type CourseChoice } from '../../shared/sectionCatalog'
import { termKey, type StudyCourse } from '../../shared/studyPlan'
import { editTrainingCourse, type CourseEdit } from '../../shared/trainingEdit'
import type { TrainingPlan } from '../../shared/types'
import { Dialog, primary, secondary } from './session/Dialog'

export interface EditRequest {
  term: string
  row: StudyCourse | null
  choice?: CourseChoice
  onApplied?: (code: string) => void
}

interface EditorProps {
  plan: TrainingPlan
  request: EditRequest
  choices: CourseChoice[]
  catalogTerm?: string
  onClose: () => void
  onApply: (plan: TrainingPlan, code: string) => void
}

export function TrainingCourseEditor({ plan, request, choices, catalogTerm, onClose, onApply }: EditorProps) {
  const { row, term, choice } = request
  const groups = useMemo(() => new Set(plan.courses
    .filter(c => c.kch === row?.kch && termKey(c.termName) === term).map(c => c.groupId)), [plan, row, term])
  const [query, setQuery] = useState(row?.kcm ?? '')
  const matches = useMemo(() => findCourseChoices(choices, query), [choices, query])
  const [name, setName] = useState(choice?.kcm ?? row?.kcm ?? '')
  const [code, setCode] = useState(choice?.kch ?? row?.kch ?? '')
  const [credits, setCredits] = useState(String(choice?.xf ?? row?.xf ?? ''))
  const [attribute, setAttribute] = useState(row?.attribute ?? '')
  const [status, setStatus] = useState<CourseEdit['status']>(row ? row.status : '尚未修读')
  const [groupId, setGroupId] = useState([...groups][0] ?? (!row && plan.groups.length === 1 ? plan.groups[0].id : ''))
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState('')
  const attributes = new Set(['必修', '限选', '任选', '选修'])
  if (row?.attribute) attributes.add(row.attribute)

  function choose(course: CourseChoice) {
    setName(course.kcm)
    setCode(course.kch)
    setCredits(String(course.xf))
    setError('')
  }

  function apply(next: CourseEdit | null) {
    try {
      const result = editTrainingCourse(plan, term, row?.kch ?? null, next)
      onApply(result, next?.kch.trim() ?? '')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '无法修改课程，请检查输入。')
    }
  }

  if (removing && row) return <Dialog title="移出培养方案" onClose={() => setRemoving(false)}>
    <p>从{term || '未指定学期'}移出《{row.kcm}》（{row.kch}）？已保存的课表将保留。</p>
    {error && <p role="alert" className="dialog-alert">{error}</p>}
    <div className="dialog-actions">
      <button className={secondary} onClick={() => { setRemoving(false); setError('') }}>取消</button>
      <button className={primary} data-danger="true" data-action="confirm-remove-training"
        onClick={() => apply(null)}>确认移出</button>
    </div>
  </Dialog>

  return <Dialog title={row ? '编辑培养方案课程' : '添加培养方案课程'} onClose={onClose}>
    <p className="editor-context">{term || '未指定学期'}{row && <> · 原课程 {row.kcm}（{row.kch}）</>}</p>
    <div className="training-editor">
      {catalogTerm && <section className="editor-catalog">
        <div className="editor-caption">
          <strong title={catalogTerm}>{term ? '本学期开课' : catalogTerm}</strong>
          <span role="status">{matches.length} 门</span>
        </div>
        <label className="study-search">
          <SearchRegular fontSize={17} />
          <input type="search" aria-label="搜索开课课程" placeholder="搜索课程名或课程号"
            value={query} onChange={event => setQuery(event.target.value)} />
        </label>
        <div className="editor-matches" key={query}>
          {matches.map(course => {
            const active = course.kch === code && course.kcm === name && course.xf === Number(credits)
            return <button type="button" key={JSON.stringify([course.kch, course.kcm, course.xf])}
              data-catalog-code={course.kch} aria-pressed={active} onClick={() => choose(course)}>
              <span><strong>{course.kcm}</strong>
                <small>{course.kch} · {course.xf} 学分 · {course.count} 个班次</small>
                {course.kkxsm && <small>{course.kkxsm}</small>}
              </span>
              {active && <CheckmarkRegular fontSize={18} />}
            </button>
          })}
          {!matches.length && <p className="study-blank">没有匹配的开课记录，可手动填写。</p>}
        </div>
      </section>}
      <form id="training-editor" onSubmit={event => {
        event.preventDefault()
        apply({ kch: code, kcm: name, xf: Number(credits), attribute: attribute || null, status,
          groupId: groups.size > 1 ? undefined : groupId || undefined })
      }}>
        <label className="editor-wide">课程名称
          <input className="dialog-field" name="trainingName" required maxLength={512}
            value={name} onChange={e => setName(e.target.value)} />
        </label>
        <label>课程号
          <input className="dialog-field" name="trainingCode" required maxLength={512}
            value={code} onChange={e => setCode(e.target.value)} />
        </label>
        <label>学分
          <input className="dialog-field" name="trainingCredits" type="number" min="0" step="any" required
            value={credits} onChange={e => setCredits(e.target.value)} />
        </label>
        <label>课程性质
          <select className="dialog-field" name="trainingAttribute" value={attribute} onChange={e => setAttribute(e.target.value)}>
            <option value="">待确认</option>
            {[...attributes].map(value => <option key={value}>{value}</option>)}
          </select>
        </label>
        <label>修读状态
          <select className="dialog-field" name="trainingStatus" value={status ?? ''}
            onChange={e => setStatus((e.target.value || null) as CourseEdit['status'])}>
            <option value="">待确认</option>
            <option value="尚未修读">未修读</option>
            <option value="已修读及格">已通过</option>
            <option value="已修读未及格">未通过</option>
          </select>
        </label>
        <label className="editor-wide">所属课组
          {groups.size > 1 ? <span>{row?.groups.join('、')}（保留全部课组）</span> :
            <select className="dialog-field" name="trainingGroup" required={!row} value={groupId}
              onChange={e => setGroupId(e.target.value)}>
              {!groups.size && <option value="">{row ? '仅在指导计划中' : '请选择课组'}</option>}
              {plan.groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
            </select>}
        </label>
      </form>
    </div>
    <p className="editor-hint">修改只用于本地排课。请核对课程号和学分，退出前可将方案保存为 JSON。</p>
    {error && <p role="alert" className="dialog-alert">{error}</p>}
    <div className="dialog-actions">
      {row && <button className="text-button editor-remove" data-action="remove-training"
        onClick={() => { setError(''); setRemoving(true) }}><DeleteRegular fontSize={16} />移出方案</button>}
      <button className={secondary} data-action="cancel-training-edit" onClick={onClose}>取消</button>
      <button className={primary} form="training-editor" type="submit" data-action="apply-training">
        {row ? '应用修改' : '添加课程'}
      </button>
    </div>
  </Dialog>
}
