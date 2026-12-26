use super::keymap::{mac_keycode, KeyBatch};
use objc2::rc::autoreleasepool;
use objc2_app_kit::NSWorkspace;
use objc2_core_foundation::{CFBoolean, CFDictionary, CFString, CFType};
use objc2_core_graphics::{
    kCGNullDirectDisplay, CGDisplayIsActive, CGEventSource, CGEventSourceStateID, CGEventType,
    CGMainDisplayID, CGSessionCopyCurrentDictionary,
};
use std::{
    ffi::c_void,
    ptr,
    sync::{
        atomic::{AtomicU64, AtomicUsize, Ordering},
        mpsc, Arc, Mutex,
    },
    thread::{self, JoinHandle},
};

// 仅看当前登录会话，避免把切换用户期间其他会话的输入算进来。
const SESSION: CGEventSourceStateID = CGEventSourceStateID::CombinedSessionState;
const ANY_INPUT: CGEventType = CGEventType(u32::MAX); // CGEventTypes.h 的 kCGAnyInputEventType

const CG_EVENT_KEY_DOWN: u32 = 10;
const CG_EVENT_FLAGS_CHANGED: u32 = 12;
const CG_EVENT_TAP_DISABLED_BY_TIMEOUT: u32 = 0xFFFF_FFFE;
const CG_KEYBOARD_EVENT_AUTOREPEAT: u32 = 8;
const CG_KEYBOARD_EVENT_KEYCODE: u32 = 9;
const CG_FLAG_ALPHA_SHIFT: u64 = 1 << 16;
const CG_FLAG_SHIFT: u64 = 1 << 17;
const CG_FLAG_CONTROL: u64 = 1 << 18;
const CG_FLAG_ALTERNATE: u64 = 1 << 19;
const CG_FLAG_COMMAND: u64 = 1 << 20;
const CG_FLAG_SECONDARY_FN: u64 = 1 << 23;

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGPreflightListenEventAccess() -> bool;
    fn CGRequestListenEventAccess() -> bool;
    fn CGEventTapCreate(
        tap: u32,
        place: u32,
        options: u32,
        events_of_interest: u64,
        callback: extern "C" fn(*mut c_void, u32, *mut c_void, *mut c_void) -> *mut c_void,
        user_info: *mut c_void,
    ) -> *mut c_void;
    fn CGEventTapEnable(tap: *mut c_void, enable: bool);
    fn CGEventGetIntegerValueField(event: *mut c_void, field: u32) -> i64;
    fn CGEventGetFlags(event: *mut c_void) -> u64;
}

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    static kCFRunLoopCommonModes: *const c_void;
    fn CFMachPortCreateRunLoopSource(
        allocator: *const c_void,
        port: *mut c_void,
        order: isize,
    ) -> *mut c_void;
    fn CFMachPortInvalidate(port: *mut c_void);
    fn CFRunLoopGetCurrent() -> *mut c_void;
    fn CFRunLoopAddSource(rl: *mut c_void, source: *mut c_void, mode: *const c_void);
    fn CFRunLoopRemoveSource(rl: *mut c_void, source: *mut c_void, mode: *const c_void);
    fn CFRunLoopRun();
    fn CFRunLoopStop(rl: *mut c_void);
    fn CFRetain(cf: *mut c_void) -> *mut c_void;
    fn CFRelease(cf: *mut c_void);
}

#[link(name = "Carbon", kind = "framework")]
extern "C" {
    fn IsSecureEventInputEnabled() -> u8;
}

fn unlocked(session: &CFDictionary) -> bool {
    // SAFETY: CGSession.h 的会话字典以 CFString 为键，值逐项检查 CF 类型。
    let session = unsafe { session.cast_unchecked::<CFString, CFType>() };
    let flag = |key: &str, missing| {
        session.get(&CFString::from_str(key)).map_or(missing, |v| {
            v.downcast_ref::<CFBoolean>().map(CFBoolean::as_bool)
        })
    };
    // 前两项使用 CGSession.h 宏展开后的键名。未锁屏时系统通常省略第三项。
    flag("kCGSSessionOnConsoleKey", None) == Some(true)
        && flag("kCGSessionLoginDoneKey", None) == Some(true)
        && flag("CGSSessionScreenIsLocked", Some(false)) == Some(false)
}

fn active_session() -> bool {
    let display = CGMainDisplayID();
    display != kCGNullDirectDisplay
        && CGDisplayIsActive(display) // 已连接、唤醒且可绘制
        && CGSessionCopyCurrentDictionary().is_some_and(|session| unlocked(&session))
}

