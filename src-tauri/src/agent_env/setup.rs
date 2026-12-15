use super::{
    bridge_script, claude_code, client, edit, files, strings, AgentEnv, ClientInfo, NodeInfo,
};
use edit::{FORMAT, NAME};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::Path;

const MANUAL: &str = "已有登记由助手或用户维护，请在助手中管理";
const CONFLICT: &str = "已存在同名服务，请在助手中检查";
const DISABLED: &str = "助手限制或停用了流沙，请先在助手中检查";
const PROJECT: &str = "检测到目录范围的登记或停用设置，请在助手中管理";
const NOT_READY: &str = "请先确认 Node 和 MCP 桥可用";
type Result<T> = std::result::Result<T, &'static str>;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Connect,
    Disconnect,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Outcome {
    ok: bool,
    message: &'static str,
    backup_name: Option<String>,
}

struct Change {
    action: Action,
    before: Option<String>,
    after: String,
}

fn is_name(name: &str) -> bool {
    name.trim().eq_ignore_ascii_case(NAME)
}

// 只标记本次生成的启动参数。它不是凭证，手工登记、移到另一份配置或被编辑都不会被接管。
fn registration(c: &ClientInfo, node: &str, bridge: &str, data_dir: &str) -> Value {
    let identity = json!([c.id, c.config_path, node, bridge, data_dir]);
    let digest = Sha256::digest(identity.to_string().as_bytes());
    let mut entry = json!({
        "command": node, "args": [bridge, "--data-dir", data_dir],
        "env": { "SANDGLASS_MCP_REGISTRATION": format!("{digest:x}") }
    });
    if matches!(c.id, "claude-code" | "cursor") {
        entry["type"] = "stdio".into();
    }
    entry
}

// 复杂启动参数或包装命令不一定能判定为有效登记，但也不能再建一份绕开停用设置。
fn may_run_bridge(value: &Value) -> bool {
    ["command", "args"].iter().any(|key| {
        value[*key]
            .to_string()
            .to_ascii_lowercase()
            .contains(super::BRIDGE_FILE)
    })
}

fn check_scope(scope: &Value) -> Result<()> {
    if !scope.is_object() {
        return Err(FORMAT);
    }
    for key in [
        "disabledMcpServers",
        "disabledMcpjsonServers",
        "enabledMcpjsonServers",
    ] {
        if let Some(value) = scope.get(key) {
            if strings(value).ok_or(FORMAT)?.into_iter().any(is_name) {
                return Err(DISABLED);
            }
        }
    }
    Ok(())
}

fn check_gemini(path: &Path) -> Result<()> {
    if let Some(text) = files::read(&path.with_file_name("mcp-server-enablement.json"))? {
        let data = edit::json(&text)?;
        for (name, state) in data.as_object().ok_or(FORMAT)? {
            if is_name(name) && state["enabled"] != true {
                return Err(DISABLED);
            }
        }
    }
    Ok(())
}

fn check_policy(id: &str, path: &Path, data: &Value) -> Result<()> {
    check_scope(data)?;
    if id == "claude-code" {
        if let Some(projects) = data.get("projects") {
            for scope in projects.as_object().ok_or(FORMAT)?.values() {
                check_scope(scope).map_err(|_| PROJECT)?;
                if let Some(map) = scope.get("mcpServers") {
                    if map
                        .as_object()
                        .ok_or(FORMAT)?
                        .iter()
                        .any(|(name, v)| is_name(name) || may_run_bridge(v))
                    {
                        return Err(PROJECT);
                    }
                }
            }
        }
    }
    if id == "gemini" {
        if let Some(mcp) = data.get("mcp") {
            if !mcp.is_object() {
                return Err(FORMAT);
            }
            for key in ["allowed", "excluded"] {
                if let Some(value) = mcp.get(key) {
                    if strings(value).ok_or(FORMAT)?.into_iter().any(is_name) == (key == "excluded")
                    {
                        return Err(DISABLED);
                    }
                }
            }
        }
        check_gemini(path)?;
    }
    Ok(())
}

