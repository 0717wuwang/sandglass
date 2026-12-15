use super::Failure;
use std::{
    collections::HashMap,
    fs::File,
    path::Path,
    sync::{Arc, Mutex},
};
use tauri::{
    http::{header, Request, Response, StatusCode},
    Manager, UriSchemeContext, UriSchemeResponder,
};

// 协议只接受当前预览创建的随机标识，URL 不含磁盘路径。
#[derive(Default)]
pub struct Media(Mutex<HashMap<String, Arc<File>>>);
impl Media {
    pub fn open(&self, path: &Path) -> Result<String, Failure> {
        let file = File::open(path)?;
        let key = uuid::Uuid::new_v4().to_string();
        let mut active = self.0.lock().map_err(|_| Failure::Unreadable)?;
        if active.len() >= 4 {
            active.clear();
        }
        active.insert(key.clone(), Arc::new(file));
        Ok(key)
    }
    pub fn close(&self, key: &str) {
        if let Ok(mut active) = self.0.lock() {
            active.remove(key);
        }
    }
}

pub fn stream(
    ctx: UriSchemeContext<'_, tauri::Wry>,
    req: Request<Vec<u8>>,
    res: UriSchemeResponder,
) {
    let key = req.uri().path().trim_start_matches('/');
    let media = ctx.app_handle().state::<Media>();
    let file = media
        .0
        .lock()
        .ok()
        .and_then(|active| active.get(key).cloned());
    let Some(file) = file.filter(|_| ctx.webview_label() == "main") else {
        res.respond(Response::builder().status(404).body(Vec::new()).unwrap());
        return;
    };
    tauri::async_runtime::spawn_blocking(move || {
        res.respond(
            chunk(&file, &req)
                .unwrap_or_else(|_| Response::builder().status(500).body(Vec::new()).unwrap()),
        );
    });
}

fn range(value: &str, size: u64) -> Option<(u64, u64)> {
    let (from, to) = value.strip_prefix("bytes=")?.split_once('-')?;
    let start = if from.is_empty() {
        size.saturating_sub(to.parse().ok()?)
    } else {
        from.parse().ok()?
    };
    let end = if to.is_empty() || from.is_empty() {
        size.checked_sub(1)?
    } else {
        to.parse::<u64>().ok()?.min(size.checked_sub(1)?)
    };
    (start <= end).then_some((start, end.min(start.saturating_add(2 * 1024 * 1024 - 1))))
}

pub(super) fn chunk(file: &File, req: &Request<Vec<u8>>) -> std::io::Result<Response<Vec<u8>>> {
    let size = file.metadata()?.len();
    let mut builder = Response::builder()
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_TYPE, "video/mp4")
        .header(header::CACHE_CONTROL, "no-store");
    if req.method() == "HEAD" {
        return Ok(builder
            .header(header::CONTENT_LENGTH, size)
            .body(Vec::new())
            .unwrap());
    }
    let requested = req
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok());
    let Some((start, end)) = range(requested.unwrap_or("bytes=0-"), size) else {
        return Ok(builder
            .status(416)
            .header(header::CONTENT_RANGE, format!("bytes */{size}"))
            .body(Vec::new())
            .unwrap());
    };
    if requested.is_some() || end + 1 < size {
        builder = builder
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{size}"));
    }
    let mut bytes = vec![0u8; (end - start + 1) as usize];
    #[cfg(unix)]
    std::os::unix::fs::FileExt::read_exact_at(file, &mut bytes, start)?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::FileExt;
        // Each read supplies its own offset. Cloned handles would share the seek cursor.
        let mut done = 0;
        while done < bytes.len() {
            let n = file.seek_read(&mut bytes[done..], start + done as u64)?;
            if n == 0 {
                return Err(std::io::ErrorKind::UnexpectedEof.into());
            }
            done += n;
        }
    }
    #[cfg(not(any(unix, windows)))]
    {
        use std::io::{Read, Seek, SeekFrom};
        let mut f = file.try_clone()?;
        f.seek(SeekFrom::Start(start))?;
        f.read_exact(&mut bytes)?;
    }
    Ok(builder
        .header(header::CONTENT_LENGTH, bytes.len())
        .body(bytes)
        .unwrap())
}
