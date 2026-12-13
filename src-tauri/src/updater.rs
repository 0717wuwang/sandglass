//! 只允许主窗口安装本仓库发布、签名版本与提示一致的更新。检查和安装都不主动重启。
use std::{path::Path, time::Duration};
use tauri::{async_runtime::Mutex, ipc::Channel, Manager, State, WebviewWindow};
use tauri_plugin_updater::{Error, UpdaterExt};

#[derive(Default)]
pub struct UpdateState {
    installed: Mutex<bool>,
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

#[tauri::command]
pub async fn install_update(
    window: WebviewWindow,
    state: State<'_, UpdateState>,
    version: String,
    progress: Channel<u8>,
) -> Result<(), &'static str> {
    if window.label() != "main"
        || !cfg!(all(target_os = "macos", target_arch = "aarch64"))
        || !std::env::current_exe().is_ok_and(|path| installed_app(&path))
    {
        return Err("请先把流沙拖入「应用程序」，再打开更新");
    }
    let mut installed = state.installed.try_lock().map_err(|_| "正在更新")?;
    if *installed {
        return Ok(());
    }
    let mut update = window
        .updater_builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| "无法启动更新器")?
        .check()
        .await
        .map_err(|_| "无法读取更新清单，请稍后重试")?
        .ok_or("版本已变化，请重新检查")?;
    if !release_matches(&version, &update.version, update.download_url.as_str()) {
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
    tauri::async_runtime::spawn_blocking(move || update.install(bytes))
        .await
        .map_err(|_| "安装中断，请重试")?
        .map_err(|_| "无法安装，请检查磁盘空间和应用程序目录的写入权限")?;
    *installed = true;
    Ok(())
}

#[tauri::command]
pub fn restart_after_update(
    window: WebviewWindow,
    state: State<'_, UpdateState>,
) -> Result<(), &'static str> {
    if window.label() != "main" || !state.installed.try_lock().is_ok_and(|ready| *ready) {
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
}
