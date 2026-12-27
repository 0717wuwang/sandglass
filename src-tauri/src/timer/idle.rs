//! 专注只查询系统给出的空闲时长，不依赖屏幕统计。未开启或暂停时不查询。
use super::{now_ms, publish_timer, AppHandle, State, TimerSnapshot, TimerStore};
use serde::Deserialize;

const THRESHOLD: u64 = 300_000;

#[cfg(target_os = "macos")]
fn system_idle_ms() -> Option<u64> {
    use objc2_core_graphics::{CGEventSource, CGEventSourceStateID, CGEventType};
    let seconds = CGEventSource::seconds_since_last_event_type(
        CGEventSourceStateID::CombinedSessionState,
        CGEventType(u32::MAX),
    );
    (seconds.is_finite() && seconds >= 0.0).then_some((seconds * 1000.0) as u64)
}

#[cfg(windows)]
fn system_idle_ms() -> Option<u64> {
    use windows::Win32::{
        System::SystemInformation::GetTickCount64,
        UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO},
    };
    let mut info = LASTINPUTINFO {
        cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
        dwTime: 0,
    };
    if !unsafe { GetLastInputInfo(&mut info) }.as_bool() || info.dwTime == 0 {
        return None;
    }
    Some((unsafe { GetTickCount64() } as u32).wrapping_sub(info.dwTime) as u64)
}

#[cfg(not(any(windows, target_os = "macos")))]
fn system_idle_ms() -> Option<u64> {
    None
}

#[derive(Debug, Default, Clone, PartialEq)]
pub(super) struct Watch {
    enabled_at: Option<u64>,
    candidate_ms: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Choice {
    Keep,
    Deduct,
    Distract,
}

impl TimerSnapshot {
    fn watch_idle(&mut self, now: u64, enabled: bool) {
        if self.watch.enabled_at.is_some() == enabled {
            return;
        }
        self.watch.enabled_at = enabled.then_some(now);
        self.clear_idle();
    }

    pub(super) fn clear_idle(&mut self) {
        self.watch.candidate_ms = 0;
        self.idle_seconds = 0;
    }

    pub(super) fn collect_idle(&mut self) {
        self.idle_seconds += std::mem::take(&mut self.watch.candidate_ms) / 1000;
    }

    // 只使用实际观察到的时长，返回时不把睡眠、暂停或开启前的时间补进去。
    fn sample_idle(&mut self, now: u64, read: impl FnOnce() -> Option<u64>) -> bool {
        let (true, Some(start), Some(enabled)) =
            (self.running, self.resumed_at, self.watch.enabled_at)
        else {
            return false;
        };
        let Some(raw) = read() else {
            self.watch.candidate_ms = 0;
            return false;
        };
        let idle = raw.min(now.saturating_sub(start.max(enabled)));
        let returned = idle < self.watch.candidate_ms;
        if returned {
            self.collect_idle();
        }
        self.watch.candidate_ms = if idle >= THRESHOLD { idle } else { 0 };
        returned
    }

