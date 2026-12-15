//! 悬浮小条（2.7.7 U7）：工作台收进侧栏左上角的「流沙」标记，留一个置顶小条；点小条，工作台从小条处展开回原位。
//! macOS 上用 AppKit 动画窗口的位置大小和透明度；其他平台直接隐藏 / 显示。

use serde::Deserialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager};
#[cfg(not(target_os = "macos"))]
use tauri::Emitter;

/// 主窗口内容重新显示的信号：前端收到后把内容淡入（收起前已经淡出）
pub const MAIN_SHOWN_EVENT: &str = "sandglass:main-shown";

/// 「流沙」标记在主窗口里的位置（点，原点在窗口左上角）
#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct AnchorRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// 侧栏收成窄条时没有标记，就收到窗口左上角红绿灯右边
const FALLBACK_ANCHOR: AnchorRect = AnchorRect { x: 84.0, y: 10.0, width: 132.0, height: 34.0 };

#[derive(Default)]
pub struct OrbState {
    /// 上次收起时是否做动画（跟着「界面动效」设置），展开时沿用
    animate: AtomicBool,
    animating: Arc<AtomicBool>,
    /// 这次收起时小条放在哪（AppKit 坐标左下角）；展开或关掉时对比，变了就是被拖过
    placed: Mutex<Option<(f64, f64)>>,
    /// 小条被拖到的位置；拖过之后再收起都回到这里，没拖过就在「流沙」标记处
    dragged: Mutex<Option<(f64, f64)>>,
}

struct OrbTransition(Arc<AtomicBool>);

impl Drop for OrbTransition {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

impl OrbState {
    fn begin_transition(&self) -> Option<OrbTransition> {
        if self.animating.swap(true, Ordering::AcqRel) {
            return None;
        }
        Some(OrbTransition(Arc::clone(&self.animating)))
    }

    /// 小条现在的位置和放下时不一样，就记成用户拖到的位置
    fn note_position(&self, now: (f64, f64)) {
        let placed = self.placed.lock().ok().and_then(|g| *g);
        if let Some(p) = placed {
            if (p.0 - now.0).abs() > 0.5 || (p.1 - now.1).abs() > 0.5 {
                if let Ok(mut d) = self.dragged.lock() {
                    *d = Some(now);
                }
            }
        }
    }
}

/// 标记在屏幕上的矩形，AppKit 坐标（原点在左下）。frame 是主窗口的 (x, y, 宽, 高)
fn anchor_on_screen(frame: (f64, f64, f64, f64), a: AnchorRect) -> (f64, f64, f64, f64) {
    let (fx, fy, _fw, fh) = frame;
    (fx + a.x, fy + fh - a.y - a.height, a.width, a.height)
}

/// 小条以标记中心对齐时的左下角
fn centered_origin(anchor: (f64, f64, f64, f64), size: (f64, f64)) -> (f64, f64) {
    let (ax, ay, aw, ah) = anchor;
    (ax + (aw - size.0) / 2.0, ay + (ah - size.1) / 2.0)
}

#[cfg(windows)]
fn place_orb(app: &AppHandle, main: &tauri::WebviewWindow, orb: &tauri::WebviewWindow, a: AnchorRect) -> tauri::Result<()> {
    let state = app.state::<OrbState>();
    let origin = main.inner_position()?;
    let scale = main.scale_factor()?;
    let anchor = centered_origin(
        (origin.x as f64 + a.x * scale, origin.y as f64 + a.y * scale, a.width * scale, a.height * scale),
        (104.0 * scale, 32.0 * scale),
    );
    let dragged = state.dragged.lock().ok().and_then(|d| *d);
    let (x, y) = dragged.unwrap_or(anchor);
    let Some(screen) = app.monitor_from_point(x, y)?.or(main.current_monitor()?) else { return Ok(()) };
    let dpi = screen.scale_factor();
    let size = (104.0 * dpi, 32.0 * dpi);
    let position = crate::desktop::fit_to_work_area(screen.work_area(), (x, y), size);
    orb.set_position(position)?;
    orb.set_size(tauri::LogicalSize::new(104.0, 32.0))?;
    if let Ok(mut p) = state.placed.lock() {
        *p = Some((position.x as f64, position.y as f64));
    }
    Ok(())
}

#[tauri::command]
pub fn orb_collapse_cmd(app: AppHandle, anchor: Option<AnchorRect>, animate: bool) -> Result<(), String> {
    let transition = app.state::<OrbState>().begin_transition().ok_or("窗口正在切换")?;
    let orb = app.get_webview_window("orb").ok_or("找不到专注条")?;
    if let Some(popover) = app.get_webview_window("popover") {
        let _ = popover.hide();
    }
    app.state::<OrbState>().animate.store(animate, Ordering::Relaxed);
    #[cfg(target_os = "macos")]
    {
        let _ = orb;
        macos::collapse(&app, anchor.unwrap_or(FALLBACK_ANCHOR), animate, transition);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let main = app.get_webview_window("main").ok_or("找不到工作台")?;
        #[cfg(windows)]
        place_orb(&app, &main, &orb, anchor.unwrap_or(FALLBACK_ANCHOR)).map_err(|e| e.to_string())?;
        #[cfg(not(windows))]
        let _ = anchor;
        orb.show().map_err(|e| e.to_string())?;
        if let Err(e) = main.hide() {
            let _ = orb.hide();
            return Err(e.to_string());
        }
        drop(transition);
    }
    Ok(())
}

/// 右键「关掉小条」：只收起小条，工作台从 Dock 或菜单栏再打开
#[tauri::command]
pub fn orb_hide_cmd(app: AppHandle) {
    #[cfg(target_os = "macos")]
    macos::remember_drag(&app);
    if let Some(orb) = app.get_webview_window("orb") {
        #[cfg(windows)]
        if let Ok(p) = orb.outer_position() {
            app.state::<OrbState>().note_position((p.x as f64, p.y as f64));
        }
        let _ = orb.hide();
    }
}

/// 小条可见时展开工作台：从小条所在处长回原位。返回 false 表示小条没开，调用方照常显示主窗口
pub fn expand_from_orb(app: &AppHandle) -> bool {
    let Some(transition) = app.state::<OrbState>().begin_transition() else { return true };
    let visible = app
        .get_webview_window("orb")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    if !visible {
        return false;
    }
    #[cfg(target_os = "macos")]
    macos::expand(app, app.state::<OrbState>().animate.load(Ordering::Relaxed), transition);
    #[cfg(not(target_os = "macos"))]
    {
        if let Some(main) = app.get_webview_window("main") {
            if main.show().is_err() { return false; }
            orb_hide_cmd(app.clone());
            let _ = main.unminimize();
            let _ = main.set_focus();
        }
        let _ = app.emit_to("main", MAIN_SHOWN_EVENT, ());
        drop(transition);
    }
    true
}

#[cfg(target_os = "macos")]
mod macos {
    use super::{anchor_on_screen, centered_origin, AnchorRect, OrbState, OrbTransition, MAIN_SHOWN_EVENT};
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSAnimatablePropertyContainer, NSAnimationContext, NSScreen, NSWindow};
    use objc2_foundation::{NSPoint, NSRect, NSSize};
    use std::time::Duration;
    use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

