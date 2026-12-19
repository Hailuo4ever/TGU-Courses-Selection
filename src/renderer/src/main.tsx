import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowSyncRegular } from '@fluentui/react-icons/headless/svg/arrow-sync'
import { DismissRegular } from '@fluentui/react-icons/headless/svg/dismiss'
import { SpinnerIosRegular } from '@fluentui/react-icons/headless/svg/spinner-ios'
import { WarningRegular } from '@fluentui/react-icons/headless/svg/warning'
import '@fluentui/react-icons/headless/styles.css'
import { WorkspaceViews } from './session/SessionBar'
import { Planner } from './Planner'
import { PlanReadError, updatePlans, type ManagePlan } from './plans'
import { readWorkspace, sectionId, type ChangePlan, type Workspace } from './workspace'
import { ThemeProvider } from './Appearance'
import './style.css'

function preferredPlan(term: string) {
  try {
    return localStorage.getItem('tgu.plan.' + term)
  } catch {
    return null
  }
}

function App() {
  const [data, setData] = useState<Workspace | null>(null)
  const [failed, setFailed] = useState(false)
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState<string | null>(null)
  const [saveFailed, setSaveFailed] = useState(false)
  const writing = useRef(false)

  const reload = useCallback(async (preferredId?: string) => {
    setFailed(false)
    setSaveFailed(false)
    setNotice('')
    try {
      setData(await readWorkspace(window.api, preferredId ? () => preferredId : preferredPlan))
    } catch {
      setData(null)
      setFailed(true)
    }
  }, [])

  useEffect(() => { void reload() }, [reload])

  const planId = data?.plan?.id
  useEffect(() => {
    if (!data?.plan) return
    try {
      localStorage.setItem('tgu.plan.' + data.plan.zxjxjhh, data.plan.id)
    } catch {
      // 偏好存储不可用时，SQLite 中的方案读写依然有效。
    }
  }, [data?.plan])

  const managePlan: ManagePlan = async command => {
    if (!data?.plan || writing.current) return false
    writing.current = true
    setPending(command.type)
    setNotice('')
    try {
      const state = await updatePlans(window.api, data.plans, data.plan, command)
      if (!state) return false
      setData({ ...data, ...state })
      setSaveFailed(false)
      return true
    } catch (error) {
      if (!(error instanceof PlanReadError)) throw error
      await reload(error.preferredId)
      return true
    } finally {
      writing.current = false
      setPending(null)
    }
  }

  const changePlan = useCallback<ChangePlan>(async ({ zxjxjhh, kch, kxh }, action) => {
    if (!planId || writing.current) return
    const key = { zxjxjhh, kch, kxh }
    writing.current = true
    setPending(sectionId(key))
    setNotice('')
    try {
      const changed = action === 'add'
        ? await window.api.addPlanItem(planId, key)
        : await window.api.removePlanItem(planId, key)
      const items = await window.api.getPlanItems(planId)
      setSaveFailed(false)
      setData(current => current?.plan?.id === planId ? { ...current, items } : current)
      if (!changed) setNotice(action === 'add' ? '该教学班已在当前方案中。' : '该教学班已移出方案。')
    } catch {
      setSaveFailed(true)
      setNotice('未能确认本地方案的变更，请重新读取方案。')
    } finally {
      writing.current = false
      setPending(null)
    }
  }, [planId])

  if (!data) return (
    <main className="startup" data-state={failed ? 'error' : 'loading'} role="status">
      {failed ? (
        <>
          <WarningRegular fontSize={24} />无法读取本地数据。
          <button className="text-button" onClick={() => reload()}><ArrowSyncRegular fontSize={15} />重新读取</button>
        </>
      ) : <><SpinnerIosRegular fontSize={24} className="animate-spin" />正在读取本地课程…</>}
    </main>
  )

  return (
    <div className="workbench" data-state="ready">
      <WorkspaceViews semester={data.semester} courses={data.courses} bells={data.bells}
        onSynced={reload} disabled={!!pending} managePlan={managePlan}>
        {(training, generation, access) => <>
          {notice && (
            <div className="plan-notice" role="status">
              <WarningRegular fontSize={16} />{notice}
              <button className="text-button" onClick={() => reload()}>重新读取</button>
              <button className="icon-button" aria-label="关闭提示" onClick={() => setNotice('')}><DismissRegular fontSize={16} /></button>
            </div>
          )}
          <Planner key={data.semester?.zxjxjhh + ':' + generation} training={training} data={data} access={access}
            pending={pending} managePlan={managePlan} changePlan={changePlan} saveFailed={saveFailed} />
        </>}
      </WorkspaceViews>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<ThemeProvider><App /></ThemeProvider>)
