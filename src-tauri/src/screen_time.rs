//! Device-local totals. Never part of a workspace snapshot or Agent schema.
mod keymap;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(windows)]
mod windows;
use self::keymap::KeyBatch;
use chrono::{DateTime, Local, NaiveDate, Timelike};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::{Condvar, Mutex},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};

#[derive(Default, Clone, Copy, Deserialize, PartialEq)]
pub struct Options {
    screen: bool,
    keys: bool,
    #[serde(default)]
    keymap: bool,
    clicks: bool,
    scroll: bool,
    #[serde(default)]
    travel: bool,
    paused: bool,
}
impl Options {
    fn mouse(self) -> bool {
        self.clicks || self.scroll || self.travel
    }
    fn input(self) -> bool {
        self.keys || self.keymap || self.mouse()
    }
    fn active(self) -> bool {
        !self.paused && (self.screen || self.input())
    }
}
#[derive(Serialize, Deserialize, Default, Clone)]
pub struct Day {
    // Local minute -> foreground app -> seconds. No titles, URLs or paths.
    apps: BTreeMap<u32, BTreeMap<String, u32>>,
    keys: [u32; 24],
    clicks: [u32; 24],
    #[serde(default)]
    scroll: [u32; 24],
    // Screen-space distance in logical units, never coordinates.
    #[serde(default)]
    travel: [u32; 24],
    // Anonymous per-day physical keycap and allowlisted shortcut counts.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty", rename = "keyHeat")]
    key_heat: BTreeMap<String, u32>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    combos: BTreeMap<String, u32>,
    // Only set on the copy returned to the main window.
    #[cfg(windows)]
    #[serde(
        skip_deserializing,
        skip_serializing_if = "Option::is_none",
        rename = "mouseUnavailable"
    )]
    mouse_unavailable: Option<bool>,
    #[cfg(windows)]
    #[serde(
        skip_deserializing,
        skip_serializing_if = "Option::is_none",
        rename = "keyboardUnavailable"
    )]
    keyboard_unavailable: Option<bool>,
    #[serde(
        skip_deserializing,
        skip_serializing_if = "Option::is_none",
        rename = "keymapUnavailable"
    )]
    keymap_unavailable: Option<bool>,
}

#[derive(Default)]
struct Recorder {
    options: Options,
    running: bool,
    last: Option<Sample>,
    date: Option<NaiveDate>,
    day: Day,
    dirty: bool,
    error: bool,
    generation: u64,
    keymap_error: bool,
    #[cfg(windows)]
    mouse_error: bool,
    #[cfg(windows)]
    keyboard_error: bool,
}

#[derive(Default)]
pub struct Activity(Mutex<Recorder>, Condvar);

struct Sample {
    time: DateTime<Local>,
    app: Option<String>,
    keys: Option<u32>,
    clicks: Option<u32>,
    scroll: Option<u32>,
    travel: u32,
    keymap: KeyBatch,
}

fn sample(options: Options) -> Sample {
    #[cfg(target_os = "macos")]
    let (keys, clicks, scroll) = macos::counters(options.keys, options.clicks, options.scroll);
    #[cfg(not(target_os = "macos"))]
    let (keys, clicks, scroll) = (None, None, None);
    let app = if options.screen {
        #[cfg(target_os = "macos")]
        {
            macos::foreground()
        }
        #[cfg(windows)]
        {
            windows::foreground()
        }
        #[cfg(not(any(windows, target_os = "macos")))]
        {
            None
        }
    } else {
        None
    };
    Sample {
        time: Local::now(),
        app,
        keys,
        clicks,
        scroll,
        travel: 0,
        keymap: KeyBatch::default(),
    }
}

fn path(root: &Path, date: NaiveDate) -> PathBuf {
    root.join(format!("{date}.json"))
}
fn load(root: &Path, date: NaiveDate) -> std::io::Result<Day> {
    match fs::read(path(root, date)) {
        Ok(data) => Ok(serde_json::from_slice(&data)?),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(Day::default()),
        Err(err) => Err(err),
    }
}
fn delta(a: Option<u32>, b: Option<u32>) -> u32 {
    b.zip(a)
        .and_then(|(b, a)| b.checked_sub(a))
        .filter(|&n| n <= 2000)
        .unwrap_or(0)
}

