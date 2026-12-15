//! 本地 Agent 环境检测：本机有没有 Node、装了哪些 AI 助手、它们有没有接入流沙的 MCP 桥，
//! 「测试 MCP 桥」会启动一次桥并实时请求流沙，不调用或代表外部助手。
//!
//! 检测只读。主窗口明确请求时才在固定的用户配置中登记或移除流沙，配置内容不回传。

mod edit;
mod files;
mod setup;

use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
#[cfg(test)]
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

const BRIDGE_FILE: &str = "sandglass-mcp.mjs";
const PROTOCOL_VERSION: &str = "2025-06-18";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeInfo {
    path: Option<String>,
    version: Option<String>,
    /// 18 及以上
    ok: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientInfo {
    id: &'static str,
    name: &'static str,
    /// 找到了程序或它的用户配置
    installed: bool,
    command_path: Option<String>,
    setup_blocker: Option<String>,
    setup_action: Option<setup::Action>,
    setup_note: Option<&'static str>,
    setup_result: Option<setup::Outcome>,
    config_path: String,
    /// 配置里登记了流沙的桥
    registered: bool,
    /// 登记的不是现在这个桥的位置（比如应用挪过地方）
    stale: bool,
    /// Claude Code 只在某些目录下登记（local scope）时，列出这些目录
    local_only: Vec<String>,
    registrations: Vec<Registration>,
}

impl ClientInfo {
    fn with_command(mut self, command: Option<PathBuf>) -> Self {
        self.command_path = command.and_then(|p| p.into_os_string().into_string().ok());
        self.installed |= self.command_path.is_some();
        self
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Registration {
    name: String,
    config_path: String,
    project: Option<String>,
    section: &'static str,
    enablement_config_path: Option<String>,
    enabled: bool,
    stale: bool,
    #[serde(skip)]
    data_dir: Option<String>,
    other_workspace: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentEnv {
    node: NodeInfo,
    bridge_path: String,
    data_dir: String,
    clients: Vec<ClientInfo>,
}

fn home() -> PathBuf {
    std::env::home_dir().unwrap_or_default()
}

/// 跑一段命令，超时就杀掉
fn run_with_timeout(mut cmd: Command, timeout: Duration) -> Option<String> {
    let deadline = Instant::now() + timeout;
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let stdout = child.stdout.take()?;
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let mut out = String::new();
        let result = stdout.take(64 * 1024).read_to_string(&mut out).map(|_| out);
        let _ = tx.send(result);
    });
    if let Ok(Ok(out)) = rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
        while Instant::now() < deadline {
            match child.try_wait() {
                Ok(Some(status)) => return status.success().then_some(out),
                Ok(None) => thread::sleep(Duration::from_millis(5)),
                Err(_) => break,
            }
        }
    }
    let _ = child.kill();
    let _ = child.wait();
    None
}

#[cfg(windows)]
fn probe_shell() -> HashMap<String, PathBuf> {
    HashMap::new()
}

#[cfg(not(windows))]
/// 从图形界面启动的应用拿不到终端里的 PATH（nvm、Homebrew），所以用登录 + 交互 shell 去找
fn probe_shell() -> HashMap<String, PathBuf> {
    let shell = std::env::var_os("SHELL")
        .map(PathBuf::from)
        .filter(|p| {
            p.is_absolute()
                && matches!(
                    p.file_name().and_then(|s| s.to_str()),
                    Some("zsh" | "bash" | "sh" | "ksh" | "dash" | "fish")
                )
        })
        .unwrap_or_else(|| PathBuf::from("/bin/zsh"));
    let script = if shell.ends_with("fish") {
        "for b in node claude codex opencode gemini cursor agy antigravity pi; set -l p (command -s $b); \
         if set -q p[1]; printf '__SG__%s=%s\\n' \"$b\" \"$p[1]\"; end; end; \
         printf '__SG__PI_CODING_AGENT_DIR=%s\\n' \"$PI_CODING_AGENT_DIR\""
    } else {
        "for b in node claude codex opencode gemini cursor agy antigravity pi; do \
         printf '__SG__%s=%s\\n' \"$b\" \"$(command -v \"$b\" 2>/dev/null)\"; done; \
         printf '__SG__PI_CODING_AGENT_DIR=%s\\n' \"${PI_CODING_AGENT_DIR-}\""
    };
    let mut cmd = Command::new(shell);
    cmd.args(["-ilc", script]);
    let out = run_with_timeout(cmd, Duration::from_secs(8)).unwrap_or_default();
    out.lines()
        .filter_map(|l| l.strip_prefix("__SG__"))
        .filter_map(|l| l.split_once('='))
        .map(|(k, v)| (k, PathBuf::from(v)))
        .filter(|(k, p)| p.is_absolute() && (*k == "PI_CODING_AGENT_DIR" || is_executable(p)))
        .map(|(k, v)| (k.to_string(), v))
        .collect()
}

fn is_executable(path: &Path) -> bool {
    let Ok(metadata) = path.metadata() else {
        return false;
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o111 == 0 {
            return false;
        }
    }
    metadata.is_file()
}

fn node_major(version: &str) -> Option<u32> {
    let mut version = version
        .strip_prefix('v')?
        .split(['-', '+'])
        .next()?
        .split('.');
    let major = version.next()?.parse().ok()?;
    version.next()?.parse::<u32>().ok()?;
    version.next()?.parse::<u32>().ok()?;
    version.next().is_none().then_some(major)
}

fn path_candidates(name: &str) -> impl Iterator<Item = PathBuf> + '_ {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|value| std::env::split_paths(&value).collect())
        .unwrap_or_default();
    #[cfg(windows)]
    {
        dirs.extend(env_path("ProgramFiles").map(|p| p.join("nodejs")));
        dirs.extend(env_path("APPDATA").map(|p| p.join("npm")));
        dirs.push(home().join(".local/bin"));
    }
    #[cfg(not(windows))]
    dirs.extend(["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"].map(PathBuf::from));
    dirs.into_iter()
        .filter(|p| p.is_absolute())
        .flat_map(move |p| {
            let suffixes: &[&str] = if cfg!(windows) {
                if name == "node" { &[".exe"] } else { &[".exe", ".cmd"] }
            } else { &[""] };
            suffixes.iter().map(move |s| p.join(format!("{name}{s}")))
        })
}

