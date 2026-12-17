# 阶段交付记录

## Stage 1 · Electron 工程基座、SQLite 存储层与三维冲突核心引擎

**验收完成时间**　2026-12-16 22:40:22（北京时间，UTC+08:00）<br>
**状态**　本地自检通过，等待架构审阅。仅执行 Stage 1，未接入教务网络、登录、爬虫或后续业务界面。

### 验收结果

在 Windows 项目目录中 运行。宿主 Node.js 24.15.0，pnpm 10.33.2。

| 命令 | 退出码 | 实际结果 |
| --- | ---: | --- |
| `pnpm install` | 0 | 安装 118 个包，耗时 1 分 6.1 秒。无 node-gyp 编译报错。 |
| `pnpm exec install-electron` | 0 | 下载并校验 Electron 45.7.0 的 Windows x64 预编译包。 |
| `pnpm typecheck` | 0 | `tsc --noEmit` 在严格模式下通过，0 个错误。 |
| `pnpm test` | 0 | Vitest 4.1.12，5 个测试文件全部通过，78 项通过，0 项失败，最后一次运行耗时 386 ms。 |
| `pnpm build` | 0 | electron-vite 6.0.0 与 Vite 8.4.4 构建成功。主进程 14.80 kB，Preload 0.44 kB，渲染进程 HTML 0.56 kB、CSS 13.26 kB、JS 575.74 kB。 |
| `pnpm smoke` | 0 | 真实 Electron 45.7.0 窗口加载生产构建。内置 Node 24.23.0，SQLite 3.54.1，健康检查通过，作息 10 节，空库方案和条目均为 `[]`。页面显示“基座已就绪”，未暴露 Node 全局变量。 |

冒烟检查使用独立临时目录和数据库，退出后清理。渲染进程仅可调用 `window.api.health`、`listPlans` 和 `getPlanItems`。可依次执行 `pnpm build` 和 `pnpm smoke` 复验，窗口截图生成在 [out/smoke.png](../out/smoke.png)。执行 `pnpm start` 可打开构建后的常规窗口。

### 关键行为与边界

- 使用主进程内置的 `node:sqlite` 和 `DatabaseSync`。默认数据库为 `app.getPath('userData')/tgu_courses.sqlite`，可用 `TGU_DB_PATH` 指定文件。空库只预置标准作息，首次写入新学期后自动创建“方案 A”。
- 刷新在单一事务内完成。同步同一学期保留方案、条目、配色及时间戳。停开班次读取时标记 `missing: true`，恢复开课后自动解除。切换学期仅保留最新课程缓存，历史方案与条目保留，默认只列当前学期的方案。已验证中途写入失败回滚、幂等加入及磁盘重开。
- 用接口规范第 3 节和第 4 节样例 A 的 JSON 结构验证了 `11610123-04` 从清洗到 SQLite 回读的四段排课。课序号保持字符串，数字课序号会拒绝入库。无有效排课的教学班仍可加入方案。
- 周串不足 24 位右补零，超过 24 位保留原串，冲突判定限第 1 至 24 周。同一时段分段换教室的冲突合并周次。单周视图保留方案级同号警告。校区、星期和节次组合条件须同时命中同一排课片段。
- 本机首次下载 Electron 时 Node 证书链校验失败，重试时仅为安装命令设置 `NODE_USE_SYSTEM_CA=1`，保留 TLS 和制品校验。Vitest 使用线程池避免沙箱派生进程受限。首次冒烟出现超时，复测发现截图过早，调整为等待页面绘制后连续两次通过。

### 新增文件清单

| 范围 | 文件 |
| --- | --- |
| 工程配置 | `.gitignore`、`package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml`、`tsconfig.json`、`electron.vite.config.ts` |
| 共享类型与算法 | `src/shared/types.ts`、`src/shared/normalize.ts`、`src/shared/weekBitmask.ts`、`src/shared/conflictEngine.ts`、`src/shared/filterEngine.ts` |
| SQLite | `src/main/db/schema.ts`、`src/main/db/catalog.ts`、`src/main/db/index.ts` |
| 主进程与桥接 | `src/main/index.ts`、`src/main/ipc.ts`、`src/preload/index.ts` |
| 状态页 | `src/renderer/index.html`、`src/renderer/src/env.d.ts`、`src/renderer/src/main.tsx`、`src/renderer/src/style.css` |
| 单元测试 | `tests/normalize.test.ts`、`tests/weekBitmask.test.ts`、`tests/conflictEngine.test.ts`、`tests/filterEngine.test.ts`、`tests/db.test.ts` |
| 测试数据与冒烟 | `tests/fixtures.ts`、`tests/fixtures/search.json`、`tests/fixtures/11610123-04.json`、`scripts/smoke.mjs` |
| 交付记录 | `docs/STAGE_PROGRESS.md` |