fn elapsed(prev: &Sample, now: &Sample) -> Option<u32> {
    let seconds = (now.time - prev.time).num_seconds();
    (1..=10).contains(&seconds).then_some(seconds as u32)
}

impl Recorder {
    fn save(&mut self, root: &Path) -> std::io::Result<()> {
        if let Some(date) = self.date.filter(|_| self.dirty) {
            fs::create_dir_all(root)?;
            let mut temp = tempfile::NamedTempFile::new_in(root)?;
            serde_json::to_writer(&mut temp, &self.day)?;
            temp.persist(path(root, date))?;
            self.dirty = false;
        }
        Ok(())
    }

    fn accumulate(&mut self, root: &Path, now: Sample) -> std::io::Result<()> {
        let Some(prev) = self.last.replace(now) else {
            return Ok(());
        };
        let now = self.last.as_ref().unwrap();
        // Never attribute sleep, delayed samples or a changed wall clock to the last app.
        let Some(seconds) = elapsed(&prev, now) else {
            return self.save(root);
        };
        let (keys, clicks) = (delta(prev.keys, now.keys), delta(prev.clicks, now.clicks));
        let scroll = delta(prev.scroll, now.scroll);
        let app = prev.app.filter(|_| now.app.is_some());
        let flush = prev.time.minute() != now.time.minute() || self.error;
        let first = seconds.min(60 - prev.time.second());
        // 前台秒数在分钟和日期边界处分开。系统只提供计数差，不推算每个输入的时间。
        let second = seconds - first;
        let travel = now.travel;
        let keymap = now.keymap.clone();
        for (time, length, keys, clicks, scroll, travel, batch) in [
            (prev.time, first, keys, clicks, scroll, travel, Some(&keymap)),
            (
                prev.time + chrono::Duration::seconds(first.into()),
                second,
                0,
                0,
                0,
                0,
                None,
            ),
        ] {
            let has_keymap = batch.is_some_and(|b| !b.is_empty());
            if length == 0
                || (keys == 0
                    && clicks == 0
                    && scroll == 0
                    && travel == 0
                    && !has_keymap
                    && app.is_none())
            {
                continue;
            }
            let date = time.date_naive();
            let hour = time.hour() as usize;
            let minute = time.num_seconds_from_midnight() / 60;
            if self.date != Some(date) {
                self.save(root)?;
                self.day = load(root, date)?;
                self.date = Some(date);
            }
            self.day.keys[hour] = self.day.keys[hour].saturating_add(keys);
            self.day.clicks[hour] = self.day.clicks[hour].saturating_add(clicks);
            self.day.scroll[hour] = self.day.scroll[hour].saturating_add(scroll);
            self.day.travel[hour] = self.day.travel[hour].saturating_add(travel);
            if let Some(batch) = batch {
                batch.merge_into(&mut self.day.key_heat, &mut self.day.combos);
            }
            if let Some(name) = &app {
                let slot = self
                    .day
                    .apps
                    .entry(minute)
                    .or_default()
                    .entry(name.clone())
                    .or_default();
                *slot = slot.saturating_add(length);
            }
            self.dirty = true;
        }
        if flush || !keymap.is_empty() {
            self.save(root)?;
        }
        Ok(())
    }
}

fn directory(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_local_data_dir()
        .map(|p| p.join("screen-time"))
        .map_err(|_| "无法打开本机统计目录".into())
}
const FAILURE: &str = "本机统计读写失败，请检查磁盘空间和目录权限";

#[derive(Default)]
struct Travel {
    last: Option<(f64, f64)>,
    length: f64,
}
impl Travel {
    fn update(&mut self, position: Option<(f64, f64)>) {
        if let (Some((x, y)), Some((nx, ny))) = (self.last, position) {
            let step = (nx - x).hypot(ny - y);
            // Ignore jumps such as reconfiguring a display or warping the pointer.
            if step <= 2_000.0 {
                self.length += step;
            }
        }
        self.last = position;
    }
}

#[cfg(windows)]
use self::windows as desktop;
#[cfg(target_os = "macos")]
use macos as desktop;

// Both edges count. Keep an odd transition across adjacent samples only.
// The lifetime of this estimate is one uninterrupted recording interval.
#[cfg(any(windows, test))]
#[derive(Default)]
struct KeyEstimate(Option<u64>);