fn node_command(node: &Path) -> Command {
    let mut cmd = Command::new(node);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd.env_remove("NODE_OPTIONS").env_remove("NODE_PATH");
    cmd
}

fn detect_node(found: &HashMap<String, PathBuf>) -> NodeInfo {
    let mut detected = NodeInfo {
        path: None,
        version: None,
        ok: false,
    };
    for path in found
        .get("node")
        .cloned()
        .into_iter()
        .chain(path_candidates("node"))
    {
        if !path.is_file() || !path.ends_with(if cfg!(windows) { "node.exe" } else { "node" }) || detected.path.as_deref() == path.to_str() {
            continue;
        }
        let mut cmd = node_command(&path);
        cmd.arg("--version");
        let Some(output) = run_with_timeout(cmd, Duration::from_secs(2)) else {
            continue;
        };
        let version = output.trim();
        let Some(major) = node_major(version) else {
            continue;
        };
        let ok = major >= 18;
        if ok || detected.path.is_none() {
            detected = NodeInfo {
                path: path.to_str().map(str::to_owned),
                version: Some(version.into()),
                ok,
            };
        }
        if ok {
            break;
        }
    }
    detected
}

fn read_config(path: &Path) -> Option<Value> {
    let text = files::read_config(path).ok()??;
    if path.extension().is_some_and(|s| s == "toml") {
        toml::from_str(&text).ok()
    } else {
        serde_json::from_str(&text).ok()
    }
}

fn parse_jsonc(text: &str, trailing_commas: bool) -> Option<Value> {
    serde_json::from_str(&strip_jsonc(text, trailing_commas)?).ok()
}

// 无尾逗号的 Gemini JSONC 用等长空格遮掉注释，以便只修改原文中的目标字段。
fn strip_jsonc(text: &str, trailing_commas: bool) -> Option<String> {
    let mut json = String::with_capacity(text.len());
    let body = text.strip_prefix('\u{feff}').unwrap_or(text);
    json.push_str(&" ".repeat(text.len() - body.len()));
    let mut chars = body.chars().peekable();
    let mut quoted = false;
    let mut comma = None;
    while let Some(ch) = chars.next() {
        match ch {
            '\\' if quoted => {
                json.push(ch);
                json.push(chars.next()?);
                continue;
            }
            '/' if !quoted => match chars.peek() {
                Some('/') => {
                    json.push(' ');
                    for next in chars.by_ref() {
                        json.push_str(&"    "[..next.len_utf8()]);
                        if next == '\r' || next == '\n' {
                            break;
                        }
                    }
                    continue;
                }
                Some('*') => {
                    chars.next();
                    json.push_str("  ");
                    loop {
                        let next = chars.next()?;
                        json.push_str(&"    "[..next.len_utf8()]);
                        if next == '*' && chars.peek() == Some(&'/') {
                            chars.next();
                            json.push(' ');
                            break;
                        }
                    }
                    continue;
                }
                _ => {}
            },
            '"' => quoted = !quoted,
            _ => {}
        }
        if !quoted && matches!(ch, '}' | ']') {
            if let Some(index) = comma.take() {
                json.truncate(index);
            }
        }
        if !ch.is_ascii_whitespace() {
            comma =
                (trailing_commas && !quoted && ch == ',' && !json.trim_end().ends_with(['{', '[']))
                    .then_some(json.len());
        }
        json.push(ch);
    }
    Some(json)
}

fn strings(value: &Value) -> Option<Vec<&str>> {
    value.as_array()?.iter().map(Value::as_str).collect()
}

fn bridge_script<'a>(entry: &'a Value, section: &str) -> Option<&'a str> {
    let opencode = matches!(section, "mcp" | "mcp.servers");
    let (command, args) = if opencode {
        if entry.get("type")?.as_str()? != "local" {
            return None;
        }
        let command = strings(entry.get("command")?)?;
        (
            command.first().copied()?,
            command.into_iter().skip(1).collect(),
        )
    } else {
        if let Some(kind) = entry.get("type") {
            if kind.as_str()? != "stdio" {
                return None;
            }
        }
        let args = match entry.get("args") {
            Some(args) => strings(args)?,
            None => Vec::new(),
        };
        (entry.get("command")?.as_str()?, args)
    };
    if command.trim().is_empty() || command.trim() != command {
        return None;
    }
    let is_bridge = |s: &str| {
        Path::new(s)
            .file_name()
            .is_some_and(|file| file == BRIDGE_FILE)
    };
    if is_bridge(command) {
        Some(command)
    } else {
        args.into_iter()
            .find(|arg| !arg.starts_with('-'))
            .filter(|arg| is_bridge(arg))
    }
}

fn same_path(left: &str, right: &str) -> bool {
    if cfg!(windows) {
        left.replace('\\', "/").eq_ignore_ascii_case(&right.replace('\\', "/"))
    } else {
        left == right
    }
}

