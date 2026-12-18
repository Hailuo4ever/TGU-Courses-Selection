# TGU-Courses-Selection — 总架构与业务规范 (`PROJECT_SPEC.md`)

> **角色分工说明**
> - **项目策划者与审阅官（Architect & Reviewer）**：Antigravity
> - **项目执行者（Executor）**：GPT6.3Astra
> - **协作铁律**：本项目实行严格的**分阶段目标推进与门禁审阅制**（详见 [`docs/STAGE_ROADMAP.md`](./STAGE_ROADMAP.md)）。执行者每次**仅允许执行当前被授权的单一阶段**，完成后必须运行自检并在阶段末尾**立即停下（STOP FOR REVIEW）**，未经审阅通过不得越界编写下一阶段代码。

---

## 1. 项目核心目标

构建一个面向天津工业大学（`jwxs.tiangong.edu.cn`，URP 高校教学管理与服务平台）的**本地桌面端选课与课表规划客户端（Electron）**：

1. **安全自主登录与手动增量更新**：用户点击登录唤起独立浏览器窗口，自行在教务原生页面登录（同时提供手动粘贴 Cookie 兜底）；登录成功后由用户**手动发起爬取任务**，每次**仅抓取当前最新学期**的全量开课信息并持久化到本地数据库。
2. **教务同款搜索 + 本地增强检索**：保留教务系统「课程课表」的 5 项检索条件（开课院系、课程名、课程号、课序号、课程类别），并支持按教师姓名、校区、星期、节次和时间冲突筛选。
3. **可视化拖拽排课与实时落点预览**：将课程卡片拖动到右侧 7×10 课表（含天工大真实作息时间），拖拽中实时高亮该课所有上课节次的落点状态；无固定排课时间（`slots` 为空）的课程可拖入底部「无固定排课 / 其他已选」区域。
4. **精确三维时间冲突与风险识别**：允许将冲突课程拖入课表同格并排对比，基于 **24 位教学周二进制掩码 + 星期 + 节次** 精确识别冲突周次与节次（单双周错开不误报硬冲突），并区分提示**硬时间冲突**、**同课程号重复选课**与**跨校区连堂赶路预警**。
5. **多方案规划与周视图预览**：支持创建/克隆/切换多套备选课表方案（方案 A / B / C）、实时统计总学分与周学时、支持「全学期总览」与「第 1~24 周单周精准视图」切换，并支持生成抢课当天的「课程号/课序号一键复制速查清单」及导出课表。

---

## 2. 技术栈与工程红线约束

### 2.1 指定技术栈（适配 Windows + Node 24 + pnpm 10 环境）
- **桌面框架与构建**：`electron`（指定 **`>=35.0.0`**，内置 Node 22.14+ 运行时）+ `electron-vite` + `TypeScript`（严格模式 `strict: true`）
- **前端渲染层（Renderer）**：`React 18/19` + `Tailwind CSS` + `lucide-react`（图标）
- **拖拽方案**：原生 HTML5 Drag & Drop 或 `@dnd-kit/core`（需确保从左侧列表拖向右侧课表时，能拿到当前正在拖拽的 `CourseSection` 对象，以在 7×10 网格上渲染多节次实时落点 Ghost 预览）
- **HTML 解析（Main 进程爬虫）**：`cheerio`
- **本地持久化存储（Main 进程）**：
  - **首选**：Electron `>=35` 主进程内置的 **`node:sqlite` (`DatabaseSync`)**，数据库文件存放于 `app.getPath('userData')/tgu_courses.sqlite`（支持环境变量覆盖路径以便自动化测试）。
  - **备选兜底**：若当前 Electron 版本下 `node:sqlite` 需要额外实验标记或受限，可启用进程启动参数或退回纯 WASM 的 `sql.js`（原子写盘到 `.sqlite` 文件）。
  - **工程红线 1（严禁 `node-gyp` 编译陷阱）**：当前 Windows 环境未配置重型 Visual Studio C++ Build Tools，且 `pnpm 10` 默认拦截原生编译脚本。**严禁引入必须本地 C++ 源码编译的包**（如 `sqlite3` 或无预编译二进制兜底的模块），确保 `pnpm install` 一次通过、零原生编译报错。
- **单元测试框架**：`vitest`

### 2.2 安全与合规红线（最高优先级）
- **工程红线 2（零密码触碰、零自动验证码处理）**：
  - 严禁在前端或本地文件/数据库中收集、传输、缓存用户的教务账号明文或密文密码。
  - **严禁以任何代码、OCR、脚本或第三方服务尝试识别、绕过、自动点击或求解教务系统的图形验证码 / 滑块 / 人机校验**。所有登录认证必须由用户在可见的真实教务网页窗口中亲自完成，或由用户自行粘贴已登录浏览器的 `Cookie`。
