//! 本地备份：数据目录下的 `backups/` 里存 JSON 快照（与「导出备份」同格式）。
//!
//! - `daily-YYYY-MM-DD.json`：每天第一次打开（或跨过午夜）时存一份，保留最近 7 份
//! - `manual-<日期-时分秒>-<UUID>.json`：用户手动保存，不参与自动轮换
//! - `before-<动作>-YYYY-MM-DD-HHMMSS.json`：导入 / 清空 / 恢复演示等覆盖性操作前存一份，几类合在一起按时间保留最近 5 份
//!
//! 文件名由前端给出日期戳（本地时区），这里只做白名单校验，防止路径穿越。

use serde::Serialize;
use std::fs;
use std::path::PathBuf;
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Manager};

const KEEP_DAILY: usize = 7;
const KEEP_SAFETY: usize = 5;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupEntry {
    name: String,
    size: u64,
    modified_ms: u64,
}

fn backups_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法定位应用数据目录：{e}"))?
        .join("backups");
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建备份目录：{e}"))?;
    Ok(dir)
}

/// 只允许已知备份前缀、小写字母 / 数字 / 连字符和 .json 后缀
fn valid_name(name: &str) -> bool {
    let Some(stem) = name.strip_suffix(".json") else {
        return false;
    };
    !stem.is_empty()
        && stem.len() <= 64
        && stem.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        && (stem.starts_with("daily-") || stem.starts_with("before-") || stem.starts_with("manual-"))
}

/// 文件名里的时间戳（可直接字典序比较）：`daily-<日期>` 取日期，`before-<动作>-<日期-时分秒>` 跳过动作
fn stamp(name: &str) -> &str {
    let stem = name.strip_suffix(".json").unwrap_or(name);
    if let Some(rest) = stem.strip_prefix("before-") {
        return rest.split_once('-').map_or(rest, |(_, stamp)| stamp);
    }
    stem.strip_prefix("daily-").unwrap_or(stem)
}

/// 同一类备份按时间戳只保留最新的 `keep` 份（不能按完整文件名排：`before-clear` 会排在 `before-reset` 前面）
fn prune_names(mut names: Vec<String>, keep: usize) -> Vec<String> {
    names.sort_by(|a, b| stamp(a).cmp(stamp(b)).then_with(|| a.cmp(b)));
    let excess = names.len().saturating_sub(keep);
    names.into_iter().take(excess).collect()
}

fn prune(dir: &PathBuf) {
    let Ok(read) = fs::read_dir(dir) else { return };
    let names: Vec<String> = read
        .filter_map(|e| e.ok()?.file_name().into_string().ok())
        .filter(|n| valid_name(n))
        .collect();
    let daily: Vec<String> = names.iter().filter(|n| n.starts_with("daily-")).cloned().collect();
    let safety: Vec<String> = names.iter().filter(|n| n.starts_with("before-")).cloned().collect();
    for name in prune_names(daily, KEEP_DAILY).into_iter().chain(prune_names(safety, KEEP_SAFETY)) {
        let _ = fs::remove_file(dir.join(name));
    }
}