fn registration(
    name: &str,
    entry: &Value,
    section: &'static str,
    config: &Path,
    bridge: &str,
) -> Option<Registration> {
    let script = bridge_script(entry, section)?;
    let (key, default, disabled) = if section == "mcp.servers" {
        ("disabled", false, true)
    } else {
        ("enabled", true, false)
    };
    let flag = match entry.get(key) {
        Some(flag) => flag.as_bool()?,
        None => default,
    };
    let args = if matches!(section, "mcp" | "mcp.servers") { &entry["command"] } else { &entry["args"] };
    let args = strings(args).unwrap_or_default();
    let start = args.iter().position(|&arg| arg == script).map_or(0, |i| i + 1);
    let data_dir = if args.get(start) == Some(&"--data-dir") {
        Some(args.get(start + 1).copied().unwrap_or_default())
    } else {
        entry["env"]["SANDGLASS_DATA_DIR"].as_str()
    };
    Some(Registration {
        name: name.to_owned(),
        config_path: config.to_string_lossy().into_owned(),
        project: None,
        section,
        enablement_config_path: None,
        enabled: flag != disabled && entry.get("disabled") != Some(&Value::Bool(true)),
        stale: !bridge.is_empty() && !same_path(script, bridge),
        data_dir: data_dir.map(str::to_owned),
        other_workspace: false,
    })
}

fn server_entries(value: Option<&Value>) -> impl Iterator<Item = (&String, &Value)> {
    value.and_then(Value::as_object).into_iter().flatten()
}

fn summarize_client(
    id: &'static str,
    name: &'static str,
    installed: bool,
    config: PathBuf,
    registrations: Vec<Registration>,
) -> ClientInfo {
    let active = |r: &&Registration| r.enabled && !r.stale;
    let local_only = if registrations
        .iter()
        .filter(active)
        .any(|r| r.project.is_none())
    {
        vec![]
    } else {
        let mut projects: Vec<_> = registrations
            .iter()
            .filter(active)
            .filter_map(|r| r.project.clone())
            .collect();
        projects.sort();
        projects.dedup();
        projects
    };
    ClientInfo {
        id,
        name,
        installed: installed || config.is_file(),
        command_path: None,
        setup_blocker: None,
        setup_action: None,
        setup_note: None,
        setup_result: None,
        config_path: config.to_string_lossy().into_owned(),
        registered: !registrations.is_empty(),
        stale: registrations.iter().any(|r| r.stale),
        local_only,
        registrations,
    }
}

fn client(
    id: &'static str,
    name: &'static str,
    installed: bool,
    config: PathBuf,
    bridge: &str,
) -> ClientInfo {
    let section = if id == "codex" {
        "mcp_servers"
    } else {
        "mcpServers"
    };
    let data = if id == "gemini" {
        files::read_config(&config)
            .ok()
            .flatten()
            .and_then(|text| parse_jsonc(&text, false))
    } else {
        read_config(&config)
    };
    let mut registrations: Vec<_> = server_entries(data.as_ref().and_then(|v| v.get(section)))
        .filter_map(|(name, value)| registration(name, value, section, &config, bridge))
        .collect();
    if id == "gemini" && !registrations.is_empty() {
        let mcp = data.as_ref().and_then(|value| value.get("mcp"));
        apply_gemini_enablement(&mut registrations, mcp, &config);
    }
    summarize_client(id, name, installed, config, registrations)
}

fn apply_gemini_enablement(registrations: &mut [Registration], mcp: Option<&Value>, config: &Path) {
    let allowed = mcp.and_then(|mcp| mcp.get("allowed")).and_then(strings);
    let excluded = mcp.and_then(|mcp| mcp.get("excluded")).and_then(strings);
    let enablement_file = config.with_file_name("mcp-server-enablement.json");
    let enablement = match files::read_config(&enablement_file) {
        Ok(Some(text)) => serde_json::from_str::<Value>(&text)
            .ok()
            .filter(Value::is_object),
        Ok(None) => Some(serde_json::json!({})),
        Err(_) => None,
    };
    for entry in registrations {
        let name = entry.name.trim().to_lowercase();
        let contains = |list: &[&str]| list.iter().any(|id| id.trim().to_lowercase() == name);
        let blocked = excluded.as_deref().is_some_and(contains)
            || allowed.as_deref().is_some_and(|list| !contains(list));
        let disabled = enablement
            .as_ref()
            .is_none_or(|state| state[&name]["enabled"] == false);
        if blocked || disabled {
            entry.enabled = false;
            let source = if blocked { config } else { &enablement_file };
            entry.enablement_config_path = Some(source.to_string_lossy().into_owned());
        }
    }
}

/// Claude Code：顶层 mcpServers 是 user scope；projects.<目录>.mcpServers 是 local scope。
fn claude_code(installed: bool, config: PathBuf, bridge: &str) -> ClientInfo {
    let data = read_config(&config).unwrap_or(Value::Null);
    let section = "mcpServers";
    let collect = |scope: &Value| {
        server_entries(scope.get(section))
            .filter_map(|(name, value)| registration(name, value, section, &config, bridge))
            .collect::<Vec<_>>()
    };
    let mut registrations = collect(&data);
    let global_count = registrations.len();
    for (project, scope) in server_entries(data.get("projects")) {
        let mut local = collect(scope);
        let disabled = scope
            .get("disabledMcpServers")
            .and_then(strings)
            .unwrap_or_default();
        for r in &mut local {
            r.project = Some(project.clone());
            if disabled.contains(&r.name.as_str()) {
                r.enabled = false;
                r.section = "disabledMcpServers";
            }
        }
        for global in &registrations[..global_count] {
            if disabled.contains(&global.name.as_str())
                && scope
                    .get(section)
                    .and_then(|v| v.get(&global.name))
                    .is_none()
            {
                local.push(Registration {
                    name: global.name.clone(),
                    config_path: global.config_path.clone(),
                    project: Some(project.clone()),
                    section: "disabledMcpServers",
                    enablement_config_path: None,
                    enabled: false,
                    stale: false,
                    data_dir: None,
                    other_workspace: false,
                });
            }
        }
        registrations.extend(local);
    }
    summarize_client(
        "claude-code",
        "Claude Code",
        installed,
        config,
        registrations,
    )
}