pub(super) fn foreground() -> Option<String> {
    autoreleasepool(|_| {
        if !active_session() {
            return None;
        }
        let idle = CGEventSource::seconds_since_last_event_type(SESSION, ANY_INPUT);
        if !(0.0..300.0).contains(&idle) {
            return None;
        }
        let app = NSWorkspace::sharedWorkspace().frontmostApplication()?;
        if app.isTerminated() {
            return None;
        }
        let name = app.localizedName()?.to_string();
        (!name.trim().is_empty()).then_some(name)
    })
}

pub(super) fn pointer() -> Option<(f64, f64)> {
    autoreleasepool(|_| {
        let point = objc2_app_kit::NSEvent::mouseLocation();
        Some((point.x, point.y))
    })
}

pub(super) fn interactive() -> bool {
    autoreleasepool(|_| active_session())
}

pub(super) fn counters(
    keys: bool,
    clicks: bool,
    scroll: bool,
) -> (Option<u32>, Option<u32>, Option<u32>) {
    autoreleasepool(|_| {
        if (!keys && !clicks && !scroll) || !active_session() {
            return (None, None, None);
        }
        let count = |event| CGEventSource::counter_for_event_type(SESSION, event);
        let keys = keys.then(|| count(CGEventType::KeyDown));
        let clicks = clicks.then(|| {
            // Quartz 把中键和额外鼠标键合并计数。合计与原始计数器一样按 u32 回绕。
            count(CGEventType::LeftMouseDown)
                .wrapping_add(count(CGEventType::RightMouseDown))
                .wrapping_add(count(CGEventType::OtherMouseDown))
        });
        // 触控板惯性滚动也会产生事件，不能把事件数换算成格数或距离。
        (
            keys,
            clicks,
            scroll.then(|| count(CGEventType::ScrollWheel)),
        )
    })
}

// macOS presents the entire authentication UI. Only the verdict crosses the callback.
pub(super) fn verify_owner() -> Result<bool, String> {
    use block2::RcBlock;
    use objc2::runtime::Bool;
    use objc2_foundation::{NSError, NSString};
    use objc2_local_authentication::{LAContext, LAPolicy};
    use std::{sync::mpsc, time::Duration};

    let policy = LAPolicy::DeviceOwnerAuthentication;
    let (send, recv) = mpsc::channel();
    let reply = RcBlock::new(move |ok: Bool, _: *mut NSError| {
        let _ = send.send(ok.as_bool());
    });
    // SAFETY: a new context for each explicit request, a nonempty localized reason,
    // and an owned, thread-safe reply block. Run on a blocking worker, never the UI thread.
    unsafe {
        let context = LAContext::new();
        context
            .canEvaluatePolicy_error(policy)
            .map_err(|_| "系统身份验证不可用，请检查 Mac 登录设置")?;
        context.evaluatePolicy_localizedReason_reply(
            policy,
            &NSString::from_str(
                "允许流沙统计这台 Mac 上的键鼠总量。仅累计你选择的项目，不读取输入内容。",
            ),
            &reply,
        );
        let result = recv.recv_timeout(Duration::from_secs(90));
        context.invalidate();
        result.map_err(|_| "验证超时，键鼠统计未开启".into())
    }
}

pub(super) fn keymap_permission(request: bool, open_settings: bool) -> bool {
    let mut granted = unsafe { CGPreflightListenEventAccess() };
    if !granted && request {
        let _ = unsafe { CGRequestListenEventAccess() };
        granted = unsafe { CGPreflightListenEventAccess() };
    }
    if open_settings {
        let _ = std::process::Command::new("open")
            .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent")
            .spawn();
    }
    granted
}

struct TapContext {
    batch: Arc<Mutex<KeyBatch>>,
    last_flags: AtomicU64,
    port: AtomicUsize,
}

fn modifier_mask(code: &str) -> Option<u64> {
    Some(match code {
        "CapsLock" => CG_FLAG_ALPHA_SHIFT,
        "ShiftLeft" | "ShiftRight" => CG_FLAG_SHIFT,
        "ControlLeft" | "ControlRight" => CG_FLAG_CONTROL,
        "AltLeft" | "AltRight" => CG_FLAG_ALTERNATE,
        "MetaLeft" | "MetaRight" => CG_FLAG_COMMAND,
        "Fn" => CG_FLAG_SECONDARY_FN,
        _ => return None,
    })
}

