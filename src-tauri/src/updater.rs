//! 只允许主窗口安装本仓库发布、签名版本与提示一致的更新。Windows 另行确认退出安装。
use std::{
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use tauri::{async_runtime::Mutex, ipc::Channel, Manager, State, WebviewWindow};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

#[derive(Default)]
pub struct UpdateState {
    stage: Mutex<Stage>,
    popover_dirty: AtomicBool,
}

// 后台写入之间可以并行，只有即将交给 Windows 安装器时要求独占。
pub(crate) static WRITES: tauri::async_runtime::RwLock<()> =
    tauri::async_runtime::RwLock::const_new(());

pub(crate) fn handing_off() -> bool {
    WRITES.try_read().is_err()
}

#[tauri::command]
pub fn set_popover_draft(window: WebviewWindow, state: State<'_, UpdateState>, dirty: bool) {
    if window.label() == "popover" {
        state.popover_dirty.store(dirty, Ordering::Release);
    }
}

struct FrozenWindows(Vec<WebviewWindow>);

impl FrozenWindows {
    fn freeze(window: &WebviewWindow) -> Result<Self, &'static str> {
        let mut frozen = Self(Vec::new());
        let error = "请先完成其他窗口中的操作，再退出安装";
        for view in window.webview_windows().into_values() {
            if !view.is_enabled().map_err(|_| error)? {
                return Err(error);
            }
            view.set_enabled(false).map_err(|_| error)?;
            frozen.0.push(view);
        }
        Ok(frozen)
    }
}

impl Drop for FrozenWindows {
    fn drop(&mut self) {
        for view in &self.0 {
            let _ = view.set_enabled(true);
        }
    }
}

#[derive(Default)]
enum Stage {
    #[default]
    Idle,
    Downloaded(Box<Update>, Vec<u8>),
    Installed,
}

fn installed_app(exe: &Path) -> bool {
    // 未打包的可执行文件会让更新器把其父目录当成安装目标。
    exe.ends_with("Contents/MacOS/sandglass")
        && exe.ancestors().nth(3).and_then(Path::extension) == Some("app".as_ref())
        && !exe.starts_with("/Volumes")
        && !exe.iter().any(|part| part == "AppTranslocation")
}

fn release_matches(expected: &str, version: &str, url: &str) -> bool {
    version == expected
        && !version.contains(['-', '+'])
        && url.starts_with(&format!(
            "https://github.com/Zhong0118/sandglass/releases/download/v{version}/"
        ))
        && url.ends_with(".app.tar.gz")
}

fn windows_bundle() -> bool {
    cfg!(all(
        target_os = "windows",
        target_arch = "x86_64",
        not(debug_assertions)
    )) && matches!(
        tauri::utils::platform::bundle_type(),
        Some(tauri::utils::config::BundleType::Nsis)
    )
}

fn windows_release_matches(
    expected: &str,
    version: &str,
    url: &str,
    signature: &str,
    manifest: &serde_json::Value,
) -> bool {
    version == expected
        && !version.contains(['-', '+'])
        && url == format!("https://github.com/Zhong0118/sandglass/releases/download/v{version}/Sandglass_{version}_x64-setup.exe")
        && !signature.trim().is_empty()
        && ["windows-x86_64-nsis", "windows-x86_64"].iter().any(|key| {
            let entry = &manifest["platforms"][*key];
            entry["url"] == url && entry["signature"] == signature
        })
}

fn matches_windows_update(version: &str, update: &Update) -> bool {
    windows_release_matches(
        version,
        &update.version,
        update.download_url.as_str(),
        &update.signature,
        &update.raw_json,
    )
}

#[tauri::command]
pub async fn windows_update_matches(
    window: WebviewWindow,
    version: String,
) -> Result<bool, &'static str> {
    if window.label() != "main" || !windows_bundle() {
        return Ok(false);
    }
    // 检查渠道时也要区分「同版本」和「缺少 Windows 包」。下载仍用默认的严格升版比较。
    let updater = window
        .updater_builder()
        .version_comparator(|_, _| true)
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| "无法启动更新器")?;
    match updater.check().await {
        Ok(Some(update)) => Ok(matches_windows_update(&version, &update)),
        Ok(None)
        | Err(Error::TargetsNotFound(_) | Error::TargetNotFound(_) | Error::ReleaseNotFound) => {
            Ok(false)
        }
        Err(_) => Err("无法读取更新清单，请稍后重试"),
    }
}