fn opencode(installed: bool, dir: &Path, bridge: &str) -> ClientInfo {
    let paths = ["config.json", "opencode.json", "opencode.jsonc"].map(|file| dir.join(file));
    let config = paths
        .iter()
        .rev()
        .find(|path| path.is_file())
        .unwrap_or(&paths[2])
        .clone();
    let mut entries = BTreeMap::<String, (Value, &'static str, &Path, Option<&Path>)>::new();
    for path in paths.iter().filter(|path| path.is_file()) {
        let Some(data) = files::read_config(path)
            .ok()
            .flatten()
            .and_then(|s| parse_jsonc(&s, true))
        else {
            entries.clear();
            break;
        };
        let mcp = data.get("mcp");
        for (name, value) in server_entries(mcp).filter(|(name, _)| name.as_str() != "servers") {
            // OpenCode v1 lets a higher-priority file override only the enabled flag.
            if let Some(flag) = value.get("enabled").filter(|f| f.is_boolean()) {
                if value.as_object().is_some_and(|v| v.len() == 1) {
                    if let Some((entry, "mcp", _, enablement_source)) = entries.get_mut(name) {
                        if let Some(entry) = entry.as_object_mut() {
                            entry.insert("enabled".into(), flag.clone());
                            *enablement_source = Some(path);
                        }
                    }
                    continue;
                }
            }
            let mut value = value.clone();
            let mut enablement_source = None;
            if value.get("enabled").is_none() {
                if let Some((previous, "mcp", source, previous_enablement)) = entries.get(name) {
                    if let (Some(enabled), Some(entry)) =
                        (previous.get("enabled"), value.as_object_mut())
                    {
                        entry.insert("enabled".into(), enabled.clone());
                        enablement_source = previous_enablement.or(Some(source));
                    }
                }
            }
            entries.insert(name.clone(), (value, "mcp", path, enablement_source));
        }
        for (name, value) in server_entries(mcp.and_then(|v| v.get("servers"))) {
            entries.insert(name.clone(), (value.clone(), "mcp.servers", path, None));
        }
    }
    let registrations = entries
        .iter()
        .filter_map(|(name, (entry, section, path, enablement_path))| {
            let mut registered = registration(name, entry, section, path, bridge)?;
            registered.enablement_config_path =
                enablement_path.map(|path| path.to_string_lossy().into_owned());
            Some(registered)
        })
        .collect();
    summarize_client("opencode", "OpenCode", installed, config, registrations)
}

fn env_path(name: &str) -> Option<PathBuf> {
    std::env::var_os(name)
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
}

fn pi_has_native_mcp(version: &str) -> bool {
    let version = version.strip_prefix('v').unwrap_or(version);
    let core = version.split_once('+').map_or(version, |(core, _)| core);
    let parts: Vec<_> = core.split('.').map(str::parse::<u32>).collect();
    matches!(parts.as_slice(), [Ok(major), Ok(minor), Ok(_)] if (*major, *minor) >= (0, 99))
}

fn pi_client(
    command: Option<PathBuf>,
    config: PathBuf,
    bridge: &str,
    node: &NodeInfo,
) -> ClientInfo {
    let mut info = client("pi", "Pi", false, config, bridge).with_command(command);
    if let Some(command) = &info.command_path {
        let mut cmd = Command::new(command);
        cmd.arg("--version");
        // npm 安装的 Pi 通过 PATH 启动 Node，GUI 启动时 PATH 可能不含终端里的 Node。
        if let Some(node_dir) = node.path.as_deref().and_then(|p| Path::new(p).parent()) {
            let path = std::env::var_os("PATH").unwrap_or_default();
            let dirs = std::iter::once(node_dir.to_path_buf()).chain(std::env::split_paths(&path));
            if let Ok(path) = std::env::join_paths(dirs) {
                cmd.env("PATH", path);
            }
        }
        info.setup_blocker = match run_with_timeout(cmd, Duration::from_secs(2)) {
            Some(version) if pi_has_native_mcp(version.trim()) => None,
            Some(version) if !version.trim().is_empty() => Some(format!(
                "Pi {} 需要升级到 0.99 或更高版本才能使用原生 MCP。",
                version.trim()
            )),
            _ => Some(
                "无法检测 Pi 版本，请在终端运行 pi --version。原生 MCP 需要 Pi 0.99 或更高版本。"
                    .into(),
            ),
        };
    }
    info
}

fn bridge_path(app: &AppHandle) -> Option<PathBuf> {
    let path = app
        .path()
        .resolve(
            format!("mcp/{BRIDGE_FILE}"),
            tauri::path::BaseDirectory::Resource,
        )
        .ok()?;
    // Tauri 规范化后的扩展盘符路径会让 Node 22/24 加载 .mjs 时返回 EISDIR。
    #[cfg(windows)]
    let path = dunce::simplified(&path).to_path_buf();
    path.is_file().then_some(path)
}

fn check(app: &AppHandle) -> AgentEnv {
    let bridge = bridge_path(app)
        .and_then(|p| p.into_os_string().into_string().ok())
        .unwrap_or_default();
    let found = probe_shell();
    let bin = |b: &str| {
        found
            .get(b)
            .cloned()
            .or_else(|| path_candidates(b).find(|p| is_executable(p)))
    };
    let node = detect_node(&found);
    let h = home();
    let opencode_dir = env_path("XDG_CONFIG_HOME")
        .unwrap_or_else(|| h.join(".config"))
        .join("opencode");
    let codex_dir = env_path("CODEX_HOME").unwrap_or_else(|| h.join(".codex"));
    let claude_dir = env_path("CLAUDE_CONFIG_DIR").unwrap_or_else(|| h.clone());
    let pi_dir = env_path("PI_CODING_AGENT_DIR")
        .or_else(|| found.get("PI_CODING_AGENT_DIR").cloned())
        .unwrap_or_else(|| h.join(".pi/agent"));
    #[cfg(windows)]
    let app_exists = |name: &str| {
        let name = name.trim_end_matches(".app");
        [env_path("LOCALAPPDATA").map(|p| p.join("Programs")), env_path("ProgramFiles"), env_path("LOCALAPPDATA")]
            .into_iter().flatten().any(|dir| dir.join(name).join(format!("{name}.exe")).is_file())
    };
    #[cfg(not(windows))]
    let app_exists = |name: &str| {
        Path::new("/Applications").join(name).is_dir() || h.join("Applications").join(name).is_dir()
    };
    let clients = vec![
        claude_code(false, claude_dir.join(".claude.json"), &bridge).with_command(bin("claude")),
        client(
            "codex",
            "Codex",
            false,
            codex_dir.join("config.toml"),
            &bridge,
        )
        .with_command(bin("codex")),
        opencode(false, &opencode_dir, &bridge).with_command(bin("opencode")),
        client(
            "gemini",
            "Gemini CLI",
            bin("gemini").is_some(),
            h.join(".gemini/settings.json"),
            &bridge,
        ),
        client(
            "claude-desktop",
            "Claude 桌面版",
            app_exists("Claude.app"),
            #[cfg(windows)]
            env_path("APPDATA").unwrap_or_else(|| h.join("AppData/Roaming")).join("Claude/claude_desktop_config.json"),
            #[cfg(not(windows))]
            h.join("Library/Application Support/Claude/claude_desktop_config.json"),
            &bridge,
        ),
        client(
            "cursor",
            "Cursor",
            bin("cursor").is_some() || app_exists("Cursor.app"),
            h.join(".cursor/mcp.json"),
            &bridge,
        ),
        client(
            "antigravity",
            "Antigravity",
            app_exists("Antigravity.app") || bin("agy").is_some() || bin("antigravity").is_some(),
            h.join(".gemini/config/mcp_config.json"),
            &bridge,
        ),
        client(
            "workbuddy",
            "WorkBuddy",
            app_exists("WorkBuddy.app"),
            h.join(".workbuddy/mcp.json"),
            &bridge,
        ),
        pi_client(bin("pi"), pi_dir.join("mcp.json"), &bridge, &node),
    ];
    AgentEnv {
        node,
        bridge_path: bridge,
        data_dir: app.path().app_data_dir().ok()
            .and_then(|path| path.into_os_string().into_string().ok()).unwrap_or_default(),
        clients,
    }
}

fn main_only(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("请在流沙主窗口中操作".into())
    }
}

