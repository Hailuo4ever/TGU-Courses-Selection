# 天津工业大学教务系统（URP）实测接口与数据说明书 (`JWXS_API_SPEC.md`)

> 本文说明教务课程课表页面的接口与数据结构。离线样例保留课程、学期、排课、类别与分页信息，教师姓名和工号、性别、职称、班级、人数及余量等字段统一留空。JSON 中用 `null` 表示空值。

---

## 1. 平台与会话认证机制

- **站点基础地址**：`http://jwxs.tiangong.edu.cn`（服务器 `Tengine/3.1.0`，URP 高校教学管理与服务平台，当前线上教务内页走 HTTP 协议；代码中可将 Base URL 设为常量 `http://jwxs.tiangong.edu.cn`，Cookie 作用域匹配 `jwxs.tiangong.edu.cn`）。
- **登录入口地址**：`http://jwxs.tiangong.edu.cn/login`
- **认证凭据**：标准浏览器 Session Cookie（如 `JSESSIONID` 等）。`courseCurriculum` 系列只读查询接口**不需要任何自定义 Auth Header 或隐藏 CSRF Token**。
- **标准请求头（所有 AJAX 接口统一携带）**：
  ```http
  Accept: application/json, text/javascript, */*; q=0.01
  Content-Type: application/x-www-form-urlencoded; charset=UTF-8
  X-Requested-With: XMLHttpRequest
  Origin: http://jwxs.tiangong.edu.cn
  Referer: http://jwxs.tiangong.edu.cn/student/teachingResources/courseCurriculum/index
  ```
- **会话有效性判定规则**：
  - 请求 `GET /student/teachingResources/courseCurriculum/index`：
    - **已登录**：HTTP `200`，响应 HTML 中包含 `form[name="ktkbform"]` 与 `select[name="zxjxjhh"]`。
    - **未登录 / 会话过期**：发生 `302` 重定向至 `/login`，或返回 HTML 为登录页（标题含 `登录` 且不存在 `select[name="zxjxjhh"]`）。
  - URP 全局业务错误约定：若任意 JSON 响应满足 `String(json?.status) === "203"`，代表教务后端业务报错或权限拦截，错误信息位于 `json.msg`。

---

## 2. 接口一：课程课表主页 HTML（提取最新学期与搜索字典）

- **请求**：`GET http://jwxs.tiangong.edu.cn/student/teachingResources/courseCurriculum/index`
- **用途**：
  1. 校验当前会话是否有效；
  2. 动态提取**当前最新学期**（严禁硬编码学期号）；
  3. 动态提取教务原生的「开课院系」与「课程类别」下拉字典；
  4. （可选）从顶部栏提取当前登录学生姓名用于界面状态展示（不持久化隐私信息）。

### HTML 关键选择器实测结构 (`form[name="ktkbform"]`)
1. **学年学期 `<select name="zxjxjhh">`**：
   - 第 `0` 项为 `<option value="">全部</option>`。
   - **第 `1` 项（也是第一个 `value` 非空的 `<option>`，且默认带 `selected`）即为当前最新学期**！
   - 实测当前值：`value="2026-2027-1-1"`，文本 `"2026-2027学年秋"`（后续按时间倒序排列至 1998 学年）。
   - **提取规则**：优先取 `select[name="zxjxjhh"] option[selected]`（且 `value.trim() !== ""`），若无 `selected` 属性则取第一个 `value.trim() !== ""` 的 `<option>`。
2. **开课院系 `<select name="kkxsh">`**：
   - 第 `0` 项为 `<option value="">全部</option>`，后续共 36 个院系选项（如 `value="01"` 文本 `"纺织"`，`value="16"` 文本 `"计算机"` 等）。
