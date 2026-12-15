# macOS 安装、菜单栏与本地数据

**流沙 · Sandglass** 面向 Apple Silicon Mac，基于 Tauri 2 与本地 SQLite，无需联网与账号。

## 安装

1. 在 [Releases](https://github.com/Zhong0118/sandglass/releases/latest) 下载 `Sandglass_<版本>_aarch64.dmg`，把流沙拖进「应用程序」。
2. 安装包没有经过 Apple 公证。第一次打开时在「应用程序」里右键流沙 › 打开，或执行：

   ```bash
   xattr -dr com.apple.quarantine /Applications/Sandglass.app
   ```

3. 想收到交付到期与复盘提醒：在「设置 › 提醒」点「发一条测试通知」，并在「系统设置 › 通知」里允许流沙。

## 更新

在「设置 › 关于与更新」点「检查并更新」，流沙会下载正式版、验证签名并安装。点「重启生效」应用更新，也可以稍后重启。启动时的自动检查只提示，有新版本时点右下角「立即更新」才会下载。

3.0.0 和更早的版本需要手动升级一次。从 GitHub Releases 下载新的 `.dmg`，退出流沙，把新版本拖入「应用程序」覆盖安装。本地数据保存在应用包外。遇到网络错误可以重试，若签名验证失败，请停止安装，等发布者确认更新包。

怎么用流沙，见 [使用指南](./guide.md)（应用里侧栏底部也能打开）。

## 菜单栏

- **左键**点菜单栏图标：弹出快捷面板（开始 / 暂停专注、勾选今天的任务、速记一条任务或计划外产出），点外面自动收起。
- **右键**：原生菜单（打开主窗口、进入全屏专注、查看今日沉淀、退出）。
- 菜单栏显示什么在「设置 › macOS 状态栏」里挑；图标随主题变化。
- 关闭主窗口默认只是收进菜单栏，计时与提醒照常进行；可在「设置 › 桌面与数据」里关掉。

## 本地数据与备份

数据库：

```text
~/Library/Application Support/com.sandglass.workbench/sandglass.db
```

自动备份在同目录的 `backups/` 下：

- `daily-YYYY-MM-DD.json`：每天第一次打开时存一份，保留最近 7 份；
- `before-*.json`：恢复备份、清空数据、换成演示数据之前各存一份，保留最近 5 份。

在「设置 › 桌面与数据 › 自动备份」里可以一键恢复；也可以随时「导出备份」得到同格式的完整 JSON，在另一台 Mac 上用「从备份恢复」导入。

## 卸载

把「应用程序」里的 Sandglass 移到废纸篓；如果连数据一起删除，再删掉上面的 `com.sandglass.workbench` 文件夹。

## 本地构建

```bash
npm install
npm run dev:desktop   # 桌面端联调（菜单栏、通知、自动备份）
npm run check         # ESLint + Vitest + TypeScript + 构建
npm run dist:mac      # 打包 .app 与 .dmg
```

产物位于 `src-tauri/target/release/bundle/macos/` 与 `src-tauri/target/release/bundle/dmg/`。

### 发布签名更新

普通本地构建无需私钥。发布时让 Git 标签 `vX.Y.Z`、应用配置和包版本保持一致。Release 工作流通过 `tauri.updater.conf.json` 启用更新包签名，使用 GitHub Actions 的 `TAURI_SIGNING_PRIVATE_KEY`。更新签名与 Apple 公证相互独立。

公开草稿前确认 `.dmg`、`.app.tar.gz`、签名和 `latest.json` 已上传，同时核对 Windows 的 x64 安装器及签名。清单中的版本、`darwin-aarch64` 与 `windows-x86_64` 下载地址和签名应与本次发布一致。保留原签名密钥的离线备份，私钥不得进入仓库。
