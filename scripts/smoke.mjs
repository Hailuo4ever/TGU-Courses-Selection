import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron'

// Node owns the temporary profile until Electron has released all file handles.
function launch() {
  const dir = mkdtempSync(join(tmpdir(), 'tgu-smoke-'))
  const db = join(dir, 'test.sqlite')
  try {
    const child = spawnSync(electron, [fileURLToPath(import.meta.url), `--user-data-dir=${dir}`, '--no-error-dialogs'], {
      env: { ...process.env, TGU_DB_PATH: db },
      stdio: 'inherit',
      timeout: 150000
    })
    if (child.error) throw child.error
    assert.equal(child.status, 0, 'Electron 冒烟检查失败')
    assert.ok(existsSync(db), '未生成指定的临时数据库')
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  }
}

// Runs in the actual page, with the same privileges as React.
async function inspectPage(waitFor) {
  history.replaceState(null, '', '?smoke=1#status')
  const unsubscribe = window.api.onSyncProgress(() => {})
  unsubscribe()
  const [health, plans, items, semester, dictionaries, bells, courses, cancelled] = await Promise.all([
    window.api.health(), window.api.listPlans(), window.api.getPlanItems('no-plan'),
    window.api.getCurrentSemester(), window.api.getDictionaries(), window.api.getBellSchedule(),
    window.api.listCourses(), window.api.cancelSync()
  ])
  await waitFor(() => document.querySelector('[data-state="ready"]'), '本地空库初始化')
  return {
    health, plans, items, semester, dictionaries, periods: bells.length, courses, cancelled,
    heading: document.querySelector('h1')?.innerText,
    author: document.querySelector('.byline strong')?.innerText,
    empty: document.body.innerText.includes('尚未同步本地课程'),
    isolated: typeof require === 'undefined' && typeof process === 'undefined' &&
      typeof window.ipcRenderer === 'undefined',
    methods: Object.keys(window.api).sort()
  }
}

