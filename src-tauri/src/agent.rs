//! 本地 Agent 接口：给 MCP 桥（`mcp/sandglass-mcp.mjs`）用的 127.0.0.1 小接口。
//!
//! - 默认关闭，在设置里打开后才监听；只绑定回环地址，端口随机。
//! - 每次打开生成新的随机令牌，和端口一起写进数据目录的 `agent.json`（仅当前账户可读），桥从那里读。
//! - 请求体原样转给主窗口（`agent-request` 事件），由前端读快照或调用 store；前端用 `agent_respond` 交回结果。
//!   这样写操作和界面上的操作走同一条路，不会被内存里的快照覆盖。

use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};

// 笔记正文最多 2 万字，中文 UTF-8 约 60KB，再加 JSON 包装；留足余量
const MAX_BODY: usize = 256 * 1024;
const MAX_HEADERS: usize = 16 * 1024;
const READ_DEADLINE: Duration = Duration::from_secs(10);
const REPLY_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Default)]
pub struct AgentState {
    inner: Mutex<Option<Running>>,
    pending: Arc<Mutex<HashMap<u64, mpsc::Sender<String>>>>,
    next_id: Arc<AtomicU64>,
}

impl AgentState {
    pub(crate) fn idle_for_update(&self) -> Result<impl Drop + '_, &'static str> {
        let busy = "助手正在处理请求，请稍后再试";
        let pending = self.pending.try_lock().map_err(|_| busy)?;
        if !pending.is_empty() {
            return Err(busy);
        }
        Ok(pending)
    }
}

struct Running {
    port: u16,
    generation: u64,
    stop: Arc<AtomicBool>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AgentInfo {
    port: u16,
    generation: u64,
    config_path: String,
}

#[derive(Serialize)]
pub struct AgentAccess {
    enabled: bool,
    info: Option<AgentInfo>,
    error: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct AgentRequest {
    id: u64,
    body: String,
    generation: u64,
    expires_at: u64,
}

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| format!("无法定位应用数据目录：{e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建数据目录：{e}"))?;
    Ok(dir.join("agent.json"))
}

fn read_access(path: &std::path::Path) -> Result<Option<bool>, String> {
    match fs::read(path) {
        Ok(value) => Ok(Some(value == b"enabled")),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(format!("无法读取本地 Agent 授权：{err}")),
    }
}

fn write_access(path: &std::path::Path, enabled: bool) -> Result<(), String> {
    let temporary = path.with_extension("tmp");
    let write = || -> std::io::Result<()> {
        let mut file = fs::File::create(&temporary)?;
        file.write_all(if enabled { b"enabled" } else { b"disabled" })?;
        file.sync_all()?;
        fs::rename(&temporary, path)
    };
    write().map_err(|err| format!("无法保存本地 Agent 授权：{err}"))
}

fn random_token() -> Result<String, String> {
    let mut buf = [0u8; 24];
    getrandom::fill(&mut buf)
        .map_err(|e| format!("无法生成令牌：{e}"))?;
    Ok(buf.iter().map(|b| format!("{b:02x}")).collect())
}

#[cfg(windows)]
pub(crate) fn restrict_config(file: &fs::File) -> windows::core::Result<()> {
    use std::os::windows::io::AsRawHandle;
    use windows::Win32::{
        Foundation::{CloseHandle, HANDLE},
        Security::{
            Authorization::{SetSecurityInfo, SE_FILE_OBJECT},
            AddAccessAllowedAce, GetTokenInformation, InitializeAcl, TokenUser, ACL_REVISION,
            DACL_SECURITY_INFORMATION, PROTECTED_DACL_SECURITY_INFORMATION, TOKEN_QUERY, TOKEN_USER,
        },
        Storage::FileSystem::FILE_ALL_ACCESS,
        System::Threading::{GetCurrentProcess, OpenProcessToken},
    };

    // Each aligned buffer fits the header and one maximum-sized Windows SID (68 bytes).
    let mut user = [0u64; 16];
    let mut acl = [0u64; 16];
    let mut token = HANDLE::default();
    let mut length = 0;
    // SAFETY: the buffers stay alive through SetSecurityInfo. The kernel returns a TOKEN_USER
    // whose SID points inside user. Only close our process token, never the borrowed file handle.
    unsafe {
        OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token)?;
        let result = GetTokenInformation(
            token, TokenUser, Some(user.as_mut_ptr().cast()),
            std::mem::size_of_val(&user) as u32, &mut length,
        );
        CloseHandle(token)?;
        result?;
        let sid = (*user.as_ptr().cast::<TOKEN_USER>()).User.Sid;
        let dacl = acl.as_mut_ptr().cast();
        InitializeAcl(dacl, std::mem::size_of_val(&acl) as u32, ACL_REVISION)?;
        AddAccessAllowedAce(dacl, ACL_REVISION, FILE_ALL_ACCESS.0, sid)?;
        SetSecurityInfo(
            HANDLE(file.as_raw_handle()), SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
            None, None, Some(dacl), None,
        ).ok()
    }
}