#[cfg(any(windows, test))]
impl KeyEstimate {
    fn observe(&mut self, changes: Option<u32>, continuous: bool) -> Option<u32> {
        self.0 = changes.map(|n| match self.0 {
            Some(total) if continuous => total + u64::from(n),
            _ => 0,
        });
        self.0.map(|total| (total / 2) as u32)
    }
}

fn run(app: AppHandle, root: PathBuf, #[cfg(windows)] hwnd: usize) {
    let state = app.state::<Activity>();
    let Ok(mut rec) = state.0.lock() else { return };
    while rec.options.active() {
        let generation = rec.generation;
        let options = rec.options;
        let mut travel = Travel::default();
        let mut next = Instant::now();
        #[cfg(target_os = "macos")]
        let mut key_tap = None;
        #[cfg(windows)]
        let mut mouse = None;
        #[cfg(windows)]
        let (mut clicks, mut scroll) = (0u32, 0u32);
        #[cfg(windows)]
        let (mut keyboard, mut estimate) = (None, KeyEstimate::default());
        #[cfg(windows)]
        let mut key_map = None;
        while rec.generation == generation {
            let now = Instant::now();
            #[cfg(any(windows, target_os = "macos"))]
            if options.travel {
                travel.update(if desktop::interactive() {
                    desktop::pointer()
                } else {
                    None
                });
            }
            if now >= next {
                let mut point = sample(options);
                point.travel = std::mem::take(&mut travel.length).round() as u32;
                #[cfg(target_os = "macos")]
                if options.keymap {
                    if macos::interactive() {
                        if key_tap.is_none() {
                            key_tap = macos::KeyTap::open();
                        }
                        if let Some(tap) = &key_tap {
                            point.keymap = tap.drain();
                            rec.keymap_error = false;
                        } else {
                            rec.keymap_error = true;
                        }
                    } else {
                        key_tap = None;
                        rec.keymap_error = false;
                    }
                } else {
                    key_tap = None;
                    rec.keymap_error = false;
                }
                #[cfg(windows)]
                let interactive = (options.keys || options.keymap || options.clicks || options.scroll)
                    && windows::interactive();
                #[cfg(windows)]
                if options.keymap {
                    if !interactive {
                        key_map = None;
                        rec.keymap_error = false;
                    } else {
                        if key_map.is_none() {
                            key_map = windows::KeyboardMap::open(hwnd);
                        }
                        if let Some(batch) = key_map.as_mut().and_then(windows::KeyboardMap::drain) {
                            point.keymap = batch;
                            rec.keymap_error = false;
                        } else {
                            key_map = None;
                            rec.keymap_error = true;
                        }
                    }
                } else {
                    key_map = None;
                    rec.keymap_error = false;
                }
                #[cfg(windows)]
                if options.keys {
                    if interactive && keyboard.is_none() {
                        keyboard = windows::KeyboardTotal::open(hwnd);
                    }
                    let changes = if interactive {
                        keyboard.as_ref().and_then(windows::KeyboardTotal::changes)
                    } else {
                        None
                    };
                    if changes.is_none() {
                        keyboard = None;
                    }
                    rec.keyboard_error = interactive && changes.is_none();
                    let continuous = rec
                        .last
                        .as_ref()
                        .and_then(|last| elapsed(last, &point))
                        .is_some();
                    point.keys = estimate.observe(changes, continuous);
                }
                #[cfg(windows)]
                if options.clicks || options.scroll {
                    if !interactive {
                        mouse = None;
                        rec.mouse_error = false;
                    } else {
                        if mouse.is_none() {
                            mouse = windows::Mouse::open(hwnd, options.clicks, options.scroll);
                        }
                        if let Some((c, s)) = mouse.as_ref().and_then(windows::Mouse::drain) {
                            clicks = clicks.wrapping_add(c);
                            scroll = scroll.wrapping_add(s);
                            point.clicks = options.clicks.then_some(clicks);
                            point.scroll = options.scroll.then_some(scroll);
                            rec.mouse_error = false;
                        } else {
                            mouse = None;
                            rec.mouse_error = true;
                        }
                    }
                }
                rec.error = rec.accumulate(&root, point).is_err();
                next = now + Duration::from_secs(5);
            }
            let delay = next.saturating_duration_since(Instant::now());
            let delay = if options.travel {
                delay.min(Duration::from_millis(100))
            } else {
                delay
            };
            // Release native resources promptly, including on clear and rapid pause/resume.
            let Ok((guard, _)) = state
                .1
                .wait_timeout_while(rec, delay, |r| r.generation == generation)
            else {
                return;
            };
            rec = guard;
        }
    }
    rec.running = false;
}