#[tauri::command]
pub async fn agent_env_check(app: AppHandle, window: tauri::WebviewWindow) -> Result<AgentEnv, String> {
    main_only(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut env = check(&app);
        setup::apply(&mut env, &[], None)?;
        Ok(env)
    })
    .await
    .map_err(|_| "无法检测本机助手")?
}

#[tauri::command]
pub async fn agent_setup(
    app: AppHandle,
    window: tauri::WebviewWindow,
    clients: Vec<String>,
    action: setup::Action,
) -> Result<AgentEnv, String> {
    let _write = crate::updater::WRITES.read().await;
    main_only(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _guard = LOCK.try_lock().map_err(|_| "正在更新助手配置")?;
        let mut env = check(&app);
        setup::apply(&mut env, &clients, Some(action))?;
        Ok(env)
    })
    .await
    .map_err(|_| "未能更新助手配置，请重新检测")?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelfTest {
    ok: bool,
    tool_count: usize,
    /// get_today 返回的「今天要做」条数
    todo_count: Option<usize>,
    millis: u128,
    error: Option<String>,
}

/// 启动一次 MCP 桥：initialize → tools/list → tools/call get_today，确认整条路是通的
fn selftest(app: &AppHandle) -> SelfTest {
    let started = Instant::now();
    let fail = |e: &str| SelfTest {
        ok: false,
        tool_count: 0,
        todo_count: None,
        millis: started.elapsed().as_millis(),
        error: Some(e.into()),
    };
    let Some(bridge) = bridge_path(app) else {
        return fail("找不到 MCP 桥文件");
    };
    let Ok(data_dir) = app.path().app_data_dir() else {
        return fail("无法定位应用数据目录");
    };
    let node = detect_node(&probe_shell());
    match node.path.as_deref().filter(|_| node.ok) {
        Some(path) => selftest_with(Path::new(path), &bridge, &data_dir),
        None => fail("找不到可用的 Node 18 或更高版本，请重新检测"),
    }
}