原三份规范文档未修改。依赖目录 `node_modules/` 和构建目录 `out/` 已列入忽略规则。

## Stage 2 · 教务独立会话登录、Cookie 兜底与最新学期全量同步

**验收完成时间**　2026-12-16 22:59:01（北京时间，UTC+08:00）<br>
**状态**　Stage 1 已通过架构审阅。Stage 2 本地门禁全部通过，等待架构审阅。渲染层仅更新基座状态页的阶段标识与说明，未开发 Stage 3/4 界面。

### 验收结果

在 Windows 项目目录中 使用 Node.js 24.15.0、pnpm 10.33.2 运行。新增运行时依赖 `cheerio` 1.2.0，无本地 C++ 编译。

| 命令 | 退出码 | 最终运行结果 |
| --- | ---: | --- |
| `pnpm typecheck` | 0 | 严格模式 `tsc --noEmit` 通过，0 个错误。 |
| `pnpm test` | 0 | Vitest 4.1.12，9/9 个测试文件通过，141/141 项通过，其中本阶段新增 63 项，耗时 1.07 秒。 |
| `pnpm build` | 0 | electron-vite 6.0.0 与 Vite 8.4.4 生产构建成功。主进程 39.68 kB、Preload 2.60 kB、渲染进程 HTML 0.56 kB、CSS 13.26 kB、JS 575.76 kB。 |
| `pnpm smoke` | 0 | 真实 Electron 45.7.0、内置 Node 24.23.0、SQLite 3.54.1。基座就绪、10 节作息、空库与 20 个桥接方法断言通过。离线登录子窗关闭、分区隔离、Cookie 校验与回滚、注销、同步进度及 SQLite 回读均通过。 |

冒烟脚本使用临时用户目录和数据库，教务分区离线并由测试夹具应答。通过 `window.api.startSync()` 模拟一次手动请求，收到 `index → schedule → list → details → saving → done`，回读 1 个教学班 `11610123-04`，课序号为字符串 `04`，含 4 段排课。退出后清理临时目录，保留[基座截图](../out/smoke.png)。

### 实现与验证边界

- 教务窗口和只读请求共用独立的 `persist:jwxs`。子窗无应用 Preload，启用上下文隔离与沙箱，禁用 Node 集成、弹窗和下载。只允许校内域名的 HTTP/HTTPS 顶层导航。用户自行登录，应用不读取账号密码、不操作验证码。离开登录页后以 HTTP 200 和课程页两个标志验证登录，欢迎姓名仅用于内存中的状态返回。
- 支持带或不带 `Cookie:` 的键值对，裸值会得到格式提示。验证时排除旧 Cookie 的干扰，失败时撤销写入并恢复旧值。注销先取消同步及登录操作，再清空教务分区。主窗口 IPC 同时核对窗口、主帧和去掉查询参数及锚点的页面地址，进度订阅可独立取消。
- 同步只由主窗口 IPC 手动触发。动态提取学期，合并字典并按类型和代码去重。全量请求截断时按 500 条补页，核对去重后的总数。明细默认并发 12、最多 16，单次请求超时 15 秒，瞬时错误最多重试 3 次。作息接口异常时采用数据库标准十节作息。仅当全部明细完成且未取消时调用一次 `refreshSemester`。
- 测试覆盖 501 条分页补齐、三个实测教学班、三种无排课结构、URP 203、指数退避、并发互斥、退避中取消、保存前取消及并发过期。失败场景验证未调用刷新方法，旧学期、课程、作息、字典和方案条目保持原样。
- 本机回环测试确认 Electron 45.7.0 的 `Session.fetch` 能携带分区 Cookie 和指定请求头。手动重定向可能直接抛出 `Redirect was cancelled`，无法获取目标地址，因此只读请求遇到该错误或 HTTP 3xx 均按 `AUTH_EXPIRED` 立即终止。
- 未访问真实教务站点或使用真实用户凭据。HTML 与排课样例按接口规范保留表单和字段结构，仓库中的样例已将个人信息和动态字段留空。规范未给出 `sectionTime` 内层完整样例，当前解析支持数组及其 JSON 字符串，无法确认十节完整有效时回退。真实站点的登录跳转、作息原始格式和全量同步耗时尚未在线核验。

### 新增与变更文件

