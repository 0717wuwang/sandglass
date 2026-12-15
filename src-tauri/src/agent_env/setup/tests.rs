use super::*;
use std::fs;
use tempfile::TempDir;

fn fixture(ids: &[&'static str]) -> (TempDir, AgentEnv) {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().canonicalize().unwrap();
    let bridge = root
        .join("流沙 Sam's App/sandglass-mcp.mjs")
        .display()
        .to_string();
    let clients = ids
        .iter()
        .map(|id| {
            let file = if *id == "codex" {
                "config.toml"
            } else {
                "settings.json"
            };
            client(id, id, true, root.join(id).join(file), &bridge)
        })
        .collect();
    let node = NodeInfo {
        path: Some(root.join("Node v24/bin/node").display().to_string()),
        version: None,
        ok: true,
    };
    (
        tmp,
        AgentEnv {
            clients,
            node,
            bridge_path: bridge,
            data_dir: root.join("沙盒 目录").display().to_string(),
        },
    )
}

fn put(c: &ClientInfo, text: &str) {
    let path = Path::new(&c.config_path);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

fn run(env: &mut AgentEnv, action: Action) -> bool {
    let ids = [env.clients[0].id.to_owned()];
    apply(env, &ids, Some(action)).unwrap();
    env.clients[0].setup_result.as_ref().unwrap().ok
}

#[test]
fn roundtrip_preserves_source_and_makes_private_backups() {
    for (id, original) in [
        ("codex", "# 模型\r\nmodel = 'test'\r\n[mcp_servers.other]\r\ncommand='keep' # secret\r\n"),
        ("claude-code", r#"{"projects":{"p":{"mcpServers":{}}},"mcpServers":{"keep":{"env":{"K":"secret"}}}}"#),
        ("gemini", "\u{feff}{ /* 注释 */ \"mcpServers\": { // secret\n \"other\": {\"url\": \"https://a:b\"} }}"),
        ("cursor", r#"{ "mcpServers":{}, "other": 12345678901234567890123, "unrelated":"secret" }"#),
        ("claude-desktop", r#"{"mcpServers":{},"preferences":{"key":"secret"}}"#),
        ("antigravity", r#"{"mcpServers":{"test":{"serverUrl":"https://secret"}}}"#),
        ("pi", r#"{"mcpServers":{}}"#),
    ] {
        let (_tmp, mut env) = fixture(&[id]);
        if id == "pi" {
            env.clients[0].command_path = Some("synthetic-pi".into());
        }
        put(&env.clients[0], original);
        let path = env.clients[0].config_path.clone();
        apply(&mut env, &[], None).unwrap();
        assert_eq!(env.clients[0].setup_action, Some(Action::Connect), "{id}");
        assert_eq!(fs::read_to_string(&path).unwrap(), original);
        assert!(run(&mut env, Action::Connect));
        let c = &env.clients[0];
        let config = edit::parse(id, &fs::read_to_string(&path).unwrap()).unwrap();
        let args = &config[if id == "codex" { "mcp_servers" } else { "mcpServers" }][NAME]["args"];
        assert_eq!(args[1], "--data-dir");
        assert!(args[2].as_str().unwrap().ends_with("沙盒 目录"));
        assert!(c.registered && !c.stale && c.setup_action == Some(Action::Disconnect));
        assert!(!serde_json::to_string(&env).unwrap().contains("secret"));
        let name = c.setup_result.as_ref().unwrap().backup_name.as_ref().unwrap();
        let backup = Path::new(&path).with_file_name(name);
        assert_eq!(fs::read_to_string(&backup).unwrap(), original);
        #[cfg(unix)]
        for file in [Path::new(&path), backup.as_path()] {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(file).unwrap().permissions().mode() & 0o777, 0o600);
        }
        assert!(!run(&mut env, Action::Connect));
        let original_dir = env.data_dir.clone();
        env.data_dir.push_str("-other");
        assert!(!run(&mut env, Action::Disconnect));
        env.data_dir = original_dir;
        env.node.ok = false;
        env.bridge_path.clear();
        assert!(run(&mut env, Action::Disconnect));
        assert_eq!(fs::read_to_string(path).unwrap(), original);
        assert!(!env.clients[0].registered);
    }
}

#[test]
fn skip_conflicting_disabled_local_and_unknown_configs_without_backup() {
    for (id, text) in [
        ("codex", "[mcp_servers.sandglass]\nenabled=false"),
        ("codex", "mcp_servers = 'other'"),
        ("codex", "broken = ["),
        ("cursor", "{"),
        ("pi", "{}"),
        ("workbuddy", "{}"),
        ("opencode", "{}"),
        (
            "cursor",
            r#"{"mcpServers": {"sandglass": {"url": "secret"}}}"#,
        ),
        ("cursor", r#"{"mcpServers": {"SandGlass": {}}}"#),
        (
            "cursor",
            r#"{"mcpServers": {"alias": {"command": "node", "args":["/old/sandglass-mcp.mjs"]}}}"#,
        ),
        (
            "cursor",
            r#"{"mcpServers": {"sandglass": {}}, "mcpServers":{}}"#,
        ),
        ("cursor", r#"{"mcpServers":{"other":{"command":"node","disabled":true,"args":["--require","/tmp/preload.cjs","/Current/sandglass-mcp.mjs"]}}}"#),
        ("claude-code", r#"{"projects":{"proj":{"mcpServers":{"alias":{"command":"sh","args":["-c","node /old/sandglass-mcp.mjs"]}}}}}"#),
        ("codex", "[mcp_servers.alias]\nenabled=false\ncommand='node'\nargs=['--require','preload','/current/sandglass-mcp.mjs']"),
        ("cursor", r#"{"mcpServers": null}"#),
        ("cursor", r#"{"servers": {"sandglass": {}}}"#),
        ("cursor", r#"{"mcpServers":{"other":false}}"#),
        ("gemini", r#"{"mcp":{"allowed":["other"]}}"#),
        ("gemini", r#"{"mcp":{"excluded":["Sandglass"]}}"#),
        (
            "claude-code",
            r#"{"projects":{"proj":{"mcpServers":{"sandglass":{"url":"custom"}}}}}"#,
        ),
        (
            "claude-code",
            r#"{"projects":{"proj":{"disabledMcpServers":["sandglass"]}}}"#,
        ),
        (
            "claude-code",
            r#"{"projects":{"proj":{"mcpServers":{"x":{"command":"node","args":["/old/sandglass-mcp.mjs"]}}}}}"#,
        ),
    ] {
        let (_tmp, mut env) = fixture(&[id]);
        put(&env.clients[0], text);
        assert!(!run(&mut env, Action::Connect), "{id} {text}");
        assert!(!run(&mut env, Action::Disconnect));
        let path = Path::new(&env.clients[0].config_path);
        assert_eq!(fs::read_to_string(path).unwrap(), text);
        assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 1);
    }
}

#[test]
fn registration_for_another_workspace_is_reported_and_left_alone() {
    let (_tmp, mut env) = fixture(&["cursor"]);
    assert!(run(&mut env, Action::Connect));
    let file = env.clients[0].config_path.clone();
    let before = fs::read(&file).unwrap();
    env.data_dir.push_str("-different");
    apply(&mut env, &[], None).unwrap();
    let json = serde_json::to_value(&env.clients[0]).unwrap();
    assert_eq!(json["registrations"][0]["otherWorkspace"], true);
    assert!(env.clients[0].setup_action.is_none());
    assert!(!run(&mut env, Action::Disconnect));
    assert_eq!(fs::read(file).unwrap(), before);
}

#[test]
fn edited_and_manually_created_entries_are_not_owned() {
    let (_tmp, mut env) = fixture(&["cursor"]);
    assert!(run(&mut env, Action::Connect));
    let path = env.clients[0].config_path.clone();
    let original = fs::read_to_string(&path).unwrap();
    for change in [
        json!({"enabled":false}),
        json!({"command":"custom"}),
        json!({"env":{}}),
    ] {
        let mut data = edit::json(&original).unwrap();
        data["mcpServers"][NAME]
            .as_object_mut()
            .unwrap()
            .extend(change.as_object().unwrap().clone());
        let text = data.to_string();
        fs::write(&path, &text).unwrap();
        assert!(!run(&mut env, Action::Disconnect));
        assert_eq!(fs::read_to_string(&path).unwrap(), text);
    }
}

#[test]
fn batch_skips_failed_clients_and_rejects_invalid_targets() {
    let (_tmp, mut env) = fixture(&["gemini", "codex", "cursor"]);
    put(&env.clients[0], "{}");
    let policy =
        Path::new(&env.clients[0].config_path).with_file_name("mcp-server-enablement.json");
    fs::write(&policy, r#"{"sandglass":{"enabled":false}}"#).unwrap();
    assert!(apply(&mut env, &["../fake".into()], Some(Action::Connect)).is_err());
    let ids = ["gemini".into(), "codex".into(), "cursor".into()];
    assert!(apply(&mut env, &ids, Some(Action::Disconnect)).is_err());
    apply(&mut env, &ids, Some(Action::Connect)).unwrap();
    let results: Vec<_> = env
        .clients
        .iter()
        .map(|c| c.setup_result.as_ref().unwrap().ok)
        .collect();
    assert_eq!(results, [false, true, true]);
    assert_eq!(
        fs::read_to_string(&env.clients[0].config_path).unwrap(),
        "{}"
    );
}

#[test]
fn concurrent_change_or_failed_policy_check_preserves_the_original() {
    let (_tmp, env) = fixture(&["cursor"]);
    let c = &env.clients[0];
    put(c, "{}");
    let path = Path::new(&c.config_path);
    assert!(files::save(path, Some("{}"), "new", || Err("stop")).is_err());
    assert!(files::save(path, Some("{}"), "new", || {
        put(c, "other");
        Ok(())
    })
    .is_err());
    assert_eq!(fs::read_to_string(path).unwrap(), "other");
    assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 1);
}

#[cfg(unix)]
#[test]
fn linked_directory_is_not_modified() {
    let (_tmp, mut env) = fixture(&["cursor"]);
    let dir = Path::new(&env.clients[0].config_path).parent().unwrap();
    std::os::unix::fs::symlink(dir.parent().unwrap(), dir).unwrap();
    assert!(!run(&mut env, Action::Connect));
}
