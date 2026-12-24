import { load } from 'cheerio'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { githubUrl } from '../package.json'
import { AccountDialog } from '../src/renderer/src/session/AccountDialog'
import { SessionBar, WorkspaceViews } from '../src/renderer/src/session/SessionBar'
import { SemesterPicker } from '../src/renderer/src/session/SyncButton'
import { UpdateDialog } from '../src/renderer/src/session/UpdateButton'
import { observeSync, progressPercent, sessionIssue, trainingPlanSummary } from '../src/renderer/src/session/sync'
import type { SessionStatus, SyncProgress, TrainingPlan } from '../src/shared/types'
import type { UpdateInfo, UpdateState } from '../src/shared/updates'

describe('教务同步栏', () => {
  const semester = {
    zxjxjhh: '2026-2027-1-1', zxjxjhm: '2026-2027学年秋', total_courses: 2725,
    is_current: true, synced_at: '2026-12-16T03:17:00.000Z'
  }

  it('培养方案和排课工作台共用底部仓库链接，无需登录即可在浏览器打开', () => {
    for (const current of [null, semester]) {
      const $ = load(renderToStaticMarkup(
        <div className="workbench">
          <WorkspaceViews semester={current} courses={[]} bells={[]} onSynced={vi.fn()} managePlan={vi.fn()}>
            {() => <main className="workspace" />}
          </WorkspaceViews>
        </div>
      ))
      const link = $('.workbench > a.repository-link')
      expect(link).toHaveLength(1)
      expect(link.text()).toBe('GitHub')
      expect(link.attr('href')).toBe(githubUrl)
      expect(link.attr('target')).toBe('_blank')
      expect(link.attr('rel')).toBe('noopener noreferrer')
    }
  })

  it('未登录只展示本地课表学期，登录后要求手动选择，确认后可再切换', () => {
    const props = { view: 'planner' as const, session: { authenticated: false }, onConnect: vi.fn(), onView: vi.fn(),
      currentTerm: null, onChoose: vi.fn() }
    const empty = renderToStaticMarkup(<SessionBar semester={null} {...props} />)
    expect(empty).toContain('尚未同步本地课程')
    expect(empty).toContain('连接教务账号')
    expect(empty).toContain('aria-label="检查更新"')
    expect(empty).not.toContain('data-update-state')
    const cache = renderToStaticMarkup(<SessionBar semester={semester} {...props} />)
    expect(cache).toContain(semester.zxjxjhm)
    expect(cache).toContain(semester.synced_at)
    expect(cache).not.toContain('2,725 个教学班')
    expect(cache).not.toContain('教务已连接')
    const connected = { ...props, semester, session: { authenticated: true } }
    const pending = renderToStaticMarkup(<SessionBar {...connected} />)
    expect(pending).toContain('选择当前学期')
    expect(pending).not.toContain(semester.zxjxjhm)
    expect(renderToStaticMarkup(<SessionBar {...connected} currentTerm={semester.zxjxjhh} />))
      .toContain(semester.zxjxjhm)
  })

  it('未确认时即使有缓存也不预选，教务没有提供学期时提示重新检测', () => {
    const term = { zxjxjhh: '2026-2027-1-1', zxjxjhm: '2026-2027学年秋' }
    const props = { cachedTerm: term.zxjxjhh, currentTerm: null, hasPlan: false, onDismiss: vi.fn(), onConfirm: vi.fn() }
    const html = renderToStaticMarkup(<SemesterPicker {...props} options={[term]} />)
    expect(html).toContain('请选择学期')
    expect(html).toContain(term.zxjxjhm + '（已同步）')
    expect(html).toMatch(/data-action="confirm-term" disabled/)
    expect(renderToStaticMarkup(<SemesterPicker {...props} options={[]} />)).toContain('重新检测当前会话')
  })

  it.each([
    ['AUTH_EXPIRED', '失效'],
    ['AUTH_EXPIRED SESSION_CLEAR_FAILED', '清理失败'],
    ['SESSION_CLEAR_FAILED', '重试注销'],
    ['SYNC_CANCELLED', '取消'],
    ['SEMESTER_UNAVAILABLE', '可选学期'],
    ['TRAINING_PLAN_INVALID', '个人培养方案'],
    ['URP_203 教务业务错误或无访问权限', '账号权限'],
    ['AUTH_BUSY', '登录或注销'],
    ['SYNC_BUSY', '正在运行'],
    ['教务请求超时', '校园网']
  ])('将 Electron 前缀和 %s 转换为中文', (raw, expected) => {
    const error = new Error("Error invoking remote method 'sync:start': Error: " + raw)
    const issue = sessionIssue(error)
    expect(issue.message).toContain(expected)
    expect(issue.message).not.toContain('Error')
  })

  it('未知 IPC 异常不回显潜在敏感内容', () => {
    expect(sessionIssue(new Error('Cookie: sample=demo')).message).not.toContain('sample')
  })
})