| 类型 | 文件 |
| --- | --- |
| 新增教务模块 | `src/main/jwxs/auth.ts`、`src/main/jwxs/http.ts`、`src/main/jwxs/parse.ts`、`src/main/jwxs/crawler.ts` |
| 新增测试 | `tests/auth.test.ts`、`tests/parse.test.ts`、`tests/crawler.test.ts`、`tests/ipc.test.ts` |
| 新增夹具 | `tests/fixtures/index.html`、`tests/fixtures/11610503-02.json`、`tests/fixtures/00130292-01.json` |
| 修改依赖 | `package.json`、`pnpm-lock.yaml` |
| 修改主进程与桥接 | `src/main/index.ts`、`src/main/ipc.ts`、`src/shared/types.ts`、`src/preload/index.ts` |
| 修改状态页、冒烟脚本与记录 | `src/renderer/src/main.tsx`、`scripts/smoke.mjs`、`docs/STAGE_PROGRESS.md` |

## Stage 3 · 顶部会话同步栏、教务检索与本地方案概览

**验收完成时间**　2026-12-16 23:53:02（北京时间，UTC+08:00）<br>
**状态**　Stage 2 已通过架构审阅。Stage 3 本地门禁全部通过，等待架构审阅。右侧仅展示方案概览，未实现周课表网格、拖拽或落点预览。

### 验收结果

在 Windows 项目目录中 使用 Node.js 24.15.0、pnpm 10.33.2 运行。以下为最后一轮实际结果。

| 命令 | 退出码 | 最终运行结果 |
| --- | ---: | --- |
| `pnpm typecheck` | 0 | 严格模式 `tsc --noEmit` 通过，0 个错误。 |
| `pnpm test` | 0 | Vitest 4.1.12，11/11 个测试文件通过，163/163 项通过，0 项失败，耗时 1.47 秒。比 Stage 2 增加 22 项，含爬虫 1 项、会话与进度 10 项、工作台 11 项。 |
| `pnpm build` | 0 | electron-vite 6.0.0 与 Vite 8.4.4 生产构建成功。主进程 39.85 kB、Preload 2.60 kB、渲染进程 HTML 0.56 kB、SVG 2.57 kB、CSS 30.98 kB、JS 639.11 kB。 |
| `pnpm smoke` | 0 | 真实 Electron 45.7.0、内置 Node 24.23.0、SQLite 3.54.1。离线会话、手动同步 2,725 个教学班、分页、组合筛选、冲突详情、方案增删与持久化、最小窗口布局、注销和缓存重载通过。 |

[工作台截图](../out/smoke.png)取自同步成功、筛选重置并加入 3 门课后的默认尺寸窗口。冒烟使用临时用户目录和数据库，禁用主窗口与教务分区的外部网络。测试数据由接口样例和模拟教学班组成，未使用真实账号或访问真实教务系统。

- 空库启动与缓存重载期间，教务请求均为 0。通过独立登录窗口关闭、Cookie 弹窗登录、无效 Cookie 回滚、手动探测、分区隔离和本地注销检查。
- 点击同步后依次收到 `index → schedule → list → details → saving → done`。完成 2,725 条明细，首屏所在页渲染 50 张卡片，`11610123-04` 回读 4 段排课。验证院系输入过滤、组合筛选、课序号 `04` 与 `666`、无固定时间、余量未知、同号与硬冲突徽章、展开班级和冲突周次、移出后实时重算。
- SQLite 保留 `11610123-04`、`00130292-01`、`11210010-03`。最后一次本地重载到确认 3 门课恢复用时 138 ms，包含自动检查轮询和两次绘制等待，仅代表本机本轮测量。最小窗口下双栏无横向溢出。

### 实现与边界

- 教学班列表以单次原始记录数决定是否从第 1 页按 500 条重拉。分页单独累计各页原始条数，不计首批截断结果。空页、总数变化或条数不足仍中止。完整列表中重复的课程号和课序号组合只拉取一次明细。
- 默认窗口 1360×860，最小 1024×680。并发读取本地学期、字典、作息、课程和方案，方案 ID 返回后立即读取条目。仅手动连接或同步时访问教务。同步进度由独立组件订阅，按动画帧合并明细，终态立即更新。支持取消、中文错误提示和成功后重读本地数据。
- 复用共享筛选和冲突引擎，支持教务 5 项及本地 6 项筛选、重置、命中统计、翻页与输入页码跳转。卡片保留课序号原文，展开显示各段时间地点、教师、班级及准确的冲突对象和时段。
- 本阶段以本学期创建顺序最早的方案为当前方案，通常为“方案 A”。加入和移出均写入 SQLite 并回读。无固定时间的课程计入门数和学分。停开条目保留、标记且可移除，不计入有效门数、学分或冲突统计。未实现多方案管理。

