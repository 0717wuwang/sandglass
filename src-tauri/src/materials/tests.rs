use super::*;

struct Scratch(PathBuf);
impl Scratch {
    fn new() -> Self {
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&path).unwrap();
        Self(path.canonicalize().unwrap())
    }
}
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn relocation_matches_only_the_requested_relative_file_or_folder() {
    let d = Scratch::new();
    let folder = d.0.join("报告");
    fs::create_dir(&folder).unwrap();
    fs::write(folder.join("图.jpg"), b"test").unwrap();
    assert!(matches!(
        match_location(&d.0, ""),
        LocationMatch::Found { folder: true, .. }
    ));
    assert!(matches!(
        match_location(&d.0, "报告/图.jpg"),
        LocationMatch::Found { folder: false, .. }
    ));
    assert!(matches!(
        match_location(&d.0, "报告"),
        LocationMatch::Found { folder: true, .. }
    ));
    assert!(matches!(
        match_location(&d.0, "图.jpg"),
        LocationMatch::Missing
    ));
    assert!(matches!(
        match_location(&d.0, "../图.jpg"),
        LocationMatch::Unavailable
    ));
    assert!(matches!(
        match_location(&d.0, folder.to_str().unwrap()),
        LocationMatch::Unavailable
    ));
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&folder, d.0.join("链接")).unwrap();
        assert!(matches!(
            match_location(&d.0, "链接/图.jpg"),
            LocationMatch::Unavailable
        ));
    }
}

#[test]
fn only_current_binding_of_the_selected_project_is_accepted() {
    let d = Scratch::new();
    let path = d.0.join("资料 %20.db");
    let url = format!("{}?mode=rwc", crate::database::sqlite_url(&path));
    tauri::async_runtime::block_on(async {
        let mut db = SqliteConnection::connect(&url).await.unwrap();
        assert!(path.is_file());
        sqlx::query("CREATE TABLE sandglass_kv (key TEXT, value TEXT)")
            .execute(&mut db)
            .await
            .unwrap();
        sqlx::query("INSERT INTO sandglass_kv VALUES('snapshot', ?)")
            .bind(r#"{"projects":[{"id":"p","localPaths":[{"id":"m","kind":"folder","path":"/old"}]}]}"#)
            .execute(&mut db).await.unwrap();
        let mut target = Target {
            project_id: "p".into(),
            id: "m".into(),
            root: "/old".into(),
            relative: String::new(),
            copy: false,
            map_root: false,
            receipt: None,
        };
        assert_eq!(target.binding(&url).await.unwrap(), "folder");
        target.project_id = "other".into();
        assert_eq!(target.binding(&url).await, Err(Failure::Changed));
        target.project_id = "p".into();
        target.root = "/new".into();
        assert_eq!(target.binding(&url).await, Err(Failure::Changed));
    });
}

#[test]
fn browse_only_visible_descendants_of_bound_directory() {
    let d = Scratch::new();
    let root = d.0.join("资料");
    fs::create_dir(&root).unwrap();
    assert!(directory::list(&root, 0).unwrap().entries.is_empty());
    fs::write(root.join("论文.md"), "abc").unwrap();
    fs::write(root.join(".hidden"), "abc").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&d.0, root.join("link")).unwrap();
    assert_eq!(directory::list(&root, 0).unwrap().entries.len(), 1);
    for path in ["/", "../资料", ".hidden", "./论文.md"] {
        assert_eq!(checked_path(&root, path, "folder"), Err(Failure::Outside));
    }
    #[cfg(unix)]
    assert_eq!(checked_path(&root, "link", "folder"), Err(Failure::Outside));
    assert_eq!(
        checked_path(&root, "论文.md", "path").unwrap(),
        root.join("论文.md")
    );
    assert_eq!(checked_path(&root, "", "file"), Err(Failure::Changed));
    assert_eq!(checked_path(&root, "gone", "folder"), Err(Failure::Missing));
    assert_eq!(
        Failure::from(io::Error::from(io::ErrorKind::PermissionDenied)),
        Failure::Denied
    );
}