- **工程红线 3（只读教务访问与礼貌并发）**：
  - 爬虫仅允许请求 [`docs/JWXS_API_SPEC.md`](./JWXS_API_SPEC.md) 中列出的**只读教学资源查询接口**，严禁调用任何选课提交、退课、修改个人信息等写操作接口。
  - 排课明细并发度默认控制在 **`12`**（可配置上限不超过 `16`），支持超时控制、最多 3 次指数退避重试，以及用户随时点击「取消同步」立即中止请求队列（`AbortController`）。

---

## 3. 进程架构与安全边界

采用标准 Electron 三层隔离架构：

```text
src/
├── shared/                 # 主进程与渲染进程共享的纯 TypeScript 类型与纯函数核心算法
│   ├── types.ts            # 领域模型、IPC 契约类型、筛选与冲突报告结构
│   ├── weekBitmask.ts      # 24 位 skzc 二进制周次解析、交集运算、紧凑周次文案生成
│   ├── normalize.ts        # 教师姓名去重归一化、课序号字符串保护、字段清洗
│   ├── conflictEngine.ts   # 三级冲突与风险检测纯函数引擎（硬冲突 / 同课程号 / 跨校区连堂）
│   └── filterEngine.ts     # 教务原生 5 项 + 本地增强筛选纯函数引擎
├── main/                   # Electron 主进程（拥有 Node / SQLite / Session 网络权限）
│   ├── index.ts            # 应用生命周期与主窗口管理（contextIsolation: true, nodeIntegration: false）
│   ├── ipc.ts              # 统一注册 ipcMain.handle 与同步进度事件推送
│   ├── db/                 # SQLite 建表、事务写入、查询与课表方案 CRUD
│   └── jwxs/
│       ├── auth.ts         # persist:jwxs 独立会话登录子窗口、Cookie 粘贴注入、登录态探测与注销
│       └── crawler.ts      # 最新学期解析、作息获取、全量列表 + 并发排课明细抓取与原子入库
├── preload/
│   └── index.ts            # contextBridge 安全暴露强类型 window.api
└── renderer/               # React + Tailwind 桌面工作台界面
    └── src/
```

---

## 4. 本地数据库设计规范（SQLite）

所有课程缓存以**当前最新学期（`zxjxjhh`）**为核心维度，且**重新爬取更新同一学期课程数据时，严禁级联清空用户已创建的课表规划方案**！

1. `semesters`：
   - `zxjxjhh TEXT PRIMARY KEY`（如 `"2026-2027-1-1"`）
   - `zxjxjhm TEXT NOT NULL`（如 `"2026-2027学年秋"`）
   - `total_courses INTEGER NOT NULL`
   - `synced_at TEXT NOT NULL`（ISO 时间戳）
   - `is_current INTEGER NOT NULL DEFAULT 1`
2. `dictionaries`：
   - `type TEXT NOT NULL`（`'kkxsh'` | `'kclb'`）
   - `code TEXT NOT NULL`
   - `label TEXT NOT NULL`
   - `sort_order INTEGER NOT NULL`
   - `PRIMARY KEY (type, code)`
3. `bell_schedule`：
   - `period INTEGER PRIMARY KEY`（`1..10`）
   - `start_time TEXT NOT NULL`（如 `"08:20"`）
   - `end_time TEXT NOT NULL`（如 `"09:05"`）
   - `day_part TEXT NOT NULL`（`'morning'` | `'afternoon'` | `'evening'`）