### 新增与变更文件

| 类型 | 文件 |
| --- | --- |
| 修改主进程 | `src/main/index.ts`、`src/main/jwxs/crawler.ts` |
| 修改渲染入口与全局样式 | `src/renderer/src/main.tsx`、`src/renderer/src/style.css` |
| 新增会话与同步 | `src/renderer/src/session/SessionBar.tsx`、`src/renderer/src/session/AccountDialog.tsx`、`src/renderer/src/session/Dialog.tsx`、`src/renderer/src/session/SyncButton.tsx`、`src/renderer/src/session/sync.ts` |
| 新增工作台与课程检索 | `src/renderer/src/workspace.ts`、`src/renderer/src/Filters.tsx`、`src/renderer/src/CourseSearch.tsx`、`src/renderer/src/CourseCard.tsx`、`src/renderer/src/courses.css` |
| 新增方案概览 | `src/renderer/src/PlanOverview.tsx`、`src/renderer/src/overview.css`、`src/renderer/src/campus.svg` |
| 新增测试 | `tests/sessionBar.test.tsx`、`tests/workspace.test.tsx` |
| 修改测试、冒烟与记录 | `tests/crawler.test.ts`、`scripts/smoke.mjs`、`docs/STAGE_PROGRESS.md` |
| 更新验收产物 | `out/smoke.png`（构建目录内，按已有规则忽略） |

## Stage 4 · 7×10 交互课表工作台、多节次拖拽预览与三级冲突可视化

**验收完成时间**　2026-12-17 00:25:17（北京时间，UTC+08:00）<br>
**状态**　Stage 3 已通过项目策划者审阅。Stage 4 本地门禁全部通过，等待架构审阅。

### 验收结果

在 Windows 项目目录中 使用 Node.js 24.15.0、pnpm 10.33.2 实际运行。下表记录最终一轮结果。

| 命令 | 退出码 | 最终运行结果 |
| --- | ---: | --- |
| `pnpm typecheck` | 0 | 严格模式 `tsc --noEmit` 通过，0 个错误。 |
| `pnpm test` | 0 | Vitest 4.1.12，13/13 个测试文件、185/185 项通过，0 项失败，耗时 1.35 秒。新增 22 项，其中布局、预览与定位 14 项，诊断与详情 8 项。 |
| `pnpm build` | 0 | electron-vite 6.0.0、Vite 8.4.4 生产构建成功。主进程 39.85 kB、Preload 2.60 kB、渲染进程 HTML 0.56 kB、SVG 2.57 kB、CSS 41.23 kB、JS 752.85 kB。 |
| `pnpm smoke` | 0 | 真实 Electron 45.7.0、内置 Node 24.23.0、SQLite 3.54.1。离线会话与同步、2,725 个教学班检索、鼠标拖放和取消、分栏与标红、三级诊断、同号检索、双尺寸布局和 SQLite 重载全部通过。 |

冒烟沿用临时用户目录、独立会话和临时数据库。主窗口与教务分区均禁用外部网络，使用接口样例和扩充的离线测试数据。未访问真实教务系统，未修改用户课表。

- 通过 Electron `sendInputEvent` 按下、移动和松开鼠标，在松手前检查虚线预览、红色边框、冲突对象和收纳区。Esc 取消、区外松手均清除预览且不写入。允许冲突落入，逐次回读 SQLite。注销并离线重载后恢复 11 个教学班，合计 31 学分，本轮重载至检查通过用时 106 ms。
- `11610123-04` 的 4 条明细合并为周一、周三各 1 块。周一保留 B405 与 C119 两段教室。周三第 5–6 节单周课和双周实验并排且均未标红。周二第 3–4 节的高等数学与数据库原理在第 1–16 周相交，只有这两块标红。单测还穷举了一天的 55 种起止节次，覆盖部分重叠、链式重叠、轨道复用与稳定排序。
- 诊断显示 1 组硬时间冲突、1 组同号警告、3 组跨校区预警。核对 HIGH 北区至西区 20 分钟、LUNCH 西区至北区 120 分钟、EVENING 北区至东区 50 分钟。验证悬停定位、点击固定、移开恢复、详情关联诊断、移出，以及同号检索清除原筛选并返回首页。
- 默认 1360×860 和最小 1024×680 窗口均核对 70 格、7 列、10 行、首末节作息、分栏几何、红色边框与双栏边界。首次加测文字边界时发现窄列第二段教室被裁切，调整分段课程列宽和换行后复验通过。

已核对 [工作台](../out/smoke.png)、[最小窗口](../out/smoke-min.png)、[拖拽预览](../out/smoke-preview.png)、[诊断联动](../out/smoke-diagnostics.png) 和 [课程详情](../out/smoke-details.png)。