#[cfg(windows)]
#[test]
fn windows_material_paths_and_junctions_stay_in_scope() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path().join("项目 A");
    let folder = root.join("资料");
    fs::create_dir_all(&folder).unwrap();
    let file = folder.join("报告 %.txt");
    fs::write(&file, "进度").unwrap();
    let link = root.join("linked");
    let status = std::process::Command::new("cmd.exe")
        .args(["/d", "/c", "mklink", "/J"]).arg(&link).arg(&folder).status().unwrap();
    assert!(status.success());
    assert_eq!(directory::list(&root, 0).unwrap().entries.len(), 1);
    for name in [r"linked\报告 %.txt", r"资料\..\报告 %.txt", r"资料\报告 %.txt:other", r"C:\other"] {
        assert_eq!(checked_path(&root, name, "folder"), Err(Failure::Outside));
    }
    let path = checked_path(&root, "资料/报告 %.txt", "folder").unwrap();
    assert_eq!(path, file.canonicalize().unwrap());
    assert!(matches!(text_preview(&path), Ok(ResultView::Text { text, .. }) if text == "进度"));
    assert_eq!(crate::desktop::local_path(r"~\资料").unwrap(), std::env::home_dir().unwrap().join("资料"));
    assert!(crate::desktop::local_path("C:relative").is_err());
}

#[test]
fn listing_does_not_require_a_preview_format() {
    let dir = Scratch::new();
    let files = [
        "README",
        "草图.psd",
        "测绘.tif",
        "相片.HEIC",
        "项目.zip",
        "说明.pdf",
        "data.xyz",
    ];
    for name in files {
        fs::write(dir.0.join(name), b"example").unwrap();
    }
    fs::write(dir.0.join(".hidden"), b"private").unwrap();
    let list = directory::list(&dir.0, 0).unwrap();
    assert_eq!(list.entries.len(), files.len());
    assert!(list.entries.iter().all(|item| item.size == 7));
    let keys: std::collections::HashSet<_> = list
        .entries
        .iter()
        .map(|item| item.source.as_ref().unwrap())
        .collect();
    assert_eq!(keys.len(), files.len());
    for name in files {
        assert!(list.entries.iter().any(|e| e.name == name && !e.folder));
    }
    assert_eq!(format(&dir.0.join("测绘.tif")), "unsupported");
    assert_eq!(format(&dir.0.join("说明.pdf")), "pdf");
}

#[test]
fn folder_first_and_bounded_pages() {
    let d = Scratch::new();
    fs::create_dir(d.0.join("z")).unwrap();
    for i in 0..400 {
        fs::write(d.0.join(i.to_string()), []).unwrap();
    }
    let list = directory::list(&d.0, 0).unwrap();
    assert!(list.more && list.entries[0].folder);
    assert_eq!(list.entries.len(), 200);
    let middle = directory::list(&d.0, 200).unwrap();
    assert!(middle.more);
    assert_eq!(middle.entries.len(), 200);
    let tail = directory::list(&d.0, 400).unwrap();
    assert!(!tail.more);
    assert_eq!(tail.entries.len(), 1);
    let names: std::collections::HashSet<_> = list
        .entries
        .iter()
        .chain(&middle.entries)
        .chain(&tail.entries)
        .map(|row| &row.relative)
        .collect();
    assert_eq!(names.len(), 401);
    assert!(directory::list(&d.0, usize::MAX)
        .unwrap()
        .entries
        .is_empty());
    assert!(!list
        .entries
        .iter()
        .any(|e| e.relative == tail.entries[0].relative));
}

#[test]
fn five_latest_files_have_distinct_paths_and_ignore_builds() {
    let d = Scratch::new();
    for (i, name) in [
        "0",
        "1",
        "2",
        "3",
        "4",
        "a/x",
        "b/y/x",
        "node_modules/x",
        ".git/x",
        "a/b/c/x",
    ]
    .iter()
    .enumerate()
    {
        let path = d.0.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::File::create(path)
            .unwrap()
            .set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(1000 + i as u64))
            .unwrap();
    }
    let list = directory::recent(&d.0).unwrap();
    assert_eq!(
        list.entries
            .iter()
            .map(|e| e.relative.as_str())
            .collect::<Vec<_>>(),
        ["b/y/x", "a/x", "4", "3", "2"]
    );
}

#[test]
fn text_is_bounded_and_utf8_safe() {
    let d = Scratch::new();
    let path = d.0.join("note.md");
    fs::write(&path, "文".repeat(50000)).unwrap();
    let ResultView::Text { text, truncated } = text_preview(&path).unwrap() else {
        panic!()
    };
    assert!(truncated && text.len() == 131070);
    fs::write(&path, b"a\0b").unwrap();
    assert!(matches!(text_preview(&path), Err(Failure::Unsupported)));
}