fn write_config(path: &PathBuf, port: u16, token: &str) -> Result<(), String> {
    let body = serde_json::json!({
        "port": port,
        "token": token,
        "pid": std::process::id(),
        "app": "sandglass",
    })
    .to_string();
    // 仅在权限设置成功后写入令牌。
    let _ = fs::remove_file(path);
    let mut opts = fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows::Win32::{Foundation::GENERIC_WRITE, Storage::FileSystem::WRITE_DAC};
        opts.access_mode(GENERIC_WRITE.0 | WRITE_DAC.0).share_mode(0);
    }
    let mut file = opts.open(path).map_err(|e| format!("无法写入 agent.json：{e}"))?;
    #[cfg(windows)]
    restrict_config(&file).map_err(|e| format!("无法将 Agent 连接文件限制为当前账户访问：{e}"))?;
    file.write_all(body.as_bytes()).map_err(|e| format!("无法写入 agent.json：{e}"))?;
    Ok(())
}

/// 常量时间比较，避免按字节提前返回泄露令牌长度以外的信息
fn token_eq(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

struct HttpRequest {
    method: String,
    path: String,
    headers: HashMap<String, String>,
    body: String,
}

fn read_request(stream: &TcpStream) -> Result<HttpRequest, &'static str> {
    // 总字节数封顶：一行再长也读不爆内存；再加一个总时限，防止一个字节一个字节地拖着不发完
    let limit = (MAX_HEADERS + MAX_BODY) as u64;
    let mut reader = BufReader::new(stream.try_clone().map_err(|_| "io")?.take(limit));
    let started = std::time::Instant::now();
    let mut line = String::new();
    reader.read_line(&mut line).map_err(|_| "io")?;
    let mut parts = line.split_whitespace();
    let method = parts.next().unwrap_or_default().to_string();
    let path = parts.next().unwrap_or_default().to_string();
    let mut headers = HashMap::new();
    loop {
        let mut h = String::new();
        let n = reader.read_line(&mut h).map_err(|_| "io")?;
        if started.elapsed() > READ_DEADLINE {
            return Err("timeout");
        }
        if !h.ends_with('\n') && n > 0 {
            return Err("header too large");
        }
        if n == 0 || h == "\r\n" || h == "\n" {
            break;
        }
        if headers.len() > 64 {
            return Err("too many headers");
        }
        if let Some((k, v)) = h.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }
    let len: usize = headers.get("content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
    if len > MAX_BODY {
        return Err("body too large");
    }
    if started.elapsed() > READ_DEADLINE {
        return Err("timeout");
    }
    let mut body = vec![0u8; len];
    reader.read_exact(&mut body).map_err(|_| "io")?;
    Ok(HttpRequest { method, path, headers, body: String::from_utf8(body).map_err(|_| "utf8")? })
}

fn respond(mut stream: &TcpStream, status: &str, body: &str) {
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.flush();
    let _ = stream.shutdown(Shutdown::Both);
}

fn error_body(msg: &str) -> String {
    serde_json::json!({ "ok": false, "error": msg }).to_string()
}

fn handle(
    app: &AppHandle,
    stream: TcpStream,
    token: &str,
    pending: &Arc<Mutex<HashMap<u64, mpsc::Sender<String>>>>,
    next_id: &Arc<AtomicU64>,
    stop: &AtomicBool,
    generation: u64,
) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let req = match read_request(&stream) {
        Ok(r) => r,
        Err(e) => return respond(&stream, "400 Bad Request", &error_body(e)),
    };
    // 浏览器发来的请求一律拒绝（带 Origin），只给本机命令行进程用
    if req.headers.contains_key("origin") {
        return respond(&stream, "403 Forbidden", &error_body("forbidden"));
    }
    let auth = req.headers.get("authorization").map(String::as_str).unwrap_or("");
    if !token_eq(auth, &format!("Bearer {token}")) {
        return respond(&stream, "401 Unauthorized", &error_body("令牌不对：请重新读取 agent.json"));
    }
    if req.method != "POST" || req.path != "/rpc" {
        return respond(&stream, "404 Not Found", &error_body("只支持 POST /rpc"));
    }
    if stop.load(Ordering::SeqCst) {
        return respond(&stream, "403 Forbidden", &error_body("本地 Agent 接口已关闭"));
    }
    let id = next_id.fetch_add(1, Ordering::SeqCst);
    let expires_at = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64
        + REPLY_TIMEOUT.as_millis() as u64;
    let (tx, rx) = mpsc::channel();
    pending.lock().unwrap().insert(id, tx);
    if app.emit_to("main", "agent-request", AgentRequest { id, body: req.body, generation, expires_at }).is_err() {
        respond(&stream, "503 Service Unavailable", &error_body("主窗口不可用"));
    } else {
        match rx.recv_timeout(REPLY_TIMEOUT) {
            Ok(_) if stop.load(Ordering::SeqCst) => {
                respond(&stream, "403 Forbidden", &error_body("本地 Agent 接口已关闭"));
            }
            Ok(body) => respond(&stream, "200 OK", &body),
            Err(_) => respond(&stream, "504 Gateway Timeout", &error_body("应用没有及时响应，请先读取确认操作是否已生效")),
        }
    }
    // 直至 HTTP 响应写完才允许退出安装。
    pending.lock().unwrap().remove(&id);
}