### 实现与边界

- 延续本学期首个方案作为当前激活方案，仅显示全学期总览。未实现多方案管理、单周滑块、抢课清单或导出。截图由验收脚本生成。
- 使用 `@dnd-kit/core` 的指针传感器和课表区域命中检测。按钮与拖放共用既有 IPC 和 SQLite 写入、回读路径。无固定排课计入学分，停开条目保留在收纳区供查看、查找同号班次和移出，不参与学分或风险统计。
- 同班按学期、课程号、课序号、星期和起止节次合并，按每日连续重叠组分配轨道。诊断在左栏展开，保留右侧课表。窄块优先显示课程和周次，完整明细可悬停或点击查看。极端密度超出最小可读列宽时仅网格内部滚动，星期和作息列固定。

### 新增与变更文件

| 类型 | 文件 |
| --- | --- |
| 修改依赖 | `package.json`、`pnpm-lock.yaml`（新增 `@dnd-kit/core` 6.3.1） |
| 新增工作台与课表布局 | `src/renderer/src/Planner.tsx`、`src/renderer/src/timetable.ts`、`src/renderer/src/TimetableGrid.tsx` |
| 新增详情与诊断 | `src/renderer/src/PlanDetails.tsx`、`src/renderer/src/details.css` |
| 修改渲染入口与方案 | `src/renderer/src/main.tsx`、`src/renderer/src/workspace.ts`、`src/renderer/src/PlanOverview.tsx` |
| 修改检索、卡片与布局 | `src/renderer/src/CourseSearch.tsx`、`src/renderer/src/CourseCard.tsx`、`src/renderer/src/Filters.tsx`、`src/renderer/src/style.css`、`src/renderer/src/courses.css`、`src/renderer/src/overview.css` |
| 新增测试 | `tests/timetable.test.ts`、`tests/planDetails.test.tsx` |
| 修改测试、冒烟与记录 | `tests/workspace.test.tsx`、`scripts/smoke.mjs`、`docs/STAGE_PROGRESS.md` |
| 更新验收产物 | `out/smoke.png` |
| 新增验收产物 | `out/smoke-min.png`、`out/smoke-preview.png`、`out/smoke-diagnostics.png`、`out/smoke-details.png` |

## Stage 5 · 多方案管理、单周视图、抢课清单与导出终验

完成时间为 2026-12-17 00:57（Asia/Shanghai）。Stage 5 已完成，等待项目策划者最终审阅。

### 交付内容

- 工作台接通方案切换、新建、一键克隆、重命名和删除。输入与确认使用应用内 Dialog。克隆后切换到独立副本，界面和 SQLite 均保护每学期最后一套方案。按学期在本地存储记住激活 ID，记录失效时回到首套，写入后回读异常时只重试读取。
- 提供全学期总览和第 1–24 周下拉及前后翻周。先过滤当周的排课片段再分栏，网格、拖拽预览、时间诊断、校区预警、无冲突筛选、卡片冲突详情和健康状态同步变化。同号警告始终保留。无固定课与停开或缺失班次保留在收纳区。
- 门数和学分按全方案有效教学班统计。总览周学时对每班的星期与节次去重后累加，分段换教室和多教师不重复计数。单周仅统计该周实际节数，同格的不同教学班各自计入。
- 抢课速查清单始终核对全学期硬冲突与同号重复，列出全部有效班次并提示略过的缺失数量。支持单独复制课程号、课序号以及整表制表符分隔文本，保留前导零并显示复制反馈。
- 新增受控的 `exportPlanPng`、`exportPlanJson`、`importPlanJson`。主进程校验主窗口、顶层页面、参数与文件内容，路径来自原生文件选择框。沿用生产 CSP，Canvas 2D 以 2× 倍率独立绘制完整课表。JSON 导入校验通过后在事务中新建方案，缺失项随本地课程库变化重新判定。未新增依赖。
- 根目录 README 覆盖环境、目录、运行命令、天工大本地选课流程、正式选课前核对、备份与恢复。

### 四项终验

在 Windows 项目目录中 使用 Node.js 24.15.0、pnpm 10.33.2 顺序执行，以下为最终一轮真实结果。