    fn review_idle(&mut self, now: u64, started_at: u64, seconds: u64, choice: Choice) -> bool {
        if self.started_at != Some(started_at)
            || seconds == 0
            || self.idle_seconds != seconds
            || self.is_due(now)
        {
            return false;
        }
        self.idle_seconds = 0;
        match choice {
            Choice::Keep => (),
            Choice::Deduct => {
                self.accumulated_ms = self.elapsed_ms(now).saturating_sub(seconds * 1000);
                self.resumed_at = self.running.then_some(now);
                self.watch.candidate_ms = 0;
            }
            Choice::Distract => {
                self.distractions += 1;
                self.distraction_reasons.push("暂时离开".into());
            }
        }
        true
    }
}

pub(super) fn tick(app: &AppHandle, store: &TimerStore) {
    let mut state = store.state.lock().unwrap_or_else(|p| p.into_inner());
    let now = now_ms();
    if !state.is_due(now) && state.sample_idle(now, system_idle_ms) {
        state.revision += 1;
        let snapshot = state.clone();
        drop(state);
        publish_timer(app, &snapshot);
    }
}

#[tauri::command]
pub fn timer_watch_idle(app: AppHandle, store: State<'_, TimerStore>, enabled: bool) {
    let mut state = store.state.lock().unwrap_or_else(|p| p.into_inner());
    let pending = state.idle_seconds;
    state.watch_idle(now_ms(), enabled);
    if pending != state.idle_seconds {
        state.revision += 1;
        let snapshot = state.clone();
        drop(state);
        publish_timer(&app, &snapshot);
    }
}

#[tauri::command]
pub fn timer_review_idle(
    app: AppHandle,
    store: State<'_, TimerStore>,
    started_at: u64,
    seconds: u64,
    choice: Choice,
) -> Result<TimerSnapshot, &'static str> {
    let mut state = store.state.lock().unwrap_or_else(|p| p.into_inner());
    if !state.review_idle(now_ms(), started_at, seconds, choice) {
        return Err("本轮计时已变化，请查看最新记录");
    }
    state.revision += 1;
    let snapshot = state.clone();
    drop(state);
    publish_timer(&app, &snapshot);
    Ok(snapshot)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::timer::{begin_round, FocusMode};

    fn running() -> TimerSnapshot {
        let mut s = TimerSnapshot::default();
        begin_round(&mut s, 1000, None, None, FocusMode::Pomodoro, 1500);
        s
    }

    #[test]
    fn opt_in_and_resume_limit_the_interval() {
        let mut s = running();
        assert!(!s.sample_idle(400_000, || panic!("disabled")));
        s.watch_idle(400_000, true);
        s.sample_idle(410_000, || Some(400_000));
        assert!(!s.sample_idle(415_000, || Some(0)));
        s.running = false;
        assert!(!s.sample_idle(800_000, || panic!("paused")));
        s.running = true;
        s.resumed_at = Some(800_000);
        s.sample_idle(810_000, || Some(500_000));
        assert!(!s.sample_idle(815_000, || Some(0)));
        s.sample_idle(1_120_000, || Some(300_000));
        s.sample_idle(1_125_000, || None);
        assert!(!s.sample_idle(1_130_000, || Some(0)));
    }

    #[test]
    fn only_return_prompts_and_only_once_per_decision() {
        for choice in [Choice::Deduct, Choice::Keep, Choice::Distract] {
            let mut s = running();
            s.watch_idle(1000, true);
            assert!(!s.sample_idle(305_000, || Some(300_000)));
            assert!(!s.sample_idle(310_000, || Some(305_000)));
            assert_eq!(s.idle_seconds, 0);
            assert!(s.sample_idle(315_000, || Some(200)));
            assert_eq!(s.elapsed_ms(315_000), 314_000);
            assert!(!s.review_idle(315_000, 999, 305, Choice::Deduct));
            let expected = match choice {
                Choice::Deduct => (9000, 0),
                Choice::Keep => (314_000, 0),
                Choice::Distract => (314_000, 1),
            };
            assert!(s.review_idle(315_000, 1000, 305, choice));
            assert_eq!((s.elapsed_ms(315_000), s.distractions), expected);
            assert!(!s.review_idle(315_000, 1000, 305, Choice::Deduct));
        }
    }

    #[test]
    fn completion_keeps_time_and_resets_the_next_round() {
        let mut s = running();
        s.watch_idle(1000, true);
        s.sample_idle(310_000, || Some(300_000));
        s.sample_idle(315_000, || Some(0));
        s.sample_idle(1_500_000, || Some(500_000));
        let done = s.close_round(1_600_000, true).unwrap();
        assert_eq!((done.elapsed_seconds, done.idle_seconds), (1500, 800));
        assert_eq!(s.idle_seconds, 0);
        assert_eq!(s.watch.candidate_ms, 0);
        assert!(s.watch.enabled_at.is_some());
        let mut old = serde_json::to_value(done).unwrap();
        old.as_object_mut().unwrap().remove("idleSeconds");
        assert_eq!(
            serde_json::from_value::<crate::timer::CompletedFocus>(old)
                .unwrap()
                .idle_seconds,
            0
        );
    }
}