describe('自动恢复教务会话', () => {
  const account = (session: SessionStatus | null) => load(renderToStaticMarkup(
    <AccountDialog session={session} onChange={vi.fn()} onClose={vi.fn()} />
  ))

  it('恢复期间不重复登录或检测，仍可关闭弹窗或注销', () => {
    const $ = account(null)
    expect($('[role=status]').text()).toContain('正在检测')
    expect($('[data-action=open-login], [data-action=cookie]')).toHaveLength(0)
    expect($('[data-action=check-session]').is(':disabled')).toBe(true)
    expect($('[data-action=logout], [aria-label=关闭]').filter(':enabled')).toHaveLength(2)
  })

  it('会话过期提示重新登录，网络错误保留重试入口', () => {
    const expired = account({ authenticated: false, expired: true })
    expect(expired('[role=alert]').text()).toContain('已过期，请重新登录')
    expect(expired('[data-action=open-login], [data-action=cookie]')).toHaveLength(2)
    const offline = account({ authenticated: false, reason: '请检查网络后重试' })
    expect(offline('[role=alert]').text()).toBe('请检查网络后重试')
    expect(offline('[data-action=check-session]').is(':enabled')).toBe(true)
  })

  it('说明自动恢复与注销，保存失败时仍可使用当前账号', () => {
    const login = account({ authenticated: false })
    expect(login('dialog').text()).toContain('自动恢复')
    expect(login('dialog').text()).toContain('注销可清除')
    const temporary = account({ authenticated: true, remembered: false })
    expect(temporary('[role=alert]').text()).toContain('未能保存到本机')
    expect(temporary('dialog').text()).not.toContain('自动恢复')
    expect(temporary('[data-action=fetch-training-plan]').is(':enabled')).toBe(true)
  })
})

describe('应用更新', () => {
  const info: UpdateInfo = {
    version: '0.3.2', notes: '修复课程检索 <img src=x>',
    components: [{ name: 'renderer', size: 1536 }, { name: 'preload', size: 512 }], total: 2048
  }
  const dialog = (state: UpdateState, cancelling = false) => renderToStaticMarkup(
    <UpdateDialog state={state} version="0.3.1" cancelling={cancelling} onClose={vi.fn()} onAction={vi.fn()} />
  )

  it('列出变更组件与下载量，以纯文本显示远程说明，下载前不展示重启按钮', () => {
    const html = dialog({ status: 'available', info })
    expect(html).toContain('当前版本 v0.3.1')
    expect(html).toContain('发现新版本 v0.3.2')
    expect(html).toContain('修复课程检索 &lt;img')
    expect(html).not.toContain('核心功能')
    expect(html).toContain('用户界面')
    expect(html).toContain('1.5 KB')
    expect(html).toContain('进程通信')
    expect(html).toContain('512 B')
    expect(html).toContain('2 KB')
    expect(html).toContain('download-update')
    expect(html).not.toContain('install-update')
  })

  it('下载中允许取消，就绪后由用户确认重启，切换时禁用重复操作', () => {
    const state = { status: 'downloading' as const, info, received: 1536 }
    const html = dialog(state)
    expect(html).toContain('75%')
    expect(html).toContain('cancel-update')
    expect(html).not.toMatch(/install-update|aria-label="关闭"/)
    expect(dialog(state, true)).toMatch(/data-action="cancel-update" disabled/)
    const ready = dialog({ status: 'ready', info })
    expect(ready).toContain('稍后重启')
    expect(ready).toContain('install-update')
    expect(dialog({ status: 'installing', info })).not.toContain('<button')
  })

  it('运行环境不兼容时才引导下载完整版，失败可重试', () => {
    const incompatible = dialog({ status: 'incompatible', version: '1.0.0' })
    expect(incompatible).toContain('open-release')
    expect(incompatible).not.toContain('download-update')
    expect(dialog({ status: 'current' })).not.toMatch(/open-release|download-update|install-update/)
    const failed = dialog({ status: 'error', message: '校验失败' })
    expect(failed).toContain('校验失败')
    expect(failed).toContain('retry-update')
  })
})