#[tauri::command]
pub async fn install_update(
    window: WebviewWindow,
    state: State<'_, UpdateState>,
    version: String,
    progress: Channel<u8>,
) -> Result<(), &'static str> {
    if window.label() != "main" {
        return Err("请从主窗口更新");
    }
    let windows = windows_bundle();
    if !windows
        && !(cfg!(all(target_os = "macos", target_arch = "aarch64"))
            && std::env::current_exe().is_ok_and(|path| installed_app(&path)))
    {
        return Err("请先安装流沙，再打开更新");
    }
    let mut stage = state.stage.try_lock().map_err(|_| "正在更新")?;
    if matches!(*stage, Stage::Installed) {
        return Ok(());
    }
    let mut builder = window.updater_builder();
    if windows {
        // 默认钩子在 ShellExecuteW 之前就清空托盘和窗口资源。失败仍需保留完整会话。
        builder = builder.on_before_exit(|| {});
    }
    let mut update = builder
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| "无法启动更新器")?
        .check()
        .await
        .map_err(|_| "无法读取更新清单，请稍后重试")?
        .ok_or("版本已变化，请重新检查")?;
    let matches = if windows {
        matches_windows_update(&version, &update)
    } else {
        release_matches(&version, &update.version, update.download_url.as_str())
    };
    if !matches {
        return Err("更新包与提示的版本不一致，请重新检查");
    }

    update.timeout = Some(Duration::from_secs(300));
    let (mut downloaded, mut last) = (0_u64, 0);
    let bytes = update
        .download(
            |chunk, total| {
                downloaded += chunk as u64;
                if let Some(size) = total.filter(|size| *size > 0) {
                    let percent = (downloaded * 100 / size).min(99) as u8;
                    if percent > last {
                        last = percent;
                        let _ = progress.send(percent);
                    }
                }
            },
            || {},
        )
        .await
        .map_err(|err| match err {
            Error::Minisign(_)
            | Error::Base64(_)
            | Error::SignatureUtf8(_)
            | Error::MissingSignedVersion
            | Error::SignedVersionMismatch { .. } => "更新包签名校验失败，已停止安装",
            _ => "下载未完成，请检查网络后重试",
        })?;
    // download 返回时签名和版本均已校验。解压和替换放到工作线程。
    let _ = progress.send(100);
    if windows {
        if !bytes.starts_with(b"MZ") {
            return Err("更新包不是 Windows 可执行文件，已停止安装");
        }
        *stage = Stage::Downloaded(Box::new(update), bytes);
        return Ok(());
    }
    tauri::async_runtime::spawn_blocking(move || update.install(bytes))
        .await
        .map_err(|_| "安装中断，请重试")?
        .map_err(|_| "无法安装，请检查磁盘空间和应用程序目录的写入权限")?;
    *stage = Stage::Installed;
    Ok(())
}

#[tauri::command]
pub async fn finish_windows_update(
    window: WebviewWindow,
    version: String,
) -> Result<(), &'static str> {
    if window.label() != "main" || !windows_bundle() {
        return Err("请从已安装的 Windows 工作台更新");
    }
    tauri::async_runtime::spawn_blocking(move || {
        let state = window.state::<UpdateState>();
        let stage = state.stage.try_lock().map_err(|_| "正在更新")?;
        let Stage::Downloaded(update, bytes) = &*stage else {
            return Err("请先下载更新");
        };
        if update.version != version {
            return Err("版本已变化，请重新检查");
        }
        // 只执行本进程已验签的内容。保持空闲状态直到安装器启动或返回错误。
        let _writes = WRITES
            .try_write()
            .map_err(|_| "还有修改正在写入，请稍后再试")?;
        let _windows = FrozenWindows::freeze(&window)?;
        if state.popover_dirty.load(Ordering::Acquire) {
            return Err("请先保存或清空托盘快捷面板里的草稿");
        }
        let timer = window.state::<crate::timer::TimerStore>();
        let agent = window.state::<crate::agent::AgentState>();
        let _timer = timer.idle_for_update()?;
        let _agent = agent.idle_for_update()?;
        #[cfg(windows)]
        let _connection = crate::agent::prepare_update(window.app_handle())?;
        update
            .install(bytes)
            .map_err(|_| "无法启动安装器，请稍后重试")
    })
    .await
    .map_err(|_| "安装中断，请重试")?
}

