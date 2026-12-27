use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    App, AppHandle, Emitter, Manager, Rect, RunEvent, State, WindowEvent, Wry,
};
use tauri_plugin_shell::ShellExt;

pub struct DesktopState {
    close_to_tray: AtomicBool,
    is_quitting: AtomicBool,
}

impl Default for DesktopState {
    fn default() -> Self {
        Self {
            close_to_tray: AtomicBool::new(true),
            is_quitting: AtomicBool::new(false),
        }
    }
}

pub fn show_main_window(app: &AppHandle) {
    if let Some(popover) = app.get_webview_window("popover") {
        let _ = popover.hide();
    }
    // 收成小条时，工作台从小条处展开（点小条、托盘「打开工作台」、点 Dock 图标都走这里）
    if crate::orb::expand_from_orb(app) {
        return;
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    let _ = app.emit_to("main", crate::orb::MAIN_SHOWN_EVENT, ());
}

fn open_capture(app: &AppHandle) {
    if crate::updater::handing_off() {
        return;
    }
    if let Some(rect) = app
        .tray_by_id("main-tray")
        .and_then(|tray| tray.rect().ok().flatten())
    {
        show_popover(app, rect);
    } else if let Some(panel) = app.get_webview_window("popover") {
        // Windows 图标收在托盘溢出区时可能取不到位置。
        let _ = panel.center();
        let _ = panel.show();
        let _ = panel.set_focus();
        let _ = app.emit("sandglass:popover-opened", ());
    } else {
        return show_main_window(app);
    }
    let _ = app.emit_to("popover", "sandglass:popover-capture", ());
}

const CAPTURE_SHORTCUT: &str = "CmdOrCtrl+Shift+Space";

#[tauri::command]
pub fn set_capture_shortcut(window: tauri::WebviewWindow, enabled: bool) -> Result<(), String> {
    use tauri_plugin_global_shortcut::{GlobalShortcut, ShortcutState};
    if window.label() != "main" {
        return Err("请在主窗口设置快捷键".into());
    }
    let shortcuts = window
        .try_state::<GlobalShortcut<Wry>>()
        .ok_or("快捷键不可用")?;
    if shortcuts.is_registered(CAPTURE_SHORTCUT) == enabled {
        return Ok(());
    }
    if enabled {
        shortcuts.on_shortcut(CAPTURE_SHORTCUT, |app, _, event| {
            if event.state == ShortcutState::Pressed {
                open_capture(app);
            }
        })
    } else {
        shortcuts.unregister(CAPTURE_SHORTCUT)
    }
    .map_err(|e| e.to_string())
}

fn toggle_popover(app: &AppHandle, rect: Rect) {
    match app.get_webview_window("popover") {
        Some(popover) if popover.is_visible().unwrap_or(false) => {
            let _ = popover.hide();
        }
        _ => show_popover(app, rect),
    }
}

#[cfg(any(windows, test))]
pub(crate) fn fit_to_work_area(
    area: &tauri::PhysicalRect<i32, u32>, (x, y): (f64, f64), (w, h): (f64, f64),
) -> tauri::PhysicalPosition<i32> {
    let fit = |v: f64, origin: i32, span: u32, length: f64| {
        let min = origin as f64;
        v.round().clamp(min, min + (span as f64 - length.ceil()).max(0.0)) as i32
    };
    tauri::PhysicalPosition::new(
        fit(x, area.position.x, area.size.width, w),
        fit(y, area.position.y, area.size.height, h),
    )
}

#[cfg(any(windows, test))]
fn panel_bounds(
    area: &tauri::PhysicalRect<i32, u32>, scale: f64, rect: Rect,
) -> (tauri::PhysicalPosition<i32>, tauri::PhysicalSize<u32>) {
    let pos = rect.position.to_physical::<f64>(scale);
    let icon = rect.size.to_physical::<f64>(scale);
    let width = (384.0 * scale).round().min(area.size.width as f64);
    let height = (520.0 * scale).round().min(area.size.height as f64);
    let x = pos.x + (icon.width - width) / 2.0;
    let below = pos.y + icon.height + 6.0 * scale;
    let y = if below + height <= area.position.y as f64 + area.size.height as f64 {
        below
    } else {
        pos.y - 6.0 * scale - height
    };
    (fit_to_work_area(area, (x, y), (width, height)),
     tauri::PhysicalSize::new(width as u32, height as u32))
}

/// 根据托盘所在屏幕放置快捷面板
fn show_popover(app: &AppHandle, rect: Rect) {
    let Some(popover) = app.get_webview_window("popover") else {
        show_main_window(app);
        return;
    };

    // macOS 的 tray rect 是图标所在屏幕的物理像素，monitor_from_point 接受桌面逻辑坐标。
    #[cfg(target_os = "macos")]
    let point_scale = app.tray_by_id("main-tray").and_then(|tray| {
        tray.with_inner_tray_icon(|icon| {
            let button = icon.ns_status_item()?.button(objc2::MainThreadMarker::new()?)?;
            Some(button.window()?.backingScaleFactor())
        }).ok().flatten()
    });
    #[cfg(not(target_os = "macos"))]
    let point_scale = Some(1.0);
    let monitor = point_scale.and_then(|s| {
        let pos = rect.position.to_logical::<f64>(s);
        let size = rect.size.to_logical::<f64>(s);
        app.monitor_from_point(pos.x + size.width / 2.0, pos.y + size.height / 2.0).ok().flatten()
    }).or_else(|| popover.current_monitor().ok().flatten());
    let scale = monitor.as_ref().map(|m| m.scale_factor())
        .unwrap_or_else(|| popover.scale_factor().unwrap_or(2.0));
    #[cfg(windows)]
    if let Some(monitor) = monitor {
        let (position, size) = panel_bounds(monitor.work_area(), scale, rect);
        let _ = popover.set_position(position);
        let _ = popover.set_size(size);
    }

    #[cfg(not(windows))]
    {
        let tray_pos = rect.position.to_physical::<f64>(scale);
        let tray_size = rect.size.to_physical::<f64>(scale);
        let width = 384.0 * scale;

        let mut x = tray_pos.x + (tray_size.width / 2.0) - (width / 2.0);
        let y = tray_pos.y + tray_size.height + (6.0 * scale);

        if let Some(monitor) = monitor {
            let m_pos = monitor.position();
            let m_size = monitor.size();
            let min_x = m_pos.x as f64 + (10.0 * scale);
            let max_x = (m_pos.x as f64 + m_size.width as f64) - width - (10.0 * scale);
            if max_x >= min_x {
                x = x.clamp(min_x, max_x);
            }
        }

        // AppKit 会按面板移动前的屏幕换算物理位置，跨屏时直接传目标逻辑坐标。
        #[cfg(target_os = "macos")]
        let position = tauri::LogicalPosition::new(x / scale, y / scale);
        #[cfg(not(target_os = "macos"))]
        let position = tauri::PhysicalPosition::new(x.round() as i32, y.round() as i32);
        let _ = popover.set_position(position);
    }
    let _ = popover.show();
    let _ = popover.set_focus();
    let _ = app.emit("sandglass:popover-opened", ());
}

/// 点 Dock 图标：没有可见窗口，或者工作台收成了小条（小条可见、主窗口隐藏），都把工作台叫回来
const fn should_restore_on_reopen(has_visible_windows: bool, main_visible: bool) -> bool {
    !has_visible_windows || !main_visible
}

pub fn handle_run_event(app: &AppHandle, event: RunEvent) {
    if let RunEvent::Exit = event {
        crate::timer::settle_at_exit(app);
        crate::agent::cleanup(app);
        return;
    }
    #[cfg(target_os = "macos")]
    if let RunEvent::Reopen {
        has_visible_windows,
        ..
    } = event
    {
        let main_visible = app
            .get_webview_window("main")
            .and_then(|w| w.is_visible().ok())
            .unwrap_or(false);
        if should_restore_on_reopen(has_visible_windows, main_visible) {
            show_main_window(app);
        }
    }
}

/// 托盘菜单项句柄：切换主题时按主题语汇改写文字
pub struct TrayMenuItems {
    show: MenuItem<Wry>,
    hyperfocus: MenuItem<Wry>,
    review: MenuItem<Wry>,
    quit: MenuItem<Wry>,
}

#[derive(serde::Deserialize)]
pub struct TrayLabels {
    show: String,
    hyperfocus: String,
    review: String,
    quit: String,
    tooltip: String,
    /// 当前主题，决定菜单栏图标（sandglass / tide / meridian / forest）
    #[serde(default)]
    motif: String,
}

/// 菜单栏模板图：每个主题一张，黑色 + 透明，交给系统按明暗着色
fn tray_icon_bytes(motif: &str) -> &'static [u8] {
    match motif {
        "tide" => include_bytes!("../icons/tray-icon-tide.png"),
        "forest" => include_bytes!("../icons/tray-icon-forest.png"),
        "meridian" => include_bytes!("../icons/tray-icon-meridian.png"),
        _ => include_bytes!("../icons/tray-icon.png"),
    }
}

