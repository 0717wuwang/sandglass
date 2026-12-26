use super::keymap::{dik_keycode, KeyBatch};
use std::{ffi::c_void, mem::size_of, path::Path, ptr};
use windows::{
    core::{Owned, BOOL, PWSTR},
    Win32::{
        Foundation::{HANDLE, HWND},
        System::Threading::{
            GetCurrentProcessId, GetCurrentThreadId, OpenProcess, QueryFullProcessImageNameW,
            PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
        },
    },
};

#[repr(C)]
struct LastInputInfo {
    size: u32,
    tick: u32,
}

#[link(name = "user32")]
extern "system" {
    fn GetForegroundWindow() -> HWND;
    fn GetWindowThreadProcessId(window: HWND, pid: *mut u32) -> u32;
    fn GetLastInputInfo(info: *mut LastInputInfo) -> BOOL;
    fn GetThreadDesktop(thread: u32) -> HANDLE;
    fn GetUserObjectInformationW(
        object: HANDLE,
        index: i32,
        info: *mut c_void,
        size: u32,
        needed: *mut u32,
    ) -> BOOL;
}

#[link(name = "kernel32")]
extern "system" {
    fn GetTickCount64() -> u64;
    fn ProcessIdToSessionId(pid: u32, session: *mut u32) -> BOOL;
    fn WTSGetActiveConsoleSessionId() -> u32;
}

#[link(name = "powrprof")]
extern "system" {
    fn CallNtPowerInformation(
        level: i32,
        input: *const c_void,
        input_size: u32,
        output: *mut c_void,
        output_size: u32,
    ) -> i32;
}

fn on_console(pid: u32, console: u32) -> bool {
    let mut session = 0;
    unsafe { ProcessIdToSessionId(pid, &mut session).as_bool() && session == console }
}

fn interactive_desktop() -> bool {
    const UOI_IO: i32 = 6;
    let mut active = BOOL::default();
    // The thread desktop is borrowed. Locking or switching to a secure desktop
    // takes input away from it. UOI_IO only queries this flag.
    unsafe {
        let desktop = GetThreadDesktop(GetCurrentThreadId());
        !desktop.is_invalid()
            && GetUserObjectInformationW(
                desktop,
                UOI_IO,
                ptr::addr_of_mut!(active).cast(),
                size_of::<BOOL>() as u32,
                ptr::null_mut(),
            )
            .as_bool()
            && active.as_bool()
    }
}

fn power_time(level: i32) -> Option<u64> {
    let mut time = 0u64;
    // LastWakeTime and LastSleepTime return interrupt time in 100 ns units.
    let status = unsafe {
        CallNtPowerInformation(
            level,
            ptr::null(),
            0,
            ptr::addr_of_mut!(time).cast(),
            size_of::<u64>() as u32,
        )
    };
    (status == 0).then_some(time)
}

fn recently_active() -> Option<()> {
    const LAST_WAKE_TIME: i32 = 14;
    const LAST_SLEEP_TIME: i32 = 15;
    let mut input = LastInputInfo {
        size: size_of::<LastInputInfo>() as u32,
        tick: 0,
    };
    if !unsafe { GetLastInputInfo(&mut input) }.as_bool() || input.tick == 0 {
        return None;
    }
    let wake = power_time(LAST_WAKE_TIME)?;
    let sleep = power_time(LAST_SLEEP_TIME)?;
    let now = unsafe { GetTickCount64() };
    // LASTINPUTINFO only supplies the low 32 bits of the uptime counter.
    let idle = (now as u32).wrapping_sub(input.tick);
    // Require a full polling interval and fresh activity after a resume.
    let awake_ms = now.checked_sub(wake / 10_000)?;
    (sleep <= wake && awake_ms >= 5_000 && idle < 300_000 && u64::from(idle) < awake_ms)
        .then_some(())
}

pub(super) fn foreground() -> Option<String> {
    let console = unsafe { WTSGetActiveConsoleSessionId() };
    if console == u32::MAX || !on_console(unsafe { GetCurrentProcessId() }, console) {
        return None;
    }
    if !interactive_desktop() {
        return None;
    }
    recently_active()?;

    let mut pid = 0;
    let window = unsafe { GetForegroundWindow() };
    if window.is_invalid()
        || unsafe { GetWindowThreadProcessId(window, &mut pid) } == 0
        || pid == 0
        || !on_console(pid, console)
    {
        return None;
    }

    // Only the basename leaves this call. Owned closes the handle on every exit.
    let mut path = vec![0u16; 32_768];
    let mut len = path.len() as u32;
    unsafe {
        let process = Owned::new(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?);
        QueryFullProcessImageNameW(
            *process,
            PROCESS_NAME_WIN32,
            PWSTR(path.as_mut_ptr()),
            &mut len,
        )
        .ok()?;
        if GetForegroundWindow() != window
            || WTSGetActiveConsoleSessionId() != console
            || !interactive_desktop()
        {
            return None;
        }
    }
    let name = path
        .get(..len as usize)?
        .rsplit(|&c| c == b'\\' as u16)
        .next()?;
    let name = String::from_utf16(name).ok()?;
    Path::new(&name).file_stem()?.to_str().map(str::to_owned)
}