fn plan(c: &ClientInfo, node: &NodeInfo, bridge: &str, data_dir: &str) -> Result<Change> {
    if !c.installed {
        return Err("未检测到助手");
    }
    match c.id {
        "claude-code" | "codex" | "gemini" | "cursor" | "claude-desktop" | "antigravity" => {}
        "pi" if c.command_path.is_some() && c.setup_blocker.is_none() => {}
        "pi" => return Err("请先确认 Pi 已安装并支持原生 MCP"),
        "opencode" => return Err("OpenCode 各版本的配置方式不同，请按版本手动登记"),
        "workbuddy" => return Err("请在自定义连接器中添加流沙，并按提示点「信任」"),
        _ => return Err("不支持的助手"),
    }
    let path = Path::new(&c.config_path);
    if c.config_path.contains(char::REPLACEMENT_CHARACTER) {
        return Err(FORMAT);
    }
    let before = files::read(path)?;
    let codex = c.id == "codex";
    let text = before.as_deref().unwrap_or(if codex { "" } else { "{}\n" });
    let data = edit::parse(c.id, text)?;
    check_policy(c.id, path, &data)?;
    let section = if codex { "mcp_servers" } else { "mcpServers" };
    if data
        .get(if codex { "mcpServers" } else { "mcp_servers" })
        .is_some()
        || data.get("servers").is_some()
    {
        return Err(FORMAT);
    }
    let mut current = None;
    if let Some(servers) = data.get(section) {
        for (name, value) in servers.as_object().ok_or(FORMAT)? {
            if !value.is_object() {
                return Err(FORMAT);
            }
            if name == NAME {
                current = Some(value);
            } else if is_name(name) {
                return Err(CONFLICT);
            } else if may_run_bridge(value) {
                return Err(MANUAL);
            }
        }
    }
    let (action, entry) = if let Some(value) = current {
        let script = bridge_script(value, section).ok_or(CONFLICT)?;
        let cmd = value["command"].as_str().ok_or(MANUAL)?;
        if value != &registration(c, cmd, script, data_dir) {
            return Err(MANUAL);
        }
        (Action::Disconnect, value.clone())
    } else {
        if c.registered {
            return Err(MANUAL);
        }
        let cmd = node.path.as_deref().filter(|_| node.ok).ok_or(NOT_READY)?;
        if ![cmd, bridge, data_dir]
            .iter()
            .all(|p| Path::new(p).is_absolute() && !p.contains('$'))
        {
            return Err(NOT_READY);
        }
        (Action::Connect, registration(c, cmd, bridge, data_dir))
    };
    let after = edit::change(c.id, text, data, &entry, action == Action::Disconnect)?;
    Ok(Change {
        action,
        before,
        after,
    })
}

fn execute(c: &ClientInfo, change: &Change, requested: Action) -> Result<Outcome> {
    if change.action != requested {
        return Err("登记状态已变化，请重新检测");
    }
    let path = Path::new(&c.config_path);
    let (backup_name, conflict) =
        files::save(path, change.before.as_deref(), &change.after, || {
            if c.id == "gemini" {
                check_gemini(path)?;
            }
            Ok(())
        })?;
    if conflict {
        return Ok(Outcome {
            ok: false,
            message: "助手同时修改了配置，已保留实际版本。请先核对同目录备份，必要时恢复后重新检测",
            backup_name,
        });
    }
    let message = match requested {
        Action::Connect => "已登记，请重启助手并按提示授权",
        Action::Disconnect => "已移除用户登记，请重启助手",
    };
    Ok(Outcome {
        ok: true,
        message,
        backup_name,
    })
}

// 只从 Rust 检测清单选目标。批量操作逐项独立，单个失败不会中止其余登记。
pub(super) fn apply(env: &mut AgentEnv, ids: &[String], action: Option<Action>) -> Result<()> {
    if action.is_some()
        && (ids.is_empty()
            || ids.len() > env.clients.len()
            || (action == Some(Action::Disconnect) && ids.len() != 1)
            || ids.iter().any(|id| !env.clients.iter().any(|c| c.id == id)))
    {
        return Err("请选择有效的助手");
    }
    for c in &mut env.clients {
        c.setup_action = None;
        c.setup_note = None;
        c.setup_result = None;
        if !c.installed && !ids.iter().any(|id| id == c.id) {
            continue;
        }
        let mut next = plan(c, &env.node, &env.bridge_path, &env.data_dir);
        if let Some(requested) = action.filter(|_| ids.iter().any(|id| id == c.id)) {
            let result = next
                .as_ref()
                .map_err(|e| *e)
                .and_then(|change| execute(c, change, requested));
            let path = Path::new(&c.config_path).to_owned();
            let mut fresh = if c.id == "claude-code" {
                claude_code(c.installed, path, &env.bridge_path)
            } else {
                client(c.id, c.name, c.installed, path, &env.bridge_path)
            };
            fresh.command_path = c.command_path.take();
            fresh.setup_blocker = c.setup_blocker.take();
            fresh.setup_result = Some(result.unwrap_or_else(|message| Outcome {
                ok: false,
                message,
                backup_name: None,
            }));
            *c = fresh;
            next = plan(c, &env.node, &env.bridge_path, &env.data_dir);
        }
        for r in &mut c.registrations {
            r.other_workspace = r
                .data_dir
                .as_deref()
                .is_some_and(|dir| !super::same_path(dir, &env.data_dir));
        }
        match next {
            Ok(change) => c.setup_action = Some(change.action),
            Err(note) => c.setup_note = Some(note),
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests;