fn start(app: &AppHandle, state: &AgentState, path: &PathBuf) -> Result<Running, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| format!("无法监听本机端口：{e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let token = random_token()?;
    write_config(path, port, &token)?;

    let generation = state.next_id.fetch_add(1, Ordering::SeqCst);
    let stop = Arc::new(AtomicBool::new(false));
    let (app2, stop2, pending, next_id) = (app.clone(), stop.clone(), state.pending.clone(), state.next_id.clone());
    std::thread::spawn(move || {
        for conn in listener.incoming() {
            if stop2.load(Ordering::SeqCst) {
                break;
            }
            let Ok(stream) = conn else { continue };
            let (app3, token3, pending3, next3, stop3) = (app2.clone(), token.clone(), pending.clone(), next_id.clone(), stop2.clone());
            std::thread::spawn(move || handle(&app3, stream, &token3, &pending3, &next3, &stop3, generation));
        }
    });
    Ok(Running { port, generation, stop })
}

fn stop_running(path: &std::path::Path, running: &mut Option<Running>) {
    if let Some(run) = running.take() {
        run.stop.store(true, Ordering::SeqCst);
        // 连一下自己，让阻塞在 accept 上的线程醒来退出
        let _ = TcpStream::connect(("127.0.0.1", run.port));
    }
    let _ = fs::remove_file(path);
}

#[tauri::command]
pub fn agent_api_set(app: AppHandle, state: State<'_, AgentState>, enabled: bool, restore: bool) -> Result<AgentAccess, String> {
    let _write = crate::updater::WRITES.try_read().map_err(|_| "正在安装更新")?;
    let mut running = state.inner.lock().unwrap();
    let path = config_path(&app)?;
    let access_path = path.with_file_name("agent-access");
    let saved = read_access(&access_path)?;
    // 旧版只有快照设置。首次启动迁移一次，此后快照或备份中的旧值不能恢复权限。
    let enabled = if restore { saved.unwrap_or(enabled) } else { enabled };
    if saved != Some(enabled) {
        write_access(&access_path, enabled)?;
    }
    if !enabled {
        stop_running(&path, &mut running);
        return Ok(AgentAccess { enabled, info: None, error: None });
    }
    if running.is_none() || !path.is_file() {
        stop_running(&path, &mut running);
        match start(&app, &state, &path) {
            Ok(run) => *running = Some(run),
            Err(error) => return Ok(AgentAccess { enabled, info: None, error: Some(error) }),
        }
    }
    let info = running.as_ref().map(|run| AgentInfo {
        port: run.port,
        generation: run.generation,
        config_path: path.to_string_lossy().into_owned(),
    });
    Ok(AgentAccess { enabled, info, error: None })
}

#[tauri::command]
pub fn agent_respond(state: State<'_, AgentState>, id: u64, body: String) {
    if let Some(tx) = state.pending.lock().unwrap().get(&id) {
        let _ = tx.send(body);
    }
}

// Windows 更新器成功时直接退出进程，内核关闭句柄后删除连接文件。
// 启动失败则 Rust 正常析构，撤销删除标记，监听器和令牌始终无需重建。
#[cfg(windows)]
pub(crate) struct PendingRemoval(fs::File);

#[cfg(windows)]
impl PendingRemoval {
    fn set(&self, remove: bool) -> windows::core::Result<()> {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::{Foundation::HANDLE, Storage::FileSystem::{
            FileDispositionInfo, SetFileInformationByHandle, FILE_DISPOSITION_INFO,
        }};
        let info = FILE_DISPOSITION_INFO { DeleteFile: remove };
        // SAFETY: 借用的文件句柄与固定大小的结构体均在同步调用期间有效。
        unsafe {
            SetFileInformationByHandle(
                HANDLE(self.0.as_raw_handle()), FileDispositionInfo,
                std::ptr::from_ref(&info).cast(), std::mem::size_of_val(&info) as u32,
            )
        }
    }