pub(super) fn interactive() -> bool {
    let console = unsafe { WTSGetActiveConsoleSessionId() };
    console != u32::MAX
        && on_console(unsafe { GetCurrentProcessId() }, console)
        && interactive_desktop()
}

pub(super) fn pointer() -> Option<(f64, f64)> {
    let mut point = Default::default();
    unsafe { windows::Win32::UI::WindowsAndMessaging::GetCursorPos(&mut point) }.ok()?;
    Some((point.x.into(), point.y.into()))
}

// A local, explicit opt-in on Windows 10/11. No password or elevation prompt.
pub(super) fn confirm(hwnd: usize, options: super::Options) -> bool {
    use windows::{
        core::w,
        Win32::UI::WindowsAndMessaging::{
            MessageBoxW, IDYES, MB_DEFBUTTON2, MB_ICONQUESTION, MB_YESNO,
        },
    };
    let message = match (options.keys, options.keymap, options.mouse()) {
        (_, true, false) => w!("允许流沙在使用其他应用时统计按键热力图与常用快捷键吗？\n\n仅按天累计物理键位与常用快捷键次数，不保存输入内容、按键顺序或剪贴板。保存在本机，可随时暂停或关闭。"),
        (_, true, true) => w!("允许流沙在使用其他应用时统计按键热力图、常用快捷键及已开启的鼠标活动吗？\n\n仅按天累计物理键位、常用快捷键与鼠标统计，不保存输入内容、按键顺序或坐标。保存在本机，可随时暂停或关闭。"),
        (true, false, false) => w!("允许流沙在使用其他应用时估算键盘敲击次数吗？\n\n只取按下和松开的合计次数，不读取键位、快捷键或输入内容。按小时保存在本机，可随时暂停或关闭。"),
        (false, false, true) => w!("允许流沙在使用其他应用时统计鼠标活动吗？\n\n只累计你开启的点击、滚轮或光标行程，按小时保存在本机。不保存坐标。可在「屏幕时间」随时暂停或关闭。"),
        (true, false, true) => w!("允许流沙在使用其他应用时估算键盘敲击次数并统计已开启的鼠标活动吗？\n\n只取按下和松开的合计次数，不读取键位、快捷键或输入内容，不保存坐标。按小时保存在本机，可随时暂停或关闭。"),
        (false, false, false) => return false,
    };
    unsafe {
        MessageBoxW(
            Some(HWND(hwnd as _)),
            message,
            w!("流沙 · 开启本机统计"),
            MB_YESNO | MB_ICONQUESTION | MB_DEFBUTTON2,
        ) == IDYES
    }
}

use windows::Win32::Devices::HumanInterfaceDevice as di;

struct Device {
    device: di::IDirectInputDevice8W,
    _api: di::IDirectInput8W,
}

pub(super) struct Mouse(Device);

impl Mouse {
    pub(super) fn open(hwnd: usize, clicks: bool, scroll: bool) -> Option<Self> {
        let mut fields = Vec::new();
        if scroll {
            fields.push(di::DIOBJECTDATAFORMAT {
                pguid: &di::GUID_ZAxis,
                dwOfs: 0,
                dwType: di::DIDFT_RELAXIS | di::DIDFT_ANYINSTANCE,
                dwFlags: 0,
            });
        }
        if clicks {
            for i in 0..5 {
                const OPTIONAL: u32 = 0x8000_0000; // DIDFT_OPTIONAL
                fields.push(di::DIOBJECTDATAFORMAT {
                    pguid: &di::GUID_Button,
                    dwOfs: 4 + i,
                    dwType: di::DIDFT_BUTTON | (i << 8) | if i == 0 { 0 } else { OPTIONAL },
                    dwFlags: 0,
                });
            }
        }
        let format = di::DIDATAFORMAT {
            dwSize: size_of::<di::DIDATAFORMAT>() as u32,
            dwObjSize: size_of::<di::DIOBJECTDATAFORMAT>() as u32,
            dwFlags: di::DIDF_RELAXIS,
            dwDataSize: 12,
            dwNumObjs: fields.len() as u32,
            rgodf: fields.as_mut_ptr(),
        };
        Device::open(hwnd, &di::GUID_SysMouse, format).map(Self)
    }

    pub(super) fn drain(&self) -> Option<(u32, u32)> {
        let mut batch = [di::DIDEVICEOBJECTDATA::default(); 64];
        let (mut clicks, mut scroll) = (0, 0);
        loop {
            let mut n = batch.len() as u32;
            unsafe {
                self.0
                    .device
                    .GetDeviceData(
                        size_of::<di::DIDEVICEOBJECTDATA>() as u32,
                        batch.as_mut_ptr(),
                        &mut n,
                        0,
                    )
                    .ok()?;
            }
            for event in batch.get(..n as usize)? {
                match event.dwOfs {
                    0 if event.dwData != 0 => scroll += 1,
                    4..=8 if event.dwData & 0x80 != 0 => clicks += 1,
                    _ => (),
                }
            }
            if n < batch.len() as u32 {
                return Some((clicks, scroll));
            }
        }
    }
}

