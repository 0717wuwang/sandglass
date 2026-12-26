//! 单次定稿导出。原件和副本仅从已保存的交付记录解析，重新定位只对当前打包有效。
use super::*;
use zip::{write::SimpleFileOptions, ZipWriter};

const LIST: &str = "交付清单.md";

#[derive(Deserialize)]
struct Material {
    id: String,
    kind: String,
    value: String,
    sha256: Option<String>,
    #[serde(default)]
    kept: bool,
}

#[derive(Deserialize, Serialize, Debug, PartialEq, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum Source {
    Copy,
    Original,
    Located,
}

#[derive(Deserialize)]
pub struct Selection {
    id: String,
    source: Source,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Action {
    Check,
    Locate {
        id: String,
    },
    Export {
        files: Vec<Selection>,
        manifest: bool,
        title: String,
    },
}

#[derive(Serialize)]
pub struct Row {
    id: String,
    name: String,
    source: Option<Source>,
    error: Option<Failure>,
}

// 仅保存主窗口最近一次选择的替代位置，不接受前端传入的路径。
type Locations = HashMap<String, PathBuf>;
static PICKS: LazyLock<Mutex<(String, Locations)>> = LazyLock::new(Mutex::default);

async fn materials(
    db: &str,
    project: &str,
    card: &str,
    receipt: &str,
) -> Result<Vec<Material>, Failure> {
    let mut conn = SqliteConnection::connect(db)
        .await
        .map_err(|_| Failure::Unreadable)?;
    let raw: String = sqlx::query_scalar(
        "SELECT json_extract(r.value,'$.materials') FROM sandglass_kv k,
        json_each(k.value,'$.projects') p, json_each(p.value,'$.deliverables') d,
        json_each(d.value,'$.records') r WHERE k.key='snapshot' AND p.value->>'id'=?
        AND d.value->>'id'=? AND r.value->>'id'=? LIMIT 1",
    )
    .bind(project)
    .bind(card)
    .bind(receipt)
    .fetch_optional(&mut conn)
    .await
    .map_err(|_| Failure::Unreadable)?
    .ok_or(Failure::Changed)?;
    let mut items: Vec<Material> = serde_json::from_str(&raw).map_err(|_| Failure::Changed)?;
    items.retain(|m| matches!(m.kind.as_str(), "file" | "path"));
    let mut ids = HashSet::new();
    if items.is_empty() || items.iter().any(|m| !ids.insert(&m.id)) {
        return Err(Failure::Changed);
    }
    Ok(items)
}

fn flat_name(value: &str, used: &mut HashSet<String>) -> String {
    let base = value.rsplit(['/', '\\']).next().unwrap_or("");
    let clean = base.replace(|c: char| c.is_control() || r#"<>:"|?*`"#.contains(c), "_");
    let clean = clean.trim_matches([' ', '.']);
    let clean = if clean.is_empty() { "文件" } else { clean };
    let (stem, ext) = match clean.rfind('.') {
        Some(index) if clean.len() - index <= 24 => clean.split_at(index),
        _ => (clean, ""),
    };
    // 为扩展名、同名序号和导出的后缀留出空间，兼容按字节限制长度的文件系统。
    let mut stem = stem.chars().take(68).collect::<String>();
    while stem.len() > 204 {
        stem.pop();
    }
    let first = stem
        .split('.')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_uppercase();
    if matches!(first.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (first.starts_with("COM") || first.starts_with("LPT"))
            && first.len() == 4
            && first.as_bytes()[3].is_ascii_digit()
    {
        stem.insert(0, '_');
    }
    let mut candidate = format!("{stem}{ext}");
    let mut n = 2;
    use unicode_normalization::UnicodeNormalization;
    while !used.insert(candidate.to_lowercase().nfc().collect()) {
        candidate = format!("{stem} ({n}){ext}");
        n += 1;
    }
    candidate
}

impl Material {
    fn hash(&self) -> Result<&str, Failure> {
        let hash = self.sha256.as_deref().ok_or(Failure::Unsupported)?;
        check_key(hash)?;
        Ok(hash)
    }
    fn path(&self, dir: &Path, loc: &Locations, source: Source) -> Result<PathBuf, Failure> {
        match source {
            Source::Copy if self.kept => existing(dir, self.hash()?),
            Source::Original => {
                let bound =
                    crate::desktop::local_path(&self.value).map_err(|_| Failure::Outside)?;
                checked_path(&bound, "", "file")
            }
            Source::Located => checked_path(loc.get(&self.id).ok_or(Failure::Missing)?, "", "file"),
            _ => Err(Failure::Outside),
        }
    }
    fn checked_read(
        &self,
        path: &Path,
        writer: &mut impl Write,
        stop: &AtomicBool,
    ) -> Result<(), Failure> {
        let hash = self.hash()?;
        let expected = stamp(&fs::symlink_metadata(path)?)?;
        if read_file(path, expected, writer, stop)? != hash {
            return Err(Failure::Changed);
        }
        Ok(())
    }
    fn check(&self, dir: &Path, loc: &Locations, stop: &AtomicBool) -> Result<Source, Failure> {
        self.hash()?;
        for source in [Source::Copy, Source::Located, Source::Original] {
            cancelled(stop)?;
            let check = self
                .path(dir, loc, source)
                .and_then(|path| self.checked_read(&path, &mut io::sink(), stop));
            match check {
                Ok(()) => return Ok(source),
                Err(e) if source == Source::Original => return Err(e),
                _ => {}
            }
        }
        Err(Failure::Missing)
    }
}

struct Entry<'a> {
    file: &'a Material,
    name: String,
    path: PathBuf,
}

fn archive(
    dest: &Path,
    items: Vec<Entry<'_>>,
    manifest: bool,
    stop: &AtomicBool,
) -> Result<(), Failure> {
    if items.is_empty() {
        return Err(Failure::Changed);
    }
    let parent = dest.parent().ok_or(Failure::Outside)?;
    let temp = NamedTempFile::new_in(parent)?;
    let mut zip = ZipWriter::new(temp);
    let mut list = String::from("# 交付清单\n\n");
    for entry in items {
        cancelled(stop)?;
        let options = SimpleFileOptions::default()
            .large_file(fs::metadata(&entry.path)?.len() >= u32::MAX as u64);
        zip.start_file(&entry.name, options)
            .map_err(io::Error::from)?;
        // 只核验实际写入的字节，核对界面打开后又被修改的原件不能入包。
        entry.file.checked_read(&entry.path, &mut zip, stop)?;
        list.push_str(&format!("- `{}`\n", entry.name));
    }
    if manifest {
        zip.start_file(LIST, SimpleFileOptions::default())
            .map_err(io::Error::from)?;
        zip.write_all(list.as_bytes())?;
    }
    let temp = zip.finish().map_err(io::Error::from)?;
    temp.as_file().sync_all()?;
    cancelled(stop)?;
    temp.persist_noclobber(dest).map_err(|e| {
        if e.error.kind() == io::ErrorKind::AlreadyExists {
            Failure::Exists
        } else {
            e.error.into()
        }
    })?;
    Ok(())
}

fn run(
    window: &WebviewWindow,
    dir: &Path,
    session: &str,
    files: Vec<Material>,
    action: Action,
    stop: &AtomicBool,
) -> Result<Vec<Row>, Failure> {
    cancelled(stop)?;
    let mut names = HashSet::from([LIST.to_lowercase()]);
    let named = files.iter().map(|m| (m, flat_name(&m.value, &mut names)));
    let locations = {
        let picks = PICKS.lock().map_err(|_| Failure::Unreadable)?;
        if picks.0 == session {
            picks.1.clone()
        } else {
            Locations::new()
        }
    };
    match action {
        Action::Check => named
            .map(|(m, name)| {
                let result = m.check(dir, &locations, stop);
                cancelled(stop)?;
                Ok(Row {
                    id: m.id.clone(),
                    name,
                    source: result.as_ref().ok().copied(),
                    error: result.err(),
                })
            })
            .collect(),
        Action::Locate { id } => {
            let (m, name) = named
                .into_iter()
                .find(|(m, _)| m.id == id)
                .ok_or(Failure::Changed)?;
            m.hash()?;
            let selected = window
                .dialog()
                .file()
                .set_title("选择与交付时内容一致的文件")
                .blocking_pick_file()
                .ok_or(Failure::Cancelled)?;
            let path = checked_path(
                &selected.into_path().map_err(|_| Failure::Outside)?,
                "",
                "file",
            )?;
            m.checked_read(&path, &mut io::sink(), stop)?;
            let mut picks = PICKS.lock().map_err(|_| Failure::Unreadable)?;
            cancelled(stop)?;
            if picks.0 != session {
                *picks = (session.into(), Locations::new())
            }
            picks.1.insert(id.clone(), path);
            Ok(vec![Row {
                id,
                name,
                source: Some(Source::Located),
                error: None,
            }])
        }
        Action::Export {
            files,
            manifest,
            title,
        } => {
            let mut entries = Vec::new();
            let mut chosen: HashMap<_, _> = files.into_iter().map(|f| (f.id, f.source)).collect();
            for (file, name) in named {
                if let Some(source) = chosen.remove(&file.id) {
                    let path = file.path(dir, &locations, source)?;
                    entries.push(Entry { file, name, path });
                }
            }
            if !chosen.is_empty() || entries.is_empty() {
                return Err(Failure::Changed);
            }
            let selected = window
                .dialog()
                .file()
                .set_title("打包交付")
                .set_file_name(format!(
                    "{}-定稿.zip",
                    flat_name(&title, &mut HashSet::new())
                ))
                .add_filter("ZIP 压缩包", &["zip"])
                .blocking_save_file()
                .ok_or(Failure::Cancelled)?;
            let mut dest = selected.into_path().map_err(|_| Failure::Outside)?;
            if !dest
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("zip"))
            {
                dest.as_mut_os_string().push(".zip");
            }
            let parent = dest.parent().ok_or(Failure::Outside)?.canonicalize()?;
            if dir.exists() && parent.starts_with(dir.canonicalize()?) {
                return Err(Failure::Outside);
            }
            archive(&dest, entries, manifest, stop)?;
            Ok(vec![])
        }
    }
}

#[tauri::command]
pub async fn package_delivery(
    window: WebviewWindow,
    project_id: String,
    card_id: String,
    receipt: String,
    job: String,
    session: String,
    action: Action,
) -> Result<Vec<Row>, Failure> {
    let _write = crate::updater::WRITES.read().await;
    let dir = directory(&window)?;
    let db = crate::database::database_url(window.app_handle()).map_err(|_| Failure::Unreadable)?;
    let stop = Arc::new(AtomicBool::new(false));
    JOBS.lock()
        .map_err(|_| Failure::Unreadable)?
        .insert(job.clone(), stop.clone());
    let result = async {
        let files = materials(&db, &project_id, &card_id, &receipt).await?;
        blocking(move || run(&window, &dir, &session, files, action, &stop)).await
    }
    .await;
    JOBS.lock().map_err(|_| Failure::Unreadable)?.remove(&job);
    result
}

#[tauri::command]
pub fn clear_package_locations(window: WebviewWindow, session: String) -> Result<(), Failure> {
    directory(&window)?;
    let mut picks = PICKS.lock().map_err(|_| Failure::Unreadable)?;
    if picks.0 == session {
        *picks = Default::default();
    }
    Ok(())
}

#[cfg(test)]
#[path = "package_tests.rs"]
mod tests;