#[tauri::command]
pub fn set_tray_labels(app: AppHandle, labels: TrayLabels) -> Result<(), String> {
    if let Some(items) = app.try_state::<TrayMenuItems>() {
        items.show.set_text(&labels.show).map_err(|e| e.to_string())?;
        items.hyperfocus.set_text(&labels.hyperfocus).map_err(|e| e.to_string())?;
        items.review.set_text(&labels.review).map_err(|e| e.to_string())?;
        items.quit.set_text(&labels.quit).map_err(|e| e.to_string())?;
    }
    #[cfg(not(windows))]
    if let Some(tray) = app.tray_by_id("main-tray") {
        tray.set_tooltip(Some(&labels.tooltip)).map_err(|e| e.to_string())?;
        let icon = tauri::image::Image::from_bytes(tray_icon_bytes(&labels.motif)).map_err(|e| e.to_string())?;
        tray.set_icon(Some(icon)).map_err(|e| e.to_string())?;
        tray.set_icon_as_template(true).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn setup_tray(app: &mut App) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "打开流沙工作台", true, None::<&str>)?;
    let capture = MenuItem::with_id(app, "capture", "记一条临时待办", true, None::<&str>)?;
    let hyperfocus = MenuItem::with_id(app, "hyperfocus", "进入深潜专注", true, None::<&str>)?;
    let review = MenuItem::with_id(app, "review", "查看今日沉淀卡", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出 Sandglass", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &capture, &hyperfocus, &review, &quit])?;
    app.manage(TrayMenuItems {
        show: show.clone(),
        hyperfocus: hyperfocus.clone(),
        review: review.clone(),
        quit: quit.clone(),
    });

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .title(" 流沙")
        .tooltip("流沙 · Sandglass")
        .icon_as_template(true)
        .on_menu_event(|app, event| match event.id().as_ref() {
            _ if crate::updater::handing_off() => {}
            "show" => show_main_window(app),
            "capture" => open_capture(app),
            "hyperfocus" => {
                show_main_window(app);
                let _ = app.emit("sandglass:navigate", "hyperfocus");
            }
            "review" => {
                show_main_window(app);
                let _ = app.emit("sandglass:navigate", "telemetry");
            }
            "quit" => quit_app(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if crate::updater::handing_off() { return; }
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                rect,
                ..
            } = event
            {
                toggle_popover(tray.app_handle(), rect);
            }
        });

    #[cfg(windows)]
    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }
    #[cfg(not(windows))]
    if let Ok(tray_icon) = tauri::image::Image::from_bytes(tray_icon_bytes("sandglass")) {
        builder = builder.icon(tray_icon);
    } else if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }
    let _tray = builder.build(app)?;
    #[cfg(target_os = "macos")]
    _tray.with_inner_tray_icon(|icon| {
        use objc2_app_kit::{NSFont, NSFontWeightRegular};
        let mtm = objc2::MainThreadMarker::new()?;
        let button = icon.ns_status_item()?.button(mtm)?;
        let size = button.font().unwrap_or_else(|| NSFont::menuBarFontOfSize(0.0)).pointSize();
        let font = NSFont::monospacedSystemFontOfSize_weight(size, unsafe { NSFontWeightRegular });
        button.setFont(Some(&font));
        Some(())
    })?;
    Ok(())
}