fn open_keyboard(hwnd: usize) -> Option<Device> {
    const OPTIONAL: u32 = 0x8000_0000; // DIDFT_OPTIONAL
    let mut fields: Vec<di::DIOBJECTDATAFORMAT> = (0u32..256)
        .map(|i| di::DIOBJECTDATAFORMAT {
            pguid: &di::GUID_Key,
            dwOfs: i,
            dwType: di::DIDFT_BUTTON | (i << 8) | OPTIONAL,
            dwFlags: 0,
        })
        .collect();
    let format = di::DIDATAFORMAT {
        dwSize: size_of::<di::DIDATAFORMAT>() as u32,
        dwObjSize: size_of::<di::DIOBJECTDATAFORMAT>() as u32,
        dwFlags: di::DIDF_RELAXIS,
        dwDataSize: 256,
        dwNumObjs: fields.len() as u32,
        rgodf: fields.as_mut_ptr(),
    };
    Device::open(hwnd, &di::GUID_SysKeyboard, format)
}

pub(super) struct KeyboardTotal(Device);

impl KeyboardTotal {
    pub(super) fn open(hwnd: usize) -> Option<Self> {
        open_keyboard(hwnd).map(Self)
    }

    pub(super) fn changes(&self) -> Option<u32> {
        let mut count = u32::MAX;
        // SAFETY: the documented NULL destination flushes the buffer and
        // returns only its length. Never request the contents, even on retry.
        unsafe {
            self.0
                .device
                .GetDeviceData(
                    size_of::<di::DIDEVICEOBJECTDATA>() as u32,
                    ptr::null_mut(),
                    &mut count,
                    0,
                )
                .ok()?;
        }
        (count <= 4000).then_some(count)
    }
}

pub(super) struct KeyboardMap {
    device: Device,
    ctrl_left: bool,
    ctrl_right: bool,
}

impl KeyboardMap {
    pub(super) fn open(hwnd: usize) -> Option<Self> {
        open_keyboard(hwnd).map(|device| Self {
            device,
            ctrl_left: false,
            ctrl_right: false,
        })
    }

    pub(super) fn drain(&mut self) -> Option<KeyBatch> {
        let mut batch = [di::DIDEVICEOBJECTDATA::default(); 64];
        let mut out = KeyBatch::default();
        loop {
            let mut n = batch.len() as u32;
            unsafe {
                self.device
                    .device
                    .GetDeviceData(
                        size_of::<di::DIDEVICEOBJECTDATA>() as u32,
                        batch.as_mut_ptr(),
                        &mut n,
                        0,
                    )
                    .ok()?;
            }
            for event in batch.get(..n as usize)? {
                let down = event.dwData & 0x80 != 0;
                if event.dwOfs == 0x1D {
                    self.ctrl_left = down;
                } else if event.dwOfs == 0x9D {
                    self.ctrl_right = down;
                }
                if down {
                    if let Some(code) = dik_keycode(event.dwOfs) {
                        out.record(code, self.ctrl_left || self.ctrl_right);
                    }
                }
            }
            if n < batch.len() as u32 {
                return Some(out);
            }
        }
    }
}

impl Device {
    fn open(hwnd: usize, id: &windows::core::GUID, mut format: di::DIDATAFORMAT) -> Option<Self> {
        use windows::{core::Interface, Win32::System::LibraryLoader::GetModuleHandleW};
        let mut capacity = di::DIPROPDWORD {
            diph: di::DIPROPHEADER {
                dwSize: size_of::<di::DIPROPDWORD>() as u32,
                dwHeaderSize: size_of::<di::DIPROPHEADER>() as u32,
                dwObj: 0,
                dwHow: di::DIPH_DEVICE,
            },
            dwData: 4096,
        };
        // SAFETY: all structures live through setup; the device and its parent
        // stay on this thread and are released together on pause, stop or error.
        unsafe {
            let mut raw = ptr::null_mut();
            di::DirectInput8Create(
                GetModuleHandleW(None).ok()?.into(),
                0x0800,
                &di::IDirectInput8W::IID,
                &mut raw,
                None,
            )
            .ok()?;
            let api = di::IDirectInput8W::from_raw(raw);
            let mut device = None;
            api.CreateDevice(id, &mut device, None).ok()?;
            let device = device?;
            device.SetDataFormat(&mut format).ok()?;
            device
                .SetCooperativeLevel(
                    HWND(hwnd as _),
                    di::DISCL_BACKGROUND | di::DISCL_NONEXCLUSIVE,
                )
                .ok()?;
            // DirectInput's predefined properties use MAKE_DIPROP(1), a sentinel pointer.
            device
                .SetProperty(1usize as *const _, &mut capacity.diph)
                .ok()?;
            device.Acquire().ok()?;
            Some(Self { device, _api: api })
        }
    }
}

impl Drop for Device {
    fn drop(&mut self) {
        unsafe {
            let _ = self.device.Unacquire();
        }
    }
}
