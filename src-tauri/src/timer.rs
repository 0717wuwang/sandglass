//! 专注计时器的唯一事实源。
//!
//! - 计时按墙钟推算（accumulated_ms + now - resumed_at），不依赖任何 WebView 定时器，
//!   主窗口被隐藏 / 节流时状态栏时间依然准确。
//! - 主窗口与 Popover 只发命令、听 `sandglass:timer` 事件，不再各自维护计时状态。
//! - 一轮结束时先写待确认文件，再交给窗口记账；启动时可按轮次 id 补记。

pub mod idle;

use serde::{Deserialize, Serialize};
use std::{fs, io};
use std::io::Write;
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_notification::NotificationExt;

pub const TIMER_EVENT: &str = "sandglass:timer";
pub const TIMER_COMPLETE_EVENT: &str = "sandglass:timer-complete";

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FocusMode {
    Pomodoro,
    Stopwatch,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FocusTaskAtStart {
    pub project_id: Option<String>,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TimerSnapshot {
    #[serde(default)]
    pub target_selected: bool,
    #[serde(default)]
    pub finished_free: bool,
    pub running: bool,
    pub mode: FocusMode,
    pub task_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_at_start: Option<FocusTaskAtStart>,
    pub target_seconds: u64,
    pub accumulated_ms: u64,
    pub resumed_at: Option<u64>,
    pub started_at: Option<u64>,
    pub distractions: u32,
    pub distraction_reasons: Vec<String>,
    #[serde(skip)]
    watch: idle::Watch,
    #[serde(default)]
    pub idle_seconds: u64,
    pub revision: u64,
}

impl Default for TimerSnapshot {
    fn default() -> Self {
        Self {
            target_selected: false,
            finished_free: false,
            running: false,
            mode: FocusMode::Pomodoro,
            task_id: None,
            task_at_start: None,
            target_seconds: 25 * 60,
            accumulated_ms: 0,
            resumed_at: None,
            started_at: None,
            distractions: 0,
            distraction_reasons: Vec::new(),
            watch: idle::Watch::default(),
            idle_seconds: 0,
            revision: 0,
        }
    }
}

impl TimerSnapshot {
    pub fn elapsed_ms(&self, now: u64) -> u64 {
        let live = match (self.running, self.resumed_at) {
            (true, Some(resumed)) => now.saturating_sub(resumed),
            _ => 0,
        };
        self.accumulated_ms + live
    }

    /// 已经开始过（无论运行或暂停）的一轮
    pub fn is_active(&self, now: u64) -> bool {
        self.running || self.started_at.is_some() || self.elapsed_ms(now) > 0
    }

    fn idle_at_revision(&self, revision: u64, now: u64) -> bool {
        self.revision == revision && !self.is_active(now)
    }

    fn is_due(&self, now: u64) -> bool {
        self.running && self.mode == FocusMode::Pomodoro && self.elapsed_ms(now) >= self.target_seconds * 1000
    }

    fn reset_round(&mut self) {
        self.clear_idle();
        self.task_at_start = None;
        self.target_selected = false;
        self.finished_free = false;
        self.running = false;
        self.accumulated_ms = 0;
        self.resumed_at = None;
        self.started_at = None;
        self.distractions = 0;
        self.distraction_reasons.clear();
    }

    /// 结束当前一轮并产出记录；未开始过的一轮返回 None。
    fn close_round(&mut self, now: u64, auto: bool) -> Option<CompletedFocus> {
        if !self.is_active(now) {
            return None;
        }
        let raw_elapsed = self.elapsed_ms(now);
        let elapsed_ms = match self.mode {
            FocusMode::Pomodoro => raw_elapsed.min(self.target_seconds.saturating_mul(1000)),
            FocusMode::Stopwatch => raw_elapsed,
        };
        let started_at = self.started_at.unwrap_or(now.saturating_sub(elapsed_ms));
        self.collect_idle();
        let completed = CompletedFocus {
            id: format!("fs-{started_at}"),
            task_id: self.task_id.clone(),
            task_at_start: self.task_at_start.clone(),
            mode: self.mode,
            started_at,
            ended_at: now.saturating_sub(raw_elapsed - elapsed_ms),
            elapsed_seconds: elapsed_ms / 1000,
            idle_seconds: self.idle_seconds.min(elapsed_ms / 1000),
            distractions: self.distractions,
            distraction_reasons: self.distraction_reasons.clone(),
            auto,
        };
        self.reset_round();
        self.finished_free = completed.task_id.is_none();
        Some(completed)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CompletedFocus {
    pub id: String,
    pub task_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_at_start: Option<FocusTaskAtStart>,
    pub mode: FocusMode,
    pub started_at: u64,
    pub ended_at: u64,
    pub elapsed_seconds: u64,
    #[serde(default)]
    pub idle_seconds: u64,
    pub distractions: u32,
    pub distraction_reasons: Vec<String>,
    pub auto: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartResult {
    pub state: TimerSnapshot,
    pub previous: Option<CompletedFocus>,
}

/// 前端根据业务数据算好的状态栏上下文；计时部分由 Rust 每秒拼接。
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrayContext {
    pub show_timer: bool,
    pub timer_label: String,
    pub rest: String,
    pub fallback: String,
}

#[derive(Default)]
pub struct TimerStore {
    state: Mutex<TimerSnapshot>,
    pending: Mutex<Option<CompletedFocus>>,
    journal_lock: Mutex<()>,
    tray: Mutex<TrayContext>,
    last_title: Mutex<Option<String>>,
}

impl TimerStore {
    pub(crate) fn idle_for_update(&self) -> Result<impl Drop + '_, &'static str> {
        let timer = self.state.try_lock().map_err(|_| "计时器正在写入，请稍后重试")?;
        if timer.is_active(0) {
            return Err("请先结束本轮专注，再退出安装");
        }
        Ok(timer)
    }


    // 多个窗口可能同时追加、确认，整个读改写共用一把锁。
    fn with_journal<T>(&self, app: &AppHandle, f: impl FnOnce(&Path) -> io::Result<T>) -> Result<T, String> {
        let dir = app.path().app_data_dir().map_err(|e| format!("无法定位应用数据目录：{e}"))?;
        let _guard = self.journal_lock.lock().unwrap_or_else(|p| p.into_inner());
        fs::create_dir_all(&dir).and_then(|_| f(&dir.join("focus-unconfirmed.json")))
            .map_err(|e| format!("读写待确认的专注记录失败：{e}"))
    }

    // 外层 None 只修改模式和时长，显式选择或解除目标才更新 task_id。
    fn configure(&self, target: Option<Option<String>>, mode: FocusMode, seconds: u64) -> Result<TimerSnapshot, String> {
        let mut state = self.state.lock().unwrap_or_else(|p| p.into_inner());
        if state.is_active(now_ms()) {
            return Err("当前一轮专注进行中，请先结束再修改".into());
        }
        if let Some(task_id) = target {
            state.target_selected = task_id.is_some();
            state.finished_free = false;
            state.task_id = task_id;
        }
        state.mode = mode;
        state.target_seconds = seconds.max(60);
        state.revision += 1;
        Ok(state.clone())
    }

    fn update_running(&self, running: Option<bool>) -> Result<(TimerSnapshot, bool), String> {
        let mut state = self.state.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let now = now_ms();
        if running.is_some() && !state.is_active(now) {
            return Err("现在没有在计时".into());
        }

        let running = running.unwrap_or(!state.running);
        if running == state.running {
            return Ok((state.clone(), false));
        }
        if running {
            state.target_selected = false;
            state.finished_free = false;
            state.started_at.get_or_insert(now);
            state.resumed_at = Some(now);
        } else {
            state.accumulated_ms = state.elapsed_ms(now);
            state.collect_idle();
            state.resumed_at = None;
        }
        state.running = running;
        state.revision += 1;
        Ok((state.clone(), true))
    }
}

fn read_unconfirmed(path: &Path) -> io::Result<Vec<CompletedFocus>> {
    match fs::read(path) {
        Ok(bytes) => match serde_json::from_slice(&bytes) {
            Ok(rounds) => Ok(rounds),
            // 文件坏了不能挡住结束计时：挪到一边留着排查，从空列表重新记
            Err(_) => fs::rename(path, path.with_extension("corrupt.json")).map(|_| Vec::new()),
        },
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(e),
    }
}

fn write_unconfirmed(path: &Path, rounds: &[CompletedFocus]) -> io::Result<()> {
    let tmp = path.with_extension("tmp");
    let file = fs::File::create(&tmp)?;
    serde_json::to_writer(&file, rounds)?;
    file.sync_all()?;
    fs::rename(tmp, path)
}

fn append_unconfirmed(path: &Path, round: &CompletedFocus) -> io::Result<()> {
    let mut rounds = read_unconfirmed(path)?;
    if !rounds.iter().any(|r| r.id == round.id) {
        rounds.push(round.clone());
        write_unconfirmed(path, &rounds)?;
    }
    Ok(())
}

fn confirm_unconfirmed(path: &Path, ids: &[String]) -> io::Result<()> {
    let mut rounds = read_unconfirmed(path)?;
    let before = rounds.len();
    rounds.retain(|r| !ids.contains(&r.id));
    if rounds.len() != before {
        write_unconfirmed(path, &rounds)?;
    }
    Ok(())
}

fn format_clock(total_seconds: u64) -> String {
    let h = total_seconds / 3600;
    let m = (total_seconds % 3600) / 60;
    let s = total_seconds % 60;
    if h > 0 {
        format!("{h}:{m:02}:{s:02}")
    } else {
        format!("{m:02}:{s:02}")
    }
}

pub fn compose_tray_title(state: &TimerSnapshot, ctx: &TrayContext, now: u64) -> String {
    let mut parts: Vec<String> = Vec::new();
    if ctx.show_timer && state.is_active(now) {
        let elapsed = state.elapsed_ms(now) / 1000;
        let display = match state.mode {
            FocusMode::Stopwatch => elapsed,
            FocusMode::Pomodoro => state.target_seconds.saturating_sub(elapsed),
        };
        let marker = if state.running { "" } else { "⏸ " };
        let label = ctx.timer_label.trim();
        let clock = format_clock(display);
        parts.push(if label.is_empty() {
            format!("{marker}{clock}")
        } else {
            format!("{marker}{clock} {label}")
        });
    }
    if !ctx.rest.trim().is_empty() {
        parts.push(ctx.rest.trim().to_string());
    }
    if parts.is_empty() {
        ctx.fallback.trim().to_string()
    } else {
        parts.join(" · ")
    }
}

fn snapshot(store: &TimerStore) -> TimerSnapshot {
    store.state.lock().map(|s| s.clone()).unwrap_or_default()
}

fn round_at_exit(mut state: TimerSnapshot, now: u64) -> Option<CompletedFocus> {
    state.close_round(now, false).filter(|round| round.elapsed_seconds >= 60)
}

pub fn settle_at_exit(app: &AppHandle) {
    let Some(store) = app.try_state::<TimerStore>() else { return };
    let state = std::mem::take(&mut *store.state.lock().unwrap_or_else(|p| p.into_inner()));
    if let Some(round) = round_at_exit(state, now_ms()) {
        if let Err(err) = store.with_journal(app, |path| append_unconfirmed(path, &round)) {
            let _ = writeln!(io::stderr(), "退出时保存专注记录失败：{err}");
        }
    }
}

fn refresh_tray(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let store = handle.state::<TimerStore>();
        let state = snapshot(&store);
        let ctx = store.tray.lock().map(|c| c.clone()).unwrap_or_default();
        let title = compose_tray_title(&state, &ctx, now_ms());
        if store.last_title.lock().unwrap_or_else(|p| p.into_inner()).as_ref() == Some(&title) {
            return;
        }
        if let Some(tray) = handle.tray_by_id("main-tray") {
            #[cfg(windows)]
            let result = tray.set_tooltip(Some(if title.is_empty() { "流沙 · Sandglass" } else { &title }));
            #[cfg(not(windows))]
            let formatted = if title.is_empty() { None } else { Some(format!(" {title}")) };
            #[cfg(not(windows))]
            let result = tray.set_title(formatted.as_deref());
            if result.is_ok() {
                *store.last_title.lock().unwrap_or_else(|p| p.into_inner()) = Some(title);
            }
        }
    });
}

fn publish_timer(app: &AppHandle, state: &TimerSnapshot) {
    let _ = app.emit(TIMER_EVENT, state);
    refresh_tray(app);
}

/// 修改状态并广播；闭包返回值原样透传。
fn mutate<R>(app: &AppHandle, store: &TimerStore, f: impl FnOnce(&mut TimerSnapshot, u64) -> R) -> (TimerSnapshot, R) {
    let now = now_ms();
    let (state, out) = {
        let mut guard = store.state.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let out = f(&mut guard, now);
        guard.revision += 1;
        (guard.clone(), out)
    };
    publish_timer(app, &state);
    (state, out)
}

fn begin_round(
    state: &mut TimerSnapshot, now: u64, task_id: Option<String>, task_at_start: Option<FocusTaskAtStart>,
    mode: FocusMode, target_seconds: u64,
) {
    state.reset_round();
    state.task_at_start = if task_id.is_some() { task_at_start } else { None };
    state.task_id = task_id;
    state.mode = mode;
    state.target_seconds = target_seconds.max(60);
    state.running = true;
    state.resumed_at = Some(now);
    state.started_at = Some(now);
}

/// 到点检查、结束旧轮和开始新轮共用状态锁；先落盘，写入失败时仍可重试原来的一轮。
fn finish_round(
    app: &AppHandle,
    store: &TimerStore,
    auto: bool,
    idle_revision: Option<u64>,
    start_next: impl FnOnce(&mut TimerSnapshot, u64),
) -> Result<StartResult, String> {
    let mut state = store.state.lock().unwrap_or_else(|p| p.into_inner());
    let now = now_ms();
    // 首页建议只可启动用户确认时的空闲轮次。复核和切换共用锁，避免抢占其他窗口的操作。
    if idle_revision.is_some_and(|rev| !state.idle_at_revision(rev, now)) {
        return Err("计时器已变化，请检查当前专注".into());
    }
    if auto && !state.is_due(now) {
        return Ok(StartResult { state: state.clone(), previous: None });
    }
    let mut next = state.clone();
    let previous = next.close_round(now, auto);
    if let Some(done) = &previous {
        store.with_journal(app, |path| append_unconfirmed(path, done))?;
    }
    start_next(&mut next, now);
    next.revision += 1;
    *state = next.clone();
    drop(state);
    publish_timer(app, &next);
    Ok(StartResult { state: next, previous })
}

#[tauri::command]
pub fn timer_get(store: State<'_, TimerStore>) -> TimerSnapshot {
    snapshot(&store)
}

/// 开始新一轮。若上一轮已开始过，会先把它结束并随结果返回，由调用方负责记录——绝不静默丢弃。
#[tauri::command]
pub fn timer_start(
    app: AppHandle,
    store: State<'_, TimerStore>,
    task_id: Option<String>,
    task_at_start: Option<FocusTaskAtStart>,
    mode: FocusMode,
    target_seconds: u64,
    idle_revision: Option<u64>,
) -> Result<StartResult, String> {
    finish_round(&app, &store, false, idle_revision, |s, now| begin_round(s, now, task_id, task_at_start, mode, target_seconds))
}

#[tauri::command]
pub fn timer_toggle(
    app: AppHandle,
    store: State<'_, TimerStore>,
    running: Option<bool>,
) -> Result<TimerSnapshot, String> {
    let (state, changed) = store.update_running(running)?;
    if changed {
        publish_timer(&app, &state);
    }
    Ok(state)
}

/// 仅修改待开始一轮的目标任务 / 模式 / 时长；进行中的一轮不允许改（返回 Err）。
#[tauri::command]
pub fn timer_configure(
    app: AppHandle,
    store: State<'_, TimerStore>,
    task_id: Option<String>,
    set_target: Option<bool>,
    mode: FocusMode,
    target_seconds: u64,
) -> Result<TimerSnapshot, String> {
    let target = set_target.unwrap_or(true).then_some(task_id);
    let state = store.configure(target, mode, target_seconds)?;
    publish_timer(&app, &state);
    Ok(state)
}

#[tauri::command]
pub fn timer_finish(app: AppHandle, store: State<'_, TimerStore>) -> Result<Option<CompletedFocus>, String> {
    Ok(finish_round(&app, &store, false, None, |_, _| {})?.previous)
}

#[tauri::command]
pub fn timer_reset(app: AppHandle, store: State<'_, TimerStore>) -> TimerSnapshot {
    mutate(&app, &store, |s, _| s.reset_round()).0
}

#[tauri::command]
pub fn timer_log_distraction(app: AppHandle, store: State<'_, TimerStore>, reason: String) -> TimerSnapshot {
    mutate(&app, &store, |s, _| {
        s.distractions += 1;
        s.distraction_reasons.push(reason);
    })
    .0
}

/// 取走倒计时到点自动结束的一轮；只有第一个调用者拿到 Some。
#[tauri::command]
pub fn timer_take_completion(store: State<'_, TimerStore>) -> Option<CompletedFocus> {
    store.pending.lock().ok().and_then(|mut p| p.take())
}

#[tauri::command]
pub fn timer_unconfirmed(app: AppHandle, store: State<'_, TimerStore>) -> Result<Vec<CompletedFocus>, String> {
    store.with_journal(&app, read_unconfirmed)
}

#[tauri::command]
pub fn timer_confirm(app: AppHandle, store: State<'_, TimerStore>, ids: Vec<String>) -> Result<(), String> {
    store.with_journal(&app, |path| confirm_unconfirmed(path, &ids))
}

#[tauri::command]
pub fn set_tray_context(app: AppHandle, store: State<'_, TimerStore>, context: TrayContext) {
    if let Ok(mut ctx) = store.tray.lock() {
        *ctx = context;
    }
    refresh_tray(&app);
}

/// 后台秒表：检查倒计时到点 + 刷新状态栏文字。
pub fn spawn_ticker(app: AppHandle) {
    std::thread::spawn(move || {
        let mut last_alarm = None;
        let mut ticks = 0;
        loop {
            std::thread::sleep(Duration::from_millis(500));
            let store = app.state::<TimerStore>();
            ticks = (ticks + 1) % 10;
            if ticks == 0 {
                idle::tick(&app, &store);
            }
            let state = snapshot(&store);
            if state.is_due(now_ms()) {
                // 闹钟按时响一次，即使待确认文件暂时写不进、下次滴答还要重试。
                if last_alarm != state.started_at {
                    last_alarm = state.started_at;
                    if app.state::<crate::reminders::ReminderStore>().notifications_enabled() {
                        let _ = app.notification().builder()
                            .title("流沙 · 本轮专注完成")
                            .body(format!("{} 分钟，起来活动一下", state.target_seconds / 60))
                            .show();
                    }
                }
                if let Ok(StartResult { previous: Some(completed), .. }) = finish_round(&app, &store, true, None, |_, _| {}) {
                    if let Ok(mut pending) = store.pending.lock() {
                        *pending = Some(completed.clone());
                    }
                    let _ = app.emit(TIMER_COMPLETE_EVENT, &completed);
                }
            }
            refresh_tray(&app);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plan_requires_the_same_idle_round_even_before_the_first_tick() {
        let mut s = TimerSnapshot::default();
        assert!(s.idle_at_revision(0, 1000));
        s.revision += 1;
        assert!(!s.idle_at_revision(0, 1000));
        begin_round(&mut s, 1000, None, None, FocusMode::Pomodoro, 300);
        assert!(!s.idle_at_revision(1, 1000));
        s.running = false;
        s.resumed_at = None;
        assert!(!s.idle_at_revision(1, 1000));
    }

    fn running_at(start: u64, target: u64) -> TimerSnapshot {
        let mut s = TimerSnapshot::default();
        begin_round(&mut s, start, Some("t1".into()), None, FocusMode::Pomodoro, target);
        s
    }

    #[test]
    fn update_blocks_running_and_paused_focus_and_holds_idle_until_exit() {
        let store = TimerStore::default();
        {
            let _guard = store.idle_for_update().unwrap();
            assert!(store.state.try_lock().is_err());
        }
        *store.state.lock().unwrap() = running_at(1_000, 60);
        assert!(store.idle_for_update().is_err());
        store.state.lock().unwrap().running = false;
        assert!(store.idle_for_update().is_err());
    }

    #[test]
    fn round_id_comes_from_its_start_time() {
        let mut round = running_at(1_000, 60);
        let manual = round.clone().close_round(61_000, false).unwrap();
        let auto = round.close_round(62_000, true).unwrap();
        for done in [manual, auto] {
            assert_eq!(serde_json::to_value(done).unwrap()["id"], "fs-1000");
        }
    }

    #[test]
    fn idle_snapshot_distinguishes_finished_free_focus_from_no_previous_round() {
        let store = TimerStore::default();
        assert!(!snapshot(&store).finished_free);
        {
            let mut timer = store.state.lock().unwrap();
            begin_round(&mut timer, 1_000, None, None, FocusMode::Pomodoro, 60);
            assert!(!timer.finished_free);
            let finished = timer.close_round(61_000, true).unwrap();
            assert!(finished.task_id.is_none() && finished.auto);
        }
        // Later windows read the same published target even after the completion event.
        assert_eq!(serde_json::to_value(snapshot(&store)).unwrap()["finishedFree"], true);
        assert!(store.configure(None, FocusMode::Stopwatch, 60).unwrap().finished_free);
        let selected = store.configure(Some(Some("paper".into())), FocusMode::Stopwatch, 60).unwrap();
        assert!(!selected.finished_free);
        assert!(selected.target_selected);
        assert_eq!(selected.task_id.as_deref(), Some("paper"));
    }

    #[test]
    fn sleeping_pomodoro_ends_when_its_target_was_reached() {
        let start = 1_000;
        let mut timer = running_at(start, 25 * 60);
        let done = timer.close_round(start + 10 * 3_600_000, true).unwrap();
        assert_eq!(done.elapsed_seconds, 1500);
        assert_eq!(done.ended_at, start + 25 * 60_000);
    }

    #[test]
    fn exit_settles_a_paused_round_once() {
        let mut timer = TimerSnapshot {
            mode: FocusMode::Stopwatch,
            started_at: Some(1_000),
            accumulated_ms: 40 * 60_000,
            ..TimerSnapshot::default()
        };
        let now = 3_601_000;
        let dir = journal_test_dir("exit");
        let path = dir.join("focus-unconfirmed.json");
        for _ in 0..2 {
            if let Some(done) = round_at_exit(std::mem::take(&mut timer), now) {
                append_unconfirmed(&path, &done).unwrap();
            }
        }
        let saved = read_unconfirmed(&path).unwrap();
        assert_eq!(saved.len(), 1);
        let done = &saved[0];
        assert_eq!(done.id, "fs-1000");
        assert_eq!(done.elapsed_seconds, 40 * 60);
        assert_eq!(done.ended_at, now);
        assert!(!done.auto);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn unconfirmed_rounds_keep_the_project_captured_at_each_start() {
        let dir = journal_test_dir("project-at-start");
        let path = dir.join("focus-unconfirmed.json");
        let mut timer = TimerSnapshot::default();
        for (start, project, seconds, auto) in [(1_000, "paper", 120, false), (121_000, "dev", 180, true)] {
            let task = FocusTaskAtStart { project_id: Some(project.into()), title: "写论文".into() };
            begin_round(&mut timer, start, Some("write".into()), Some(task), FocusMode::Pomodoro, seconds);
            let done = timer.close_round(start + seconds * 1_000, auto).unwrap();
            assert!(timer.task_at_start.is_none());
            append_unconfirmed(&path, &done).unwrap();
        }
        let records = read_unconfirmed(&path).unwrap();
        let saved: Vec<_> = records.iter().map(|r| (
            r.task_id.as_deref(), r.task_at_start.as_ref().unwrap().project_id.as_deref(), r.elapsed_seconds, r.auto,
        )).collect();
        assert_eq!(saved, [(Some("write"), Some("paper"), 120, false), (Some("write"), Some("dev"), 180, true)]);

        let mut json = serde_json::to_value(&records[0]).unwrap();
        assert_eq!(json["taskAtStart"]["projectId"], "paper");
        json.as_object_mut().unwrap().remove("taskAtStart");
        let legacy: CompletedFocus = serde_json::from_value(json).unwrap();
        assert_eq!(legacy.task_id.as_deref(), Some("write"));
        assert!(legacy.task_at_start.is_none());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn exit_skips_a_thirty_second_round() {
        assert!(round_at_exit(running_at(1_000, 1500), 31_000).is_none());
    }

    #[test]
    fn exit_skips_an_idle_timer() {
        assert!(round_at_exit(TimerSnapshot::default(), 3_601_000).is_none());
    }

    fn journal_test_dir(label: &str) -> std::path::PathBuf {
        let unique = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("sandglass-focus-{label}-{}-{unique}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        dir
    }

    #[test]
    fn unconfirmed_file_retains_only_unacknowledged_rounds() {
        let dir = journal_test_dir("confirm");
        let path = dir.join("focus-unconfirmed.json");
        let first = running_at(1_000, 60).close_round(61_000, false).unwrap();
        let second = running_at(70_000, 60).close_round(75_000, false).unwrap();

        append_unconfirmed(&path, &first).unwrap();
        append_unconfirmed(&path, &first).unwrap();
        append_unconfirmed(&path, &second).unwrap();
        assert_eq!(read_unconfirmed(&path).unwrap(), vec![first.clone(), second.clone()]);
        confirm_unconfirmed(&path, &["fs-1000".into()]).unwrap();
        assert_eq!(read_unconfirmed(&path).unwrap(), vec![second]);
        confirm_unconfirmed(&path, &["fs-70000".into()]).unwrap();
        assert!(read_unconfirmed(&path).unwrap().is_empty());

        // 文件损坏时挪到一边，照常追加
        std::fs::write(&path, b"{not json").unwrap();
        append_unconfirmed(&path, &first).unwrap();
        assert_eq!(read_unconfirmed(&path).unwrap(), vec![first]);
        assert!(dir.join("focus-unconfirmed.corrupt.json").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn elapsed_follows_wall_clock_across_pause() {
        let mut s = running_at(1_000, 1500);
        assert_eq!(s.elapsed_ms(61_000), 60_000);
        // pause at 61s
        s.accumulated_ms = s.elapsed_ms(61_000);
        s.running = false;
        s.resumed_at = None;
        assert_eq!(s.elapsed_ms(999_000), 60_000);
        assert!(s.is_active(999_000));
    }

    #[test]
    fn paused_round_with_no_elapsed_time_is_active() {
        let mut s = running_at(1_000, 1500);
        s.running = false;
        s.resumed_at = None;

        assert!(s.is_active(2_000));
        assert_eq!(s.close_round(2_000, false).unwrap().elapsed_seconds, 0);
    }

    #[test]
    fn simultaneous_pause_requests_keep_the_timer_paused() {
        let store = TimerStore::default();
        store.update_running(None).unwrap();
        let barrier = std::sync::Barrier::new(2);
        let pause = || {
            barrier.wait();
            store.update_running(Some(false)).unwrap()
        };
        let ((first, first_changed), (second, second_changed)) = std::thread::scope(|scope| {
            let a = scope.spawn(&pause);
            let b = pause();
            (a.join().unwrap(), b)
        });

        assert!(!first.running);
        assert_eq!(first.revision, 2);
        assert_eq!(first, second);
        assert_ne!(first_changed, second_changed);
    }

    #[test]
    fn explicit_running_state_requires_an_active_round() {
        let store = TimerStore::default();
        assert!(store.update_running(Some(false)).is_err());
        assert!(store.update_running(Some(true)).is_err());
        assert_eq!(snapshot(&store), TimerSnapshot::default());
    }

    #[test]
    fn manual_idle_target_survives_settings_and_expires_with_its_round() {
        let store = TimerStore::default();
        store.configure(Some(Some("paper".into())), FocusMode::Pomodoro, 1500).unwrap();
        let selected = store.configure(None, FocusMode::Stopwatch, 1800).unwrap();
        assert!(selected.target_selected);
        assert_eq!(snapshot(&store).task_id.as_deref(), Some("paper"));

        store.update_running(None).unwrap();
        assert!(!snapshot(&store).target_selected);
        assert!(store.configure(Some(Some("dev".into())), FocusMode::Stopwatch, 1800).is_err());
        let mut timer = snapshot(&store);
        let done = timer.close_round(timer.started_at.unwrap() + 120_000, false).unwrap();
        assert_eq!((done.task_id.as_deref(), done.elapsed_seconds), (Some("paper"), 120));
        assert!(!timer.target_selected);
        assert_eq!(timer.task_id.as_deref(), Some("paper"));
    }

    #[test]
    fn close_round_returns_record_once_and_caps_pomodoro() {
        let mut s = running_at(0, 60);
        let done = s.close_round(500_000, true).expect("record");
        assert_eq!(done.elapsed_seconds, 60);
        assert!(done.auto);
        assert!(!s.is_active(600_000));
        assert!(s.close_round(600_000, false).is_none());
        assert_eq!(s.task_id.as_deref(), Some("t1"));
    }

    #[test]
    fn tray_title_marks_paused_and_falls_back() {
        let ctx = TrayContext {
            show_timer: true,
            timer_label: "写论文".into(),
            rest: "完成 2/5".into(),
            fallback: "流沙".into(),
        };
        let mut s = running_at(0, 1500);
        assert_eq!(compose_tray_title(&s, &ctx, 60_000), "24:00 写论文 · 完成 2/5");
        s.accumulated_ms = 60_000;
        s.running = false;
        s.resumed_at = None;
        assert_eq!(compose_tray_title(&s, &ctx, 90_000), "⏸ 24:00 写论文 · 完成 2/5");
        let idle = TimerSnapshot::default();
        let empty = TrayContext { fallback: "流沙".into(), ..TrayContext::default() };
        assert_eq!(compose_tray_title(&idle, &empty, 0), "流沙");
    }
}