// A local preference, never a password or a reusable system credential.
// Only a native confirmation may create it. Disabling the last counter revokes it.
fn input_consent(root: &Path, requested: bool, verified: bool) -> std::io::Result<bool> {
    consent_at(root, ".input-approved-v1", requested, verified)
}

#[cfg(any(windows, test))]
fn windows_consent(root: &Path, options: Options, verified: bool) -> std::io::Result<bool> {
    // Previous Windows approvals only covered the mouse. Revoke each
    // category separately, even when the other marker is missing.
    let keys = consent_at(root, ".key-total-approved-v1", options.keys, verified);
    let keymap = consent_at(root, ".keymap-approved-v1", options.keymap, verified);
    let mouse = input_consent(root, options.mouse(), verified);
    Ok(keys? && keymap? && mouse?)
}

fn consent_at(root: &Path, name: &str, requested: bool, verified: bool) -> std::io::Result<bool> {
    let marker = root.join(name);
    if !requested {
        return match fs::remove_file(marker) {
            Ok(()) => Ok(true),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(true),
            Err(e) => Err(e),
        };
    }
    if verified {
        fs::create_dir_all(root)?;
        let mut temp = tempfile::NamedTempFile::new_in(root)?;
        std::io::Write::write_all(&mut temp, b"approved")?;
        temp.persist(marker)?;
        return Ok(true);
    }
    match fs::read(marker) {
        Ok(value) => Ok(value == b"approved"),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
    }
}

#[tauri::command]
pub async fn screen_configure(
    app: AppHandle,
    window: tauri::Window,
    mut options: Options,
    authorize: Option<bool>,
) -> Result<bool, String> {
    if window.label() != "main" {
        return Err("仅主窗口可更改记录".into());
    }
    let root = directory(&app)?;
    #[cfg(windows)]
    let hwnd = window.hwnd().map_err(|_| "无法定位流沙主窗口")?.0 as usize;
    let verify = authorize == Some(true) && options.input();
    if verify {
        if !window.is_focused().unwrap_or(false) {
            return Err("请在流沙主窗口确认开启键鼠统计".into());
        }
        #[cfg(target_os = "macos")]
        {
            let accepted = tauri::async_runtime::spawn_blocking(macos::verify_owner)
                .await
                .map_err(|_| "系统身份验证未完成")??;
            if !accepted {
                return Ok(false);
            }
        }
        #[cfg(windows)]
        if !tauri::async_runtime::spawn_blocking(move || windows::confirm(hwnd, options))
            .await
            .map_err(|_| "未完成 Windows 确认")?
        {
            return Ok(false);
        }
        #[cfg(not(any(windows, target_os = "macos")))]
        return Ok(false);
    }
    let state = app.state::<Activity>();
    let mut rec = state.0.lock().map_err(|_| FAILURE)?;
    if verify {
        // Never start input collection on a failed transition.
        rec.save(&root).map_err(|_| FAILURE.to_owned())?;
    }
    #[cfg(windows)]
    let consent = windows_consent(&root, options, verify);
    #[cfg(not(windows))]
    let consent = if !cfg!(target_os = "macos") {
        Ok(!options.input())
    } else {
        input_consent(&root, options.input(), verify)
    };
    // Always honor stop/pause even if removing the preference or saving data fails.
    if !matches!(consent, Ok(true)) {
        options.keys = false;
        options.keymap = false;
        options.clicks = false;
        options.scroll = false;
        options.travel = false;
    }
    if rec.options != options {
        rec.last = None;
        rec.options = options;
        rec.generation = rec.generation.wrapping_add(1);
        rec.keymap_error = false;
        #[cfg(windows)]
        {
            rec.mouse_error = false;
            rec.keyboard_error = false;
        }
        state.1.notify_one();
    }
    if options.active() && !rec.running {
        rec.running = true;
        let handle = app.clone();
        let dir = root.clone();
        std::thread::spawn(move || {
            run(
                handle,
                dir,
                #[cfg(windows)]
                hwnd,
            )
        });
    }
    rec.save(&root).map_err(|_| FAILURE.to_owned())?;
    consent.map_err(|_| FAILURE.to_owned())
}

