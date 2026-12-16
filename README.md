# TGU-Courses-Selection

[下载 Windows x64 免安装版](https://github.com/Hailuo4ever/TGU-Courses-Selection/releases/latest)

![课程检索与全学期课表](docs/screenshots/planner.png)

## 主要功能

- **离线查课**　按课程名、课程号、院系、教师、校区和上课时间筛选，可排除与课表冲突的班次。
- **拖拽排课**　拖动课程即可预览上课时段，支持全学期总览和单周课表。
- **冲突检查**　标出撞课的周次和节次，提示重复选课和跨校区连堂。
- **方案对比**　复制课表、替换班次，比较不同方案的学分、课时和上课安排。
- **清单与导出**　复制课程号和课序号，导出 PNG 课表，用 JSON 备份和恢复方案。

<details>
<summary>查看冲突诊断和选课清单截图</summary>

![冲突诊断面板与课表中高亮的冲突课程](docs/screenshots/conflicts.png)

![选课清单中的课程号、课序号和排课时间](docs/screenshots/checklist.png)

</details>

## 本地运行依赖

Node.js `>=22.14.0`（实测 `24.15.0`） · pnpm `10.33.2` · Electron `45.7.0`
