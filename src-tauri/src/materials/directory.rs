use super::Failure;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::Path,
    time::{Duration, Instant, UNIX_EPOCH},
};

#[derive(Serialize)]
pub struct Entry {
    pub name: String,
    pub relative: String,
    pub folder: bool,
    pub modified: u64,
    pub size: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}
#[derive(Serialize)]
pub struct Listing {
    pub entries: Vec<Entry>,
    pub more: bool,
    pub partial: bool,
}

fn entry(root: &Path, item: fs::DirEntry) -> Option<Entry> {
    let name = item.file_name().into_string().ok()?;
    if name.starts_with('.') {
        return None;
    }
    // DirEntry::metadata 不跟随符号链接，也跳过套接字等特殊文件。
    let meta = item.metadata().ok()?;
    if super::is_link(&meta) || (!meta.is_file() && !meta.is_dir()) {
        return None;
    }
    let relative = item.path().strip_prefix(root).ok()?.to_str()?.to_owned();
    #[cfg(windows)]
    let relative = relative.replace('\\', "/");
    let modified = meta
        .modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    Some(Entry {
        name,
        relative,
        folder: meta.is_dir(),
        size: meta.len(),
        source: None,
        modified,
    })
}

fn order(a: &Entry, b: &Entry) -> std::cmp::Ordering {
    b.folder
        .cmp(&a.folder)
        .then_with(|| b.modified.cmp(&a.modified))
        .then_with(|| a.relative.cmp(&b.relative))
}

pub fn list(root: &Path, offset: usize) -> Result<Listing, Failure> {
    const PAGE: usize = 200;
    let mut entries = Vec::new();
    let mut partial = false;
    for (n, item) in fs::read_dir(root)?.enumerate() {
        if n >= 50_000 {
            partial = true;
            break;
        }
        if let Some(row) = entry(root, item?) {
            entries.push(row);
        }
    }
    // 只对当前这一批排序。大目录也只返回一页，不在前端积累已翻过的行。
    let end = offset.saturating_add(PAGE);
    let more = entries.len() > end;
    if more {
        entries.select_nth_unstable_by(end, order);
        entries.truncate(end);
    }
    if offset > 0 && offset < entries.len() {
        entries.select_nth_unstable_by(offset, order);
    }
    let mut entries = entries.split_off(offset.min(entries.len()));
    // 只对返回页的路径做摘要，用于本机核对基准，不读取文件内容。
    for file in entries.iter_mut().filter(|e| !e.folder) {
        let path = root.join(&file.relative);
        let hash = Sha256::digest(path.as_os_str().as_encoded_bytes());
        file.source = Some(format!("{hash:x}"));
    }
    entries.sort_unstable_by(order);
    Ok(Listing {
        entries,
        more,
        partial,
    })
}

// 广度优先，先看根目录。同名文件用相对位置区分，不跟进依赖和构建目录。
pub fn recent(root: &Path) -> Result<Listing, Failure> {
    let mut dirs = std::collections::VecDeque::from([(root.to_path_buf(), 0)]);
    let mut entries = Vec::with_capacity(6);
    let mut partial = false;
    let start = Instant::now();
    let mut visited = 0;
    'scan: while let Some((dir, depth)) = dirs.pop_front() {
        if depth > 0
            && !dir
                .canonicalize()
                .is_ok_and(|p| p == dir && p.starts_with(root))
        {
            partial = true;
            continue;
        }
        let files = match fs::read_dir(dir) {
            Ok(items) => items,
            Err(e) if depth == 0 => return Err(e.into()),
            Err(_) => {
                partial = true;
                continue;
            }
        };
        for file in files {
            visited += 1;
            if visited > 5000 || start.elapsed() > Duration::from_millis(500) {
                partial = true;
                break 'scan;
            }
            let Ok(file) = file else {
                partial = true;
                continue;
            };
            let Some(row) = entry(root, file) else {
                continue;
            };
            if row.folder {
                if depth < 2
                    && !matches!(
                        row.name.as_str(),
                        "node_modules"
                            | "dist"
                            | "build"
                            | "target"
                            | "__pycache__"
                            | "vendor"
                            | "Pods"
                            | "venv"
                    )
                {
                    dirs.push_back((root.join(row.relative), depth + 1));
                }
            } else {
                let pos = entries.partition_point(|old| order(old, &row).is_lt());
                if pos < 5 {
                    entries.insert(pos, row);
                    entries.truncate(5);
                }
            }
        }
    }
    Ok(Listing {
        entries,
        more: false,
        partial,
    })
}