4. `courses`（教学班主表）：
   - `zxjxjhh TEXT NOT NULL`
   - `kch TEXT NOT NULL`（课程号，如 `"11610123"`）
   - `kxh TEXT NOT NULL`（**必须为 TEXT 字符串**，严格保留前导零如 `"01"` 及三位号如 `"666"`）
   - `kcm TEXT NOT NULL`（课程名）
   - `xf REAL NOT NULL DEFAULT 0`（学分）
   - `kkxsh TEXT NOT NULL DEFAULT ''`（开课院系代码）
   - `kkxsm TEXT NOT NULL DEFAULT ''`（开课院系名称）
   - `kclbdm TEXT NOT NULL DEFAULT ''`（课程类别代码）
   - `kclbmc TEXT NOT NULL DEFAULT ''`（课程类别名称）
   - `kslxdm TEXT NOT NULL DEFAULT ''`
   - `kslxmc TEXT NOT NULL DEFAULT ''`（考试/考查）
   - `teachers_norm TEXT NOT NULL DEFAULT ''`（展示时使用去重后的教师姓名，保留主讲标记 `*`）
   - `raw_jsm TEXT NOT NULL DEFAULT ''`
   - `xss INTEGER`（已选人数，来自排课明细，`NULL` 表示未知）
   - `bjh TEXT`（绑定的上课班级，未提供时为 `NULL`）
   - `campuses_json TEXT NOT NULL DEFAULT '[]'`（该教学班涉及的去重校区代码数组，便于快速筛选）
   - `has_schedule INTEGER NOT NULL DEFAULT 1`（`1` 有固定排课，`0` 无固定排课/纯线上）
   - `PRIMARY KEY (zxjxjhh, kch, kxh)`
5. `course_slots`（排课时间地点明细表，一个教学班对应 `0..N` 条记录）：
   - `id INTEGER PRIMARY KEY AUTOINCREMENT`
   - `zxjxjhh TEXT NOT NULL`
   - `kch TEXT NOT NULL`
   - `kxh TEXT NOT NULL`
   - `skzc TEXT NOT NULL`（24 位 `'0'/'1'` 字符串，第 `i` 位 `'1'` 代表第 `i+1` 教学周上课）
   - `zcsm TEXT NOT NULL`（人类可读周次说明，如 `"4-14周"`、`"5-14周单周"`）
   - `skxq INTEGER NOT NULL`（星期 `1..7`，`1` = 星期一，`7` = 星期日）
   - `skjc INTEGER NOT NULL`（起始节次 `1..10`）
   - `cxjc INTEGER NOT NULL`（持续节次长度，如 `2` 代表占据 `[skjc, skjc + cxjc - 1]`）
   - `xqh TEXT NOT NULL DEFAULT ''`（校区代码：`"01"` 西区，`"02"` 东区，`"03"` 北区）
   - `xqm TEXT NOT NULL DEFAULT ''`（校区名）
   - `jxlm TEXT NOT NULL DEFAULT ''`（教学楼名）
   - `jasm TEXT NOT NULL DEFAULT ''`（教室名）
   - `jsm TEXT NOT NULL DEFAULT ''`（该时间段授课教师）
6. `plans`（用户课表方案表）：
   - `id TEXT PRIMARY KEY`（UUID）
   - `zxjxjhh TEXT NOT NULL`（所属学期代码）
   - `name TEXT NOT NULL`（如 `"方案 A"`、`"备选方案 B"`）
   - `created_at TEXT NOT NULL`
   - `updated_at TEXT NOT NULL`
7. `plan_items`（方案内已选教学班表，**严禁设置对 `courses` 的 `ON DELETE CASCADE`**）：
   - `plan_id TEXT NOT NULL`
   - `zxjxjhh TEXT NOT NULL`
   - `kch TEXT NOT NULL`
   - `kxh TEXT NOT NULL`
   - `color_seed TEXT`（保留旧方案与备份兼容性，界面和导出按当前主题和课程性质配色）
   - `added_at TEXT NOT NULL`
   - `PRIMARY KEY (plan_id, zxjxjhh, kch, kxh)`

> **同步刷库策略**：每次手动爬取最新学期 `latest_zxjxjhh` 时，在**单个数据库事务**中：
> 1. 若发现教务切换到了全新学期，清理旧学期的 `courses` 与 `course_slots` 缓存（符合“每次只保留当前最新学期课程数据”），并为新学期自动初始化默认“方案 A”。
> 2. 若重爬的是当前同一学期，在事务内原子替换 `courses`、`course_slots`、`dictionaries`、`bell_schedule` 与 `semesters.synced_at`，**完整保留用户的 `plans` 与 `plan_items`**；若用户方案中某个 `(kch, kxh)` 在新教务数据中已停开消失，在前端方案列表中温和标记「该班次在最新教务数据中已停开/不存在」，供用户手动移除。
> 3. 若爬取中途断网、会话过期或被用户取消，事务回滚，**绝不破坏本地已有缓存数据**。

---

## 5. 核心冲突判定与风险分级规范

冲突引擎接收「当前方案中所有已选教学班（含其 `slots`）」以及可选的「当前视图周次过滤 `activeWeek: number | null`（`null` 表示全学期总览，`1..24` 表示仅看第 `W` 周）」，输出结构化诊断结果：

### 5.1 三级判定规则