fn selftest_with(node: &Path, bridge: &Path, data_dir: &Path) -> SelfTest {
    let started = Instant::now();
    let fail = |e: &str| SelfTest {
        ok: false,
        tool_count: 0,
        todo_count: None,
        millis: started.elapsed().as_millis(),
        error: Some(e.into()),
    };
    let child = node_command(node)
        .arg(bridge)
        .arg("--data-dir").arg(data_dir)
        .env_remove("SANDGLASS_DATA_DIR")
        .env("SANDGLASS_MCP_LIVE_ONLY", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn();
    let Ok(mut child) = child else {
        return fail("启动 MCP 桥失败");
    };
    let mut stdin = child.stdin.take().unwrap();
    let stdout = child.stdout.take().unwrap();
    let (tx, rx) = mpsc::sync_channel::<String>(8);
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if tx.send(line).is_err() {
                break;
            }
        }
    });
    let mut tool_count = 0;
    let result = test_protocol(
        &mut stdin,
        &rx,
        started + Duration::from_secs(20),
        &mut tool_count,
    );
    drop(stdin);
    let _ = child.kill();
    let _ = child.wait();
    let millis = started.elapsed().as_millis();
    match result {
        Ok(todo_count) => SelfTest {
            ok: true,
            tool_count,
            todo_count: Some(todo_count),
            millis,
            error: None,
        },
        Err(e) => SelfTest {
            ok: false,
            tool_count,
            todo_count: None,
            millis,
            error: Some(e.into()),
        },
    }
}

fn test_protocol(
    mut stdin: impl Write,
    rx: &mpsc::Receiver<String>,
    deadline: Instant,
    tool_count: &mut usize,
) -> Result<usize, &'static str> {
    let mut send = |message: Value| writeln!(stdin, "{message}").map_err(|_| "MCP 桥意外退出");
    let receive = |id| loop {
        let timeout = "MCP 桥 20 秒内没有回应";
        let remaining = deadline
            .checked_duration_since(Instant::now())
            .ok_or(timeout)?;
        let line = rx.recv_timeout(remaining).map_err(|error| match error {
            mpsc::RecvTimeoutError::Timeout => timeout,
            mpsc::RecvTimeoutError::Disconnected => "MCP 桥意外退出",
        })?;
        let message: Value = serde_json::from_str(&line).map_err(|_| "MCP 桥返回了无效的 JSON")?;
        if message.get("id").is_none() {
            continue;
        }
        if message["id"].as_u64() != Some(id)
            || message["jsonrpc"] != "2.0"
            || message.get("error").is_some()
            || !message["result"].is_object()
        {
            return Err("MCP 桥返回了无效的响应");
        }
        break Ok(message["result"].clone());
    };
    send(serde_json::json!({
        "jsonrpc": "2.0", "id": 1, "method": "initialize",
        "params": {
            "protocolVersion": PROTOCOL_VERSION, "capabilities": {},
            "clientInfo": {"name": "sandglass-selftest", "version": "1"}
        }
    }))?;
    let initialized = receive(1)?;
    if initialized["protocolVersion"] != PROTOCOL_VERSION
        || initialized
            .pointer("/serverInfo/name")
            .and_then(Value::as_str)
            != Some("sandglass")
        || !initialized
            .pointer("/serverInfo/version")
            .and_then(Value::as_str)
            .is_some_and(|s| !s.is_empty())
        || !initialized
            .pointer("/capabilities/tools")
            .is_some_and(Value::is_object)
    {
        return Err("MCP 桥初始化响应无效");
    }
    send(serde_json::json!({"jsonrpc": "2.0", "method": "notifications/initialized"}))?;
    send(serde_json::json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}))?;
    let listed = receive(2)?;
    let tools = listed["tools"]
        .as_array()
        .ok_or("MCP 桥返回的工具列表无效")?;
    if !tools.iter().all(|tool| {
        tool["name"].as_str().is_some_and(|s| !s.is_empty())
            && tool.pointer("/inputSchema/type").and_then(Value::as_str) == Some("object")
    }) || !tools.iter().any(|tool| tool["name"] == "get_today")
    {
        return Err("MCP 桥返回的工具列表无效或缺少 get_today");
    }
    *tool_count = tools.len();
    send(serde_json::json!({
        "jsonrpc": "2.0", "id": 3, "method": "tools/call",
        "params": {"name": "get_today", "arguments": {}}
    }))?;
    let result = receive(3)?;
    if result
        .get("isError")
        .is_some_and(|value| value.as_bool() != Some(false))
    {
        return Err("无法实时读取今天的任务，请确认流沙正在运行并已开启本地 Agent 接口");
    }
    let invalid_read = "MCP 桥返回了无效的今日任务数据";
    let text = result
        .pointer("/content/0")
        .filter(|item| item["type"] == "text")
        .and_then(|item| item["text"].as_str())
        .ok_or(invalid_read)?;
    let data: Value = serde_json::from_str(text).map_err(|_| invalid_read)?;
    let todo = data["todo"].as_array().ok_or(invalid_read)?;
    if !todo
        .iter()
        .all(|task| task["id"].is_string() && task["title"].is_string())
    {
        return Err(invalid_read);
    }
    let total = data
        .pointer("/paging/todo/total")
        .and_then(Value::as_u64)
        .and_then(|n| usize::try_from(n).ok())
        .filter(|n| *n >= todo.len());
    Ok(total.unwrap_or(todo.len()))
}

