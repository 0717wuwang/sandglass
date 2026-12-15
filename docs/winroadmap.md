# Windows x64 测试路线图

本轮以 Windows 11 x64 为目标。沿用 [桌面平台适配约定](../DESIGN.md#桌面平台适配)，共享工作台、四套主题、计时逻辑、SQLite 快照、交付记录和 MCP 工具。只在平台接口和构建配置里处理系统差异。

## 如何拿到测试包

在 [Windows preview 构建记录](https://github.com/Zhong0118/sandglass/actions/workflows/windows-preview.yml?query=branch%3Awindows%2Fpreview) 选择 `windows/preview` 最新通过的提交，登录 GitHub，在 Artifacts 下载 `Sandglass-Windows-x64`，解压后运行 NSIS 安装器。下载前核对提交及全部步骤。产物在测试前上传，失败运行也可能有安装器。

测试包沿用项目版本号，按当前账户安装，未签名，Windows 可能提示未知发布者。未接入自动更新。验证使用全新测试账户和合成数据，不要覆盖已有工作台。数据库在 `%APPDATA%\com.sandglass.workbench\sandglass.db`。切换电脑时分别迁移 JSON 和 `Sandglass-Copies`，原件路径需要在目标机器重新指定。

## 验收方式

- Windows 构建环境使用 Node 22、Rust stable MSVC、C++ Build Tools、Windows SDK 和 WebView2。在仓库根目录依次运行 `npm ci`、`npm run dist:win`、`cargo test --release --locked --target x86_64-pc-windows-msvc --manifest-path src-tauri/Cargo.toml`、`npm test`。安装器位于 `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/`。
- [测试工作流](../.github/workflows/windows-preview.yml) 仅由测试分支推送触发。安装检查脚本只在干净的 Windows CI 账户运行，拒绝已有数据目录。它安装到含中文和空格的路径，等待主窗口标题、数据库与授权标记，检查重复启动、默认拒绝和令牌文件权限。脚本只改临时账户的授权标记，通过安装包内置桥创建合成项目和任务，强制结束进程，重启后查询，再检查离线只读与撤销授权。日志不输出令牌或快照。
- macOS 回归使用 `npm run check`、`cargo test --locked --manifest-path src-tauri/Cargo.toml`。用独立临时构建目录执行 `CARGO_TARGET_DIR="$(mktemp -d)" npm run build:desktop -- --no-sign`，避免覆盖之前的构建包。不启动个人工作台。
- 只针对对应提交的绿色运行认定自动化验收通过。托管运行器上的安装和进程检查不能代替 Windows 11 交互验收。

## 首轮适配与下一步

| 范围 | 首轮实现及自动化覆盖 | 待 Windows 11 真机核对 |
| --- | --- | --- |
| 托盘和专注条 | 复用 Rust 计时，Windows 用悬停提示。按工作区摆放快捷面板，测试 100%、125%、150%、200% 缩放与负坐标。专注条在本次运行中记住拖动位置，展开时先显示工作台 | 上下及侧边任务栏、隐藏图标区、混合 DPI 跨屏、拔掉显示器、置顶和右键操作、休眠恢复 |
| 材料和交付 | 保留绑定原文，支持盘符、共享路径、主目录和中文。检查目录下钻、越界、目录联接、大小写不同的文件与副本摘要。用默认程序打开、在资源管理器定位 | 网络盘断开、云占位符、超长路径、占用文件、真实跨机导入及副本恢复 |
| 文件预览 | 图片与文本共用读取逻辑。PDF 使用 Windows.Data.Pdf，复用单页 PNG 和页数协议。视频用临时标识、WebView2 协议 URL 和按偏移量读取，测试并发 Range | 复杂及加密 PDF、视频编码支持、拖动进度条、默认应用和资源管理器选择行为 |
| 本地助手 | 仅本机回环监听，默认关闭。Windows 识别 node.exe，按客户端输出 PowerShell、JSON 或 TOML。离线读取使用 Node 内置只读 SQLite，建议使用 22.13 以上的 LTS 版本。在线写入由工作台确认保存 | 在设置里实际切换授权，接入真实客户端，核对商店安装路径、命令行包装器和受限账户 |
| 窗口和输入 | Windows 原生标题栏，Ctrl+K、Ctrl+N、Ctrl+Enter 和 Ctrl+B。停用 Dock 角标及 macOS 更新入口 | 中文输入法、系统通知、开机启动、不同分辨率、标准用户卸载 |

## 发布前

1. 使用真实 Windows 11 x64 标准账户完成上述操作，记录系统版本、WebView2 版本、缩放、复现步骤和结果。
2. 用合成数据验证异常退出、备份轮换、恢复失败、跨版本升级和回退。安装更新前先处理编辑、运行中的专注、交付写入和 MCP 退出。
3. 另行验证 Windows 代码签名、更新签名、平台匹配和双平台发布清单。本轮不发布正式版，不提供 MSI、ARM64 或商店渠道。