    const DURATION: f64 = 0.22;

    fn ns(w: &WebviewWindow) -> Option<&NSWindow> {
        let ptr = w.ns_window().ok()?;
        // SAFETY: Tauri 给的是这个窗口自己的 NSWindow 指针；只在主线程上用，窗口在本函数调用期间一直存在
        Some(unsafe { &*(ptr as *const NSWindow) })
    }

    fn rect(r: (f64, f64, f64, f64)) -> NSRect {
        NSRect::new(NSPoint::new(r.0, r.1), NSSize::new(r.2, r.3))
    }

    fn tuple(r: NSRect) -> (f64, f64, f64, f64) {
        (r.origin.x, r.origin.y, r.size.width, r.size.height)
    }

    /// 动画过程中窗口要缩到比最小尺寸还小，先放开限制，结束后还原
    fn without_min_size(w: &NSWindow) -> (NSSize, NSSize) {
        let saved = (w.minSize(), w.contentMinSize());
        w.setMinSize(NSSize::new(1.0, 1.0));
        w.setContentMinSize(NSSize::new(1.0, 1.0));
        saved
    }

    fn animate(w: &NSWindow, to: NSRect, alpha: f64) {
        NSAnimationContext::beginGrouping();
        NSAnimationContext::currentContext().setDuration(DURATION);
        w.animator().setFrame_display(to, true);
        w.animator().setAlphaValue(alpha);
        NSAnimationContext::endGrouping();
    }