#[test]
fn video_seek_suffix_and_bad_range() {
    let d = Scratch::new();
    let path = d.0.join("clip.mp4");
    fs::write(&path, b"0123456789").unwrap();
    let file = fs::File::open(&path).unwrap();
    let get = |range: &str| {
        media::chunk(
            &file,
            &tauri::http::Request::builder()
                .header("Range", range)
                .body(vec![])
                .unwrap(),
        )
        .unwrap()
    };
    let r = get("bytes=3-5");
    assert_eq!(r.status(), 206);
    assert_eq!(r.headers()["content-range"], "bytes 3-5/10");
    assert_eq!(r.body(), b"345");
    assert_eq!(get("bytes=-2").body(), b"89");
    assert_eq!(get("bytes=10-").status(), 416);
    std::thread::scope(|scope| {
        for i in 0..8 {
            let get = &get;
            scope.spawn(move || {
                for _ in 0..100 {
                    assert_eq!(get(&format!("bytes={i}-{i}")).body(), &[b'0' + i]);
                }
            });
        }
    });
    fs::OpenOptions::new()
        .write(true)
        .open(&path)
        .unwrap()
        .set_len(10_000_000)
        .unwrap();
    assert_eq!(get("bytes=0-").body().len(), 2 * 1024 * 1024);
}

#[cfg(any(target_os = "macos", windows))]
#[test]
fn pdf_renders_only_requested_page_with_count() {
    let d = Scratch::new();
    let path = d.0.join("论文.pdf");
    let mut data = String::from("%PDF-1.4\n");
    let mut xref = String::from("xref\n0 6\n0000000000 65535 f \n");
    for (i, obj) in [
        "Type /Catalog /Pages 2 0 R",
        "Type /Pages /Kids [3 0 R 4 0 R] /Count 2",
        "Type /Page /Parent 2 0 R /Resources << >> /Contents 5 0 R /MediaBox [0 0 180 240]",
        "Type /Page /Parent 2 0 R /Resources << >> /Contents 5 0 R /MediaBox [0 0 240 180]",
    ]
    .iter()
    .enumerate()
    {
        xref.push_str(&format!("{:010} 00000 n \n", data.len()));
        data.push_str(&format!("{} 0 obj\n<< /{} >>\nendobj\n", i + 1, obj));
    }
    xref.push_str(&format!("{:010} 00000 n \n", data.len()));
    let rect = "1 0 0 rg 20 30 60 90 re f\n";
    data.push_str(&format!(
        "5 0 obj\n<< /Length {} >>\nstream\n{rect}endstream\nendobj\n",
        rect.len()
    ));
    let offset = data.len();
    fs::write(
        &path,
        format!("{data}{xref}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{offset}\n%%EOF\n"),
    )
    .unwrap();
    let page = pdf::render(&path, 2, false).unwrap();
    assert_eq!(&page[..12], b"\x02\0\0\0\x89PNG\r\n\x1a\n");
    let mut reader = png::Decoder::new(std::io::Cursor::new(&page[4..]))
        .read_info()
        .unwrap();
    let mut rgba = vec![0; reader.output_buffer_size().unwrap()];
    let info = reader.next_frame(&mut rgba).unwrap();
    assert_eq!((info.width, info.height), (1600, 1200));
    let channels = info.color_type.samples();
    assert!(matches!(channels, 3 | 4));
    let red = rgba
        .chunks_exact(channels)
        .filter(|pixel| pixel[0] > 245 && pixel[1] < 10 && pixel[2] < 10)
        .count();
    // 60 × 90 的实心块应覆盖 240 × 180 纸张的 1/8，不能仅检查画布大小。
    let coverage = red as f64 / (info.width * info.height) as f64;
    assert!((0.12..0.13).contains(&coverage), "page coverage {coverage}");
    let small = pdf::render(&path, 2, true).unwrap();
    let preview = png::Decoder::new(std::io::Cursor::new(&small[4..]))
        .read_info()
        .unwrap();
    assert_eq!(preview.info().size(), (800, 600));
    assert_eq!(pdf::render(&path, 3, false), Err(Failure::Changed));
}