    fn arm(path: &std::path::Path) -> Result<Self, &'static str> {
        use std::os::windows::fs::OpenOptionsExt;
        use windows::Win32::Storage::FileSystem::{DELETE, FILE_FLAG_OPEN_REPARSE_POINT};
        let busy = "助手连接正在使用，请稍后重试";
        let guard = Self(fs::File::options().access_mode(DELETE.0)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT.0).share_mode(0)
            .open(path).map_err(|_| busy)?);
        guard.set(true).map_err(|_| busy)?;
        Ok(guard)
    }
}

#[cfg(windows)]
impl Drop for PendingRemoval {
    fn drop(&mut self) {
        let _ = self.set(false);
    }
}

#[cfg(windows)]
pub(crate) fn prepare_update(app: &AppHandle) -> Result<Option<PendingRemoval>, &'static str> {
    let state = app.state::<AgentState>();
    let running = state.inner.try_lock().map_err(|_| "助手连接正在变化，请稍后重试")?;
    if running.is_none() {
        return Ok(None);
    }
    let path = config_path(app).map_err(|_| "无法定位助手连接文件")?;
    PendingRemoval::arm(&path).map(Some)
}

/// 应用退出时删掉连接信息，桥就知道应用没在运行
pub fn cleanup(app: &AppHandle) {
    if let (Some(state), Ok(path)) = (app.try_state::<AgentState>(), config_path(app)) {
        stop_running(&path, &mut state.inner.lock().unwrap());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn failed_installer_leaves_the_same_connection_file_available() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("agent.json");
        fs::write(&path, b"fixture").unwrap();
        let pending = PendingRemoval::arm(&path).unwrap();
        assert!(fs::File::open(&path).is_err());
        drop(pending);
        assert_eq!(fs::read(&path).unwrap(), b"fixture");
    }

    #[test]
    fn update_needs_an_idle_agent() {
        let state = AgentState::default();
        state.pending.lock().unwrap().insert(1, mpsc::channel().0);
        assert!(state.idle_for_update().is_err());
        state.pending.lock().unwrap().clear();
        let _guard = state.idle_for_update().unwrap();
        assert!(state.pending.try_lock().is_err());
    }

    #[test]
    fn token_compare_is_exact() {
        assert!(token_eq("Bearer abc", "Bearer abc"));
        assert!(!token_eq("Bearer abd", "Bearer abc"));
        assert!(!token_eq("Bearer ab", "Bearer abc"));
        assert!(!token_eq("", "Bearer abc"));
    }

    fn roundtrip(raw: &'static [u8]) -> Result<HttpRequest, &'static str> {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let client = std::thread::spawn(move || {
            let mut c = TcpStream::connect(("127.0.0.1", port)).unwrap();
            c.write_all(raw).unwrap();
            c
        });
        let (server, _) = listener.accept().unwrap();
        server.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
        let _keep = client.join().unwrap();
        read_request(&server)
    }

    #[test]
    fn parses_post_with_body_and_headers() {
        let req = roundtrip(b"POST /rpc HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer t0k\r\nContent-Length: 16\r\n\r\n{\"method\":\"x\"}  ").unwrap();
        assert_eq!(req.method, "POST");
        assert_eq!(req.path, "/rpc");
        assert_eq!(req.headers.get("authorization").unwrap(), "Bearer t0k");
        assert_eq!(req.body, "{\"method\":\"x\"}  ");
    }

    #[test]
    fn rejects_oversized_body() {
        assert!(roundtrip(b"POST /rpc HTTP/1.1\r\nContent-Length: 999999\r\n\r\n").is_err());
    }

    #[test]
    fn rejects_endless_header_line() {
        static RAW: std::sync::OnceLock<Vec<u8>> = std::sync::OnceLock::new();
        let raw = RAW.get_or_init(|| {
            let mut v = b"POST /rpc HTTP/1.1\r\nX-Pad: ".to_vec();
            v.extend(std::iter::repeat(b'a').take(MAX_HEADERS + MAX_BODY + 10));
            v
        });
        assert!(roundtrip(raw).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn can_write_and_replace_private_connection_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("agent.json");
        for _ in 0..2 {
            write_config(&path, 12345, "test-only").unwrap();
            assert!(fs::metadata(&path).unwrap().len() > 0);
        }
    }

    #[test]
    fn tokens_are_random_hex() {
        let a = random_token().unwrap();
        let b = random_token().unwrap();
        assert_eq!(a.len(), 48);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }
}