#[tauri::command]
pub fn restart_after_update(
    window: WebviewWindow,
    state: State<'_, UpdateState>,
) -> Result<(), &'static str> {
    if window.label() != "main"
        || !state
            .stage
            .try_lock()
            .is_ok_and(|stage| matches!(*stage, Stage::Installed))
    {
        return Err("更新尚未安装完成");
    }
    if crate::timer::timer_get(window.state()).is_active(0) {
        return Err("请先结束本轮专注，再重启流沙");
    }
    window.app_handle().request_restart();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_update_an_installed_bundle() {
        assert!(installed_app(Path::new(
            "/Applications/Sandglass.app/Contents/MacOS/sandglass"
        )));
        for path in [
            "/tmp/target/release/sandglass",
            "/tmp/Contents/MacOS/sandglass",
            "/Volumes/Sandglass/Sandglass.app/Contents/MacOS/sandglass",
            "/private/var/AppTranslocation/abc/d/Sandglass.app/Contents/MacOS/sandglass",
        ] {
            assert!(!installed_app(Path::new(path)));
        }
    }

    #[test]
    fn pinned_to_the_announced_stable_release() {
        let url = "https://github.com/Zhong0118/sandglass/releases/download/v3.1.0/Sandglass_aarch64.app.tar.gz";
        assert!(release_matches("3.1.0", "3.1.0", url));
        assert!(!release_matches("3.1.1", "3.1.0", url));
        assert!(!release_matches(
            "3.1.0",
            "3.1.0",
            &url.replace("Zhong0118", "other")
        ));
        assert!(!release_matches(
            "3.1.0",
            "3.1.0",
            &url.replace("3.1.0", "3.0.0")
        ));
        assert!(!release_matches(
            "3.1.0-rc",
            "3.1.0-rc",
            &url.replace("3.1.0", "3.1.0-rc")
        ));
    }

    #[test]
    fn updates_exclude_in_flight_writes() {
        let gate = &WRITES;
        let first = gate.try_read().unwrap();
        let second = gate.try_read().unwrap();
        assert!(gate.try_write().is_err());
        drop((first, second));
        let _install = gate.try_write().unwrap();
        assert!(handing_off());
    }

    #[test]
    fn windows_requires_matching_nsis_asset_and_static_platform_signature() {
        let url = "https://github.com/Zhong0118/sandglass/releases/download/v3.7.0/Sandglass_3.7.0_x64-setup.exe";
        let valid = |key: &str, v: &str, u: &str, sig: &str| {
            let manifest =
                serde_json::json!({"platforms": { (key): { "url": u, "signature": sig } }});
            windows_release_matches("3.7.0", v, u, sig, &manifest)
        };
        let key = "windows-x86_64-nsis";
        assert!(valid(key, "3.7.0", url, "sig"));
        assert!(valid("windows-x86_64", "3.7.0", url, "sig"));
        for wrong in ["darwin-aarch64", "windows-x86_64-msi", "windows-aarch64"] {
            assert!(!valid(wrong, "3.7.0", url, "sig"));
        }
        assert!(!valid(key, "3.7.1", url, "sig"));
        assert!(!valid(key, "3.7.0", url, " "));
        for wrong in [
            url.replace("Zhong0118", "other"),
            url.replace("x64-setup.exe", "aarch64.app.tar.gz"),
            url.replace("3.7.0", "3.6.0"),
        ] {
            assert!(!valid(key, "3.7.0", &wrong, "sig"));
        }
        assert!(!windows_release_matches(
            "3.7.0",
            "3.7.0",
            url,
            "sig",
            &serde_json::json!({"url": url, "signature": "sig"})
        ));
    }
}