describe('个人培养方案抓取', () => {
  it('只在已连接的账号弹窗显示手动抓取入口', () => {
    const dialog = (authenticated: boolean) => renderToStaticMarkup(
      <AccountDialog session={{ authenticated }} onChange={vi.fn()} onClose={vi.fn()} />
    )
    expect(dialog(false)).not.toContain('抓取个人培养方案')
    expect(dialog(true)).toContain('抓取个人培养方案')
    expect(dialog(true)).not.toContain('取消抓取')
  })

  it('核对实际条数和教务概览，不将候选课总学分当作要求总学分，也不显示课程明细', () => {
    const plan: TrainingPlan = {
      name: '示例培养方案', reportedCourseCount: 2, reportedCredits: 500,
      groups: [], termMinimums: [], guidance: null,
      courses: [{ groupId: '1', kch: '001', kcm: '示例课程', xf: 2, termName: null, attribute: null, status: null }]
    }
    const partial = trainingPlanSummary(plan)
    expect(partial).toContain(plan.name)
    expect(partial).toContain('1 条课程记录')
    expect(partial).toContain('教务概览显示 2 门')
    expect(partial).toContain('部分课程属性未知')
    expect(partial).not.toMatch(/示例课程|500|要求总学分/)
    const summary = trainingPlanSummary({
      ...plan, reportedCourseCount: 1,
      guidance: {
        requiredCredits: 160,
        terms: [{ zxjxjhh: '1', zxjxjhm: '秋', studyCredits: null, studyCount: null, courses: [] }]
      }
    })
    expect(summary).toContain('要求总学分 160')
    expect(summary).not.toMatch(/不一致|未知/)
  })
})

function event(phase: SyncProgress['phase'], completed = 0, total = 2725): SyncProgress {
  return { phase, completed, total, elapsedMs: completed * 10 }
}

describe('进度订阅', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('阶段进度非递减，在提交完成后才达到 100%，也能处理空列表', () => {
    const phases = [event('index'), event('schedule'), event('list'), event('details', 0, 0),
      event('details', 1000), event('details', 2725), event('saving'), event('done')]
    const values = phases.map(progressPercent)
    expect(values).toEqual(values.toSorted((a, b) => a - b))
    expect(Math.max(...values.slice(0, -1))).toBeLessThan(100)
    expect(values.at(-1)).toBe(100)
  })

  it('每帧只推送最新明细，终态立即覆盖待绘制进度，卸载时清理订阅和动画帧', () => {
    const request = vi.fn((_callback: FrameRequestCallback) => 7)
    const cancel = vi.fn()
    vi.stubGlobal('requestAnimationFrame', request)
    vi.stubGlobal('cancelAnimationFrame', cancel)
    const unsubscribe = vi.fn()
    const onSyncProgress = vi.fn((_callback: (value: SyncProgress) => void) => unsubscribe)
    const update = vi.fn()
    const stop = observeSync({ onSyncProgress }, update)
    const emit = onSyncProgress.mock.calls[0][0]
    for (let i = 1; i <= 2724; i++) emit(event('details', i))
    expect(request).toHaveBeenCalledTimes(1)
    expect(update).not.toHaveBeenCalled()
    request.mock.calls[0][0](0)
    expect(update).toHaveBeenCalledWith(event('details', 2724))
    emit(event('details', 2725))
    emit(event('done', 2725))
    expect(cancel).toHaveBeenCalledWith(7)
    expect(update).toHaveBeenLastCalledWith(event('done', 2725))
    stop()
    expect(unsubscribe).toHaveBeenCalledOnce()
  })
})