| 命令 | 退出码 | 结果 |
| --- | ---: | --- |
| `pnpm typecheck` | 0 | `tsc --noEmit` 严格类型检查通过，0 个错误。 |
| `pnpm test` | 0 | Vitest 4.1.12，16/16 个文件、256/256 项通过，0 项失败。较 Stage 4 增加 71 项。本轮耗时 1.74 秒。 |
| `pnpm build` | 0 | electron-vite 6.0.0、Vite 8.4.4 生产构建成功。主进程 47.52 kB、Preload 2.97 kB、渲染进程 HTML 0.56 kB、SVG 2.57 kB、CSS 47.84 kB、JS 788.71 kB。 |
| `pnpm smoke` | 0 | 真实 Electron 45.7.0、内置 Node 24.23.0、SQLite 3.54.1。IPC 方法列表、离线会话、2,725 个教学班、指针拖拽、两种窗口尺寸、多方案操作、翻周、清单复制、PNG 与 JSON 文件闭环、同期同步与离线重载均通过。 |

### 终验观察与边界

- 在 1360×860 和 1024×680 窗口核对 7×10 网格、首末节作息、分段地点、错周分栏与红色冲突。调试时最小窗口曾裁切第二段教室，改为矮窗口单行统计和紧凑风险条后，原文字边界断言及新增工具栏检查均通过。
- 实测新建、删除、只剩一套时的双重保护、克隆、改名、在副本移出课程和切回原方案。全学期 11 个有效班次、31 学分、周学时 32 节。第 5 周 24 节、第 6 周 28 节，周三第 5–6 节分别为 B407 与 B402 独占全宽。第 15 周分段教室换为 C119。第 24 周 0 节，仍保留同号警告、收纳项和整学期清单风险，跨周拖入后可在总览看到对应课程。
- 验证课程号 `00130292`、课序号 `01` 和 `666` 的复制文本。总览 PNG 实测 3828×2316，第 5 周 PNG 为 3448×2316。单周模式备份仍含全部 11 项，导入生成独立方案。额外导入的 `00000000-01` 显示为停开。同期重同步和注销后离线重载均保持导入的方案 ID 与 11 项记录，本次重载检查耗时 128 ms。
- 使用临时用户目录、临时数据库和离线教务样例。冒烟脚本只在测试进程模拟原生文件对话框的返回值，并在测试页面截取剪贴板写入参数和核对反馈。真实执行 Canvas 编码、IPC、文件读写、SQLite 事务及鼠标事件。未访问真实教务、改写个人课表或系统剪贴板，未手工操作系统选择框。
- JSON v1 仅保存方案名称、学期、班次键与配色，须已同步相同学期。限 UTF-8、1 MiB、256 个班次，课序号为 1–32 位数字字符串。单测覆盖非法结构、重复键、错误学期、损坏文件、取消、事务回滚和非主窗口调用。PNG 上限 32 MiB、单边 12,000 像素、总面积 3,200 万像素。

### 新增与变更文件

| 类型 | 文件 |
| --- | --- |
| 新增文档 | `README.md` |
| 新增主进程文件处理 | `src/main/planBackup.ts`、`src/main/planFiles.ts` |
| 修改数据库与 IPC | `src/main/db/index.ts`、`src/main/ipc.ts`、`src/preload/index.ts`、`src/shared/types.ts` |
| 新增渲染模块 | `src/renderer/src/plans.ts`、`src/renderer/src/PlanTools.tsx`、`src/renderer/src/Checklist.tsx`、`src/renderer/src/poster.ts`、`src/renderer/src/tools.css` |
| 修改工作台与统计 | `src/renderer/src/main.tsx`、`src/renderer/src/Planner.tsx`、`src/renderer/src/workspace.ts`、`src/renderer/src/PlanOverview.tsx`、`src/renderer/src/PlanDetails.tsx` |
| 修改网格、检索与样式 | `src/renderer/src/timetable.ts`、`src/renderer/src/TimetableGrid.tsx`、`src/renderer/src/CourseSearch.tsx`、`src/renderer/src/CourseCard.tsx`、`src/renderer/src/overview.css`、`src/renderer/src/style.css` |
| 新增测试 | `tests/plans.test.ts`、`tests/planBackup.test.ts`、`tests/poster.test.ts` |
| 修改测试 | `tests/db.test.ts`、`tests/ipc.test.ts`、`tests/timetable.test.ts`、`tests/workspace.test.tsx` |
| 修改冒烟与验收记录 | `scripts/smoke.mjs`、`docs/STAGE_PROGRESS.md` |

### 终验截图与导出样张

本轮生成并逐张核对 11 张界面截图和 2 张高清导出海报。以下链接均指向 `out/` 下的实际产物，可在构建后运行冒烟重新生成。

