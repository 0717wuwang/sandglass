//! 常用目录只在本机保存。新增和换址只能经系统选目录，不能由前端传入授权路径。
use super::*;
use tauri_plugin_dialog::DialogExt;

fn registry(window: &WebviewWindow) -> Result<PathBuf, Failure> {
    if window.label() != "main" {
        return Err(Failure::Outside);
    }
    Ok(window
        .path()
        .app_data_dir()
        .map_err(|_| Failure::Unreadable)?
        .join("file-map.json"))
}

fn read(file: &Path) -> Result<Vec<String>, Failure> {
    match fs::read(file) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| Failure::Unreadable),
        Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(vec![]),
        Err(err) => Err(err.into()),
    }
}

fn display_path(resolved: &Path) -> Result<String, Failure> {
    #[cfg(windows)]
    let resolved = dunce::simplified(resolved);
    let name = resolved.to_str().ok_or(Failure::Outside)?;
    if name.trim() != name {
        return Err(Failure::Outside);
    }
    Ok(name.to_owned())
}

fn update(
    file: &Path,
    previous: Option<String>,
    picked: Option<PathBuf>,
) -> Result<Vec<String>, Failure> {
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = LOCK.lock().map_err(|_| Failure::Unreadable)?;
    let mut roots = read(file)?;
    if let Some(old) = previous {
        let index = roots
            .iter()
            .position(|p| *p == old)
            .ok_or(Failure::Changed)?;
        roots.remove(index);
    }
    if let Some(path) = picked {
        let next = display_path(&path.canonicalize()?)?;
        fs::read_dir(&next)?;
        roots.retain(|p| *p != next);
        roots.insert(0, next);
    }
    let parent = file.parent().ok_or(Failure::Outside)?;
    fs::create_dir_all(parent)?;
    let mut tmp = tempfile::NamedTempFile::new_in(parent)?;
    serde_json::to_writer(tmp.as_file_mut(), &roots).map_err(|_| Failure::Unreadable)?;
    tmp.as_file().sync_all()?;
    tmp.persist(file).map_err(|e| Failure::from(e.error))?;
    Ok(roots)
}

pub(super) async fn resolve(window: &WebviewWindow, target: &Target) -> Result<PathBuf, Failure> {
    let file = registry(window)?;
    if target.receipt.is_some() || target.copy || !target.project_id.is_empty() {
        return Err(Failure::Outside);
    }
    let root = target.root.clone();
    let relative = target.relative.clone();
    blocking(move || check(&file, &root, &relative)).await
}

fn check(file: &Path, root: &str, relative: &str) -> Result<PathBuf, Failure> {
    if !read(file)?.iter().any(|path| path == root) {
        return Err(Failure::Outside);
    }
    let path = Path::new(root).canonicalize()?;
    if display_path(&path)? != root {
        return Err(Failure::Changed);
    }
    checked_under(path, relative, "folder")
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Operation {
    List,
    Pick,
    Remove,
}

#[tauri::command]
pub async fn file_map_roots(
    window: WebviewWindow,
    operation: Operation,
    previous: Option<String>,
) -> Result<Option<Vec<String>>, Failure> {
    let file = registry(&window)?;
    if matches!(operation, Operation::List) {
        return blocking(move || read(&file).map(Some)).await;
    }
    let picked = match operation {
        Operation::Pick => {
            let Some(folder) = blocking(move || {
                Ok(window
                    .dialog()
                    .file()
                    .set_title("选择文件地图目录")
                    .blocking_pick_folder())
            })
            .await?
            else {
                return Ok(None);
            };
            Some(folder.into_path().map_err(|_| Failure::Outside)?)
        }
        _ if previous.is_some() => None,
        _ => return Err(Failure::Outside),
    };
    let _write = crate::updater::WRITES.read().await;
    blocking(move || update(&file, previous, picked).map(Some)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grant_is_exact_deduplicated_and_revocable_without_deleting_files() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("file-map.json");
        let a = tmp.path().join("论文 草稿");
        let b = tmp.path().join("论文 草稿二");
        fs::create_dir_all(a.join("子目录")).unwrap();
        fs::create_dir(&b).unwrap();
        fs::write(a.join("子目录/a.txt"), b"test").unwrap();
        let root = update(&file, None, Some(a.clone())).unwrap().remove(0);
        assert_eq!(update(&file, None, Some(a.clone())).unwrap().len(), 1);
        assert!(check(&file, &root, "子目录/a.txt").unwrap().is_file());
        assert_eq!(check(&file, &root, "../论文 草稿二"), Err(Failure::Outside));
        assert_eq!(
            check(
                &file,
                &display_path(&b.canonicalize().unwrap()).unwrap(),
                ""
            ),
            Err(Failure::Outside)
        );
        assert!(update(&file, Some(root.clone()), Some(a.join("unknown"))).is_err());
        assert!(check(&file, &root, "").is_ok());
        let second = update(&file, Some(root.clone()), Some(b))
            .unwrap()
            .remove(0);
        assert_eq!(check(&file, &root, ""), Err(Failure::Outside));
        assert!(update(&file, Some(second), None).unwrap().is_empty());
        assert!(a.join("子目录/a.txt").is_file());
    }

    #[cfg(unix)]
    #[test]
    fn swapped_root_or_linked_descendant_cannot_expand_scope() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("roots");
        let folder = tmp.path().join("folder");
        fs::create_dir(&folder).unwrap();
        let root = update(&file, None, Some(folder.clone())).unwrap().remove(0);
        std::os::unix::fs::symlink(tmp.path(), folder.join("outside")).unwrap();
        assert_eq!(check(&file, &root, "outside"), Err(Failure::Outside));
        fs::rename(&folder, tmp.path().join("old")).unwrap();
        std::os::unix::fs::symlink(tmp.path(), &folder).unwrap();
        assert_eq!(check(&file, &root, ""), Err(Failure::Changed));
    }
}