#[tauri::command]
pub async fn screen_read(
    app: AppHandle,
    window: tauri::Window,
    start: NaiveDate,
    end: NaiveDate,
) -> Result<BTreeMap<NaiveDate, Day>, String> {
    if window.label() != "main" || !(0..=30).contains(&(end - start).num_days()) {
        return Err("统计日期无效".into());
    }
    let root = directory(&app)?;
    let state = app.state::<Activity>();
    let mut data = BTreeMap::new();
    for date in start.iter_days().take_while(|date| *date <= end) {
        let active = {
            let rec = state.0.lock().map_err(|_| FAILURE)?;
            if rec.error {
                return Err(FAILURE.into());
            }
            (rec.date == Some(date)).then(|| rec.day.clone())
        };
        if let Some(day) = active {
            data.insert(date, day);
        } else if path(&root, date).try_exists().map_err(|_| FAILURE)? {
            data.insert(date, load(&root, date).map_err(|_| FAILURE)?);
        }
    }
    {
        let today = Local::now().date_naive();
        if (start..=end).contains(&today) {
            let rec = state.0.lock().map_err(|_| FAILURE)?;
            if rec.keymap_error {
                data.entry(today).or_default().keymap_unavailable = Some(true);
            }
            #[cfg(windows)]
            {
                if rec.keyboard_error {
                    data.entry(today).or_default().keyboard_unavailable = Some(true);
                }
                if rec.mouse_error {
                    data.entry(today).or_default().mouse_unavailable = Some(true);
                }
            }
        }
    }
    Ok(data)
}

#[tauri::command]
pub async fn screen_keymap_permission(
    window: tauri::Window,
    request: Option<bool>,
    open_settings: Option<bool>,
) -> Result<bool, String> {
    if window.label() != "main" {
        return Err("仅主窗口可检查权限".into());
    }
    #[cfg(target_os = "macos")]
    {
        let req = request == Some(true);
        let open = open_settings == Some(true);
        Ok(tauri::async_runtime::spawn_blocking(move || macos::keymap_permission(req, open))
            .await
            .map_err(|_| "无法检查输入监控权限")?)
    }
    #[cfg(windows)]
    {
        let _ = (request, open_settings);
        Ok(true)
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = (request, open_settings);
        Ok(false)
    }
}

#[tauri::command]
pub async fn screen_clear(app: AppHandle, window: tauri::Window) -> Result<(), String> {
    if window.label() != "main" {
        return Err("仅主窗口可清空".into());
    }
    let root = directory(&app)?;
    let state = app.state::<Activity>();
    let mut rec = state.0.lock().map_err(|_| FAILURE)?;
    *rec = Recorder {
        options: rec.options,
        running: rec.running,
        generation: rec.generation.wrapping_add(1),
        ..Default::default()
    };
    state.1.notify_one();
    if root.try_exists().map_err(|_| FAILURE)? {
        for item in fs::read_dir(&root).map_err(|_| FAILURE)? {
            let file = item.map_err(|_| FAILURE)?.path();
            if file.extension().is_some_and(|e| e == "json")
                && file
                    .file_stem()
                    .and_then(|s| s.to_str()?.parse::<NaiveDate>().ok())
                    .is_some()
            {
                fs::remove_file(file).map_err(|_| FAILURE)?;
            }
        }
    }
    Ok(())
}