3. **课程类别 `<select name="kclb" id="kclb">`**：
   - 第 `0` 项为 `<option value="">全部</option>`，后续共 21 个类别选项（如 `"10"` → `"1专业课"`，`"8"` → `"2公共必修课"`，`"9"` → `"3通识选修课"`，`"700"` → `"人文艺术与中华文化传承"`，`"701"` → `"社会科学与公共责任"`，`"702"` → `"科学探索与生命教育"`，`"703"` → `"工程技术与可持续发展"`，`"704"` → `"国际事务与全球视野"` 等）。

---

## 3. 接口二：全学期教学班列表查询（单次全量拉取元数据）

- **请求**：`POST http://jwxs.tiangong.edu.cn/student/teachingResources/courseCurriculum/search`
- **Content-Type**：`application/x-www-form-urlencoded; charset=UTF-8`
- **请求体参数**：
  ```text
  zxjxjhh=2026-2027-1-1&kkxsh=&kcm=&kch=&kxh=&kclb=&pageNum=1&pageSize=100000000
  ```
- **实测分页特性**：
  - 教务前端自身的每页条数下拉框包含 `100000000`（“全部”）选项，后端**无条数上限拦截**！实测 `2026-2027-1-1` 学期传入 `pageSize=100000000` 单次 HTTP 200 直接返回全部 **2,725** 条教学班记录（共 1,120 个唯一 `KCH`）。
  - **防御性兜底**：若未来某学期 `records.length < pageContext.totalCount`，爬虫自动按 `pageSize=500` 循环拉取 `pageNum = 1..ceil(totalCount/500)` 并按 `(KCH, KXH)` 去重合并。

### 列表响应

[列表样例](../tests/fixtures/search.json) 仅保留一条教学班记录。顶层的 `pageNum`、`pageSize` 和 `pageContext.totalCount` 描述分页信息，`records` 数组中的字段使用大写。每条记录含学期、课程号、课序号、课程名、院系、学分、考核方式及类别。上课时间和教室见第 4 节的明细接口。

### 关键数据清洗细节（必读！）
1. **`KXH` 必须作为字符串处理**：实测 2,725 条记录中，2,712 条为两位带前导零字符串（`"01"`, `"02"`, ..., `"08"`），另有 13 条为三位数字字符串（`"666"`, `"777"`）。若转成整数会导致后续请求 `/searchCurriculum/callback` 参数错误（`04` 变成 `4`）！
2. **`KCLBDM` / `KCLBMC` 仅在此接口返回**：排课明细接口**不返回**课程类别字段，入库时必须保留此接口的 `KCLBDM` 与 `KCLBMC`（注意：若存在个别课程的 `KCLBDM` 未出现在 HTML `<select name="kclb">` 中，同步时可将实际出现的 `(KCLBDM, KCLBMC)` 自动补充进本地字典）。
3. **`JSM` 教师字段去重**。同一位教师可能因多段排课重复出现。按中英文逗号切分，去除首尾空白并过滤空项。按姓名首次出现的顺序合并重复项，比较时忽略末尾的主讲标记 `*`。只要任一次出现带有标记，合并后就保留该标记。

---

## 4. 接口三：单个教学班排课时间地点明细

- **请求**：`GET http://jwxs.tiangong.edu.cn/student/teachingResources/courseCurriculum/searchCurriculum/callback?planCode=<ZXJXJHH>&courseCode=<KCH>&courseSequenceCode=<KXH>`
  - 示例：`.../searchCurriculum/callback?planCode=2026-2027-1-1&courseCode=11610123&courseSequenceCode=04`
- **实测重要结论**：
  - **不支持省略 `courseSequenceCode` 批量查询**：实测 `courseCode=11610123&courseSequenceCode=` 返回 HTTP 200 但响应体为 **`[null]`**。因此爬虫必须针对 `/search` 拿到的每一对 `(KCH, KXH)` 发起请求（约 2,725 次轻量 GET 请求，在 Keep-Alive + 12 并发下约 30~60 秒完成）。
  - **正常返回结构为二维数组 `[[ slotObj1, slotObj2, ... ]]`**：外层数组的第 `0` 项 `data[0]` 是该教学班的所有排课片段数组（含不同星期、分段周次换教室、单双周实验等）。

