# Windows 免安装版更新

应用只在用户点击“检查更新”时请求 GitHub Releases，不携带教务凭据。客户端从最新正式版的 `releases/latest/download/` 获取 `update.json` 和 `update.json.sig`，使用随包公钥验证 Ed25519 签名。组件从清单指定的版本标签 `releases/download/vX.Y.Z/` 获取，避免下载期间最新版本变化导致混用。

## 发布新版本

1. 修改 `package.json` 的 `version` 和 `RELEASE_NOTES.md`，使用严格递增的三段数字版本号。GitHub 标签使用 `vX.Y.Z`。本次 v0.3.0 是为既有免安装版补装更新器的特例。
2. 在 Windows x64 上执行 `pnpm install --frozen-lockfile`、`pnpm typecheck`、`pnpm test`、`pnpm package:win` 和 `pnpm smoke`。确认打包输出位于 `release/`，清单版本与 GitHub 标签一致。
3. 创建草稿 Release，一起上传本次构建的完整 ZIP、对应的 `.sha256`、`main.gz`、`preload.gz`、`renderer.gz`、`update.json` 和 `update.json.sig`。保留附件原名，勿重新格式化清单。v0.3.0 另上传 `*-updater-patch.zip` 和对应的 `.sha256`。不要把目录中其他旧版本、备份或测试文件一并上传。
4. 核对附件 SHA-256 后发布为最新正式版。用上一版检查下载列表、重启和本地课表。保留旧签名版本及可回退的数据库结构。若更换 Electron 或不兼容的启动器协议，需提供完整免安装包，并同步调整清单和启动器的协议号。

## 发布密钥

当前项目已建立信任，公钥是仓库根目录的 `update-public.pem`。私钥默认位于 `%USERPROFILE%\.tgu-courses-selection\update-private.pem`，可用环境变量 `TGU_UPDATE_KEY` 指定受保护的私钥文件路径。请离线备份，勿提交或上传私钥。没有默认私钥的源码构建只生成 `release/unsigned/` 下的独立完整包。手动配置无效密钥或公私钥不匹配时构建会失败。

`pnpm update:keygen` 仅用于独立项目首次建立信任，拒绝覆盖现有密钥。若丢失私钥，已分发的客户端无法信任新密钥，需要通过新的完整包或手工补丁分发公钥。更新清单签名与 Windows 可执行文件的代码签名相互独立。

## 组件与回滚

- 每个 `.gz` 是按相对路径排序的文件内容拼接后压缩的结果。清单列出归档和每个文件的长度及 SHA-256，不包括构建时间。接收端限制下载和解压大小，校验路径、入口和文件内容。
- 当前目录中与新清单完全一致的组件直接复用。其余组件下载到 `resources/app/versions/` 下的临时目录。全部验证通过后才生成版本目录和 `pending.json`。撤销或断网不影响当前运行版本。
- 稳定启动器 `launch.mjs` 将待更新标记改为 `trial.json`，复核签名和文件，试启动新目录。主窗口读出本地工作区后才将标记切换为 `active.json`。加载出错或等待超过 45 秒时重启回到上一版。强制中断时下次手动启动回到上一版。基础版始终保留，旧组件版在新版本确认后才清理。
- 版本选择只切换代码，不回滚数据库。数据迁移须向后兼容。SQLite、教务会话和偏好仍在原 Windows 用户数据目录。每次升级前请保存编辑中的方案。

## v0.3.0 过渡验收

将原始 v0.3.0 免安装包保存为 `release/legacy/TGU-Courses-Selection-v0.3.0-win-x64.zip`，保留原校验值 `8ae9a795874980d02056f04fdb7d413bc7dc1bc8830fdd908119aaafa7cf6d34`。生成过渡补丁后执行 `pnpm smoke:update`。脚本仅在临时副本中使用独立密钥和模拟下载，验证界面单独更新、主进程启动失败回退及课表保留。不会访问线上教务或使用正式签名私钥。