#[tauri::command]
pub fn backup_write(app: AppHandle, name: String, contents: String) -> Result<String, String> {
    let _write = crate::updater::WRITES.try_read().map_err(|_| "正在安装更新")?;
    if !valid_name(&name) {
        return Err("备份文件名不合法".into());
    }
    let dir = backups_dir(&app)?;
    let target = dir.join(&name);
    // 先写临时文件再改名，避免写到一半崩溃留下半截备份
    let tmp = dir.join(format!(".{name}.tmp"));
    fs::write(&tmp, contents).map_err(|e| format!("写入备份失败：{e}"))?;
    fs::rename(&tmp, &target).map_err(|e| format!("保存备份失败：{e}"))?;
    prune(&dir);
    Ok(target.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn backup_list(app: AppHandle) -> Result<Vec<BackupEntry>, String> {
    let dir = backups_dir(&app)?;
    let mut out: Vec<BackupEntry> = fs::read_dir(&dir)
        .map_err(|e| format!("读取备份目录失败：{e}"))?
        .filter_map(|e| {
            let e = e.ok()?;
            let name = e.file_name().into_string().ok()?;
            if !valid_name(&name) {
                return None;
            }
            let meta = e.metadata().ok()?;
            let modified_ms = meta
                .modified()
                .ok()?
                .duration_since(UNIX_EPOCH)
                .ok()?
                .as_millis() as u64;
            Some(BackupEntry { name, size: meta.len(), modified_ms })
        })
        .collect();
    out.sort_by(|a, b| b.modified_ms.cmp(&a.modified_ms));
    Ok(out)
}

#[tauri::command]
pub fn backup_read(app: AppHandle, name: String) -> Result<String, String> {
    if !valid_name(&name) {
        return Err("备份文件名不合法".into());
    }
    fs::read_to_string(backups_dir(&app)?.join(name)).map_err(|e| format!("读取备份失败：{e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_whitelisted() {
        assert!(valid_name("daily-2026-11-27.json"));
        assert!(valid_name("manual-2026-12-05-113025-93e70ad1-87bc-42dd-948f-969672db1000.json"));
        assert!(valid_name("before-import-2026-11-27-143005.json"));
        assert!(!valid_name("../sandglass.db"));
        assert!(!valid_name("daily-2026-11-27.json/../../x.json"));
        assert!(!valid_name("other-2026.json"));
        assert!(!valid_name("daily-2026-11-27.txt"));
        assert!(!valid_name("Daily-2026.json"));
    }

    #[test]
    fn prune_drops_oldest_beyond_keep() {
        let names: Vec<String> = (1..=9).map(|d| format!("daily-2026-11-0{d}.json")).collect();
        let dropped = prune_names(names, 7);
        assert_eq!(dropped, vec!["daily-2026-11-01.json".to_string(), "daily-2026-11-02.json".to_string()]);
    }

    /// 清空、导入、重置三类合在一起按时间保留：新写的清空备份不能因为文件名排在前面被删掉
    #[test]
    fn prune_keeps_newest_safety_backup_across_kinds() {
        let mut names: Vec<String> = (1..=5).map(|d| format!("before-reset-2026-11-2{d}-120000.json")).collect();
        names.push("before-clear-2026-12-01-090000.json".into());
        let dropped = prune_names(names, KEEP_SAFETY);
        assert_eq!(dropped, vec!["before-reset-2026-11-21-120000.json".to_string()]);
    }

    #[test]
    fn prune_on_disk_keeps_the_new_clear_backup() {
        let unique = std::time::SystemTime::now().duration_since(UNIX_EPOCH).expect("clock").as_nanos();
        let dir = std::env::temp_dir().join(format!("sandglass-backups-{}-{unique}", std::process::id()));
        fs::create_dir_all(&dir).expect("create dir");
        for d in 1..=5 {
            fs::write(dir.join(format!("before-reset-2026-11-2{d}-120000.json")), "{}").expect("write");
        }
        let cleared = "before-clear-2026-12-01-090000.json";
        let manual = "manual-2026-11-01-120000-test.json";
        fs::write(dir.join(manual), "{}").expect("manual backup");
        fs::write(dir.join(cleared), r#"{"projects":[{"id":"p1"}]}"#).expect("write");
        for d in 1..=8 {
            fs::write(dir.join(format!("daily-2026-11-0{d}.json")), "{}").expect("write");
        }

        prune(&dir);

        let left: Vec<String> = fs::read_dir(&dir)
            .expect("read dir")
            .map(|e| e.expect("entry").file_name().into_string().expect("utf8"))
            .collect();
        assert!(left.contains(&cleared.to_string()));
        assert!(left.contains(&manual.to_string()));
        assert_eq!(fs::read_to_string(dir.join(cleared)).expect("read"), r#"{"projects":[{"id":"p1"}]}"#);
        assert!(!left.contains(&"before-reset-2026-11-21-120000.json".to_string()));
        assert_eq!(left.iter().filter(|n| n.starts_with("before-")).count(), KEEP_SAFETY);
        assert_eq!(left.iter().filter(|n| n.starts_with("daily-")).count(), KEEP_DAILY);
        assert!(!left.contains(&"daily-2026-11-01.json".to_string()));
        fs::remove_dir_all(&dir).expect("cleanup");
    }
}