1. **🔴 硬时间冲突（`HARD_TIME_CONFLICT`）**：
   - **触发条件**：两个不同教学班 `A` 与 `B` 的任意排课片段 `slotA`、`slotB` 同时满足：
     - 同一星期：`slotA.skxq === slotB.skxq`
     - 节次区间存在交集：`Math.max(slotA.skjc, slotB.skjc) <= Math.min(endA, endB)`（其中 `end = skjc + cxjc - 1`）
     - 教学周位掩码按位与非零：存在至少一个周次 `w`（`1..24`；若处于单周视图 `activeWeek = W`，则仅检查 `w === W`），使得 `slotA.skzc[w - 1] === '1' && slotB.skzc[w - 1] === '1'`。
   - **关键业务特性**：
     - **单双周错开 / 前后半学期周次完全不重叠的同星期同节次课程，不算硬时间冲突！** 学期课表中分栏展示。格内只显示课程名、教师和教室，悬停或点击可查看周次。导出学期 PNG 时保留周次与教室的对应关系。
     - **允许拖入冲突课程**：硬冲突课程**不会被拦截拒绝放入课表**，而是允许放入后在对应时间格内同格并排高亮标红，并精确列出冲突的具体周次与节次（如：`第 5, 7, 9, 11, 13 周 · 星期三 · 第 5-6 节`）。
2. **🟠 同课程号重复选课（`DUPLICATE_COURSE_CODE`）**：
   - 同一方案中禁止重复拖入完全相同的 `(kch, kxh)`（幂等忽略并轻提示「该教学班已在课表中」）。
   - 若拖入了**相同 `kch`、不同 `kxh`**（例如同时放入 `11610123-01` 与 `11610123-04`《高级语言程序设计》），允许放入以方便对比时间，但触发**橙色重复选课警告**。
3. **🟡 跨校区连堂赶路预警（`CROSS_CAMPUS_WARNING`）**：
   - **触发条件**：同一具体教学周 `w` + 同一星期 `skxq`，两门课校区代码均非空且不同（`slotA.xqh !== slotB.xqh`，如 `01 西区` ↔ `03 北区` 或 `02 东区`），且节次首尾相邻（前一门课结束节次 `endFirst + 1 === startSecond`）：
     - 若发生在同一时段内紧邻课间（`2→3`、`6→7` 等仅 10~20 分钟课间），标记为「高风险跨校区连堂（课间仅 20 分钟）」；
     - 若跨午休（`4→5`，12:00 下课 → 14:00 上课）或跨晚间（`8→9`，17:40 下课 → 18:30 上课），标记为「午间/傍晚跨校区换场提醒」。

---

## 6. 搜索筛选与交互体验规范

1. **教务原生 5 项检索（完全复刻逻辑）**：
   - `开课院系 (kkxsh)`：下拉精确匹配 `course.kkxsh`（空字符串查全部，下拉框本身支持输入关键字过滤 36 个院系）。
   - `课程名 (kcm)`：大小写不敏感子串模糊匹配。
   - `课程号 (kch)`：去首尾空格后子串匹配。
   - `课序号 (kxh)`：去首尾空格后子串或精确匹配（输入 `01` 匹配 `"01"`，输入 `1` 可匹配含 `1` 的课序号，也可支持精确匹配提示）。
   - `课程类别 (kclb)`：下拉匹配 `course.kclbdm`（同时兼容按 `kclbmc` 兜底匹配）。
2. **本地增强筛选**：
   - 教师姓名匹配 `teachers_norm` 或 `raw_jsm`，匹配时忽略主讲标记 `*`。
   - `校区`：`全部` / `01 西区` / `02 东区` / `03 北区`。
   - `星期` 与 `节次`：筛选任一 `slot` 落在指定星期/节次的课程。
   - `仅看与当前课表无时间冲突`：实时调用冲突引擎预判，过滤掉与当前激活方案存在 `HARD_TIME_CONFLICT` 的教学班。
3. **拖拽与点击双通道交互**：
   - 支持把左侧课程卡片直接拖动到右侧课表任意区域（拖拽悬停期间，自动在课表对应的所有 `(skxq, skjc..end)` 单元格渲染实时落点预览：无冲突显示清爽绿/蓝虚线框，有硬冲突显示醒目红色冲突预览框，松手即可落入当前方案）。
   - 同时在每张卡片上保留「加入课表 / 移出课表」按钮，照顾触控板与快捷点击操作。
   - 课表底部设有「无固定排课 / 其他已选课程」收纳条，用于承载与展示 `slots.length === 0` 的特殊课程，并同样计入总学分与同课程号检测。