### 排课样例

| 样例 | 课程 | 排课特点 |
| --- | --- | --- |
| [A · 11610123-04](../tests/fixtures/11610123-04.json) | 高级语言程序设计 | 西区，周一第 3–4 节分周换教室，周三第 5–6 节单周上机，共四段排课。 |
| [B · 11610503-02](../tests/fixtures/11610503-02.json) | 数据库原理及应用 | 北区，周二第 3–4 节，周四第 7–8 节双周实验，共两段排课。 |
| [C · 00130292-01](../tests/fixtures/00130292-01.json) | 中华诗词之美（尔雅） | 东区，仅第 2 周周一第 9–10 节有固定排课，二维数组中只有一段。 |

#### 边界与异常响应防御
- 若某门特殊实训/网络课返回 `[null]`、`[]`、`[[]]`，或 `data[0]` 中无有效 `skxq`/`skjc`：
  - **严禁抛错中断爬虫**！将该教学班正常存入 `courses` 表，标记 `has_schedule = 0`、`slots = []`。

### 字段字典汇总
| 字段路径 | 类型 | 含义与解析说明 |
| :--- | :--- | :--- |
| `id.skzc` | `string` | **24 位教学周二进制掩码**：索引 `i` (`0..23`) 为 `'1'` 表示第 `i + 1` 周有课。解析时若不足 24 位右侧补 `'0'`，若超过 24 位保留实际长度但至少支持 24 周。 |
| `zcsm` | `string` | 周次文本说明（如 `"4-14周"`、`"5-14周单周"`、`"第2周"`）；若为空则根据 `skzc` 自动生成。 |
| `id.skxq` / `skxq` | `number \| string` | 星期几，统一转为整数 `1..7`（`1` = 星期一，…，`7` = 星期日）。 |
| `id.skjc` | `number` | 起始节次（`1..10`）。 |
| `cxjc` | `number` | 连续上课节数（如 `2` 表示占据 `skjc` 到 `skjc + 1` 共 2 节；若缺失默认按 `1` 处理）。 |
| `xqh` / `xqm` | `string` | 校区代码与名称：`"01"`=`"西区"`，`"02"`=`"东区"`，`"03"`=`"北区"`（可能为空或 `null`）。 |
| `jxlm` / `jasm` | `string` | 教学楼名称 / 教室名称（可能为 `null`，渲染时做好空值拼接）。 |
| `xss` | `number \| null` | 当前已选学生人数。 |
| `bkskyl` | `number \| null` | 教务返回的本科生课余量。本地规划忽略此字段，不写入课程缓存。 |
| `bjh` | `string \| null` | 对应自然班名称列表（通识任选课常为 `null`）。 |

---

## 5. 接口四：节次与作息时间表接口

- **请求**：`POST http://jwxs.tiangong.edu.cn/ajax/student/getSectionAndTime`
- **请求体**：`planNumber=<ZXJXJHH>&ff=f&xqh=01`
- **返回结构**：`{ status: 200, msg: "OK", data: { firstday: 1, section: "<JSON字符串>", sectionTime: "<JSON字符串>" } }`
- **天工大实测标准 10 节作息时间表（作为默认种子数据及接口解析兜底）**：
  - **上午（Morning）**：
    - 第 1 节：`08:20 - 09:05`
    - 第 2 节：`09:15 - 10:00`
    - 第 3 节：`10:20 - 11:05`
    - 第 4 节：`11:15 - 12:00`
  - **下午（Afternoon）**：
    - 第 5 节：`14:00 - 14:45`
    - 第 6 节：`14:55 - 15:40`
    - 第 7 节：`16:00 - 16:45`
    - 第 8 节：`16:55 - 17:40`
  - **晚上（Evening）**：
    - 第 9 节：`18:30 - 19:15`
    - 第 10 节：`19:25 - 20:10`