#[tauri::command]
pub fn show_main_window_cmd(app: AppHandle, route: Option<String>) {
    show_main_window(&app);
    if let Some(r) = route {
        let _ = app.emit("sandglass:navigate", r);
    }
}

#[tauri::command]
pub fn hide_popover_cmd(app: AppHandle) {
    if let Some(popover) = app.get_webview_window("popover") {
        let _ = popover.hide();
    }
}

#[tauri::command]
pub fn get_close_to_tray(state: State<'_, DesktopState>) -> bool {
    state.close_to_tray.load(Ordering::Relaxed)
}

#[tauri::command]
pub fn set_close_to_tray(state: State<'_, DesktopState>, enabled: bool) -> bool {
    state.close_to_tray.store(enabled, Ordering::Relaxed);
    enabled
}

#[tauri::command]
pub fn open_data_directory(app: AppHandle) -> Result<(), String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("无法定位应用数据目录：{error}"))?;
    std::fs::create_dir_all(&directory)
        .map_err(|error| format!("无法创建应用数据目录：{error}"))?;
    #[allow(deprecated)]
    app.shell()
        .open(directory.to_string_lossy(), None)
        .map_err(|error| format!("无法打开应用数据目录：{error}"))
}

#[tauri::command]
pub fn open_local_path_cmd(path: String) -> Result<(), String> {
    let expanded = local_path(&path)?;
    if !expanded.exists() {
        return Err(format!("本机未找到该路径：{}", expanded.display()));
    }
    open_path(&expanded, false)
}