- 更新 [工作台](../out/smoke.png)、[最小窗口](../out/smoke-min.png)、[拖拽预览](../out/smoke-preview.png)、[诊断联动](../out/smoke-diagnostics.png)、[课程详情](../out/smoke-details.png)。
- 新增 [方案管理](../out/smoke-plans.png)、[第 5 周](../out/smoke-week-05.png)、[第 6 周](../out/smoke-week-06.png)、[当周无课的拖拽提示](../out/smoke-off-week.png)、[抢课速查清单](../out/smoke-checklist.png)、[导入导出面板](../out/smoke-files.png)。
- 新增 [全学期 PNG](../out/smoke-poster.png) 和 [第 5 周 PNG](../out/smoke-poster-week-05.png)。

## Stage 6 · 个人培养方案抓取（新选课流程第 1 步）

**验收完成时间**　2026-12-17 17:15:20（北京时间，UTC+08:00）

按[分步方案](./TRAINING_PLAN.md)完成只读抓取。用户登录后可在账号弹窗单独发起或取消查询。结果按来源区分课组树、学期最低要求与指导性教学计划。应用只显示摘要，关闭后清除，不写入课程库或课表。主界面选课流程、学分计算和临时固定留待后续阶段。

### 验证与边界

| 检查 | 结果 |
| --- | --- |
| 教务实测 | 经用户本人登录取回两个页面和指导计划回调。用内存中的真实响应回放抓取器，逐条核对课程号、课组数和学期数。真实响应未写入仓库。 |
| `pnpm typecheck`、`pnpm build` | 均通过。主进程、预加载和渲染进程构建成功。 |
| `pnpm test` | 17 个文件，275 项通过，0 项失败。覆盖课组层级、异常页面、会话失效、重试、取消、IPC 权限及数据最小化。 |
| `pnpm smoke` | 临时用户目录和虚构数据下验证[抓取摘要](../out/smoke-training-plan.png)、请求次数和课程库未变，现有同步与课表回归通过。 |

教务概览的总门数可能与课程树的记录数不同，摘要提示差异。学期或属性空缺时不推断。指导计划可能只覆盖部分学期，补充查询不可用时保留主页面结果。

### 文件清单

- 抓取与桥接涉及 `src/main/jwxs/{trainingPlan,crawler,http}.ts`、`src/shared/types.ts`、`src/main/ipc.ts`、`src/preload/index.ts`。
- 手动入口涉及 `src/renderer/src/session/AccountDialog.tsx`、`src/renderer/src/session/sync.ts`。
- 验证涉及 `tests/{trainingPlan,crawler,ipc}.test.ts`、`tests/sessionBar.test.tsx`、`tests/fixtures/{planCompletion.html,instructionPlan.html,guidance.json}`、`scripts/smoke.mjs`。
- 说明涉及 `README.md`、`docs/TRAINING_PLAN.md`、`docs/JWXS_API_SPEC.md` 和本记录。

## Stage 7 · 学期修读清单与学分要求（新选课流程第 2 步）

**验收完成时间**　2026-12-17 17:35:02（北京时间，UTC+08:00）

主界面新增“培养方案”，可从教务获取数据或读取已有的培养方案 JSON。按明确入学年级标注学年学期，支持手动调整年份和切换学期。清单区分必修、选修与待确认，支持搜索和隐藏已通过课程。课组树未指定学期的记录另列。学期最低要求、必修待修、选修候选、培养方案总要求和课组累计学分分别统计。

### 验证与边界

- `pnpm typecheck`、`pnpm build`、`git diff --check` 通过。`pnpm test` 共 20 个文件、324 项通过。
- `pnpm smoke` 在临时目录使用虚构方案验证抓取、打开[学期清单](../out/smoke-study.png)、修改入学年份、切换秋春、未标学期、隐藏已通过、返回排课工作台和注销清除。一次运行中旧拖拽用例超时，随后两次完整运行均通过。
- 在断网的 Electron 窗口用第一步的本地 JSON 验证年级、课程数、学分及跨学期差额，检查 1360×860 和 1024×680 两档布局。个人清单和截图未放入仓库。
- 仅推算到学期，未推算具体开课日。培养方案在内存中使用，不写入本地课程和课表。暂时固定、匹配教学班和自动排课未实施。

### 文件清单

- 新增 `src/shared/{academicTerm,studyPlan,trainingSnapshot}.ts` 及 `tests/{academicTerm,studyPlan,trainingSnapshot}.test.ts`。
- 新增 `src/renderer/src/StudyWorkspace.tsx`、`src/renderer/src/study.css`。修改同目录的 `main.tsx`、`style.css`、`session/{SessionBar,AccountDialog}.tsx`。
- 更新 `scripts/smoke.mjs`、`tests/sessionBar.test.tsx`、`README.md`、`docs/TRAINING_PLAN.md` 和本记录。