    /// 动画结束后回到主线程收尾
    fn after_animation(app: &AppHandle, transition: OrbTransition, f: impl FnOnce(&AppHandle) + Send + 'static) {
        let app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis((DURATION * 1000.0) as u64 + 30));
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || {
                f(&handle);
                drop(transition);
            });
        });
    }

    /// 小条整个落在某块屏幕里才算数（拖过去的那块屏幕可能已经拔掉了）
    fn on_some_screen(origin: (f64, f64), size: NSSize) -> bool {
        let Some(mtm) = MainThreadMarker::new() else {
            return false;
        };
        NSScreen::screens(mtm).iter().any(|screen| {
            let f = screen.frame();
            origin.0 >= f.origin.x
                && origin.1 >= f.origin.y
                && origin.0 + size.width <= f.origin.x + f.size.width
                && origin.1 + size.height <= f.origin.y + f.size.height
        })
    }

    /// 展开或关掉小条前，看它是不是被拖过
    pub fn remember_drag(app: &AppHandle) {
        let Some(orb) = app.get_webview_window("orb") else {
            return;
        };
        if let Some(o) = ns(&orb) {
            let f = o.frame();
            app.state::<OrbState>().note_position((f.origin.x, f.origin.y));
        }
    }

    fn fade_in(orb: &WebviewWindow) {
        let _ = orb.show();
        if let Some(o) = ns(orb) {
            o.setAlphaValue(0.0);
            NSAnimationContext::beginGrouping();
            NSAnimationContext::currentContext().setDuration(0.16);
            o.animator().setAlphaValue(1.0);
            NSAnimationContext::endGrouping();
        }
    }

    pub(super) fn collapse(app: &AppHandle, anchor: AnchorRect, animated: bool, transition: OrbTransition) {
        let app2 = app.clone();
        let _ = app.run_on_main_thread(move || {
            let (Some(main), Some(orb)) = (app2.get_webview_window("main"), app2.get_webview_window("orb")) else {
                return;
            };
            let (Some(m), Some(o)) = (ns(&main), ns(&orb)) else {
                let _ = main.hide();
                let _ = orb.show();
                return;
            };
            let frame = m.frame();
            let size = o.frame().size;
            // 拖过就回到拖到的地方，没拖过就放在「流沙」标记处；工作台缩进小条所在的位置
            let state = app2.state::<OrbState>();
            let dragged = state.dragged.lock().ok().and_then(|g| *g).filter(|p| on_some_screen(*p, size));
            let (ox, oy) = dragged.unwrap_or_else(|| centered_origin(anchor_on_screen(tuple(frame), anchor), (size.width, size.height)));
            o.setFrameOrigin(NSPoint::new(ox, oy));
            if let Ok(mut p) = state.placed.lock() {
                *p = Some((ox, oy));
            }
            let target = (ox, oy, size.width, size.height);
            if !animated || !main.is_visible().unwrap_or(false) {
                let _ = main.hide();
                fade_in(&orb);
                return;
            }
            let saved_min = without_min_size(m);
            animate(m, rect(target), 0.0);
            after_animation(&app2, transition, move |app| {
                let (Some(main), Some(orb)) = (app.get_webview_window("main"), app.get_webview_window("orb")) else {
                    return;
                };
                let _ = main.hide();
                if let Some(m) = ns(&main) {
                    // 藏起来之后放回原位，下次展开回到这里
                    m.setFrame_display(frame, false);
                    m.setAlphaValue(1.0);
                    m.setMinSize(saved_min.0);
                    m.setContentMinSize(saved_min.1);
                }
                fade_in(&orb);
            });
        });
    }

    pub(super) fn expand(app: &AppHandle, animated: bool, transition: OrbTransition) {
        let app2 = app.clone();
        let _ = app.run_on_main_thread(move || {
            let (Some(main), Some(orb)) = (app2.get_webview_window("main"), app2.get_webview_window("orb")) else {
                return;
            };
            let (Some(m), Some(o)) = (ns(&main), ns(&orb)) else {
                let _ = orb.hide();
                let _ = main.show();
                let _ = main.set_focus();
                let _ = app2.emit_to("main", MAIN_SHOWN_EVENT, ());
                return;
            };
            let start = o.frame();
            app2.state::<OrbState>().note_position((start.origin.x, start.origin.y));
            let _ = orb.hide();
            let _ = main.unminimize();
            if !animated {
                let _ = main.show();
                let _ = main.set_focus();
                let _ = app2.emit_to("main", MAIN_SHOWN_EVENT, ());
                return;
            }
            let frame = m.frame();
            let saved_min = without_min_size(m);
            m.setAlphaValue(0.0);
            m.setFrame_display(start, false);
            let _ = main.show();
            let _ = main.set_focus();
            animate(m, frame, 1.0);
            after_animation(&app2, transition, move |app| {
                if let Some(main) = app.get_webview_window("main") {
                    if let Some(m) = ns(&main) {
                        m.setFrame_display(frame, true);
                        m.setAlphaValue(1.0);
                        m.setMinSize(saved_min.0);
                        m.setContentMinSize(saved_min.1);
                    }
                }
                let _ = app.emit_to("main", MAIN_SHOWN_EVENT, ());
            });
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ignores_reentry_until_the_transition_is_finished() {
        let state = OrbState::default();
        let transition = state.begin_transition().unwrap();
        assert!(state.begin_transition().is_none());
        drop(transition);
        assert!(state.begin_transition().is_some());
    }

    #[test]
    fn anchor_maps_from_window_top_left_to_screen_bottom_left() {
        // 主窗口左下角在 (100, 200)，大小 1280×840；标记在窗口里 (90, 10)，132×34
        let a = AnchorRect { x: 90.0, y: 10.0, width: 132.0, height: 34.0 };
        assert_eq!(anchor_on_screen((100.0, 200.0, 1280.0, 840.0), a), (190.0, 996.0, 132.0, 34.0));
    }

    #[test]
    fn dragging_the_bar_is_remembered_but_our_own_placement_is_not() {
        let state = OrbState::default();
        *state.placed.lock().unwrap() = Some((186.0, 995.0));
        state.note_position((186.0, 995.0));
        assert_eq!(*state.dragged.lock().unwrap(), None);
        state.note_position((600.0, 40.0));
        assert_eq!(*state.dragged.lock().unwrap(), Some((600.0, 40.0)));
    }

    #[test]
    fn bar_is_centered_on_the_anchor() {
        assert_eq!(centered_origin((190.0, 996.0, 132.0, 34.0), (140.0, 36.0)), (186.0, 995.0));
    }
}