pub(crate) fn local_path(path: &str) -> Result<std::path::PathBuf, String> {
    let path = path.trim();
    let path = match path.strip_prefix("~/").or_else(|| {
        if cfg!(windows) { path.strip_prefix("~\\") } else { None }
    }) {
        Some(rest) => std::env::home_dir().ok_or("无法解析当前用户主目录")?.join(rest),
        None if path == "~" => std::env::home_dir().ok_or("无法解析当前用户主目录")?,
        None => std::path::PathBuf::from(path),
    };
    if !path.is_absolute() {
        return Err("请使用本机绝对路径".into());
    }
    Ok(path)
}

pub(crate) fn open_path(path: &std::path::Path, reveal: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        let path = dunce::simplified(path);
        if reveal {
            tauri_plugin_opener::reveal_item_in_dir(path)
        } else {
            tauri_plugin_opener::open_path(path, None::<&str>)
        }.map_err(|error| format!("打开路径失败：{error}"))
    }
    #[cfg(target_os = "macos")]
    {
        let mut cmd = std::process::Command::new("/usr/bin/open");
        if reveal {
            cmd.arg("-R");
        }
        let status = cmd.arg(path).status().map_err(|error| format!("打开路径失败：{error}"))?;
        if status.success() { Ok(()) } else { Err("打开路径失败".into()) }
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = (path, reveal);
        Err("当前平台暂未配置本地路径打开器".into())
    }
}

fn quit_app(app: &AppHandle) {
    app.state::<DesktopState>().is_quitting.store(true, Ordering::Relaxed);
    app.exit(0);
}

pub fn handle_window_event(window: &tauri::Window, event: &WindowEvent) {
    match event {
        WindowEvent::CloseRequested { api, .. } if window.label() == "main" => {
            if crate::updater::handing_off() { api.prevent_close(); return; }
            let state = window.state::<DesktopState>();
            if !state.is_quitting.load(Ordering::Relaxed) {
                api.prevent_close();
                if state.close_to_tray.load(Ordering::Relaxed) {
                    let _ = window.hide();
                } else {
                    quit_app(window.app_handle());
                }
            }
        }
        WindowEvent::Focused(false) if window.label() == "popover" => {
            let _ = window.hide();
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn capture_shortcut_matches_platform_label() {
        use tauri_plugin_global_shortcut::{Code, Modifiers, Shortcut};
        let primary = if cfg!(target_os = "macos") {
            Modifiers::SUPER
        } else {
            Modifiers::CONTROL
        };
        assert_eq!(
            CAPTURE_SHORTCUT.parse::<Shortcut>().unwrap(),
            Shortcut::new(Some(primary | Modifiers::SHIFT), Code::Space)
        );
    }

    #[test]
    fn panel_fits_top_bottom_and_small_secondary_work_areas() {
        use tauri::{PhysicalPosition as Pos, PhysicalRect, PhysicalSize as Size};
        for scale in [1.0, 1.25, 1.5, 2.0] {
            let mut area = PhysicalRect { position: Pos::new(-1920, 0), size: Size::new(1920, 1080) };
            let anchor = |y| Rect { position: Pos::new(-32, y).into(), size: Size::new(32, 32).into() };
            let (p, s) = panel_bounds(&area, scale, anchor(1080));
            assert_eq!(p.x + s.width as i32, 0);
            assert!(p.y >= 0 && p.y + s.height as i32 <= 1080);
            let (p, _) = panel_bounds(&area, scale, anchor(-32));
            assert!(p.y >= 0 && p.y <= 12);
            area.size = Size::new(600, 480);
            let (p, s) = panel_bounds(&area, scale, anchor(480));
            assert_eq!(p.y, 0);
            assert_eq!(s.height, 480);
            assert!(p.x >= -1920 && p.x + s.width as i32 <= -1320);
        }
    }

    #[test]
    fn desktop_state_defaults_to_close_to_tray_without_quitting() {
        let state = DesktopState::default();
        assert!(state.close_to_tray.load(Ordering::Relaxed));
        assert!(!state.is_quitting.load(Ordering::Relaxed));
    }

    #[test]
    fn dock_reopen_restores_when_hidden_or_collapsed_to_orb() {
        assert!(should_restore_on_reopen(false, false));
        assert!(!should_restore_on_reopen(true, true));
        // 只剩小条（或菜单栏面板）可见、主窗口隐藏时也叫回工作台
        assert!(should_restore_on_reopen(true, false));
    }
}
