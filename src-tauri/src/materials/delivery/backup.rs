use super::*;

async fn referenced(window: &WebviewWindow) -> Result<HashSet<String>, Failure> {
    let db = crate::database::database_url(window.app_handle()).map_err(|_| Failure::Unreadable)?;
    let mut conn = SqliteConnection::connect(&db)
        .await
        .map_err(|_| Failure::Unreadable)?;
    // 快照不存在或读取失败时不能把所有副本视为孤立文件。
    let snapshot: String =
        sqlx::query_scalar("SELECT value FROM sandglass_kv WHERE key='snapshot'")
            .fetch_one(&mut conn)
            .await
            .map_err(|_| Failure::Unreadable)?;
    manifest(&snapshot)
}

pub(super) fn manifest(snapshot: &str) -> Result<HashSet<String>, Failure> {
    let data: serde_json::Value =
        serde_json::from_str(snapshot).map_err(|_| Failure::Unreadable)?;
    let mut hashes = HashSet::new();
    for p in data["projects"].as_array().ok_or(Failure::Unreadable)? {
        if let Some(versions) = p.get("materialVersions") {
            for version in versions.as_array().ok_or(Failure::Corrupt)? {
                let file = &version["file"];
                if file["kept"] == true {
                    let hash = file["sha256"].as_str().ok_or(Failure::Corrupt)?;
                    check_key(hash)?;
                    hashes.insert(hash.into());
                }
            }
        }
        for d in p["deliverables"].as_array().ok_or(Failure::Unreadable)? {
            let Some(history) = d.get("records") else {
                continue;
            };
            for r in history.as_array().ok_or(Failure::Corrupt)? {
                for m in r["materials"].as_array().ok_or(Failure::Unreadable)? {
                    if m["kept"] == true {
                        let hash = m["sha256"].as_str().ok_or(Failure::Corrupt)?;
                        check_key(hash)?;
                        hashes.insert(hash.into());
                    }
                }
            }
        }
    }
    Ok(hashes)
}

pub(super) fn transfer(from: &Path, to: &Path, hash: &str, restore: bool) -> Result<(), Failure> {
    let source = existing(from, hash)?;
    let meta = stamp(&fs::symlink_metadata(&source)?)?;
    let (actual, temp) = stage(to, &source, meta, &AtomicBool::new(false))?;
    if hash != actual {
        return Err(Failure::Corrupt);
    }
    // 只允许用通过摘要校验的备份修复受管目录中的损坏副本。
    if restore {
        if let Ok(path) = existing(to, hash) {
            if verify_copy(&path) == Err(Failure::Corrupt) {
                temp.persist(path).map_err(|e| Failure::from(e.error))?;
                return Ok(());
            }
        }
    }
    commit(to, hash, temp, &AtomicBool::new(false)).map(|_| ())
}

#[tauri::command]
pub async fn transfer_copies(
    window: WebviewWindow,
    restore: bool,
) -> Result<Option<Vec<String>>, Failure> {
    let _write = crate::updater::WRITES.read().await;
    let dir = directory(&window)?;
    let hashes = referenced(&window).await?;
    blocking(move || {
        let title = if restore {
            "选择 Sandglass-Copies 副本备份目录"
        } else {
            "选择存放 Sandglass-Copies 的文件夹"
        };
        let Some(folder) = window
            .dialog()
            .file()
            .set_title(title)
            .blocking_pick_folder()
        else {
            return Ok(None);
        };
        let folder = folder
            .into_path()
            .map_err(|_| Failure::Outside)?
            .canonicalize()?;
        let backup = if restore && folder.ends_with(BACKUP) {
            folder
        } else {
            folder.join(BACKUP)
        };
        if backup == dir || backup.starts_with(&dir) {
            return Err(Failure::Outside);
        }
        let (from, to) = if restore {
            (&backup, &dir)
        } else {
            (&dir, &backup)
        };
        Ok(Some(
            hashes
                .into_iter()
                .filter(|hash| transfer(from, to, hash, restore).is_err())
                .collect(),
        ))
    })
    .await
}

#[derive(Serialize)]
pub struct Unused {
    hash: String,
    size: u64,
}

pub(super) fn unused(dir: &Path, keep: &HashSet<String>) -> Result<Vec<Unused>, Failure> {
    if !dir.try_exists()? {
        return Ok(Vec::new());
    }
    checked_dir(dir)?;
    let mut list = Vec::new();
    for entry in fs::read_dir(dir)? {
        let file = entry?;
        let hash = file.file_name().to_string_lossy().into_owned();
        if check_key(&hash).is_ok() && !keep.contains(&hash) && file.file_type()?.is_file() {
            list.push(Unused {
                hash,
                size: file.metadata()?.len(),
            });
        }
    }
    Ok(list)
}

#[tauri::command]
pub async fn unused_copies(window: WebviewWindow) -> Result<Vec<Unused>, Failure> {
    let dir = directory(&window)?;
    let keep = referenced(&window).await?;
    blocking(move || unused(&dir, &keep)).await
}

#[tauri::command]
pub async fn clean_copies(
    window: WebviewWindow,
    hashes: HashSet<String>,
) -> Result<usize, Failure> {
    let _write = crate::updater::WRITES.read().await;
    let dir = directory(&window)?;
    let keep = referenced(&window).await?;
    blocking(move || {
        let jobs = JOBS.lock().map_err(|_| Failure::Unreadable)?;
        if !jobs.is_empty() {
            return Err(Failure::Changed);
        }
        remove_unused(&dir, &keep, &hashes)
    })
    .await
}

pub(super) fn remove_unused(
    dir: &Path,
    keep: &HashSet<String>,
    hashes: &HashSet<String>,
) -> Result<usize, Failure> {
    let mut count = 0;
    for item in unused(dir, keep)? {
        if hashes.contains(&item.hash) {
            fs::remove_file(existing(dir, &item.hash)?)?;
            count += 1;
        }
    }
    Ok(count)
}