pub fn finish(app: &AppHandle) {
    if let (Ok(dir), Ok(mut rec)) = (directory(app), app.state::<Activity>().0.lock()) {
        rec.options = Options::default();
        rec.generation = rec.generation.wrapping_add(1);
        app.state::<Activity>().1.notify_one();
        let _ = rec.save(&dir);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn point(s: i64, n: Option<u32>) -> Sample {
        Sample {
            time: "2026-12-26T12:00:00+08:00"
                .parse::<DateTime<Local>>()
                .unwrap()
                + chrono::Duration::seconds(s),
            app: n.map(|_| "流沙".to_string()),
            keys: n,
            clicks: None,
            scroll: None,
            travel: 0,
            keymap: KeyBatch::default(),
        }
    }

    #[test]
    fn windows_totals_keep_odd_changes_only_across_continuous_samples() {
        let tmp = tempfile::tempdir().unwrap();
        let mut rec = Recorder::default();
        let mut estimate = KeyEstimate::default();
        for (t, changes, expected) in [
            (0, Some(0), 0),
            (5, Some(3), 1),
            (10, Some(0), 1), // No repeats while held.
            (15, Some(1), 2),
            (20, Some(1), 2),
            (25, None, 2), // Lock or device unavailable.
            (30, Some(9), 2),
            (35, Some(1), 2),
            (90, Some(100), 2), // Sleep or clock jump.
            (95, Some(1), 2),
            (100, Some(3), 4),
        ] {
            let mut now = point(t, None);
            let continuous = rec.last.as_ref().and_then(|p| elapsed(p, &now)).is_some();
            now.keys = estimate.observe(changes, continuous);
            rec.accumulate(tmp.path(), now).unwrap();
            assert_eq!(rec.day.keys.iter().sum::<u32>(), expected, "t={t}");
        }
        rec.save(tmp.path()).unwrap();
        let saved = load(tmp.path(), rec.date.unwrap()).unwrap();
        assert_eq!(saved.keys.iter().sum::<u32>(), 4);
        assert!(saved.apps.is_empty());
        let record = serde_json::to_value(saved).unwrap();
        assert_eq!(record.as_object().unwrap().len(), 5);
        assert_eq!(record["keys"].as_array().unwrap().len(), 24);
    }

    #[test]
    fn windows_old_mouse_consent_does_not_enable_keys_or_survive_disabling_mouse() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let mouse = Options {
            clicks: true,
            ..Default::default()
        };
        let keys = Options {
            keys: true,
            ..Default::default()
        };
        let both = Options {
            keys: true,
            ..mouse
        };
        assert!(input_consent(dir, true, true).unwrap());
        assert!(!windows_consent(dir, both, false).unwrap());
        assert!(windows_consent(dir, mouse, false).unwrap());
        assert!(windows_consent(dir, both, true).unwrap());
        assert!(windows_consent(
            dir,
            Options {
                paused: true,
                ..both
            },
            false
        )
        .unwrap());
        assert!(windows_consent(dir, keys, false).unwrap());
        assert!(!windows_consent(dir, both, false).unwrap());
        assert!(windows_consent(dir, keys, false).unwrap());
        assert!(windows_consent(dir, Options::default(), false).unwrap());
        assert!(!windows_consent(dir, keys, false).unwrap());
        assert!(!windows_consent(dir, mouse, false).unwrap());
    }

    #[test]
    fn travel_discards_warps_and_starts_fresh_after_lock() {
        let mut track = Travel::default();
        for p in [
            Some((1., 2.)),
            Some((4., 6.)),
            None,
            Some((104., 6.)),
            Some((9000., 6.)),
            Some((9000., 14.)),
        ] {
            track.update(p);
        }
        assert_eq!(track.length, 13.);
        let tmp = tempfile::tempdir().unwrap();
        let mut rec = Recorder::default();
        for s in [0, 5, 80] {
            let mut p = point(s, None);
            p.travel = track.length as u32;
            rec.accumulate(tmp.path(), p).unwrap();
        }
        assert_eq!(rec.day.travel.iter().sum::<u32>(), 13);
        let serialized = serde_json::to_value(&rec.day).unwrap();
        assert_eq!(serialized.as_object().unwrap().len(), 5);
        assert!(serialized["apps"].as_object().unwrap().is_empty());
    }

    #[test]
    fn midnight_splits_minutes_and_never_duplicates_counts() {
        let tmp = tempfile::tempdir().unwrap();
        let mut rec = Recorder::default();
        let mut start = point(0, Some(9));
        let mut end = point(0, Some(11));
        start.time = NaiveDate::from_ymd_opt(2026, 12, 26)
            .unwrap()
            .and_hms_opt(23, 59, 58)
            .unwrap()
            .and_local_timezone(Local)
            .unwrap();
        end.time = start.time + chrono::Duration::seconds(5);
        let date = start.time.date_naive();
        rec.accumulate(tmp.path(), start).unwrap();
        rec.accumulate(tmp.path(), end).unwrap();
        let yesterday = load(tmp.path(), date).unwrap();
        let today = load(tmp.path(), date.succ_opt().unwrap()).unwrap();
        assert_eq!(yesterday.apps[&1439]["流沙"], 2);
        assert_eq!(today.apps[&0]["流沙"], 3);
        assert_eq!(yesterday.keys[23] + today.keys[0], 2);
    }

    #[test]
    fn only_explicit_verification_grants_counts_and_disabling_revokes_them() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("statistics");
        assert!(!input_consent(&dir, true, false).unwrap());
        assert!(!dir.exists());
        assert!(input_consent(&dir, true, true).unwrap());
        assert!(input_consent(&dir, true, false).unwrap());
        let paused = Options {
            paused: true,
            scroll: true,
            ..Default::default()
        };
        assert!(paused.input());
        assert!(!paused.active());
        assert!(input_consent(&dir, false, false).unwrap());
        assert!(!input_consent(&dir, true, false).unwrap());
        fs::write(dir.join(".input-approved-v1"), b"invalid").unwrap();
        assert!(!input_consent(&dir, true, false).unwrap());
    }

    #[test]
    fn legacy_days_load_and_scroll_is_independent_across_lock() {
        let tmp = tempfile::tempdir().unwrap();
        let mut old = serde_json::to_value(Day::default()).unwrap();
        old.as_object_mut().unwrap().remove("scroll");
        let day: Day = serde_json::from_value(old).unwrap();
        assert_eq!(day.scroll, [0; 24]);
        let mut rec = Recorder::default();
        for (t, count) in [
            (0, Some(20)),
            (5, Some(23)),
            (10, None),
            (15, Some(70)),
            (20, Some(72)),
        ] {
            let mut sample = point(t, None);
            sample.scroll = count;
            rec.accumulate(tmp.path(), sample).unwrap();
        }
        assert_eq!(rec.day.scroll.iter().sum::<u32>(), 5);
        assert_eq!(rec.day.keys, [0; 24]);
        assert!(rec.day.apps.is_empty());
    }

    #[test]
    fn skips_gaps_lock_and_counter_resets() {
        let tmp = tempfile::tempdir().unwrap();
        let mut rec = Recorder::default();
        for (s, n) in [
            (0, Some(7)),
            (5, Some(9)),
            (10, None),
            (15, Some(20)),
            (90, Some(99)),
            (95, Some(3)),
        ] {
            rec.accumulate(tmp.path(), point(s, n)).unwrap();
        }
        rec.save(tmp.path()).unwrap();
        let day = load(tmp.path(), rec.date.unwrap()).unwrap();
        assert_eq!(day.keys.iter().sum::<u32>(), 2);
        assert_eq!(day.apps.values().flat_map(|a| a.values()).sum::<u32>(), 10);
        assert_eq!(day.clicks, [0; 24]);
    }

    #[test]
    fn keymap_persists_anonymous_counts_and_has_independent_windows_consent() {
        let tmp = tempfile::tempdir().unwrap();
        let mut rec = Recorder::default();
        let mut p0 = point(0, None);
        p0.app = None;
        let mut p1 = point(5, None);
        p1.app = None;
        p1.keymap.record("Space", false);
        p1.keymap.record("KeyC", true);
        p1.keymap.record("KeyC", false);
        rec.accumulate(tmp.path(), p0).unwrap();
        rec.accumulate(tmp.path(), p1).unwrap();
        let saved = load(tmp.path(), rec.date.unwrap()).unwrap();
        assert_eq!(saved.key_heat.get("Space"), Some(&1));
        assert_eq!(saved.key_heat.get("KeyC"), Some(&2));
        assert_eq!(saved.combos.get("KeyC"), Some(&1));

        let keys_only = Options {
            keys: true,
            ..Default::default()
        };
        let keymap_only = Options {
            keymap: true,
            ..Default::default()
        };
        assert!(windows_consent(tmp.path(), keys_only, true).unwrap());
        assert!(!windows_consent(tmp.path(), keymap_only, false).unwrap());
        assert!(windows_consent(tmp.path(), keymap_only, true).unwrap());
        assert!(windows_consent(tmp.path(), keymap_only, false).unwrap());
        assert!(windows_consent(tmp.path(), Options::default(), false).unwrap());
        assert!(!windows_consent(tmp.path(), keymap_only, false).unwrap());
    }
}
