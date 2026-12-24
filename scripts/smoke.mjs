import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron'
import pkg from '../package.json' with { type: 'json' }

// Node owns the temporary profile until Electron has released all file handles.
function launch() {
  const dir = mkdtempSync(join(tmpdir(), 'tgu-smoke-'))
  const db = join(dir, 'test.sqlite')
  try {
    // 同一临时用户目录连续启动三个进程，验证登录和注销都能跨进程生效。
    for (const stage of ['login', 'restore', 'workbench']) {
      // 工作台重载后仍需连续渲染帧，含窗口被其他应用遮挡的情况。
      const child = spawnSync(electron, [fileURLToPath(import.meta.url), `--user-data-dir=${dir}`,
        '--no-error-dialogs', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'], {
        env: { ...process.env, TGU_DB_PATH: db, TGU_SMOKE_STAGE: stage },
        stdio: 'inherit',
        timeout: 150000
      })
      if (child.error) throw child.error
      assert.equal(child.status, 0, 'Electron 冒烟检查失败：' + stage)
    }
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
  const link = document.querySelector('.workbench > .repository-link')
  const rect = link.getBoundingClientRect()
  if (rect.left < 0 || rect.left > 30 || rect.bottom > innerHeight || rect.top < innerHeight - 42 ||
    document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)?.closest('a') !== link) {
    throw new Error('左下角仓库链接不可点击')
  }
  for (const weight of [400, 500, 700]) {
    const faces = await document.fonts.load(weight + ' 14px "HarmonyOS Sans SC"', '课表')
    if (!faces.some(face => face.status === 'loaded' && face.weight === String(weight))) {
      throw new Error('内嵌字体未加载：' + weight)
    }
  }
  return {
    repository: link.href,
    health, plans, items, semester, dictionaries, periods: bells.length, courses, cancelled,
    heading: document.querySelector('h1')?.innerText,
    appearance: !!document.querySelector('header [data-action="appearance"]'),
    empty: document.body.innerText.includes('个人培养方案') && !!document.querySelector('.study-intro'),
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
  // 仅测试用的教师简称，保留通识课的缺失教师场景。
  const teachers = {
    '11610123': '陈老师', '11610503': '林老师', '11210010': '刘老师', '11610405': '赵老师',
    '11610321': '张老师', '11610325': '徐老师', '11610328': '李老师', '11610330': '王老师'
  }
  for (const course of records) if (teachers[course.KCH]) course.JSM = teachers[course.KCH]
  while (records.length < pageContext.totalCount) {
    const i = records.length
    const KCH = String(12000000 + i)
    records.push({
      ...database, KCH, KXH: '01',
      KCM: i === 100 ? '概率论与数理统计' : i === 101 ? '概率论与数理统计B'
        : ['数据结构', '计算机网络', '操作系统', '软件工程'][i % 4]
    })
    details.set(KCH + '-01', details.get('11610503-02'))
  }
  return { records, pageContext, details }
}

// Only the first 60 sections are in the plan. Other courses can share their names.
const plannedSections = 60

// Install the intercept before any renderer code runs, including automatic session checks.
function installOfflineFixtures(win) {
  const { app, session } = electron
  assert.equal(app.getPath('userData'), dirname(process.env.TGU_DB_PATH))
  const store = session.fromPartition('jwxs')
  assert.equal(store.isPersistent(), false)
  const origin = 'https://jwxs.tiangong.edu.cn'
  const curriculum = origin + '/student/teachingResources/courseCurriculum'
  const planQuery = origin + '/student/integratedQuery/'
  const index = curriculum + '/index'
  const fixture = name => readFileSync(new URL('../tests/fixtures/' + name, import.meta.url), 'utf8')
  const { records, pageContext, details } = makeCatalog(fixture)
  const guidance = JSON.parse(fixture('guidance.json'))
  const inPlan = new Map(records.slice(0, plannedSections).map(course => [course.KCH, course]))
  const attributes = { '11610123': '必修', '11610321': '必修', '11610330': '限选', '11610405': '限选' }
  guidance.list.push({
    zxjxjhh: '2026-2027-1-1', zxjxjhm: '2026-2027学年秋', xdxf: 0, xdmc: 0,
    cjList: Array.from(inPlan.values(), ({ KCH, KCM, XF }) => ({
      id: { courseNumber: KCH }, courseName: KCM, credit: XF, courseAttributeName: attributes[KCH] ?? '任选'
    }))
  })
  const html = fixture('index.html')
  const page = win.webContents
  assert.notEqual(store, page.session)
  page.session.enableNetworkEmulation({ offline: true })
  store.enableNetworkEmulation({ offline: true })
  let requests = 0
  store.protocol.handle('https', async request => {
    requests++
    if (request.url === origin + '/login') return new Response('<title>登录</title>')
    if (request.url === origin + '/student/home') return new Response('<title>学生首页</title>')
    if (request.url === planQuery + 'planCompletion/index') return new Response(fixture('planCompletion.html'))
    if (request.url === planQuery + 'instructionPlanQuery/detail/index') return new Response(fixture('instructionPlan.html'))
    if (request.url === planQuery + 'instructionPlanQuery/ExampleV1/detail/callback') {
      return Response.json(guidance)
    }
    if (request.url === origin + '/ajax/student/getSectionAndTime') return Response.json({ status: 203 })
    if (request.url === curriculum + '/search') {
      const term = new URLSearchParams(await request.text()).get('zxjxjhh')
      if (term === '2025-2026-2-1') {
        return Response.json({
          records: [{ ...records[0], ZXJXJHH: term, ZXJXJHM: '2025-2026学年春', KXH: '07' }],
          pageContext: { totalCount: 1 }
        })
      }
      return Response.json({ records, pageContext })
    }
    if (request.url.startsWith(curriculum + '/searchCurriculum/callback?')) {
      const params = new URL(request.url).searchParams
      const key = params.get('courseCode') + '-' + params.get('courseSequenceCode')
      if (params.get('planCode') === '2025-2026-2-1' && key === '11610123-07') return Response.json([null])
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
async function checkLoginWindow(win, { store, origin }) {
  const { app } = electron
  const page = win.webContents
  const loginWindow = () => new Promise((resolve, reject) => {
    app.once('browser-window-created', (_, child) => {
      child.webContents.once('did-fail-load', () => reject(new Error('离线登录页加载失败')))
      child.webContents.once('did-finish-load', () => resolve(child))
    })
  })
  const opened = loginWindow()
  const result = page.executeJavaScript('window.api.openLoginWindow()')
  const child = await opened
  assert.equal(child.getParentWindow(), win)
  assert.equal(child.webContents.session, store)
  assert.equal(child.webContents.getURL(), origin + '/login')
  child.close()
  assert.deepEqual(await result, { authenticated: false, cancelled: true })

  // 模拟在教务窗口登录后跳转到学生首页，验证主窗口能结束等待。
  const signedIn = loginWindow()
  const login = page.executeJavaScript('window.api.openLoginWindow()')
  const student = await signedIn
  await store.cookies.set({ url: origin, name: 'JSESSIONID', value: 'valid', secure: true, httpOnly: true })
  await student.webContents.executeJavaScript("location.assign('/student/home')")
  assert.equal((await login).authenticated, true)
  assert.equal(student.isDestroyed(), true)
  console.log('HTTPS login detected and login window closed automatically')
}

async function checkRestoredSession(page, offline) {
  await runInPage(page, async waitFor => {
    await waitFor(() => document.querySelector('[data-connected="true"]'), '重启后自动恢复教务账号')
    if (document.querySelector('dialog')) throw new Error('恢复会话时不应自动打开弹窗')
  })
  assert.equal(offline.requests(), 1, '重启后应仅验证一次已保存的会话')
  assert.deepEqual(await page.session.cookies.get({ url: offline.index }), [])
  assert.deepEqual(await page.executeJavaScript('window.api.logout()'), { authenticated: false })
  assert.deepEqual(await offline.store.cookies.get({}), [])
  console.log('Restored the verified session after restart and logged out')
}

async function checkSession(page, { store, index }) {
  await runInPage(page, async (waitFor, repository) => {
    document.querySelector('[data-action="connect"]').click()
    await waitFor(() => document.querySelector('[data-action="cookie"]'), '手动登录入口')
    if (document.querySelector('dialog a[target="_blank"]')?.href !== repository) throw new Error('GitHub 链接异常')
    document.querySelector('[data-action="cookie"]').click()
    await waitFor(() => document.querySelector('dialog input[type="password"]') &&
      document.querySelector('dialog').innerText.includes('JSESSIONID'), 'Cookie 提示')
    document.querySelector('dialog input').value = 'Cookie: JSESSIONID=valid'
    document.querySelector('[data-action="login-cookie"]').click()
    await waitFor(() => document.querySelector('[data-connected="true"]')?.getAttribute('aria-label') === '教务已连接' &&
      document.querySelector('dialog select[name="currentTerm"]'), '登录后选择当前学期')
    const term = document.querySelector('dialog select[name="currentTerm"]')
    if (term.value !== '' || !document.querySelector('[data-action="confirm-term"]').disabled) {
      throw new Error('登录后必须由用户确认当前学期')
    }
    const choices = Array.from(term.options, option => option.value).filter(Boolean)
    if (choices.join() !== '2026-2027-1-1,2025-2026-2-1') throw new Error('教务可选学期不完整')
  }, pkg.githubUrl)
  await captureWorkbench(page, 'smoke-current-term')
  await runInPage(page, async waitFor => {
    document.querySelector('dialog [aria-label="关闭"]').click()
    await waitFor(() => !document.querySelector('dialog') && !document.querySelector('[data-course]'),
      '跳过选择时课程列表为空')
  })
  const invalid = await page.executeJavaScript("window.api.loginWithCookie('other=invalid')")
  assert.equal(invalid.authenticated, false)
  assert.deepEqual((await store.cookies.get({ url: index })).map(c => c.name), ['JSESSIONID'])
  assert.deepEqual(await page.session.cookies.get({ url: index }), [])
  console.log('Offline login window, cookie rollback and partition isolation passed')
}

async function checkTrainingPlan(page, offline) {
  const before = offline.requests()
  const summary = await runInPage(page, async waitFor => {
    const find = selector => document.querySelector(selector)
    find('[data-action="connect"]').click()
    await waitFor(() => find('[data-action="fetch-training-plan"]'), '培养方案抓取入口')
    find('[data-action="fetch-training-plan"]').click()
    await waitFor(() => find('[data-testid="training-plan-summary"]'), '个人培养方案摘要')
    return find('[data-testid="training-plan-summary"]').innerText
  })
  assert.match(summary, /2 个课组、3 条课程记录/)
  assert.match(summary, /要求总学分 120/)
  assert.match(summary, /教务概览显示 4 门/)
  assert.equal(offline.requests(), before + 3)
  assert.equal(await page.executeJavaScript('window.api.getCurrentSemester()'), null)
  await captureWorkbench(page, 'smoke-training-plan')
  await runInPage(page, async waitFor => {
    const find = selector => document.querySelector(selector)
    find('[data-action="view-study"]').click()
    await waitFor(() => !find('dialog') && find('[data-term="2098-2099学年秋"]'), '可选择学期')
    find('[data-term="2098-2099学年秋"]').click()
    await waitFor(() => !find('dialog') && find('[data-study-course="00A101"]'), '从抓取摘要打开学期清单')
    const input = find('input[aria-label="入学年份"]')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '2097')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await waitFor(() => find('.study-title').innerText.includes('大二上学期') &&
      find('.credit-term dl').innerText.includes('0 学分'), '年级和学期最低学分')
    find('.study-filters input').click()
    await waitFor(() => !find('[data-study-course="00A101"]'), '隐藏通过课程')
    find('[data-term="2098-2099学年春"]').click()
    await waitFor(() => find('.study-title').innerText.includes('大二下学期') &&
      find('.credit-term dl').innerText.includes('2.5 学分'), '春季学期')
    find('[data-term=""]').click()
    await waitFor(() => !!find('[data-study-course="003B03"]') && !find('.credit-term'), '未指定学期课程单列')
    find('[data-term="2098-2099学年秋"]').click()
    await waitFor(() => !!find('[data-study-course="00A101"]'), '回到秋季学期')
    find('[data-action="sections"]').click()
    await waitFor(() => find('.picker-empty')?.innerText.includes('同步课程'), '未同步课程时给出说明')
    find('[data-action="sections"]').click()
    await waitFor(() => !!find('.study-panels'), '未同步时仍能回到学期清单')
  })
  await captureWorkbench(page, 'smoke-study')
  await captureMinimum(page, 'smoke-study-min', '.app-bar, .study-heading, .study-toolbar, .study-panels')
  await runInPage(page, async waitFor => {
    document.querySelector('[data-action="planner"]').click()
    await waitFor(() => document.querySelector('[data-action="planner"]').getAttribute('aria-pressed') === 'true' &&
      document.querySelector('[data-action="choose-term"]') && !document.querySelector('[data-course]'),
    '切换到排课工作台，等待确认学期')
  })
  assert.equal(offline.requests(), before + 3)
  console.log('Manual training plan fetch, summary and unchanged course database passed')
}

async function exerciseWorkbench(waitFor, total, plannedCount) {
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
    return find('[data-results]')?.textContent.replace(/\s/g, '') === `${n}/${total}个教学班`
  }
  async function add(key) {
    click('toggle', card(key))
    await waitFor(() => find(chosen(key)) && find(card(key))?.dataset.added === 'true' &&
      find(card(key) + ' [data-action="toggle"]').title === '移出方案', '加入 ' + key)
  }

  click('choose-term')
  await waitFor(() => find('dialog select[name="currentTerm"]'), '重新选择当前学期')
  select('currentTerm', '2026-2027-1-1')
  await waitFor(() => !find('[data-action="confirm-term"]').disabled && !find('[data-course]'),
    '确认前不展示教学班')

  const phases = new Set()
  let completed = 0
  const unsubscribe = window.api.onSyncProgress(progress => {
    phases.add(progress.phase)
    if (progress.phase === 'details') completed = progress.completed
  })
  try {
    click('confirm-term')
    await waitFor(() => count(total) && find(card(first)) && !find('dialog[open]'),
      '同步所选学期并默认显示全学期教学班', 45000)
  } finally {
    unsubscribe()
  }
  const courses = await window.api.listCourses()
  if (courses.some(course => 'bkskyl' in course) || /余量|满额/.test(document.body.innerText)) {
    throw new Error('本地检索不应包含课余量')
  }
  const rendered = document.querySelectorAll('[data-course]').length
  if (!find('#conditions').hidden || find('.plan-shelf')) throw new Error('高级筛选和空收纳区应默认隐藏')
  fill('keyword', '高级语言')
  await waitFor(() => count(2), '统一搜索课程名')
  fill('keyword', '陈老师')
  await waitFor(() => count(2) && find(card(first)), '统一搜索教师')
  fill('keyword', '11610503')
  await waitFor(() => count(1) && find(card(second)), '统一搜索课程号')
  click('reset')
  click('filters')
  await waitFor(() => !find('#conditions').hidden && count(total), '展开更多筛选')
  const department = find('input[name="kkxsh"]')
  department.focus()
  fill('kkxsh', '计算')
  await waitFor(() => find('[role="option"]')?.innerText.includes('计算机'), '开课院系输入过滤')
  find('[role="option"]').click()
  await waitFor(() => count(total - 3), '精确匹配开课院系')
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
  await waitFor(() => count(total), '清除全部组合条件')
  const onlyPlan = find('#conditions input[name="plannedOnly"]')
  if (onlyPlan.checked) throw new Error('默认应检索全部教学班')
  onlyPlan.click()
  await waitFor(() => count(plannedCount) && find(card(first)), '仅看培养方案内的教学班')
  click('next-page')
  await waitFor(() => !find(card(first)) && document.querySelectorAll('[data-course]').length === plannedCount - 50,
    '下一页仅展示培养方案内剩余的教学班')
  const width = find('.overview').clientWidth
  click('toggle-search')
  await waitFor(() => !find('.search-pane').offsetWidth && find('.overview').clientWidth > width, '全宽课表')
  click('toggle-search')
  await waitFor(() => find('.search-pane').offsetWidth && !find(card(first)) &&
    find('.pager input').value === '2' && !find('#conditions').hidden, '恢复筛选与页码')
  const sameName = course => course.kcm === '操作系统'
  const outside = courses.slice(plannedCount).find(sameName)
  const outsideCard = card(outside.kch + '-' + outside.kxh)
  fill('kch', outside.kch)
  await waitFor(() => count(0) && !find('[data-course]'), '仅看方案内时排除同名的方案外课程')
  onlyPlan.click()
  await waitFor(() => count(1) && find(outsideCard), '取消范围限制后按原课号找到方案外教学班')
  fill('kch', '')
  fill('keyword', '操作 系统Ｃ２')
  const names = courses.filter(sameName).length
  await waitFor(() => count(names) && find(card('11610330-02')) && find(outsideCard),
    '按课程主名找到方案内外全部同名教学班')
  onlyPlan.click()
  const inPlan = courses.slice(0, plannedCount).filter(sameName).length
  await waitFor(() => count(inPlan) && find(card('11610330-02')) && !find(outsideCard),
    '同名不改变课程归属')
  click('reset')
  await waitFor(() => count(total) && !onlyPlan.checked, '重置后恢复全学期范围并清空关键词')
  fill('kcm', '高级语言')
  await waitFor(() => count(2) && find(card(first)) && find(card(other)), '课程名筛选并回到首页')
  fill('kxh', '04')
  await waitFor(() => count(1) && find(card(first)) && !find(card(other)), '课序号筛选')
  const text = find(card(first)).innerText
  const periods = Array.from(find(card(first)).querySelectorAll('.schedule-line > span:not(.sr-only)'),
    node => node.innerText.trim())
  if (periods.join('/') !== '周一 3–4 节/周三 5–6 节') {
    throw new Error('课程卡需要展示合并后的星期与节次 ' + periods.join('/'))
  }
  if (!['高级语言程序设计', '11610123', '04', '3 学分', '10:20–12:00', '14:00–15:40', 'B405', 'C119', 'B407']
    .every(value => text.includes(value)) ||
    /第[^\n]*节|已选人数|查看详情|考试|计算机科学与技术学院|专业课/.test(text)) {
    throw new Error('卡片字段或多时段上课时间错误 ' + text)
  }
  await add(first)
  click('reset')
  await waitFor(() => count(total) && find(card(other)), '重置后显示同号冲突班次')
  if (/时间冲突|同课程号|已加入当前方案/.test(find(card(other)).innerText + find(card(first)).innerText)) {
    throw new Error('卡片不应显示状态徽章')
  }
  find('input[name="noHardConflict"]').click()
  await waitFor(() => count(total - 1) && !find(card(other)), '无冲突筛选')
  click('inspect', chosen(first))
  await waitFor(() => find('dialog [data-action="remove"]'), '打开课表详情')
  find('dialog details:not([open]) summary')?.click()
  await waitFor(() => find('dialog [data-action="remove"]') &&
    ['未指定', 'B405', 'C119', 'B407'].every(text => find('dialog').innerText.includes(text)), '课表分段详情')
  click('remove', 'dialog')
  await waitFor(() => count(total) && !find(chosen(first)) && find(card(other)), '移出后重算冲突筛选')
  fill('kxh', '666')
  await waitFor(() => count(1) && find(card('00130293-666'))?.innerText.includes('无固定排课时间'),
    '三位课序号与无排课教学班')
  click('reset')
  await waitFor(() => count(total) && !find('input[name="noHardConflict"]').checked, '恢复本学期全部教学班')
  await add(first)
  await add('00130292-01')
  await add('11210010-03')
  find('input[name="noHardConflict"]').click()
  await waitFor(() => !find(card(second)), '筛去跨课程号硬冲突')
  click('reset')
  await waitFor(() => count(total) && find(card(second)), '恢复跨课程号冲突班次')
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
        if (r <= g + 100 || r <= b + 100 || !document.querySelector('.drop-instruction')?.textContent.includes('高等数学')) {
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
  find('[data-action="toggle-search"]').click()
  await waitFor(() => !find('.search-pane').offsetWidth, '全宽课表保留筛选')
  find(chosen('11610123-04') + ' [data-action="inspect"]').click()
  await waitFor(() => find('dialog [data-action="alternatives"]'), '查看同课程号其他班次入口')
  find('dialog [data-action="alternatives"]').click()
  await waitFor(() => !find('dialog') && find('[name="kch"]').value === '11610123' &&
    !find('[name="noHardConflict"]').checked &&
    all('[data-course]').length === 2 && find('[data-course="11610123-01"]').offsetWidth, '展开并检索同号班次')
  find('[data-action="reset"]').click()
  await waitFor(() => all('[data-course]').length === 50, '重置后显示完整首页')
  if (!find('#conditions').hidden) find('[data-action="filters"]').click()
  find('[data-action="toggle-search"]').click()
  await waitFor(() => !find('.search-pane').offsetWidth, '全宽查看诊断前')
  find('[data-action="diagnostics"]').click()
  await waitFor(() => find('[data-report="HARD_TIME_CONFLICT"]')?.offsetWidth, '展开冲突诊断列表')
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
  const current = getComputedStyle(document.querySelector('.workspace-switch [aria-pressed=true]'))
  if (current.color === current.backgroundColor) overflow.push('当前页面文字与底色相同')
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
    if (!conflict && (!mate.title.includes('单周') || !two[0].title.includes('双周'))) return false
    if ([mate, two[0]].some(node => /周|班/.test(node.textContent))) return false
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

async function captureMinimum(page, name, selector) {
  const win = electron.BrowserWindow.fromWebContents(page)
  const original = win.getSize()
  win.setSize(1024, 680)
  try {
    const overflow = await runInPage(page, async (waitFor, selector) => {
      await waitFor(() => innerWidth <= 1024 && innerHeight <= 680, '最小窗口')
      return [...document.querySelectorAll(selector)].filter(node => {
        const rect = node.getBoundingClientRect()
        return !node.offsetWidth || node.scrollWidth > node.clientWidth + 1 ||
          rect.left < 0 || rect.right > innerWidth || rect.bottom > innerHeight
      }).map(node => node.className)
    }, selector)
    await captureWorkbench(page, name)
    assert.deepEqual(overflow, [], name + ' 最小窗口布局')
  } finally {
    win.setSize(...original)
    await runInPage(page, async waitFor => waitFor(() => innerWidth > 1024, '恢复窗口尺寸'))
  }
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
      document.querySelector('dialog [data-issue="CROSS_CAMPUS_WARNING"]')?.innerText.includes('傍晚跨区'),
    '课表块详情包含所有相关诊断')
  })
  await captureWorkbench(page, 'smoke-details')
  const detail = await page.executeJavaScript(`(() => {
    const dialog = document.querySelector('dialog.plan-detail')
    const anchor = document.querySelector('[data-detail-open="true"]')
    const box = dialog.getBoundingClientRect()
    return !!anchor && box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight &&
      box.left > anchor.getBoundingClientRect().right
  })()`)
  assert.ok(detail, '详情应在课块旁打开，不遮盖选中课程或超出窗口')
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
    click('manage-plans')
    await waitFor(() => find('.plan-menu:popover-open'), '展开更多操作')
    if (launcher === 'files') click('files')
    await waitFor(() => action(command)?.offsetWidth, command)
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

async function checkCompactToolbar(page) {
  await runInPlanner(page, async ({ find, click, week, hours, waitFor }) => {
    const stats = find('.plan-stats')
    if (!stats.offsetWidth || !getComputedStyle(stats).fontFamily.includes('HarmonyOS Sans')) {
      throw new Error('统计按钮或界面字体未生效')
    }
    stats.click()
    await waitFor(() => find('.stats-popover:popover-open')?.innerText.includes('周学时 ' + hours() + ' 节'),
      '学期统计详情')
    stats.click()
    click('week-mode')
    await waitFor(() => week() && !find('.stats-popover:popover-open'), '窄窗口切换周课表')
    const toolbar = find('.plan-tools')
    if (toolbar.scrollWidth > toolbar.clientWidth + 1) throw new Error('最小窗口周课表工具栏溢出')
    stats.click()
    await waitFor(() => find('.stats-popover:popover-open')?.innerText.includes('第 1 周 ' + hours() + ' 节'),
      '单周统计详情')
    stats.click()
    click('semester-mode')
    await waitFor(() => !week(), '恢复学期课表')
  })
}

async function checkAppearance(page) {
  const brand = await runInPlanner(page, async ({ click, action, find, waitFor }) => {
    const color = () => getComputedStyle(document.documentElement).getPropertyValue('--brand')
    const original = color()
    const input = value => {
      const hex = action('theme-hex')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(hex, value)
      hex.dispatchEvent(new Event('input', { bubbles: true }))
    }
    click('appearance')
    await waitFor(() => action('theme-hex'), '打开外观设置')
    input('#bad')
    await waitFor(() => action('theme-save').disabled && color() === original, '非法颜色不生效')
    input('#fdfddd')
    await waitFor(() => !action('theme-save').disabled && color() !== original, '浅色主题预览')
    click('theme-reset')
    await waitFor(() => color() === original, '恢复默认颜色')
    find('dialog [aria-label="紫藤"]').click()
    await waitFor(() => color() !== original, '预设色实时预览')
    find('dialog [aria-label="关闭"]').click()
    await waitFor(() => !find('dialog') && color() === original, '取消恢复原颜色')
    click('appearance')
    await waitFor(() => action('theme-hex'), '重新选择颜色')
    input('#365bb7')
    await waitFor(() => color() !== original && !action('theme-save').disabled, '自选主题色')
    return color()
  })
  // 颜色预览使用短过渡，待按钮与文字完成变色后再截图。
  await page.executeJavaScript('Promise.all(document.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished.catch(() => {})))')
  await captureWorkbench(page, 'smoke-appearance')
  await runInPlanner(page, async ({ click, find, waitFor, all }) => {
    click('theme-save')
    await waitFor(() => !find('dialog') && localStorage.getItem('tgu.theme')?.toLowerCase() === '#365bb7', '保存主题')
    const blocks = all('.slot-block')
    if (new Set(blocks.map(block => block.dataset.theme)).size < 4) throw new Error('课程色阶不完整')
    click('toggle-search')
    await waitFor(() => !find('.search-pane').offsetWidth, '展开大课表')
  })
  await captureWorkbench(page, 'smoke-wide')
  await runInPlanner(page, async ({ click, find, waitFor }) => {
    click('toggle-search')
    await waitFor(() => find('.search-pane').offsetWidth, '恢复双栏')
  })
  return brand
}

async function checkPlans(page, expected) {
  const original = await runInPlanner(page, async ({ waitFor, click, action, plans, hours }) => {
    click('manage-plans')
    await waitFor(() => action('delete-plan')?.offsetWidth && action('delete-plan').disabled, '禁删唯一方案')
    return { id: plans().value, hours: hours(), deleted: await window.api.deletePlan(plans().value) }
  })
  assert.equal(original.deleted, false, 'SQLite 拒绝删除最后一个方案')
  assert.equal(original.hours, 32, '总览按班去重节数')
  await captureWorkbench(page, 'smoke-plans')
  const { sourceKeys, cloneKeys, name } = await runInPlanner(page, async ({
    waitFor, find, plans, click, cards, manage, select
  }, source) => {
    click('manage-plans')
    await waitFor(() => !find('.plan-menu:popover-open'), '关闭方案管理')
    await manage('create-plan', '周末优先')
    await waitFor(() => plans().selectedOptions[0]?.textContent.includes('周末优先') &&
      !find('[data-plan-course]'), '切至新建的空方案')
    await manage('delete-plan')
    await waitFor(() => plans().value === source && plans().length === 1, '删除后恢复方案 A')
    const database = '11610503-02'
    click('manage-plans')
    await waitFor(() => find('.plan-menu:popover-open'), '克隆菜单')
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
  const options = await runInPlanner(page, async ({ week, click, select, waitFor, hours, action }) => {
    if (week()) throw new Error('学期模式不应显示周选择器')
    click('week-mode')
    await waitFor(() => week()?.value === '1' && action('prev-week').disabled, '首次打开第 1 周')
    select(week(), 5)
    await waitFor(() => hours() === 22, '第 5 周副本学时')
    click('semester-mode')
    await waitFor(() => !week() && hours() !== 22, '学期课表隐藏周选择器')
    click('week-mode')
    await waitFor(() => week()?.value === '5' && hours() === 22, '恢复第 5 周')
    return Array.from(week().options, option => option.value)
  })
  assert.deepEqual(options, Array.from({ length: 24 }, (_, i) => String(i + 1)))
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
    await waitFor(() => week().value === '5' && find(other)?.innerText.includes('10:20–12:00'),
      '上一周仍显示实际上课时间')
    find('[name="noHardConflict"]').click()
    await waitFor(() => !find(other), '单周冲突筛选')
    select(week(), 15)
    await waitFor(() => find(other) &&
      cards('11610123-04').length === 2 && cards('11610123-04').every(node => node.textContent.includes('C119')),
    '第 15 周恢复候选与换教室')
    click('reset')
    await waitFor(() => !find('[name="noHardConflict"]').checked, '恢复筛选')
    click('diagnostics')
    await waitFor(() => find('[data-report="HARD_TIME_CONFLICT"]')?.innerText.includes('第15周') &&
      all('[data-report="CROSS_CAMPUS_WARNING"]').length === 1, '单周硬冲突与跨区预警')
    select(week(), 24)
    await waitFor(() => hours() === 0 && find('[data-action="next-week"]').disabled &&
      !find('.slot-block') && find('.plan-shelf [data-plan-course="00130293-666"]') &&
      all('[data-report]').length === 1 && find('[data-report="DUPLICATE_COURSE_CODE"]') &&
      find('[data-health="待核对"]'),
    '第 24 周无排课，保留同号与无固定课程')
    click('close-diagnostics')
    await waitFor(() => !find('[data-report]'), '关闭单周诊断')
  })
  console.log('Week 5/6 lanes, room changes, hours, single ghost, filter and week 24 diagnostics passed')
}

async function checkChecklist(page, expected) {
  const { rows, info } = await runInPlanner(page, async ({ waitFor, all, find, click }) => {
    click('checklist')
    await waitFor(() => find('dialog table tbody tr') &&
      ['硬时间冲突', '同课程号重复'].every(word => find('dialog [role="alert"]')?.innerText.includes(word)),
    '空白的第 24 周仍显示全学期清单与风险')
    return {
      rows: all('dialog tbody tr').map(row => row.dataset.section).sort(),
      info: find('dialog .checklist-info').innerText
    }
  })
  assert.deepEqual(rows, expected)
  assert.equal(info, '备选方案 B · 29 学分', '清单摘要只显示方案名和去重后的学分')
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
      click('manage-plans')
      await waitFor(() => action('files')?.offsetWidth, '导入导出入口')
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
    await runInPlanner(page, async ({ waitFor, click, select, week, hours }) => {
      click('week-mode')
      await waitFor(() => week(), '切换周课表导出')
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
    await runInPlanner(page, async ({ waitFor, find, plans, hours, manage, select, click }, imported) => {
      await waitFor(() => hours() === 24 &&
        find('.plan-shelf [data-plan-course="00000000-01"]')?.innerText.includes('停开'), '导入停开教学班')
      await manage('delete-plan')
      select(plans(), imported)
      await waitFor(() => plans().value === imported && !plans().disabled, '回到完整备份')
      click('semester-mode')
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

function readAllPlans(page) {
  return runInPage(page, async () => Promise.all((await window.api.listPlans()).map(
    async plan => ({ plan, items: await window.api.getPlanItems(plan.id) })
  )))
}

async function checkElectives(page) {
  await runInPlanner(page, async ({ waitFor, find, action, click }) => {
    click('study')
    await waitFor(() => action('study').getAttribute('aria-pressed') === 'true' &&
      find('input[aria-label="选择培养方案 JSON"]'), '打开培养方案')
    // Replace the fetched plan with a smaller one via the actual local-file importer.
    const snapshot = {
      name: '2025级示例专业', reportedCourseCount: 11, reportedCredits: 22, guidance: null,
      groups: [{
        id: '0', name: '示例课组', parentId: null, minimumCredits: 11, passedCredits: 0,
        studiedCount: 0, passedCount: 0, failedCount: 0, unstudiedRequiredCount: 3, completed: false
      }],
      termMinimums: [{ termName: '2026-2027学年春', minimumCredits: 5 }],
      courses: [
        ['11610123', '高级语言程序设计', 3, '必修'], ['11610503', '数据库原理及应用', 3, '必修'],
        ['11210010', '高等数学（上）', 5, '必修'], ['00130293', '中国古典文学导读', 2, '任选']
      ].map(([kch, kcm, xf, attribute]) => ({
        kch, kcm, xf, attribute, groupId: '0', termName: '2026-2027学年秋', status: '尚未修读'
      }))
    }
    // Five passed courses cover only four areas. One local section can fill the missing area.
    const general = {
      id: 'public', name: '公共选修课', parentId: null, minimumCredits: 0, passedCredits: null,
      studiedCount: null, passedCount: null, failedCount: null, unstudiedRequiredCount: null, completed: null
    }
    snapshot.groups.push(general)
    const areas = ['人文艺术与中华文化传承', '社会科学与公共责任', '科学探索与生命教育', '工程技术与可持续发展', '国际事务与全球视野']
    areas.forEach((name, i) => snapshot.groups.push({ ...general, id: 'area' + i, parentId: general.id, name }))
    const electives = [
      [0, '中国绘画赏析'], [0, '古典音乐鉴赏'], [1, '社会调查方法'], [3, '绿色建筑'], [4, '国际关系概论'],
      [2, '天文学入门', '已修读未及格'], [2, '人工智能导论', '尚未修读', '11610328', 3]
    ]
    electives.forEach(([area, kcm, status = '已修读及格', kch, xf = 1], i) => snapshot.courses.push({
      kch: kch ?? 'GE0' + i, kcm, status, xf, groupId: 'area' + area, termName: null, attribute: null
    }))
    const files = new DataTransfer()
    files.items.add(new File([JSON.stringify(snapshot)], 'study.json', { type: 'application/json' }))
    const input = find('input[aria-label="选择培养方案 JSON"]')
    input.files = files.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await waitFor(() => find('[data-study-course="11610123"]') && action('sections'), '读入同学期培养方案')
    find('[data-term=""]').click()
    await waitFor(() => find('.elective-progress')?.textContent.includes('4 / 5') &&
      find('.elective-progress').textContent.includes('还差 1 个方面') && find('[data-study-course="11610328"]'),
    '公选课通过五门，覆盖四个方面')
  })
  await captureWorkbench(page, 'smoke-electives')
  await captureMinimum(page, 'smoke-electives-min', '.study-panels, .study-toolbar, .elective-progress')
  await runInPlanner(page, async ({ waitFor, find, all }) => {
    const science = () => find('.elective-progress button[data-area="科学探索与生命教育"]')
    const onlyScience = () => all('[data-study-course]').length === 2 &&
      find('[data-study-course="GE05"]') && find('[data-study-course="11610328"]')
    science().click()
    await waitFor(onlyScience, '按方面筛选公选课')
    science().click()
    await waitFor(() => all('[data-study-course]').length === 7, '再次点击方面恢复全部公选课')
    find('.study-filters input').click()
    await waitFor(() => onlyScience() && find('.elective-progress').textContent.includes('4 / 5') &&
      find('.elective-progress').textContent.includes('还差 1 个方面'), '隐藏已通过不改变公选课进度')
    find('[data-term="2026-2027学年秋"]').click()
    await waitFor(() => find('[data-study-course="11610123"]') && !find('.elective-progress'), '回到正常学期')
  })
}

async function checkSectionPicker(page, offline) {
  const requests = offline.requests()
  const saved = await readAllPlans(page)
  await checkElectives(page)
  await runInPage(page, async waitFor => {
    const find = selector => document.querySelector(selector)
    const action = name => find(`[data-action="${name}"]`)
    const course = code => find(`[data-pick-course="${code}"]`)
    const section = key => find(`[data-pick-section="${key}"]`)
    const pin = code => find(`[data-pin="${code}"]`)
    async function inspect(code, key, state) {
      await waitFor(() => course(code) && !course(code).disabled, '定位课程 ' + code)
      course(code).click()
      await waitFor(() => section(key)?.dataset.state === state, key + ' 班次状态 ' + state)
      const button = section(key).querySelector('[data-action="pin-section"]')
      if (state !== 'available' && button && !button.disabled) throw new Error('不应允许固定 ' + key)
    }

    action('sections').click()
    await waitFor(() => find('.picker-index nav'), '未指定学期选班入口')
    find('.picker-index nav button:last-child').click()
    await waitFor(() => find('.picker-electives')?.textContent.includes('4 / 5') &&
      course('11610328')?.textContent.includes('科学探索与生命教育'), '公选课方面和已通过进度')
    await inspect('11610328', '11610328-01', 'available')
    action('pin-course').click()
    await waitFor(() => find('.picker-electives').textContent.includes('预计 5 / 5'), '固定未覆盖方面的公选课')
    action('clear-pins').click()
    await waitFor(() => !pin('11610328') && !find('.picker-electives').textContent.includes('预计'), '解除固定恢复进度')
    find('.picker-index nav button:first-child').click()
    await inspect('11610123', '11610123-04', 'available')
    action('pin-course').click()
    await waitFor(() => pin('11610123') && section('11610123-01')?.dataset.state === 'available' &&
      section('11610123-04')?.dataset.state === 'available', '固定课程后两个班次均可选')
    for (const key of ['11610123-04', '11610123-01']) {
      section(key).querySelector('[data-action="pin-section"]').click()
      await waitFor(() => section(key).dataset.fixed === 'true' &&
        document.querySelectorAll('[data-fixed="true"]').length === 1, '切换到指定班次 ' + key)
    }
    action('pin-course').click()
    await waitFor(() => pin('11610123')?.innerText.includes('任意班'), '放宽班次限制')
    await inspect('11210010', '11210010-03', 'available')
    await inspect('11610503', '11610503-02', 'available')
    section('11610503-02').querySelector('[data-action="pin-section"]').click()
    await waitFor(() => pin('11610503') && pin('11610123'), '同时固定课程和具体班次')
    if (action('show-unavailable').checked) throw new Error('默认应仅展示可选班次')
    action('show-unavailable').click()
    await waitFor(() => action('show-unavailable').checked, '展开冲突和时间待定班次')
    await inspect('00130293', '00130293-666', 'unknown')
    await inspect('11210010', '11210010-03', 'blocked')
  })
  await captureWorkbench(page, 'smoke-sections')
  await captureMinimum(page, 'smoke-sections-min', '.pin-bar, .picker-grid, .picker-tools, .picker-heading')
  assert.deepEqual(await readAllPlans(page), saved, '临时固定期间不写入课表方案')
  await runInPage(page, async waitFor => {
    const find = selector => document.querySelector(selector)
    const action = name => find(`[data-action="${name}"]`)
    const math = () => find('[data-pick-section="11210010-03"]')
    const database = () => find('[data-pin="11610503"]')
    action('show-unavailable').click()
    await waitFor(() => !action('show-unavailable').checked && !math(), '隐藏冲突班次')
    find('[data-term="2026-2027学年春"]').click()
    await waitFor(() => find('.picker-empty')?.innerText.includes('学期不一致') && !database(), '无跨学期班次和固定项')
    find('[data-term="2026-2027学年秋"]').click()
    await waitFor(() => database() && find('[data-pin="11610123"]'), '回到秋季恢复固定项')
    action('sections').click()
    await waitFor(() => find('.study-panels [data-study-course="11610123"]'), '返回学期清单')
    action('sections').click()
    await waitFor(() => database() && find('[data-pin="11610123"]'), '再进选班保留临时固定')
    database().querySelector('[data-action="unpin"]').click()
    await waitFor(() => !database() && find('[data-pick-course="11210010"]'), '解除数据库班次')
    find('[data-pick-course="11210010"]').click()
    await waitFor(() => math()?.dataset.state === 'available', '解除冲突班次后高等数学恢复可选')
    action('clear-pins').click()
    await waitFor(() => !find('[data-pin]'), '全部解除临时固定')
    action('sections').click()
    await waitFor(() => find('.study-panels [data-study-course="11610123"]'), '回到培养方案')
    action('planner').click()
    const fullPage = () => document.querySelectorAll('[data-course]').length === 50 &&
      find('[data-course="11610328-01"]') && find('[data-course="00130292-01"]')
    await waitFor(() => action('planner').getAttribute('aria-pressed') === 'true' &&
      fullPage(), '回到排课工作台默认显示方案内外教学班')
    action('filters').click()
    await waitFor(() => !find('#conditions').hidden, '展开新方案的课程范围筛选')
    find('input[name="plannedOnly"]').click()
    await waitFor(() =>
      document.querySelectorAll('[data-course]').length === 6 && find('[data-course="11610328-01"]') &&
      !find('[data-course="00130292-01"]'),
    '仅看方案内时使用新打开的培养方案')
    action('reset').click()
    await waitFor(fullPage, '恢复全学期教学班')
    action('filters').click()
  })
  assert.deepEqual(await readAllPlans(page), saved, '解除固定后所有课表方案与条目保持原样')
  assert.equal(offline.requests(), requests, '选班只读取本地课表')
  console.log('Local plan import, temporary course and section pins, conflict filtering and release passed')
}

async function checkSchedule(page, offline, original) {
  const requests = offline.requests()
  const saved = await readAllPlans(page)
  await runInPlanner(page, async ({ waitFor, find, action, click, week, select }) => {
    // A saved draft must switch back to the full semester even when the planner was on a single week.
    click('week-mode')
    await waitFor(() => week(), '生成前进入周模式')
    select(week(), 24)
    await waitFor(() => week().value === '24' && !find('.slot-block'), '生成前切换到第 24 周')
    click('study')
    await waitFor(() => action('study').getAttribute('aria-pressed') === 'true' && action('sections'), '回到学期清单')
    click('sections')
    await waitFor(() => find('[data-pick-course="11610503"]'), '选班生成入口')
    find('[data-pick-course="11610503"]').click()
    const database = '[data-pick-section="11610503-02"]'
    await waitFor(() => find(database + '[data-state="available"]'), '数据库 02 班可选')
    find(database + ' [data-action="pin-section"]').click()
    await waitFor(() => find(database + '[data-fixed="true"]'), '生成前固定数据库 02 班')
    click('generate-schedule')
    await waitFor(() => action('include-required')?.checked &&
      find('dialog [data-review-section="11610503-02"]') && find('dialog [data-review-section^="11610123-"]') &&
      find('dialog [data-required-missing="11210010"]'), '保留固定班、自动补齐高级语言并提示高数冲突')
    click('include-required')
    await waitFor(() => !action('include-required').checked &&
      find('dialog [data-review-section="11610503-02"]') && !find('dialog [data-review-section^="11610123-"]') &&
      find('dialog [data-required-missing="11610123"]') && find('dialog [data-required-missing="11210010"]'),
    '关闭自动补齐后仅保留固定班，提示两门漏选必修')
    click('cancel-draft')
    await waitFor(() => !find('dialog') && find(database + '[data-fixed="true"]'), '取消草稿保留原固定项')
  })
  assert.deepEqual(await readAllPlans(page), saved, '取消草稿不创建或改写方案')

  const language = await runInPlanner(page, async ({ waitFor, find, click, action }) => {
    find('[data-pick-course="11610123"]').click()
    await waitFor(() => find('[data-pick-section="11610123-04"]'), '查看高级语言程序设计班次')
    click('pin-course')
    await waitFor(() => find('[data-pin="11610123"]')?.innerText.includes('任意班'), '固定高级语言任意班')
    click('generate-schedule')
    const preserved = () => find('dialog [data-review-section="11610503-02"]') &&
      find('dialog [data-required-missing="11210010"]') && find('dialog [data-review-section^="11610123-"]')
    await waitFor(() => action('include-required') && preserved(), '草稿保留已固定课程和指定班次')
    if (action('include-required').checked) click('include-required')
    await waitFor(() => !action('include-required').checked && preserved(), '关闭补齐也保留固定课程和班次')
    click('include-required')
    await waitFor(() => action('include-required').checked && preserved() && !action('save-schedule').disabled,
      '重新开启自动补齐后可另存方案')
    return preserved().dataset.reviewSection
  })
  assert.match(language, /^11610123-(01|04)$/)
  await captureWorkbench(page, 'smoke-schedule')
  await runInPlanner(page, async ({ waitFor, find, select }) => {
    const audit = find('dialog .review-audit').innerText
    find('dialog [data-action="week-mode"]').click()
    await waitFor(() => find('dialog select[aria-label="教学周"]'), '生成预览切到周课表')
    select(find('dialog select[aria-label="教学周"]'), 24)
    await waitFor(() => !find('dialog .slot-block') && find('dialog .review-audit').innerText === audit &&
      find('dialog [data-review-section="11610503-02"]'), '空白周仍核对整学期')
    select(find('dialog select[aria-label="教学周"]'), 5)
    await waitFor(() => find('dialog .slot-block') && find('dialog .review-audit').innerText === audit,
      '切周仅刷新预览网格')
  })
  await captureMinimum(page, 'smoke-schedule-min', '.review-toolbar, .review-body, .schedule-review footer')
  assert.deepEqual(await readAllPlans(page), saved, '预览阶段不写入课表')
  const created = await runInPlanner(page, async ({ waitFor, find, click, action, plans, week, cards }, original, language) => {
    click('save-schedule')
    await waitFor(() => !find('dialog') && action('planner').getAttribute('aria-pressed') === 'true' &&
      plans().value !== original && !plans().disabled && !week() &&
      cards('11610503-02').length && cards(language).length && !cards('11210010-03').length,
    '保存后自动切至新方案的全学期课表')
    return plans().value
  }, original, language)
  const after = await readAllPlans(page)
  assert.equal(after.length, saved.length + 1, '只创建一套新课表')
  assert.deepEqual(after.filter(row => row.plan.id !== created), saved, '原方案及其条目完整保留')
  const generated = after.find(row => row.plan.id === created)
  assert.deepEqual(generated.items.map(item => item.kch + '-' + item.kxh).sort(), [language, '11610503-02'])

  await runInPlanner(page, async ({ waitFor, find, click, select, plans, hours, dialog }, original) => {
    await dialog('manage-plans', 'audit-schedule')
    await waitFor(() => find('dialog [data-required-missing="11210010"]') &&
      !find('dialog [data-required-missing="11610123"], dialog [data-required-missing="11610503"]'),
    '按已保存的方案核对漏选必修')
    click('close-audit')
    await waitFor(() => !find('dialog') && !plans().disabled, '关闭课表核对')
    select(plans(), original)
    await waitFor(() => plans().value === original && !plans().disabled && hours() === 32, '恢复原激活方案')
  }, original)
  assert.deepEqual(await readAllPlans(page), after, '课表核对不改写已保存的方案')
  assert.equal(offline.requests(), requests, '生成、保存和核对课表仅访问本地数据')
  console.log('Schedule generation, cancellation, separate save and required course audit passed')
}

async function checkTrainingEdits(win, offline) {
  const page = win.webContents
  const before = await readAllPlans(page)
  const count = offline.requests()
  const file = join(electron.app.getPath('userData'), 'training.json')
  const { dialog } = electron
  const original = dialog.showSaveDialog
  dialog.showSaveDialog = async (parent, options) => {
    assert.equal(parent, win)
    assert.equal(options.title, '导出个人培养方案')
    return { canceled: false, filePath: file }
  }
  try {
    await runInPlanner(page, async ({ waitFor, find, all, click, action, select }) => {
      click('study')
      await waitFor(() => action('study').ariaPressed === 'true', '进入培养方案')
      if (find('.picker-grid')) click('sections')
      await waitFor(() => action('add-training'), '学期编辑入口')
      click('add-training')
      await waitFor(() => find('dialog [name="trainingName"]'), '新增方案课程')
      const fill = (name, value) => {
        const field = find('dialog [name="' + name + '"]')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, value)
        field.dispatchEvent(new Event('input', { bubbles: true }))
      }
      fill('trainingName', '概率论与数理统计C')
      fill('trainingCode', '000C')
      fill('trainingCredits', '2')
      select(find('[name="trainingAttribute"]'), '必修')
      select(find('[name="trainingGroup"]'), '0')
      click('apply-training')
      await waitFor(() => find('[data-study-course="000C"]')?.innerText.includes('有相近课'), '仅提示相近课')
      find('[data-study-course="000C"] .section-link').click()
      await waitFor(() => all('[data-related-course]').length === 2 && action('pin-course').disabled,
        '未确认前不会把相近课直接作为原课固定')
      find('[data-related-course="12000100"]').click()
      await waitFor(() => all('dialog [data-catalog-code]').length === 2 &&
        find('[name="trainingCode"]').value === '12000100' &&
        find('[name="trainingName"]').value === '概率论与数理统计' &&
        find('[name="trainingCredits"]').value === '3', '带 C 的计划课程可选无后缀和 B 版课程')
    })
    await captureMinimum(page, 'smoke-training-editor', '.training-editor, .editor-catalog, #training-editor')
    await runInPlanner(page, async ({ waitFor, find, click, action }) => {
      click('cancel-training-edit')
      await waitFor(() => !find('dialog') && find('[data-pick-course="000C"]'), '取消不修改原课程')
      find('[data-related-course="12000100"]').click()
      await waitFor(() => action('apply-training'), '重新选择同名课')
      click('apply-training')
      await waitFor(() => find('[data-pick-course="12000100"][aria-pressed="true"]') &&
        find('[data-pin="11610503"]') && find('[data-pin="11610123"]') && action('pin-course').disabled,
        '替换后保留其他固定课并检测与数据库课的时间冲突')
      click('clear-pins')
      await waitFor(() => !find('dialog, [data-pick-course="000C"]') &&
        find('[data-pick-section="12000100-01"]') && !action('pin-course').disabled, '按替换后的课号选班')
      click('pin-course')
      await waitFor(() => find('[data-pin="12000100"]'), '固定新课程')
      click('sections')
      await waitFor(() => action('export-training').dataset.dirty === 'true' && find('[data-study-course="12000100"]'),
        '返回清单保留课程变更')
      click('export-training')
      await waitFor(() => action('export-training').dataset.dirty === 'false', '导出个人培养方案')
    })
    const json = readFileSync(file, 'utf8')
    const course = JSON.parse(json).courses.find(c => c.kch === '12000100')
    assert.deepEqual(course, {
      kch: '12000100', kcm: '概率论与数理统计', xf: 3, attribute: '必修',
      groupId: '0', termName: '2026-2027学年秋', status: '尚未修读'
    })
    await runInPlanner(page, async ({ waitFor, find, click, action }, json) => {
      find('[data-study-course="12000100"] [data-action="edit-training"]').click()
      await waitFor(() => action('remove-training'), '编辑清单中的课程')
      click('remove-training')
      await waitFor(() => action('confirm-remove-training'), '确认移出课程')
      click('confirm-remove-training')
      await waitFor(() => !find('dialog, [data-study-course="12000100"]') &&
        !action('sections').innerText.includes('已固定'), '移出后同时解除固定')
      const confirm = window.confirm
      window.confirm = () => true
      const data = new DataTransfer()
      data.items.add(new File([json], 'training.json', { type: 'application/json' }))
      const input = find('input[aria-label="选择培养方案 JSON"]')
      input.files = data.files
      input.dispatchEvent(new Event('change', { bubbles: true }))
      await waitFor(() => find('[data-study-course="12000100"]') && action('export-training').dataset.dirty === 'false',
        '导出的培养方案可重新导入')
      window.confirm = confirm
      click('planner')
      await waitFor(() => find('[data-course="12000100-01"]') && action('planner').ariaPressed === 'true',
        '工作台使用编辑后的课号')
    }, json)
  } finally {
    dialog.showSaveDialog = original
  }
  assert.deepEqual(await readAllPlans(page), before, '修改培养方案不更改任何已存课表')
  assert.equal(offline.requests(), count, '修改培养方案不访问教务')
  console.log('Course replacement, add/remove, pins and training JSON round-trip passed')
}

async function checkWorkbench(win, offline) {
  const page = win.webContents
  const total = 2725
  const { rendered, ...result } = await runInPage(page, exerciseWorkbench, total, plannedSections)
  assert.equal(rendered, 50)
  assert.deepEqual(result, {
    phases: ['index', 'schedule', 'list', 'details', 'saving', 'done'],
    completed: total, count: total, sequence: '04', slots: 4,
    selected: ['11610123-04', '00130292-01', '11210010-03']
  })
  console.log('Term confirmation, automatic sync, plan filtering, compact cards and plan edits passed',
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
  for (const trip of [/紧邻课间跨区.*北区.*西区/, /午间跨区.*西区.*北区/, /傍晚跨区.*北区.*东区/]) {
    assert.ok(cross.some(text => trip.test(text)), '跨校区方向与时段 ' + cross)
  }
  console.log('Alternatives, risk groups and linked highlights passed', { hard, duplicate, cross })
  await captureWorkbench(page, 'smoke-diagnostics')
  await checkDiagnostics(page)
  console.log('Hover and pinned highlights, related reports and detail dismissal passed')
  await captureGrid(page, false)
  win.setSize(1024, 680)
  await captureGrid(page, true)
  await checkCompactToolbar(page)
  console.log('7x10 grid, split rooms, odd/even lanes, red conflict borders and 1024x680 layout passed')

  win.setSize(1360, 860)
  await runInPage(page, async waitFor => waitFor(() => innerWidth > 1024, '恢复默认宽度'))
  const savedBrand = await checkAppearance(page)
  const expected = [...result.selected, '11610503-02', '11610405-01', '00130293-666', ...extra].sort()
  await checkPlans(page, expected)
  await checkWeeks(page)
  await checkChecklist(page, expected)
  await dragCourse(page, '11610123-01', null)
  await runInPlanner(page, async ({ waitFor, click, cards, find, hours }) => {
    click('semester-mode')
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
  await checkSectionPicker(page, offline)
  await checkSchedule(page, offline, imported)
  await checkTrainingEdits(win, offline)

  await runInPage(page, async waitFor => {
    document.querySelector('[data-action="connect"]').click()
    await waitFor(() => document.querySelector('[data-action="logout"]'), '账号弹窗')
    document.querySelector('[data-action="logout"]').click()
    await waitFor(() => !document.querySelector('[data-connected="true"]'), '注销')
    await waitFor(() => !document.querySelector('.study-courses, [data-course]') &&
      document.querySelector('[data-plan-course="11610123-04"]'), '注销时清除培养方案与课程列表，保留课表')
  })
  assert.deepEqual(await offline.store.cookies.get({}), [])
  console.log('Logout cleared personal data and kept the local plan, reloading renderer')
  const before = offline.requests()
  const loaded = once(page, 'did-finish-load')
  page.reload()
  await loaded
  page.setBackgroundThrottling(false)
  console.log('Renderer reloaded, checking persisted plan and appearance')
  const { readyMs, keys, active } = await runInPlanner(page, async ({ waitFor, plans }) => {
    await waitFor(() => document.querySelector('.plan-shelf [data-plan-course="00130293-666"]') &&
      !document.querySelector('[data-course]'), '重载后恢复本地方案，课程列表仍为空')
    const keys = new Set(Array.from(document.querySelectorAll('[data-plan-course]'), node => node.dataset.planCourse))
    return { readyMs: Math.round(performance.now()), keys: [...keys].sort(), active: plans().value }
  })
  assert.equal(active, imported, '重载后仍选中导入的方案')
  assert.equal(await page.executeJavaScript("getComputedStyle(document.documentElement).getPropertyValue('--brand')"),
    savedBrand, '重载后恢复自定义主题')
  assert.deepEqual(keys, expected, '重载后准确恢复所有教学班')
  assert.equal(offline.requests(), before, '离线重载不应自动访问教务')
  await captureWorkbench(page, 'smoke-signed-out')
  console.log('Local logout and offline reload with persisted plan passed', { readyMs, keys })

  await offline.store.cookies.set({ url: offline.origin, name: 'JSESSIONID', value: 'valid' })
  await runInPlanner(page, async ({ click, waitFor, find, select, action, all }) => {
    click('connect')
    await waitFor(() => action('check-session'), '检测已有会话入口')
    click('check-session')
    await waitFor(() => find('dialog select[name="currentTerm"]')?.value === '' &&
      action('confirm-term')?.disabled && !find('[data-course]'), '检测到会话后仍须确认学期')
    select(find('dialog select[name="currentTerm"]'), '2026-2027-1-1')
    await waitFor(() => !action('confirm-term').disabled, '允许确认学期')
    click('confirm-term')
    await waitFor(() => !find('dialog') && all('[data-course]').length === 50 &&
      find('[data-course="11610123-04"][data-added="true"]'), '自动读取培养方案与同学期缓存')
  })
  assert.equal(offline.requests(), before + 4, '仅检测一次会话并读取培养方案，不重复同步同学期课程')
  console.log('Existing session, term confirmation, automatic training plan and cached catalog passed')

  await runInPlanner(page, async ({ click, waitFor, find, select, action, all }) => {
    click('choose-term')
    await waitFor(() => find('dialog select[name="currentTerm"]')?.value === '2026-2027-1-1', '切换当前学期')
    select(find('dialog select[name="currentTerm"]'), '2025-2026-2-1')
    await waitFor(() => action('confirm-term').innerText.includes('同步'), '确认跨学期同步')
    click('confirm-term')
    await waitFor(() => !find('dialog') && action('choose-term').innerText.includes('2025-2026学年春') &&
      all('[data-course]').length === 1 && find('[data-course="11610123-07"]') && !find('[data-plan-course]'),
    '切换学期后只显示新学期的班次和课表')
  })
  await offline.store.clearData()
  await runInPlanner(page, async ({ click, waitFor, find }) => {
    click('sync')
    await waitFor(() => find('dialog [role="alert"]')?.innerText.includes('失效') &&
      !find('[data-connected="true"], [data-course], .study-courses'), '会话失效后清空课程列表和个人培养方案')
  })
  console.log('Switching to a non-default semester and clearing results on session expiry passed')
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
    // 缩放或遮挡测试窗口后仍需连续两帧来核对布局。
    page.setBackgroundThrottling(false)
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
        const stage = process.env.TGU_SMOKE_STAGE
        if (stage === 'restore') {
          await checkRestoredSession(page, offline)
          return app.quit()
        }
        if (stage === 'login') {
          assert.equal(offline.requests(), 0, '首次启动不应自动访问教务')
          await checkLoginWindow(win, offline)
          return app.quit()
        }
        assert.equal(result.repository, pkg.githubUrl)
        const opened = []
        const openExternal = electron.shell.openExternal
        try {
          electron.shell.openExternal = async url => { opened.push(url) }
          await page.executeJavaScript("document.querySelector('.workbench > .repository-link').click()")
          assert.deepEqual(opened, [pkg.githubUrl])
        } finally {
          electron.shell.openExternal = openExternal
        }
        assert.equal(offline.requests(), 0, '注销后重启空库不应自动访问教务')
        assert.equal(result.isolated, true)
        assert.deepEqual(result.methods, [
          'getAppVersion', 'checkForUpdates', 'downloadUpdate', 'installUpdate', 'cancelUpdate',
          'openUpdatePage', 'onUpdateProgress',
          'health', 'getCurrentSemester', 'getDictionaries', 'getBellSchedule', 'listCourses',
          'listPlans', 'createPlan', 'createSchedule', 'clonePlan', 'renamePlan', 'deletePlan',
          'getPlanItems', 'addPlanItem', 'removePlanItem', 'exportPlanPng', 'exportPlanJson', 'importPlanJson',
          'getSessionStatus', 'openLoginWindow', 'loginWithCookie', 'logout',
          'fetchTrainingPlan', 'exportTrainingPlan', 'startSync', 'cancelSync', 'onSyncProgress'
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
        assert.equal(result.appearance, true)
        assert.equal(result.empty, true)
        await captureWorkbench(page, 'smoke-start')
        console.log('Electron', process.versions.electron, 'Node', process.versions.node, result)
        await checkSession(page, offline)
        await checkTrainingPlan(page, offline)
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
