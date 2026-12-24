# Windows 安装与组件更新

Windows x64 安装器默认使用 `%LOCALAPPDATA%\Programs\TGU-Courses-Selection`，也可选择其他盘符下的空文件夹。安装和组件更新都需要当前用户对该目录有写入权限。安装器会创建开始菜单快捷方式和卸载项。

重装时默认选中上次的安装目录。覆盖安装前请保存课表并退出应用。重装会刷新程序与组件更新缓存，卸载保留用户数据。更换目录时，建议先卸载旧版，直接选择新目录会保留原目录中的文件。v0.4.x 免安装版可继续使用原目录完成组件更新，需要开始菜单快捷方式时可另行运行安装器。

应用只在用户点击“检查更新”时请求 GitHub Releases，不携带教务凭据。客户端先从 `releases/latest/download/` 获取 `update.json` 和 `update.json.sig`。如果请求失败或 5 秒内未取齐，客户端会通过 [GitHub 官方 API](https://docs.github.com/en/rest/releases/releases#get-the-latest-release) 查询最新正式版，按[附件 ID](https://docs.github.com/en/rest/releases/assets#get-a-release-asset) 重新下载这两个文件。检查更新总时限为 20 秒。两条通道都使用随包公钥验证 Ed25519 签名。API 返回的版本标签还必须与签名清单一致。

下载组件时优先使用检查成功的通道。传输失败会切换通道，只获取已验证版本的附件，避免下载期间切换到新发布的版本。取消下载或校验失败会停止更新。两条通道共用原有的 GitHub Release，发布者无需额外上传文件。

旧版客户端若无法连接 GitHub 下载地址，需要先用包含备用通道的新版安装包覆盖安装一次。两条通道均需要访问 GitHub 的下载服务，网络受限时仍可能失败。

## 发布新版本

1. 准备 Windows x64、Node.js、pnpm 和 [NSIS 3](https://nsis.sourceforge.io/Download)（实测 3.13）。将 `makensis.exe` 加到 PATH，或用环境变量 `MAKENSIS` 指定完整路径。发布草稿还需登录 GitHub CLI。
2. 修改 `package.json` 的 `version` 和 `RELEASE_NOTES.md`，使用严格递增的三段数字版本号。执行 `pnpm install --frozen-lockfile`、`pnpm typecheck`、`pnpm test`、`pnpm package:win`、`pnpm smoke`。签名产物位于 `release/vX.Y.Z/`。
3. 提交并推送本次代码和对应的 `vX.Y.Z` 标签，执行 `pnpm release:draft`。它先运行 `pnpm smoke:update`，在临时目录安装 EXE，核对公钥、签名、清单和各组件，再用测试密钥和模拟下载验证字体、重启、启动失败回退及课表保留。测试安装不创建快捷方式或卸载注册表项。
4. 脚本用版本号 `vX.Y.Z` 作为草稿标题，只上传一个 `-setup.exe` 安装器和 `main.gz`、`preload.gz`、`renderer.gz`、`update.json`、`update.json.sig`，再核对远端附件名及 SHA-256。GitHub 另有[自动生成的源码下载链接](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases)。
5. 草稿校验通过后，使用 `gh release edit vX.Y.Z --draft=false --latest` 发布，再用上一版检查下载列表、重启和本地课表。保留旧签名版本及可回退的数据库结构。若更换 Electron 或启动器协议不再兼容，需提供新版安装器并同步修改对应的版本信息。

## 发布密钥

当前项目已建立信任，公钥是仓库根目录的 `update-public.pem`。两台开发机可以共用同一把原始发布私钥，无需为每台设备重新生成。通过安全渠道复制到各自的 `%USERPROFILE%\.tgu-courses-selection\update-private.pem`，或在对应设备设置 `TGU_UPDATE_KEY` 指向受保护的私钥文件。请离线备份，勿提交或上传私钥。仅开发时无需持有私钥，缺少默认私钥时只生成 `release/unsigned/vX.Y.Z/` 下的本地安装器，无法用于正式发布。手动配置无效密钥或公私钥不匹配时构建会失败。

`pnpm update:keygen` 仅用于独立项目首次建立信任，拒绝覆盖现有密钥。若丢失私钥，已分发的客户端无法信任新密钥，需要通过新的安装器分发公钥。更新清单签名与 Windows 可执行文件的代码签名相互独立。

## 组件与回滚

- 从 v0.4.2 起，打包时将 Electron 运行时的 1980 年占位时间改为打包时间。旧版增量升级会复用原有 EXE、DLL 和语言包，试启动时按原包的 `resources/app/package.json` 修改时间修正这些文件的占位时间。正常日期保持不变。文件时间不参与组件校验，修正失败不会阻止启动。
- 每个 `.gz` 是按相对路径排序的文件内容拼接后压缩的结果。清单列出归档和每个文件的长度及 SHA-256，不包括构建时间。接收端限制下载和解压大小，校验路径、入口和文件内容。
- 当前目录中与新清单完全一致的组件直接复用。其余组件下载到 `resources/app/versions/` 下的临时目录。全部验证通过后才生成版本目录和 `pending.json`。撤销或断网不影响当前运行版本。
- 稳定启动器 `launch.mjs` 将待更新标记改为 `trial.json`，复核签名和文件，试启动新目录。主窗口读出本地工作区后才将标记切换为 `active.json`。加载出错或等待超过 45 秒时重启回到上一版。强制中断时下次手动启动回到上一版。基础版始终保留，旧组件版在新版本确认后才清理。
- 版本选择只切换代码，不回滚数据库。数据迁移须向后兼容。SQLite、教务会话和偏好仍在原 Windows 用户数据目录。每次升级前请保存编辑中的方案。