## Stage 8 · 临时固定和班次筛选（新选课流程第 3 步）

**验收完成时间**　2026-12-17 17:57:58（北京时间，UTC+08:00）

从学期清单选择班次。按学期和课程号匹配本地教学班，体育分项保留原号。可固定课程或具体班次、换班、放宽或解除限制。按上课周、星期和节次检验候选与所有固定课能否同时排下，提供冲突原因、可行搭配示例和跨校区连堂提示。未指定学期的方案课程也可以在目标学期单独筛选。

### 验证与边界

- `pnpm typecheck`、`pnpm build`、`node --check scripts/smoke.mjs`、`git diff --check` 通过。`pnpm test` 共 22 个文件、338 项通过。30 组随机小课表中 300 个候选班次的判断均与枚举结果一致。
- `pnpm smoke` 验证[选班页面](../out/smoke-sections.png)、无缓存提示、本地导入、固定任意班、指定班次、换班和放宽、冲突与时间待定、切换学期、解除和课表无改动。首次运行中旧工作台悬停高亮检查超时，随后两次完整运行通过。
- 在断网 Electron 窗口内只读验证本地培养方案及 2,725 个教学班，覆盖体育分项、多个固定条件、部分周次重叠及 1360×860、1024×680 布局。个人数据和预览图均未加入仓库。
- 仅匹配已同步的最新学期。可选只表示时间兼容，跨校区提示针对展示的搭配。重新同步或更换方案后清空临时固定。本阶段不生成完整课表，不提交选课。

### 文件清单

- 新增 `src/shared/{sectionCatalog,sectionOptions}.ts`、`tests/{sectionCatalog,sectionOptions}.test.ts`、`src/renderer/src/SectionPicker.tsx` 和 `src/renderer/src/sections.css`。
- 修改 `src/renderer/src/{StudyWorkspace,main,session/SessionBar}.tsx`、`src/renderer/src/style.css`、`scripts/smoke.mjs`、`README.md`、`docs/TRAINING_PLAN.md` 和本记录。

## Stage 9 · 课表生成、核对与另存（新选课流程第 4 步）

**验收完成时间**　2026-12-17 18:23:47（北京时间，UTC+08:00）

选班页面可用固定条件生成周课表或查看班次清单，默认尝试补齐明确的待修必修课。保留指定班次，允许未锁班的课程共同调整，优先避开跨校区连堂。预览与工作台共用全学期核对，列出未排必修、重复计分、时间冲突、特殊课时和预计学分差额。确认后用 SQLite 事务新建方案，保留旧方案。课表、速查清单和 PNG 使用去重后的门数与学分。

### 验证与边界

- `pnpm typecheck`、`pnpm build`、`node --check scripts/smoke.mjs`、`git diff --check` 通过。`pnpm test` 共 24 个文件、359 项通过。
- `pnpm smoke` 通过。在临时数据库核对[生成预览](../out/smoke-schedule.png)、保留指定班次、开关补齐、取消不写入、另存后切回全学期、旧方案无变化、再次核对以及原有导入导出。一次复跑在缩小旧工作台窗口后超时，禁用冒烟窗口的后台节流后完整复跑通过。
- 独立断网窗口只读核验已同步的 2,725 个教学班和本地培养方案，检查 1360×860、1024×680 布局、指定班与选修冲突、异常短课时提示和模拟课程库版本变化后的恢复。两份示例 JSON 在独立内存数据库中验证导入、核对和导出往返一致。个人文件、截图及临时核验脚本未加入仓库。
- 只在目标学期与本地课程库一致时生成。补齐遵循方案顺序，附加的跨校区偏好使用有限次尝试，无全局最优保证。缺项可保存为本地草稿。学分按通过估算，选课资格、余量与实际认定以教务为准，无教务选课写入。

### 文件清单

- 新增 `src/shared/{scheduleDraft,scheduleReview}.ts`、`tests/{scheduleDraft,scheduleReview}.test.ts`、`src/renderer/src/ScheduleReview.tsx` 和 `src/renderer/src/review.css`。
- 修改 `src/shared/{sectionOptions,types}.ts`、`src/main/{db/index,ipc,planBackup}.ts`、`src/preload/index.ts`。
- 修改 `src/renderer/src/{main,session/SessionBar,StudyWorkspace,SectionPicker,Planner,PlanOverview,Checklist}.tsx`、同目录的 `plans.ts`、`workspace.ts`、`poster.ts` 与 `style.css`。
- 修改 `tests/{db,ipc,plans}.test.ts`、`tests/workspace.test.tsx`、`scripts/smoke.mjs`、`README.md`、`docs/TRAINING_PLAN.md` 和本记录。
