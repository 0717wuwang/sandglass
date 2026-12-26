use super::*;

fn material(path: &Path, content: &[u8]) -> Material {
    Material {
        id: "f".into(),
        kind: "file".into(),
        value: path.to_string_lossy().into(),
        sha256: Some(format!("{:x}", Sha256::digest(content))),
        kept: true,
    }
}

#[test]
fn select_by_content_not_by_name_or_metadata() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path().join("copies");
    fs::create_dir(&dir).unwrap();
    let source = temp.path().join("终稿.pdf");
    let mut m = material(&source, b"final");
    let copy = dir.join(m.hash().unwrap());
    let stop = AtomicBool::new(false);
    let mut locations = Locations::new();
    fs::write(&source, b"draft").unwrap();
    assert_eq!(m.check(&dir, &locations, &stop), Err(Failure::Changed));
    fs::write(&copy, b"final").unwrap();
    assert_eq!(m.check(&dir, &locations, &stop), Ok(Source::Copy));
    fs::write(&copy, b"wrong").unwrap();
    fs::write(&source, b"final").unwrap();
    assert_eq!(m.check(&dir, &locations, &stop), Ok(Source::Original));
    let moved = temp.path().join("移动后.pdf");
    fs::rename(&source, &moved).unwrap();
    assert_eq!(m.check(&dir, &locations, &stop), Err(Failure::Missing));
    locations.insert(m.id.clone(), moved);
    assert_eq!(m.check(&dir, &locations, &stop), Ok(Source::Located));
    m.sha256 = None;
    assert_eq!(m.check(&dir, &locations, &stop), Err(Failure::Unsupported));
}

#[test]
fn portable_filenames_and_no_absolute_paths() {
    let mut used = HashSet::from([LIST.to_lowercase()]);
    assert_eq!(flat_name(r"C:\私人目录\稿件.pdf", &mut used), "稿件.pdf");
    assert_eq!(flat_name("/用户/稿件.PDF", &mut used), "稿件 (2).PDF");
    assert_eq!(flat_name("../交付清单.md", &mut used), "交付清单 (2).md");
    assert_eq!(flat_name("café.pdf", &mut used), "café.pdf");
    assert_eq!(
        flat_name("cafe\u{301}.pdf", &mut used),
        "cafe\u{301} (2).pdf"
    );
    assert_eq!(flat_name("CON.txt", &mut used), "_CON.txt");
    assert_eq!(flat_name("..", &mut used), "文件");
}

#[test]
fn zip_rechecks_bytes_no_partial_no_overwrite() {
    let d = tempfile::tempdir().unwrap();
    let source = d.path().join("工作稿.pdf");
    let m = material(&source, b"final");
    let zip = d.path().join("交付.zip");
    let stop = AtomicBool::new(false);
    let entries = || {
        vec![Entry {
            file: &m,
            path: source.clone(),
            name: "本次定稿.pdf".into(),
        }]
    };
    fs::write(&source, b"wrong").unwrap();
    assert_eq!(archive(&zip, entries(), true, &stop), Err(Failure::Changed));
    assert_eq!(fs::read_dir(d.path()).unwrap().count(), 1);
    fs::write(&source, b"final").unwrap();
    assert_eq!(
        archive(&zip, entries(), true, &AtomicBool::new(true)),
        Err(Failure::Cancelled)
    );
    assert!(!zip.exists());
    assert_eq!(
        archive(&source, entries(), false, &stop),
        Err(Failure::Exists)
    );
    assert_eq!(fs::read(&source).unwrap(), b"final");
    archive(&zip, entries(), true, &stop).unwrap();
    let mut z = zip::ZipArchive::new(fs::File::open(zip).unwrap()).unwrap();
    assert_eq!(z.len(), 2);
    let list = io::read_to_string(z.by_name(LIST).unwrap()).unwrap();
    assert!(list.contains("本次定稿.pdf") && !list.contains("工作稿") && !list.contains('/'));
    assert_eq!(
        io::read_to_string(z.by_name("本次定稿.pdf").unwrap()).unwrap(),
        "final"
    );
}

#[test]
fn receipt_scope_and_non_file_materials() {
    let d = tempfile::tempdir().unwrap();
    let url = format!(
        "{}?mode=rwc",
        crate::database::sqlite_url(&d.path().join("delivery.db"))
    );
    tauri::async_runtime::block_on(async {
        let mut db = SqliteConnection::connect(&url).await.unwrap();
        sqlx::query("CREATE TABLE sandglass_kv (key TEXT, value TEXT)")
            .execute(&mut db)
            .await
            .unwrap();
        let saved = serde_json::json!({"projects":[{"id":"p","deliverables":[{"id":"d","records":[{"id":"r","materials":[
 {"id":"f","kind":"file","value":"/tmp/file","sha256":"3".repeat(64)},
 {"id":"dir","kind":"folder","value":"/tmp"},
 {"id":"web","kind":"link","value":"https://example.com"}]}]}]}]});
        sqlx::query("INSERT INTO sandglass_kv VALUES('snapshot', ?)")
            .bind(saved.to_string())
            .execute(&mut db)
            .await
            .unwrap();
        assert_eq!(materials(&url, "p", "d", "r").await.unwrap().len(), 1);
        for (p, c, r) in [("other", "d", "r"), ("p", "x", "r"), ("p", "d", "earlier")] {
            assert!(matches!(
                materials(&url, p, c, r).await,
                Err(Failure::Changed)
            ));
        }
    });
}

#[test]
fn write_failure_reports_no_space_and_original_remains_readable() {
    struct Full;
    impl Write for Full {
        fn write(&mut self, _: &[u8]) -> io::Result<usize> {
            Err(io::ErrorKind::StorageFull.into())
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("原稿");
    fs::write(&path, b"print").unwrap();
    let m = material(&path, b"print");
    let stop = AtomicBool::new(false);
    assert_eq!(
        m.checked_read(&path, &mut Full, &stop),
        Err(Failure::NoSpace)
    );
    assert!(m.checked_read(&path, &mut io::sink(), &stop).is_ok());
}