// All renderer checks wait for observable UI changes, including React's deferred updates.
async function waitFor(condition, label, timeout = 5000) {
  const deadline = performance.now() + timeout
  while (!condition()) {
    if (performance.now() > deadline) throw new Error('等待超时：' + label)
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
}

function runInPage(page, check, ...args) {
  return page.executeJavaScript(`(${check})(${waitFor}, ...${JSON.stringify(args)})`)
}

// Use the static schedule fixtures, then add distinct keys for one full-sized semester.
function makeCatalog(fixture) {
  const { records, pageContext } = JSON.parse(fixture('search.json'))
  const base = records[0]
  const database = { ...base, KCH: '11610503', KXH: '02', KCM: '数据库原理及应用' }
  const poetry = {
    ...base, KCH: '00130292', KXH: '01', KCM: '中华诗词之美（尔雅）', XF: 2,
    KKXSH: '00', KKXSM: '通识教育中心', KCLBDM: '9', KCLBMC: '3通识选修课', KSLXMC: '考查'
  }
  const math = {
    ...base, KCH: '11210010', KXH: '03', KCM: '高等数学（上）', XF: 5,
    KKXSH: '12', KKXSM: '数学科学学院', KCLBDM: '8', KCLBMC: '2公共必修课'
  }
  records.push(database, poetry, { ...base, KXH: '01' }, math,
    { ...poetry, KCH: '00130293', KXH: '666', KCM: '中国古典文学导读' })
  const common = {
    cxjc: 2, xqh: '01', xqm: '西区', jxlm: '第一公共教学楼', jasm: 'C302'
  }
  const details = new Map([
    ['11610123-04', fixture('11610123-04.json')],
    ['11610503-02', fixture('11610503-02.json')],
    ['00130292-01', fixture('00130292-01.json')],
    ['11610123-01', JSON.stringify([[{ ...common, id: { skzc: '00011111111111', skxq: 1, skjc: 3 } }]])],
    ['11210010-03', JSON.stringify([[
      { ...common, id: { skzc: '1111111111111111', skxq: 2, skjc: 3 } }
    ]])],
    ['00130293-666', '[null]']
  ])
  // These sections share the example department, keeping the 2,725-row search
  // fixture intact. Monday, Friday and Thursday span the three campus breaks.
  function section(key, KCM, xqh, times, skzc = '1'.repeat(16)) {
    const [KCH, KXH] = key.split('-')
    records.push({ ...base, KCH, KXH, KCM, XF: times.length + 1 })
    const [xqm, jxlm] = {
      '01': ['西区', '第一公共教学楼'], '02': ['东区', '第二公共教学楼'], '03': ['北区', '教学B']
    }[xqh]
    details.set(key, JSON.stringify([times.map(([skxq, skjc, jasm]) => ({
      ...common, xqh, xqm, jxlm, jasm, id: { skzc, skxq, skjc }
    }))]))
  }
  section('11610405-01', '网络实验', '01', [[3, 5, 'B402']], '01'.repeat(8))
  section('11610405-02', '网络实验', '03', [[5, 5, '408']], '01'.repeat(8))
  section('11610321-03', '数据结构', '03', [[1, 1, '401'], [4, 3, '401']])
  section('11610325-02', '软件工程', '01', [[5, 3, 'C204'], [2, 7, 'B201']])
  section('11610328-01', '人工智能导论', '02', [[4, 9, 'C104'], [6, 5, 'C104']])
  section('11610330-02', '操作系统', '01', [[3, 1, 'B407'], [5, 1, 'B407']])
  while (records.length < pageContext.totalCount) {
    const i = records.length
    const KCH = String(12000000 + i)
    records.push({
      ...database, KCH, KXH: '01',
      KCM: ['数据结构', '计算机网络', '操作系统', '软件工程'][i % 4]
    })
    details.set(KCH + '-01', details.get('11610503-02'))
  }
  return { records, pageContext, details }
}

// Install the intercept before any renderer code runs, so a startup probe also fails the test.
function installOfflineFixtures(win) {
  const { app, session } = electron
  assert.equal(app.getPath('userData'), dirname(process.env.TGU_DB_PATH))
  const store = session.fromPartition('persist:jwxs')
  const origin = 'http://jwxs.tiangong.edu.cn'
  const curriculum = origin + '/student/teachingResources/courseCurriculum'
  const index = curriculum + '/index'
  const fixture = name => readFileSync(new URL('../tests/fixtures/' + name, import.meta.url), 'utf8')
  const { records, pageContext, details } = makeCatalog(fixture)
  const html = fixture('index.html')
  const page = win.webContents
  assert.notEqual(store, page.session)
  page.session.enableNetworkEmulation({ offline: true })
  store.enableNetworkEmulation({ offline: true })
  let requests = 0
  store.protocol.handle('http', async request => {
    requests++
    if (request.url === origin + '/login') return new Response('<title>登录</title>')
    if (request.url === origin + '/ajax/student/getSectionAndTime') return Response.json({ status: 203 })
    if (request.url === curriculum + '/search') {
      return Response.json({ records, pageContext })
    }
    if (request.url.startsWith(curriculum + '/searchCurriculum/callback?')) {
      const params = new URL(request.url).searchParams
      const key = params.get('courseCode') + '-' + params.get('courseSequenceCode')
      return details.has(key) ? new Response(details.get(key)) : new Response(null, { status: 404 })
    }
    if (request.url !== index) return new Response(null, { status: 404 })
    const cookies = await store.cookies.get({ url: index })
    return new Response(cookies.some(c => c.name === 'JSESSIONID' && c.value === 'valid')
      ? html : '<title>登录</title>')
  })
  return { store, origin, index, requests: () => requests }
}

// The temporary profile has a real partition and cookie jar, but no upstream network.
async function checkSession(win, { store, origin, index }) {
  const { app } = electron
  const page = win.webContents
  const opened = new Promise((resolve, reject) => {
    app.once('browser-window-created', (_, child) => {
      child.webContents.once('did-fail-load', () => reject(new Error('离线登录页加载失败')))
      child.webContents.once('did-finish-load', () => resolve(child))
    })
  })
  const result = page.executeJavaScript('window.api.openLoginWindow()')
  const child = await opened
  assert.equal(child.getParentWindow(), win)
  assert.equal(child.webContents.session, store)
  assert.equal(child.webContents.getURL(), origin + '/login')
  child.close()
  assert.deepEqual(await result, { authenticated: false, cancelled: true })

  await runInPage(page, async waitFor => {
    document.querySelector('[data-action="connect"]').click()
    await waitFor(() => document.querySelector('[data-action="cookie"]'), '手动登录入口')
    document.querySelector('[data-action="cookie"]').click()
    await waitFor(() => document.querySelector('dialog input[type="password"]') &&
      document.querySelector('dialog').innerText.includes('JSESSIONID'), 'Cookie 提示')
    document.querySelector('dialog input').value = 'Cookie: JSESSIONID=valid'
    document.querySelector('[data-action="login-cookie"]').click()
    await waitFor(() => document.querySelector('[data-connected="true"]')?.innerText.includes('教务已连接') &&
      !document.querySelector('dialog'), '离线 Cookie 登录')
  })
  const invalid = await page.executeJavaScript("window.api.loginWithCookie('other=invalid')")
  assert.equal(invalid.authenticated, false)
  assert.deepEqual((await store.cookies.get({ url: index })).map(c => c.name), ['JSESSIONID'])
  assert.deepEqual(await page.session.cookies.get({ url: index }), [])
  console.log('Offline login window, cookie rollback and partition isolation passed')
}

async function exerciseWorkbench(waitFor) {
  const find = selector => document.querySelector(selector)
  const card = key => `[data-course="${key}"]`
  const chosen = key => `[data-plan-course="${key}"]`
  const first = '11610123-04'
  const second = '11610503-02'
  const other = '11610123-01'
  function click(action, parent = '') {
    const target = find(`${parent} [data-action="${action}"]`)
    if (!target || target.disabled) throw new Error('操作不可用：' + action)
    target.click()
  }
  function fill(name, value) {
    const field = find(`input[name="${name}"]`)
    // Use the native setter so React observes a change from the last tracked value.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  }
  function select(name, value) {
    const field = find(`select[name="${name}"]`)
    field.value = value
    field.dispatchEvent(new Event('change', { bubbles: true }))
  }
  function count(n) {
    return find('[data-results]')?.textContent.replace(/\s/g, '').includes(`显示${n}/共2725个教学班`)
  }
  async function add(key) {
    click('toggle', card(key))
    await waitFor(() => find(chosen(key)) && find(card(key)).innerText.includes('已加入当前方案'), '加入 ' + key)
  }

  click('connect')
  await waitFor(() => find('[data-action="check-session"]'), '登录弹窗')
  click('check-session')
  await waitFor(() => find('[data-connected="true"]')?.innerText.includes('教务已连接') &&
    !find('dialog[open]'), '手动检查会话')

  const phases = new Set()
  let completed = 0
  const unsubscribe = window.api.onSyncProgress(progress => {
    phases.add(progress.phase)
    if (progress.phase === 'details') completed = progress.completed
  })
  try {
    click('sync')
    await waitFor(() => find('dialog[open] [data-action="cancel-sync"]'), '同步进度窗')
    await waitFor(() => count(2725) && find(card(first)) && !find('dialog[open]'), '同步并刷新课程', 45000)
  } finally {
    unsubscribe()
  }
  const courses = await window.api.listCourses()
  if (courses.some(course => 'bkskyl' in course) || /余量|满额/.test(document.body.innerText)) {
    throw new Error('本地检索不应包含课余量')
  }
  const rendered = document.querySelectorAll('[data-course]').length
  const department = find('input[name="kkxsh"]')
  department.focus()
  fill('kkxsh', '计算')
  await waitFor(() => find('[role="option"]')?.innerText.includes('计算机'), '开课院系输入过滤')
  find('[role="option"]').click()
  await waitFor(() => count(2722), '精确匹配开课院系')
  select('kclb', '10')
  select('campus', '01')
  select('weekday', '3')
  select('period', '6')
  fill('kcm', '高级语言')
  fill('kch', '11610')
  await waitFor(() => count(1) && find(card(first)), '本地增强与原生条件组合')
  select('period', '1')
  await waitFor(() => count(0), '排除未命中节次的课程')
  click('reset')
  await waitFor(() => count(2725), '清除全部组合条件')
  click('next-page')
  await waitFor(() => !find(card(first)) && find('[data-course]'), '下一页')
  fill('kcm', '高级语言')
  await waitFor(() => count(2) && find(card(first)) && find(card(other)), '课程名筛选并回到首页')
  fill('kxh', '04')
  await waitFor(() => count(1) && find(card(first)) && !find(card(other)), '课序号筛选')
  click('details', card(first))
  await waitFor(() => find(card(first) + ' [data-details]')?.innerText.includes('未指定'), '班级未指定')
  click('details', card(first))
  await add(first)
  click('reset')
  await waitFor(() => count(2725) && find(card(other))?.innerText.includes('时间冲突') &&
    find(card(other)).innerText.includes('同课程号'), '同号与冲突徽章')
  click('details', card(other))
  await waitFor(() => find(card(other) + ' [data-conflicts]')?.innerText.includes('4-14周 · 周一 第3–4节'),
    '硬冲突详情')
  click('details', card(other))
  find('input[name="noHardConflict"]').click()
  await waitFor(() => count(2724) && !find(card(other)), '无冲突筛选')
  click('inspect', chosen(first))
  await waitFor(() => find('dialog [data-action="remove"]') &&
    ['未指定', 'B405', 'C119', 'B407'].every(text => find('dialog').innerText.includes(text)), '课表分段详情')
  click('remove', 'dialog')
  await waitFor(() => count(2725) && !find(chosen(first)) &&
    find(card(other)) && !find(card(other)).innerText.includes('时间冲突'), '移出后重算筛选与徽章')
  fill('kxh', '666')
  await waitFor(() => count(1) && find(card('00130293-666'))?.innerText.includes('无固定排课时间'),
    '三位课序号与无排课教学班')
  click('reset')
  await waitFor(() => count(2725) && !find('input[name="noHardConflict"]').checked, '恢复全部课程')
  await add(first)
  await add('00130292-01')
  await add('11210010-03')
  await waitFor(() => find(card(second)).innerText.includes('时间冲突'), '跨课程号硬冲突')
  const [plan] = await window.api.listPlans()
  const items = await window.api.getPlanItems(plan.id)
  return {
    phases: [...phases], completed, count: courses.length, rendered,
    sequence: courses[0].kxh, slots: courses[0].slots.length,
    selected: items.map(item => item.kch + '-' + item.kxh)
  }
}

// Drive Chromium's pointer sensor with native mouse events, observing the
// in-progress preview *before* sending mouseUp. No plan writes via test APIs.
async function dragCourse(page, key, conflicts, finish = 'drop') {
  // [] means genuinely unscheduled. null means scheduled outside the active week.
  const shelf = conflicts?.length === 0
  const offWeek = conflicts === null
  const start = await runInPage(page, async (waitFor, key) => {
    const heading = document.querySelector(`[data-course="${key}"] h3`)
    heading.scrollIntoView({ block: 'center', behavior: 'instant' })
    const { left, top, height } = heading.getBoundingClientRect()
    const x = Math.round(left + 12)
    const y = Math.round(top + height / 2)
    await waitFor(() => document.elementFromPoint(x, y)?.closest('[data-course]')?.dataset.course === key,
      '可拖动卡片 ' + key)
    return { x, y }
  }, key)
  const move = point => page.sendInputEvent({
    type: 'mouseMove', ...point, button: 'left', modifiers: ['leftbuttondown']
  })
  page.sendInputEvent({ type: 'mouseMove', ...start })
  page.sendInputEvent({ type: 'mouseDown', ...start, button: 'left', clickCount: 1 })
  move({ ...start, x: start.x + 15 })
  move({ ...start, x: start.x + 35 })
  const target = await runInPage(page, async (waitFor, key, shelf, offWeek) => {
    const selector = shelf ? '.plan-shelf[data-preview="true"]' : `[data-ghost="${key}"]`
    await waitFor(() => offWeek ? document.querySelector('.drop-instruction') : document.querySelector(selector),
      '开始拖拽 ' + key)
    const area = document.querySelector(shelf ? '.plan-shelf' : '.timetable-scroll').getBoundingClientRect()
    return { x: Math.round(area.left + area.width / 2), y: Math.round(area.top + area.height / 2) }
  }, key, shelf, offWeek)
  move({ ...target, x: target.x - 12 })
  move(target)
  const preview = await runInPage(page, async (waitFor, key, shelf, offWeek) => {
    const ghosts = () => Array.from(document.querySelectorAll(`[data-ghost="${key}"]`))
    await waitFor(() => document.querySelector('.overview[data-over="true"]') &&
      (offWeek || (shelf ? document.querySelector('.plan-shelf[data-preview="true"]') : ghosts().length)),
    '拖入课表 ' + key)
    if (offWeek) {
      const hint = document.querySelector('.drop-instruction')?.textContent.replace(/\s/g, '')
      if (!hint?.includes('该课程在第24周无课，松手仍可加入当前方案') ||
        document.querySelector('[data-ghost], .plan-shelf[data-preview="true"]')) throw new Error('跨周提示错误 ' + hint)
      return null
    }
    const flags = ghosts().map(block => {
      const style = getComputedStyle(block)
      if (!block.offsetWidth || !block.offsetHeight || style.visibility === 'hidden') throw new Error('预览不可见')
      if (block.dataset.conflict === 'true') {
        const [r, g, b] = style.borderTopColor.match(/\d+/g).map(Number)
        if (r <= g + 100 || r <= b + 100 || !block.textContent.includes('高等数学')) {
          throw new Error('冲突落点必须标红并提示冲突课程')
        }
      } else if (style.borderTopStyle !== 'dashed') throw new Error('安全预览缺少虚线')
      return block.dataset.conflict === 'true'
    })
    return flags.sort()
  }, key, shelf, offWeek)
  assert.deepEqual(preview, conflicts, '各时段预览 ' + key)
  if (offWeek) await captureWorkbench(page, 'smoke-off-week')
  if (finish === 'cancel') {
    await captureWorkbench(page, 'smoke-preview')
    page.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
    page.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
    await runInPage(page, async waitFor => {
      await waitFor(() => !document.querySelector('[data-ghost]'), 'Esc 清除预览')
    })
  }
  if (finish === 'outside') {
    move(start)
    await runInPage(page, async waitFor => {
      await waitFor(() => document.querySelector('.overview[data-over="false"]'), '拖离课表')
    })
  }
  const end = finish === 'outside' ? start : target
  page.sendInputEvent({ type: 'mouseUp', ...end, button: 'left', clickCount: 1 })
  const saved = await runInPage(page, async (waitFor, key, shelf, offWeek, dropped) => {
    const selected = offWeek ? `[data-course="${key}"][data-added="true"]`
      : (shelf ? '.plan-shelf ' : '.timetable-scroll ') + `[data-plan-course="${key}"]`
    await waitFor(() => !document.querySelector('[data-ghost], .plan-shelf[data-preview="true"]') &&
      Boolean(document.querySelector(selected)) === dropped, '拖放结束 ' + key)
    // Give the pointer sensor time to dispose its post-drag click suppression.
    await new Promise(resolve => setTimeout(resolve, 65))
    if (offWeek && document.querySelector(`[data-plan-course="${key}"]`)) throw new Error('跨周误显示课程')
    const id = document.querySelector('select[aria-label="切换方案"]').value
    return (await window.api.getPlanItems(id)).some(item => item.kch + '-' + item.kxh === key)
  }, key, shelf, offWeek, finish === 'drop')
  assert.equal(saved, finish === 'drop', '拖放后的 SQLite 状态 ' + key)
}

async function exerciseTimetable(waitFor, extra) {
  const find = selector => document.querySelector(selector)
  const all = selector => Array.from(document.querySelectorAll(selector))
  const chosen = key => `[data-plan-course="${key}"]`
  for (const key of extra) {
    find(`[data-course="${key}"] [data-action="toggle"]`).click()
    await waitFor(() => find(chosen(key)), '加入 ' + key)
  }
  find('[name="noHardConflict"]').click()
  await waitFor(() => !find('[data-course="11610123-01"]'), '筛选遮蔽替代班次')
  find(chosen('11610123-04') + ' [data-action="inspect"]').click()
  await waitFor(() => find('dialog [data-action="alternatives"]'), '查看同课程号其他班次入口')
  find('dialog [data-action="alternatives"]').click()
  await waitFor(() => !find('dialog') && find('[name="kch"]').value === '11610123' &&
    !find('[name="noHardConflict"]').checked &&
    all('[data-course]').length === 2 && find('[data-course="11610123-01"]'), '清除遮蔽条件并检索同号班次')
  find('[data-action="reset"]').click()
  await waitFor(() => all('[data-course]').length === 50, '重置后显示完整首页')
  find('[data-action="diagnostics"]').click()
  await waitFor(() => find('[data-report="HARD_TIME_CONFLICT"]'), '冲突诊断列表')
  const reports = type => all(`[data-report="${type}"]`).map(row => row.innerText.replace(/\s/g, ''))
  const hard = reports('HARD_TIME_CONFLICT')
  const duplicate = reports('DUPLICATE_COURSE_CODE')
  const cross = reports('CROSS_CAMPUS_WARNING')
  find('[data-report="HARD_TIME_CONFLICT"]').click()
  await waitFor(() => ['11610503-02', '11210010-03'].every(key =>
    find(chosen(key) + '[data-highlighted="true"]')), '点击冲突联动两门课')
  return { hard, duplicate, cross }
}

async function checkGrid(waitFor, minimum) {
  if (minimum) await waitFor(() => innerWidth <= 1024 && innerHeight <= 680, '切换至最小窗口')
  const sections = ['header', '.workspace', '.course-search', '.result-list', '.overview',
    '.plan-tools', '.plan-heading', '.timetable-scroll', '.plan-shelf']
  const overflow = sections.filter(selector => {
    const node = document.querySelector(selector)
    const box = node.getBoundingClientRect()
    return node.scrollWidth > node.clientWidth || box.right > innerWidth || box.bottom > innerHeight ||
      box.left < 0 || box.top < 0 || !box.height || !box.width
  })
  const toolbar = document.querySelector('.result-toolbar')
  if (toolbar.scrollWidth > toolbar.clientWidth || toolbar.clientHeight > 50) overflow.push('.result-toolbar')
  const grid = document.querySelector('.timetable-scroll')
  if (grid.scrollHeight > grid.clientHeight || !grid.innerText.includes('08:20–09:05') ||
    !grid.innerText.includes('19:25–20:10')) overflow.push('作息列')
  for (const text of document.querySelectorAll('.slot-content .segment')) {
    const parent = text.closest('.slot-content')
    const clippedY = text.getBoundingClientRect().bottom - parent.getBoundingClientRect().bottom
    const clippedX = text.scrollWidth - text.clientWidth
    if (clippedY > 1 || clippedX > 0) {
      overflow.push({ text: text.textContent, width: parent.clientWidth, height: parent.clientHeight, clippedX, clippedY })
    }
  }
  const cells = Array.from(document.querySelectorAll('[data-cell]'), node => node.getBoundingClientRect())
  const dims = [cells.length, new Set(cells.map(c => c.x)).size, new Set(cells.map(c => c.y)).size]
  const blocks = key => Array.from(document.querySelectorAll(`[data-plan-course="${key}"]`))
  const language = blocks('11610123-04')
  const database = blocks('11610503-02')
  function pair(one, two, cell, conflict) {
    const origin = document.querySelector(`[data-cell="${cell}"]`).getBoundingClientRect()
    const right = two[0].getBoundingClientRect()
    const mate = one.find(block => Math.abs(block.getBoundingClientRect().top - right.top) < 1)
    if (!mate) return false
    const left = mate.getBoundingClientRect()
    if (!conflict && (!mate.textContent.includes('单周') || !two[0].textContent.includes('双周'))) return false
    if ([left, right].some(box => box.left < origin.left || box.right > origin.right ||
      box.top < origin.top || box.top >= origin.bottom || box.bottom <= origin.bottom)) return false
    return (left.right <= right.left || right.right <= left.left) &&
      [mate, two[0]].every(block => {
        const style = getComputedStyle(block)
        const [r, g, b] = style.borderTopColor.match(/\d+/g).map(Number)
        const red = parseFloat(style.borderTopWidth) > 0 && r > g + 100 && r > b + 100
        return block.dataset.conflict === String(conflict) && red === conflict
      })
  }
  return {
    overflow, dims, merged: language.length, oddEven: pair(language, blocks('11610405-01'), '3-5', false),
    overlap: pair(database, blocks('11210010-03'), '2-3', true),
    redBlocks: document.querySelectorAll('[data-plan-course][data-conflict="true"]').length
  }
}

async function captureWorkbench(page, name) {
  const image = await page.capturePage()
  assert.ok(!image.isEmpty())
  writeFileSync(new URL('../out/' + name + '.png', import.meta.url), image.toPNG())
}

async function captureGrid(page, minimum) {
  const result = await runInPage(page, checkGrid, minimum)
  await captureWorkbench(page, minimum ? 'smoke-min' : 'smoke')
  assert.deepEqual(result, {
    overflow: [], dims: [70, 7, 10], merged: 2, oddEven: true, overlap: true, redBlocks: 2
  })
}

async function checkDiagnostics(page) {
  // A pinned hard conflict should return after hovering the other two types.
  for (const [type, expected] of [
    ['DUPLICATE_COURSE_CODE', ['11610405-01', '11610405-02']],
    ['CROSS_CAMPUS_WARNING', ['11610123-04', '11610321-03']]
  ]) {
    const point = await runInPage(page, (_, type) => {
      const { x, y } = document.querySelector(`[data-report="${type}"]`).getBoundingClientRect()
      return { x: Math.ceil(x + 10), y: Math.ceil(y + 10) }
    }, type)
    page.sendInputEvent({ type: 'mouseMove', ...point })
    await runInPage(page, async (waitFor, expected) => {
      await waitFor(() => Array.from(document.querySelectorAll('[data-highlighted="true"]'),
        node => node.dataset.planCourse).sort().join() === expected.join(), '悬停仅定位涉事时段 ' + expected)
    }, expected)
  }
  page.sendInputEvent({ type: 'mouseMove', x: 5, y: 5 })
  await runInPage(page, async waitFor => {
    await waitFor(() => document.querySelector('[data-plan-course="11210010-03"][data-highlighted="true"]'),
      '恢复锁定的硬冲突')
    document.querySelector('[data-action="close-diagnostics"]').click()
    await waitFor(() => !document.querySelector('[data-report], [data-highlighted="true"]'), '关闭诊断并取消高亮')
    document.querySelector('[data-plan-course="11610503-02"] [data-action="inspect"]').click()
    await waitFor(() => document.querySelector('dialog [data-issue="HARD_TIME_CONFLICT"]') &&
      document.querySelector('dialog [data-issue="CROSS_CAMPUS_WARNING"]')?.innerText.includes('EVENING'),
    '课表块详情包含所有相关诊断')
  })
  await captureWorkbench(page, 'smoke-details')
  page.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  page.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  await runInPage(page, async waitFor => {
    await waitFor(() => !document.querySelector('dialog'), '退出详情')
  })
}

function plannerControls(waitFor) {
  const find = selector => document.querySelector(selector)
  const all = selector => Array.from(document.querySelectorAll(selector))
  const action = name => find('[data-action="' + name + '"]')
  const plans = () => find('select[aria-label="切换方案"]')
  const week = () => find('select[aria-label="教学周"]')
  const cards = key => all('[data-plan-course="' + key + '"]')
  const hours = () => Number(find('[data-hours]')?.dataset.hours)
  function click(name) {
    const control = action(name)
    if (!control || control.disabled) throw new Error('操作不可用：' + name)
    control.click()
  }
  function select(field, value) {
    if (field.disabled) throw new Error('无法切换：' + field.ariaLabel)
    field.value = String(value)
    if (field.value !== String(value)) throw new Error('没有选项：' + value)
    field.dispatchEvent(new Event('change', { bubbles: true }))
  }
  async function dialog(launcher, command) {
    click(launcher)
    await waitFor(() => action(command), command)
    click(command)
  }
  async function manage(command, name) {
    await dialog('manage-plans', command)
    await waitFor(() => action('confirm-plan'), '方案操作表单')
    if (name) {
      const input = find('input[aria-label="方案名称"]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, name)
      input.dispatchEvent(new Event('input', { bubbles: true }))
      await waitFor(() => input.value === name && !action('confirm-plan').disabled, '输入方案名称')
    }
    click('confirm-plan')
    await waitFor(() => !find('dialog') && !plans().disabled, command)
  }
  return { waitFor, find, all, action, plans, week, cards, hours, click, select, dialog, manage }
}

function runInPlanner(page, step, ...args) {
  return page.executeJavaScript('(' + step + ')((' + plannerControls + ')(' + waitFor + '), ...' + JSON.stringify(args) + ')')
}

async function checkPlans(page, expected) {
  const original = await runInPlanner(page, async ({ waitFor, click, action, plans, hours }) => {
    click('manage-plans')
    await waitFor(() => action('delete-plan')?.disabled, '禁删唯一方案')
    return { id: plans().value, hours: hours(), deleted: await window.api.deletePlan(plans().value) }
  })
  assert.equal(original.deleted, false, 'SQLite 拒绝删除最后一个方案')
  assert.equal(original.hours, 32, '总览按班去重节数')
  await captureWorkbench(page, 'smoke-plans')
  const { sourceKeys, cloneKeys, name } = await runInPlanner(page, async ({
    waitFor, find, plans, click, cards, manage, select
  }, source) => {
    find('dialog [aria-label="关闭"]').click()
    await waitFor(() => !find('dialog'), '关闭方案管理')
    await manage('create-plan', '周末优先')
    await waitFor(() => plans().selectedOptions[0]?.textContent.includes('周末优先') &&
      !find('[data-plan-course]'), '切至新建的空方案')
    await manage('delete-plan')
    await waitFor(() => plans().value === source && plans().length === 1, '删除后恢复方案 A')
    const database = '11610503-02'
    click('clone-plan')
    await waitFor(() => plans().value !== source && plans().length === 2 && cards(database).length === 2,
      '切至克隆方案')
    const clone = plans().value
    await manage('rename-plan', '备选方案 B')
    find('[data-course="11610503-02"] [data-action="toggle"]').click()
    await waitFor(() => !cards(database).length, '仅在副本移除数据库')
    select(plans(), source)
    await waitFor(() => plans().value === source && cards(database).length === 2, '切回原方案')
    select(plans(), clone)
    await waitFor(() => plans().value === clone && !cards(database).length, '恢复副本独立选课')
    const keys = async id => (await window.api.getPlanItems(id)).map(row => row.kch + '-' + row.kxh).sort()
    return {
      sourceKeys: await keys(source), cloneKeys: await keys(clone),
      name: (await window.api.listPlans()).find(plan => plan.id === clone)?.name
    }
  }, original.id)
  assert.equal(name, '备选方案 B')
  assert.deepEqual(sourceKeys, expected)
  assert.deepEqual(cloneKeys, expected.filter(key => key !== '11610503-02'))
  console.log('Last-plan guard, create, delete, one-click clone, rename and independent switching passed')
}

async function checkWeeks(page) {
  const options = await runInPlanner(page, async ({ week, select, waitFor, hours }) => {
    select(week(), 5)
    await waitFor(() => hours() === 22, '第 5 周副本学时')
    return Array.from(week().options, option => option.value)
  })
  assert.deepEqual(options, ['', ...Array.from({ length: 24 }, (_, i) => String(i + 1))])
  // In the overview this course had two ghosts. Week 5 has only the conflicting one.
  await dragCourse(page, '11610503-02', [true])
  for (const weekNumber of [5, 6]) {
    const result = await runInPlanner(page, async ({ waitFor, find, cards, all, hours, click, week }, n) => {
      if (n === 6) click('next-week')
      await waitFor(() => week().value === String(n) && hours() === (n === 5 ? 24 : 28), '翻周与学时 ' + n)
      const origin = find('[data-cell="3-5"]').getBoundingClientRect()
      const language = cards('11610123-04')
      const lab = cards('11610405-01')
      const block = [...language, ...lab].find(node => {
        const rect = node.getBoundingClientRect()
        return rect.left >= origin.left && rect.right <= origin.right && rect.top >= origin.top && rect.top < origin.bottom
      })
      return {
        language: language.length, lab: lab.length, room: block?.textContent.includes(n === 5 ? 'B407' : 'B402'),
        full: block?.dataset.lanes === '1' && block.getBoundingClientRect().width >= origin.width - 8,
        monday: language.some(node => node.textContent.includes('B405')),
        late: language.some(node => node.textContent.includes('C119')),
        red: all('[data-plan-course][data-conflict="true"]').length,
        health: find('[data-health]')?.dataset.health
      }
    }, weekNumber)
    const odd = weekNumber === 5
    assert.deepEqual(result, {
      language: odd ? 2 : 1, lab: odd ? 0 : 1, room: true, full: true, monday: true, late: false,
      red: 2, health: '有冲突'
    })
    await captureWorkbench(page, odd ? 'smoke-week-05' : 'smoke-week-06')
  }
  await runInPlanner(page, async ({ waitFor, find, cards, all, hours, click, week, select }) => {
    click('prev-week')
    const other = '[data-course="11610123-01"]'
    await waitFor(() => week().value === '5' && find(other + ' .collision'), '上一周与卡片徽章')
    find(other + ' .collision').click()
    await waitFor(() => find(other + ' [data-conflicts]')?.innerText.includes('第5周'), '单周冲突详情')
    find('[name="noHardConflict"]').click()
    await waitFor(() => !find(other), '单周冲突筛选')
    select(week(), 15)
    await waitFor(() => find(other) && !find(other + ' .collision') &&
      cards('11610123-04').length === 2 && cards('11610123-04').every(node => node.textContent.includes('C119')),
    '第 15 周恢复候选与换教室')
    click('reset')
    await waitFor(() => !find('[name="noHardConflict"]').checked, '恢复筛选')
    click('diagnostics')
    await waitFor(() => find('[data-report="HARD_TIME_CONFLICT"]')?.innerText.includes('第15周') &&
      all('[data-report="CROSS_CAMPUS_WARNING"]').length === 1, '单周硬冲突与跨区预警')
    select(week(), 24)
    await waitFor(() => hours() === 0 && !find('.slot-block') && find('.plan-shelf [data-plan-course="00130293-666"]') &&
      all('[data-report]').length === 1 && find('[data-report="DUPLICATE_COURSE_CODE"]') &&
      find('[data-health="待核对"]'),
    '第 24 周无排课，保留同号与无固定课程')
    click('close-diagnostics')
    await waitFor(() => !find('[data-report]'), '关闭单周诊断')
  })
  console.log('Week 5/6 lanes, room changes, hours, single ghost, filter and week 24 diagnostics passed')
}

async function checkChecklist(page, expected) {
  const rows = await runInPlanner(page, async ({ waitFor, all, find, click }) => {
    click('checklist')
    await waitFor(() => find('dialog table tbody tr') &&
      ['硬时间冲突', '同课程号重复'].every(word => find('dialog [role="alert"]')?.innerText.includes(word)),
    '空白的第 24 周仍显示全学期清单与风险')
    return all('dialog tbody tr').map(row => row.dataset.section).sort()
  })
  assert.deepEqual(rows, expected)
  await captureWorkbench(page, 'smoke-checklist')
  const [code, sequence, threeDigits, list] = await runInPlanner(page, async ({ waitFor, find, action }) => {
    // Capture the browser API arguments without reading or replacing the user's clipboard.
    const writes = []
    Object.defineProperty(navigator.clipboard, 'writeText', {
      configurable: true, value: async text => { writes.push(text) }
    })
    try {
      const row = find('[data-section="00130292-01"]')
      for (const button of [
        row.querySelector('[data-action="copy-kch"]'), row.querySelector('[data-action="copy-kxh"]'),
        find('[data-section="00130293-666"] [data-action="copy-kxh"]'), action('copy-all')
      ]) {
        button.click()
        await waitFor(() => button.innerText.includes('已复制'), '复制反馈')
      }
    } finally {
      delete navigator.clipboard.writeText
    }
    find('dialog [aria-label="关闭"]').click()
    await waitFor(() => !find('dialog'), '关闭清单')
    return writes
  })
  assert.deepEqual([code, sequence, threeDigits], ['00130292', '01', '666'])
  assert.match(list, /中华诗词之美（尔雅）\t00130292\t01\t2\t教师待定\t周一/)
  assert.match(list, /中国古典文学导读\t00130293\t666\t2\t教师待定\t无固定排课/)
  assert.deepEqual(list.split('\n').slice(1).map(row => row.split('\t').slice(1, 3).join('-')).sort(), expected)
  console.log('Semester checklist, risk alerts, per-field and full clipboard writes (isolated sink) passed')
}

// Stub only the native picker responses, inside this test process. Keep the real IPC,
// main-window validation, Canvas encoding and filesystem operations in the loop.
async function checkFiles(win, expected) {
  const page = win.webContents
  const { app, dialog, nativeImage } = electron
  const dir = app.getPath('userData')
  const png = join(dir, 'plan.png')
  const json = join(dir, 'plan.json')
  const { showSaveDialog, showOpenDialog } = dialog
  dialog.showSaveDialog = async (parent, options) => {
    assert.equal(parent, win)
    const extension = options.filters[0].extensions[0]
    assert.ok(['png', 'json'].includes(extension))
    return { canceled: false, filePath: extension === 'png' ? png : json }
  }
  dialog.showOpenDialog = async (parent, options) => {
    assert.equal(parent, win)
    assert.deepEqual(options.filters[0].extensions, ['json'])
    return { canceled: false, filePaths: [json] }
  }
  const execute = command => runInPlanner(page, async ({ waitFor, dialog, find, plans }, command) => {
    await dialog('files', command)
    await waitFor(() => !find('dialog') && !plans().disabled, command, 15000)
    return plans().value
  }, command)
  try {
    await runInPlanner(page, async ({ waitFor, action, click }) => {
      click('files')
      await waitFor(() => action('export-png') && action('export-json') && action('import-json'), '导入导出面板')
    })
    await captureWorkbench(page, 'smoke-files')
    await runInPlanner(page, async ({ waitFor, find }) => {
      find('dialog [aria-label="关闭"]').click()
      await waitFor(() => !find('dialog'), '关闭导入导出面板')
    })
    const current = await execute('export-png')
    const bytes = readFileSync(png)
    const { width, height } = nativeImage.createFromBuffer(bytes).getSize()
    assert.ok(width >= 2800 && height >= 2000, '导出高清完整课表')
    writeFileSync(new URL('../out/smoke-poster.png', import.meta.url), bytes)
    await runInPlanner(page, async ({ waitFor, select, week, hours }) => {
      select(week(), 5)
      await waitFor(() => hours() === 24, '第 5 周导出')
    })
    assert.equal(await execute('export-png'), current)
    const weekly = readFileSync(png)
    const weekSize = nativeImage.createFromBuffer(weekly).getSize()
    assert.ok(weekSize.width >= 2800 && weekSize.width < width && weekSize.height >= 2000, '单周海报重排轨道')
    writeFileSync(new URL('../out/smoke-poster-week-05.png', import.meta.url), weekly)
    // The backup must still cover every selected section, regardless of the view.
    assert.equal(await execute('export-json'), current)
    const backup = JSON.parse(readFileSync(json, 'utf8'))
    assert.equal(backup.zxjxjhh, '2026-2027-1-1')
    assert.equal(backup.name, '备选方案 B')
    assert.deepEqual(backup.items.map(row => row.kch + '-' + row.kxh).sort(), expected)
    const imported = await execute('import-json')
    assert.notEqual(imported, current, '导入生成独立方案')
    const keys = await runInPlanner(page, async ({ plans }) => {
      if (plans().length !== 3) throw new Error('导入后方案数量错误')
      const items = await window.api.getPlanItems(plans().value)
      return items.map(row => row.kch + '-' + row.kxh).sort()
    })
    assert.deepEqual(keys, expected)
    backup.items.push({ kch: '00000000', kxh: '01', color_seed: null })
    writeFileSync(json, JSON.stringify(backup))
    assert.notEqual(await execute('import-json'), imported)
    await runInPlanner(page, async ({ waitFor, find, plans, hours, manage, select, week }, imported) => {
      await waitFor(() => hours() === 24 &&
        find('.plan-shelf [data-plan-course="00000000-01"]')?.innerText.includes('停开'), '导入停开教学班')
      await manage('delete-plan')
      select(plans(), imported)
      await waitFor(() => plans().value === imported && !plans().disabled, '回到完整备份')
      select(week(), '')
      await waitFor(() => hours() === 32, '恢复总览')
    }, imported)
    console.log('Canvas PNG and JSON file round-trip via real IPC and isolated native pickers passed',
      { width, height, weekSize, items: keys.length })
    return imported
  } finally {
    dialog.showSaveDialog = showSaveDialog
    dialog.showOpenDialog = showOpenDialog
  }
}

async function checkWorkbench(win, offline) {
  const page = win.webContents
  const { rendered, ...result } = await runInPage(page, exerciseWorkbench)
  assert.ok(rendered > 0 && rendered <= 50)
  assert.deepEqual(result, {
    phases: ['index', 'schedule', 'list', 'details', 'saving', 'done'],
    completed: 2725, count: 2725, sequence: '04', slots: 4,
    selected: ['11610123-04', '00130292-01', '11210010-03']
  })
  console.log('Manual UI sync, SQLite, pagination, filters, conflict details and plan edits passed',
    { rendered, ...result })

  win.focus()
  page.focus()
  await runInPage(page, async waitFor => {
    document.querySelector('[data-course="11610123-04"] [data-action="toggle"]').click()
    await waitFor(() => !document.querySelector('[data-plan-course="11610123-04"]'), '重新拖入分段课程前移出')
  })
  await dragCourse(page, '11610123-04', [false, false])
  await dragCourse(page, '11610503-02', [false, true], 'cancel')
  await dragCourse(page, '11610503-02', [false, true])
  await dragCourse(page, '11610405-01', [false], 'outside')
  await dragCourse(page, '11610405-01', [false])
  await dragCourse(page, '00130293-666', [])
  console.log('Pointer drag, safe and conflicting ghosts, Esc, outside release, shelf and SQLite passed')

  const extra = ['11610405-02', '11610321-03', '11610325-02', '11610328-01', '11610330-02']
  const { hard, duplicate, cross } = await runInPage(page, exerciseTimetable, extra)
  assert.equal(hard.length, 1)
  assert.match(hard[0], /高等数学/)
  assert.match(hard[0], /数据库原理/)
  assert.match(hard[0], /1[-–]16周/)
  assert.match(hard[0], /周二.*3[-–]4节/)
  assert.equal(duplicate.length, 1)
  assert.match(duplicate[0], /11610405/)
  assert.equal(cross.length, 3)
  for (const trip of [/HIGH.*北区.*西区/, /LUNCH.*西区.*北区/, /EVENING.*北区.*东区/]) {
    assert.ok(cross.some(text => trip.test(text)), '跨校区方向与时段 ' + cross)
  }
  console.log('Alternatives, risk groups and linked highlights passed', { hard, duplicate, cross })
  await captureWorkbench(page, 'smoke-diagnostics')
  await checkDiagnostics(page)
  console.log('Hover and pinned highlights, related reports and detail dismissal passed')
  await captureGrid(page, false)
  win.setSize(1024, 680)
  await captureGrid(page, true)
  console.log('7x10 grid, split rooms, odd/even lanes, red conflict borders and 1024x680 layout passed')

  win.setSize(1360, 860)
  const expected = [...result.selected, '11610503-02', '11610405-01', '00130293-666', ...extra].sort()
  await checkPlans(page, expected)
  await checkWeeks(page)
  await checkChecklist(page, expected)
  await dragCourse(page, '11610123-01', null)
  await runInPlanner(page, async ({ waitFor, select, week, cards, find, hours }) => {
    select(week(), '')
    await waitFor(() => cards('11610123-01').length === 1 && hours() === 34, '总览显示跨周拖入的课程')
    find('[data-course="11610123-01"] [data-action="toggle"]').click()
    await waitFor(() => hours() === 32 && !cards('11610123-01').length, '恢复原先的备选方案')
  })
  const imported = await checkFiles(win, expected)
  await runInPlanner(page, async ({ waitFor, click, find, action, plans, hours }, id) => {
    click('sync')
    await waitFor(() => action('cancel-sync'), '同期重同步')
    await waitFor(() => !find('dialog') && plans().value === id && hours() === 32,
      '同期重同步保留导入的激活方案', 45000)
  }, imported)
  console.log('Off-week drop without ghosts and active plan across same-semester refresh passed')

  await runInPage(page, async waitFor => {
    document.querySelector('[data-action="connect"]').click()
    await waitFor(() => document.querySelector('[data-action="logout"]'), '账号弹窗')
    document.querySelector('[data-action="logout"]').click()
    await waitFor(() => !document.querySelector('[data-connected="true"]'), '注销')
  })
  assert.deepEqual(await offline.store.cookies.get({}), [])
  const before = offline.requests()
  const loaded = once(page, 'did-finish-load')
  page.reload()
  await loaded
  const { readyMs, keys, active } = await runInPlanner(page, async ({ waitFor, plans }) => {
    await waitFor(() => document.querySelector('.plan-shelf [data-plan-course="00130293-666"]') &&
      document.querySelector('[data-course="11610123-04"]')?.innerText.includes('已加入当前方案'),
    '重载后恢复本地课程与方案')
    const keys = new Set(Array.from(document.querySelectorAll('[data-plan-course]'), node => node.dataset.planCourse))
    return { readyMs: Math.round(performance.now()), keys: [...keys].sort(), active: plans().value }
  })
  assert.equal(active, imported, '重载后仍选中导入的方案')
  assert.deepEqual(keys, expected, '重载后准确恢复所有教学班')
  assert.equal(offline.requests(), before, '离线重载不应自动访问教务')
  console.log('Local logout and offline reload with persisted plan passed', { readyMs, keys })
}

async function checkWindow() {
  const { app } = electron
  console.log('Starting main process', process.versions.electron)
  function fail(error) {
    console.error(error)
    app.exit(1)
  }
  setTimeout(() => fail('等待工作台超时'), 135000).unref()
  app.once('browser-window-created', (_, win) => {
    const page = win.webContents
    const offline = installOfflineFixtures(win)
    console.log('Window created')
    page.on('console-message', event => {
      if (event.level === 'error') fail(event.message)
    })
    page.on('did-fail-load', (_, code, message) => fail({ code, message }))
    page.on('preload-error', (_, path, error) => fail(error))
    page.on('render-process-gone', (_, details) => fail(details))
    page.once('did-finish-load', async () => {
      console.log('Page loaded')
      try {
        const result = await runInPage(page, inspectPage)
        assert.equal(offline.requests(), 0, '空库启动不应自动访问教务')
        assert.equal(result.isolated, true)
        assert.deepEqual(result.methods, [
          'health', 'getCurrentSemester', 'getDictionaries', 'getBellSchedule', 'listCourses',
          'listPlans', 'createPlan', 'clonePlan', 'renamePlan', 'deletePlan',
          'getPlanItems', 'addPlanItem', 'removePlanItem', 'exportPlanPng', 'exportPlanJson', 'importPlanJson',
          'getSessionStatus', 'openLoginWindow', 'loginWithCookie', 'logout',
          'startSync', 'cancelSync', 'onSyncProgress'
        ].sort())
        assert.equal(result.health.ok, true)
        assert.equal(result.health.bellPeriods, 10)
        assert.equal(result.periods, 10)
        assert.equal(result.semester, null)
        assert.deepEqual(result.dictionaries, [])
        assert.deepEqual(result.courses, [])
        assert.equal(result.cancelled, false)
        assert.deepEqual(result.plans, [])
        assert.deepEqual(result.items, [])
        assert.equal(win.getTitle(), 'TGU-Courses-Selection')
        assert.equal(result.heading, 'TGU-Courses-Selection')
        assert.equal(result.author, 'Hailuo')
        assert.equal(result.empty, true)
        await captureWorkbench(page, 'smoke-start')
        console.log('Electron', process.versions.electron, 'Node', process.versions.node, result)
        await checkSession(win, offline)
        await checkWorkbench(win, offline)
        app.quit()
      } catch (error) {
        fail(error)
      }
    })
  })
  await import('../out/main/index.js').catch(fail)
}

if (process.versions.electron) await checkWindow()
else launch()