#[tauri::command]
pub async fn agent_selftest(app: AppHandle, window: tauri::WebviewWindow) -> Result<SelfTest, String> {
    main_only(&window)?;
    tauri::async_runtime::spawn_blocking(move || selftest(&app))
        .await
        .map_err(|_| "无法测试 MCP 桥".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_node_major() {
        assert_eq!(node_major("v24.19.0"), Some(24));
        assert_eq!(node_major("v16.1.0").map(|m| m >= 18), Some(false));
        assert_eq!(node_major("garbage"), None);
    }

    #[test]
    fn recognizes_pi_versions_with_native_mcp() {
        assert!(!pi_has_native_mcp("0.73.0"));
        assert!(!pi_has_native_mcp("0.99.0-beta.1"));
        assert!(pi_has_native_mcp("0.99.0"));
        assert!(pi_has_native_mcp("v1.0.0"));
        assert!(!pi_has_native_mcp("1.0"));
        assert!(!pi_has_native_mcp("unknown"));
    }

    #[test]
    fn detects_sandglass_in_new_clients_user_configs() {
        let dir = std::env::temp_dir().join(format!("sg-new-clients-{}", std::process::id()));
        let bridge = "/Current/Sandglass.app/Contents/Resources/mcp/sandglass-mcp.mjs";
        for (id, default_path) in [
            ("antigravity", ".gemini/config/mcp_config.json"),
            ("workbuddy", ".workbuddy/mcp.json"),
            ("pi", ".pi/agent/mcp.json"),
        ] {
            let config = dir.join(default_path);
            fs::create_dir_all(config.parent().unwrap()).unwrap();
            let entry = |path| {
                serde_json::json!({
                    "mcpServers": {"sandglass": {"command": "/Node/bin/node", "args": [path]}}
                })
            };
            fs::write(&config, entry(bridge).to_string()).unwrap();
            let current = client(id, id, false, config.clone(), bridge);
            assert!(
                current.installed && current.registered && !current.stale,
                "{id}"
            );
            fs::write(&config, entry("/Old/sandglass-mcp.mjs").to_string()).unwrap();
            let stale = client(id, id, false, config, bridge);
            assert!(stale.registered && stale.stale, "{id}");
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn detects_registration_and_stale_path() {
        let dir = std::env::temp_dir().join(format!("sg-env-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let cfg = dir.join("config.toml");
        fs::write(&cfg, "[mcp_servers.sandglass]\ncommand = \"node\"\nargs = [\"/Old/Sandglass.app/Contents/Resources/mcp/sandglass-mcp.mjs\"]\n").unwrap();
        let now = "/Applications/Sandglass.app/Contents/Resources/mcp/sandglass-mcp.mjs";
        let c = client("codex", "Codex", false, cfg.clone(), now);
        assert!(c.installed && c.registered && c.stale);
        fs::write(
            &cfg,
            format!("[mcp_servers.sandglass]\ncommand = \"node\"\nargs = [\"{now}\"]\n"),
        )
        .unwrap();
        let c = client("codex", "Codex", false, cfg.clone(), now);
        assert!(c.registered && !c.stale);
        fs::write(&cfg, format!("[mcp_servers.my_bridge]\ncommand = \"node\"\nargs = [\"{now}\"]\nenabled = false\n")).unwrap();
        let c = client("codex", "Codex", false, cfg.clone(), now);
        assert_eq!(c.registrations[0].name, "my_bridge");
        assert!(!c.registrations[0].enabled);
        fs::write(&cfg, format!("# {now}\n[mcp_servers.renamed]\ncommand = \"node\"\nargs = [\"/Old/sandglass-mcp.mjs\"]\n")).unwrap();
        assert!(client("codex", "Codex", false, cfg.clone(), now).stale);
        fs::write(
            &cfg,
            format!("[mcp_servers.sandglass]\ncommand = \"node\"\nargs = [\"{now}.bak\"]\n"),
        )
        .unwrap();
        assert!(!client("codex", "Codex", false, cfg.clone(), now).registered);
        let missing = client("cursor", "Cursor", false, dir.join("nope.json"), now);
        assert!(!missing.installed && !missing.registered);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn detects_opencode_official_shapes_and_precedence() {
        let dir = std::env::temp_dir().join(format!("sg-opencode-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let json = dir.join("opencode.json");
        let jsonc = dir.join("opencode.jsonc");
        let bridge = "/Applications/Sandglass.app/Resources/sandglass-mcp.mjs";
        fs::write(
            &json,
            format!(
                r#"{{"mcp": {{"renamed": {{"type": "local", "command": ["node", "{bridge}"]}}}}}}"#
            ),
        )
        .unwrap();
        let v1 = opencode(false, &dir, bridge);
        assert!(v1.registered && !v1.stale);
        assert_eq!(v1.registrations[0].section, "mcp");
        fs::write(&jsonc, r#"{"mcp":{"renamed":{"enabled":false}}}"#).unwrap();
        let disabled = opencode(false, &dir, bridge);
        assert!(!disabled.registrations[0].enabled);
        assert_eq!(
            disabled.registrations[0].config_path,
            json.to_str().unwrap()
        );
        assert_eq!(
            disabled.registrations[0].enablement_config_path.as_deref(),
            jsonc.to_str()
        );
        fs::write(&jsonc, format!(r#"{{
           // {bridge}
           "mcp": {{ "servers": {{
               "renamed": {{ "type": "local", "command": ["node", "/Old/sandglass-mcp.mjs",], "disabled": true, }},
           }} }},
           "docs": "https://example.invalid/path/*safe*/",
        }}"#)).unwrap();
        let v2 = opencode(false, &dir, bridge);
        assert_eq!(v2.registrations.len(), 1);
        assert_eq!(v2.registrations[0].name, "renamed");
        assert_eq!(v2.registrations[0].section, "mcp.servers");
        assert_eq!(v2.registrations[0].config_path, jsonc.to_str().unwrap());
        assert!(!v2.registrations[0].enabled && v2.stale);
        fs::write(
            &jsonc,
            r#"{"mcp":{"servers":{"renamed":{"type":"remote","url":"https://example.invalid"}}}}"#,
        )
        .unwrap();
        assert!(!opencode(false, &dir, bridge).registered);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn detects_claude_projects_independently_of_user_registration() {
        let dir = std::env::temp_dir().join(format!("sg-claude-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let config = dir.join(".claude.json");
        let bridge = "/Current/sandglass-mcp.mjs";
        fs::write(&config, serde_json::json!({
            "mcpServers": {"alias": {"command": "node", "args": ["/Old/sandglass-mcp.mjs"]}},
            "projects": {
                "/sample/current": {"mcpServers": {"alias": {"command": "node", "args": [bridge]}}},
                "/sample/off": {
                    "mcpServers": {"another": {"command": "node", "args": [bridge]}},
                    "disabledMcpServers": ["another"]
                }
            },
            "unrelated": {"mcpServers": {"other": {"command": "node", "args": [bridge]}}}
        }).to_string()).unwrap();
        let claude = claude_code(false, config, bridge);
        assert!(claude.registered && claude.stale);
        assert_eq!(claude.local_only, ["/sample/current"]);
        let [user, current, disabled] = claude.registrations.as_slice() else {
            panic!("expected registrations for both scopes and one disabled project");
        };
        assert_eq!(user.name, "alias");
        assert!(user.project.is_none() && user.stale);
        assert_eq!(current.project.as_deref(), Some("/sample/current"));
        assert!(current.enabled && !current.stale);
        assert_eq!(disabled.project.as_deref(), Some("/sample/off"));
        assert_eq!(disabled.section, "disabledMcpServers");
        assert!(!disabled.enabled);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn detects_gemini_user_enablement() {
        let dir = std::env::temp_dir().join(format!("sg-gemini-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let config = dir.join("settings.json");
        let enablement = dir.join("mcp-server-enablement.json");
        let bridge = "/Current/sandglass-mcp.mjs";
        let servers = serde_json::json!({"Renamed": {"command": "node", "args": [bridge]}});
        fs::write(
            &config,
            serde_json::json!({"mcpServers": servers}).to_string(),
        )
        .unwrap();
        fs::write(&enablement, r#"{"renamed":{"enabled":false}}"#).unwrap();
        let c = client("gemini", "Gemini CLI", false, config.clone(), bridge);
        assert!(!c.registrations[0].enabled);
        assert_eq!(
            c.registrations[0].enablement_config_path.as_deref(),
            enablement.to_str()
        );
        fs::remove_file(enablement).unwrap();
        fs::write(
            &config,
            serde_json::json!({"mcpServers": servers, "mcp": {"allowed": ["unrelated"]}})
                .to_string(),
        )
        .unwrap();
        let c = client("gemini", "Gemini CLI", false, config.clone(), bridge);
        assert!(!c.registrations[0].enabled);
        assert_eq!(
            c.registrations[0].enablement_config_path.as_deref(),
            config.to_str()
        );
        fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn registrations_require_a_node_compatible_windows_path() {
        let bridge = r"D:\流沙 Preview\mcp\sandglass-mcp.mjs";
        for (script, stale) in [
            (bridge, false),
            ("d:/流沙 Preview/mcp/sandglass-mcp.mjs", false),
            (r"\\?\D:\流沙 Preview\mcp\sandglass-mcp.mjs", true),
            (r"C:\流沙 Preview\mcp\sandglass-mcp.mjs", true),
        ] {
            let entry = serde_json::json!({"command": "node.exe", "args": [script]});
            let info = registration("sandglass", &entry, "mcpServers", Path::new("test.json"), bridge);
            assert_eq!(info.unwrap().stale, stale, "{script}");
        }
    }

    #[test]
    fn rejects_invalid_selftest_results() {
        let node = path_candidates("node").find(|path| path.is_file());
        let node = node.expect("Node is required to build the MCP bridge");
        let dir = std::env::temp_dir().join(format!("sg-selftest-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let bridge = dir.join(BRIDGE_FILE);
        const INIT: &str = r#"{"protocolVersion":"2025-06-18","capabilities":{"tools":{}},"serverInfo":{"name":"sandglass","version":"1"}}"#;
        const TOOLS: &str = r#"[{"name":"get_today","inputSchema":{"type":"object"}}]"#;
        for (initialize, tools, content, expected) in [
            (INIT, TOOLS, r#"{"todo":[]}"#, Some(0)),
            (
                INIT,
                TOOLS,
                r#"{"todo":[{"id":"1","title":"Example"}],"paging":{"todo":{"total":4}}}"#,
                Some(4),
            ),
            ("{}", TOOLS, r#"{"todo":[]}"#, None),
            (
                INIT,
                r#"[{"name":"something_else","inputSchema":{"type":"object"}}]"#,
                r#"{"todo":[]}"#,
                None,
            ),
            (INIT, TOOLS, "malformed", None),
            (INIT, TOOLS, "{\"todo\":[]}\n（offline）", None),
        ] {
            let script = format!(
                r#"
                import {{ createInterface }} from 'node:readline';
                let initialized = false;
                createInterface({{input: process.stdin}}).on('line', line => {{
                    const {{id, method}} = JSON.parse(line);
                    if (method === 'notifications/initialized') initialized = true;
                    const results = {{}};
                    results[1] = {initialize};
                    results[2] = {{tools: {tools}}};
                    results[3] = {{content: [{{type: 'text', text: {content:?}}}]}};
                    if (id > 1 && !initialized) results[id] = {{}};
                    if (id !== undefined) console.log(JSON.stringify({{jsonrpc: '2.0', id, result: results[id]}}));
                }});
            "#
            );
            fs::write(&bridge, script).unwrap();
            let result = selftest_with(&node, &bridge, &dir);
            assert_eq!(
                result.ok,
                expected.is_some(),
                "{initialize} {tools} {content}"
            );
            assert_eq!(result.todo_count, expected);
        }
        fs::remove_dir_all(dir).unwrap();
    }
}