extern "C" fn tap_callback(
    _proxy: *mut c_void,
    event_type: u32,
    event: *mut c_void,
    user_info: *mut c_void,
) -> *mut c_void {
    if user_info.is_null() {
        return event;
    }
    // SAFETY: `ctx` lives until `CFRunLoopRun()` returns on the same thread.
    let ctx = unsafe { &*(user_info as *const TapContext) };
    if event_type == CG_EVENT_TAP_DISABLED_BY_TIMEOUT {
        let port = ctx.port.load(Ordering::Relaxed);
        if port != 0 {
            unsafe { CGEventTapEnable(port as *mut c_void, true) };
        }
        return event;
    }
    // Never count anything while macOS Secure Input (password fields) is active.
    if unsafe { IsSecureEventInputEnabled() } != 0 {
        return event;
    }
    let raw_code = unsafe { CGEventGetIntegerValueField(event, CG_KEYBOARD_EVENT_KEYCODE) };
    let Some(code) = u16::try_from(raw_code).ok().and_then(mac_keycode) else {
        return event;
    };
    let flags = unsafe { CGEventGetFlags(event) };
    if event_type == CG_EVENT_KEY_DOWN {
        let repeat = unsafe { CGEventGetIntegerValueField(event, CG_KEYBOARD_EVENT_AUTOREPEAT) };
        if repeat == 0 {
            let cmd = (flags & CG_FLAG_COMMAND) != 0;
            if let Ok(mut batch) = ctx.batch.lock() {
                batch.record(code, cmd);
            }
        }
    } else if event_type == CG_EVENT_FLAGS_CHANGED {
        let prev = ctx.last_flags.swap(flags, Ordering::Relaxed);
        if let Some(mask) = modifier_mask(code) {
            let pressed = if code == "CapsLock" {
                ((flags ^ prev) & mask) != 0
            } else {
                (flags & mask) != 0 && (prev & mask) == 0
            };
            if pressed {
                if let Ok(mut batch) = ctx.batch.lock() {
                    batch.record(code, false);
                }
            }
        }
    }
    event
}

pub(super) struct KeyTap {
    batch: Arc<Mutex<KeyBatch>>,
    run_loop: usize,
    thread: Option<JoinHandle<()>>,
}

impl KeyTap {
    pub(super) fn open() -> Option<Self> {
        if !unsafe { CGPreflightListenEventAccess() } {
            return None;
        }
        let batch = Arc::new(Mutex::new(KeyBatch::default()));
        let shared = Arc::clone(&batch);
        let (tx, rx) = mpsc::sync_channel::<Result<usize, ()>>(1);
        let thread = thread::Builder::new()
            .name("sandglass-keymap".into())
            .spawn(move || {
                let ctx = Box::into_raw(Box::new(TapContext {
                    batch: shared,
                    last_flags: AtomicU64::new(0),
                    port: AtomicUsize::new(0),
                }));
                let mask = (1u64 << CG_EVENT_KEY_DOWN) | (1u64 << CG_EVENT_FLAGS_CHANGED);
                // kCGSessionEventTap = 1, kCGHeadInsertEventTap = 0, kCGEventTapOptionListenOnly = 1
                let tap = unsafe { CGEventTapCreate(1, 0, 1, mask, tap_callback, ctx.cast()) };
                if tap.is_null() {
                    unsafe { drop(Box::from_raw(ctx)) };
                    let _ = tx.send(Err(()));
                    return;
                }
                unsafe {
                    (*ctx).port.store(tap as usize, Ordering::Relaxed);
                    let source = CFMachPortCreateRunLoopSource(ptr::null(), tap, 0);
                    if source.is_null() {
                        CFMachPortInvalidate(tap);
                        CFRelease(tap);
                        drop(Box::from_raw(ctx));
                        let _ = tx.send(Err(()));
                        return;
                    }
                    let rl = CFRunLoopGetCurrent();
                    CFRetain(rl);
                    CFRunLoopAddSource(rl, source, kCFRunLoopCommonModes);
                    CGEventTapEnable(tap, true);
                    let _ = tx.send(Ok(rl as usize));
                    CFRunLoopRun();
                    CGEventTapEnable(tap, false);
                    CFRunLoopRemoveSource(rl, source, kCFRunLoopCommonModes);
                    CFMachPortInvalidate(tap);
                    CFRelease(source);
                    CFRelease(tap);
                    drop(Box::from_raw(ctx));
                }
            })
            .ok()?;
        match rx.recv().ok()? {
            Ok(run_loop) => Some(Self {
                batch,
                run_loop,
                thread: Some(thread),
            }),
            Err(()) => {
                let _ = thread.join();
                None
            }
        }
    }

    pub(super) fn drain(&self) -> KeyBatch {
        self.batch
            .lock()
            .map(|mut b| std::mem::take(&mut *b))
            .unwrap_or_default()
    }
}

impl Drop for KeyTap {
    fn drop(&mut self) {
        if self.run_loop != 0 {
            unsafe { CFRunLoopStop(self.run_loop as *mut c_void) };
        }
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
        if self.run_loop != 0 {
            unsafe { CFRelease(self.run_loop as *mut c_void) };
            self.run_loop = 0;
        }
    }
}
