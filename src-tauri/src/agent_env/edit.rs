//! 用解析器定位 JSON 字段，TOML 只追加或移除本应用生成的独立表。
//! 不序列化整份配置。修改后重新解析，确认除目标条目外语义完全相同。
use super::strip_jsonc;
use serde_json::{value::RawValue, Value};
use std::collections::BTreeMap;

pub(super) const FORMAT: &str = "配置格式无法安全合并，请在助手中手动设置";
pub(super) const NAME: &str = "sandglass";
type Result<T> = std::result::Result<T, &'static str>;

pub(super) fn json(text: &str) -> Result<Value> {
    let data: Value = serde_json::from_str(text).map_err(|_| FORMAT)?;
    // serde_json 默认保留重复键的最后一项。合法 JSON 中，字符串外的冒号与键一一对应。
    fn keys(value: &Value) -> usize {
        match value {
            Value::Object(map) => map.len() + map.values().map(keys).sum::<usize>(),
            Value::Array(items) => items.iter().map(keys).sum(),
            _ => 0,
        }
    }
    let (mut quoted, mut count) = (false, 0);
    let mut bytes = text.bytes();
    while let Some(b) = bytes.next() {
        match b {
            b'\\' if quoted => {
                bytes.next();
            }
            b'"' => quoted = !quoted,
            b':' if !quoted => count += 1,
            _ => {}
        }
    }
    (data.is_object() && count == keys(&data))
        .then_some(data)
        .ok_or(FORMAT)
}

pub(super) fn parse(id: &str, text: &str) -> Result<Value> {
    match id {
        "codex" => toml::from_str(text).map_err(|_| FORMAT),
        "gemini" => json(&strip_jsonc(text, false).ok_or(FORMAT)?),
        _ => json(text),
    }
}

fn edit_json(text: &str, masked: &str, entry: &Value, remove: bool) -> Result<String> {
    type Fields<'a> = BTreeMap<String, &'a RawValue>;
    let root: Fields = serde_json::from_str(masked).map_err(|_| FORMAT)?;
    let section = root.get("mcpServers").map(|v| v.get());
    let object = section.unwrap_or_else(|| masked.trim());
    let fields: Fields = serde_json::from_str(object).map_err(|_| FORMAT)?;
    // RawValue 直接借用等长的原文切片，偏移量对含中文、转义字符的配置也成立。
    let offset = |s: &str| s.as_ptr() as usize - masked.as_ptr() as usize;
    let mut output = text.to_owned();
    if remove {
        let value = fields.get(NAME).ok_or(FORMAT)?.get();
        let left = &masked[..offset(value)];
        let key = left
            .trim_end()
            .strip_suffix(':')
            .ok_or(FORMAT)?
            .trim_end()
            .strip_suffix("\"sandglass\"")
            .ok_or(FORMAT)?;
        let mut start = key.len();
        let mut end = left.len() + value.len();
        if let Some(prev) = key.trim_end().strip_suffix(',') {
            start = prev.len();
        } else if let Some(next) = masked[end..].trim_start().strip_prefix(',') {
            end = offset(next);
        }
        if text[start..end] != masked[start..end] {
            return Err(FORMAT); // 用户另加了注释
        }
        output.replace_range(start..end, "");
    } else {
        let mut field = format!("\"sandglass\": {entry}");
        if section.is_none() {
            field = format!("\"mcpServers\": {{{field}}}");
        }
        if !fields.is_empty() {
            field.push(',');
        }
        output.insert_str(offset(object) + 1, &field);
    }
    Ok(output)
}

pub(super) fn change(
    id: &str,
    text: &str,
    mut expected: Value,
    entry: &Value,
    remove: bool,
) -> Result<String> {
    let codex = id == "codex";
    let section = if codex { "mcp_servers" } else { "mcpServers" };
    let output = if codex {
        let mut table = format!(
            "[mcp_servers.sandglass]\ncommand = {}\nargs = {}\nenv = {{ SANDGLASS_MCP_REGISTRATION = {} }}\n",
            entry["command"], entry["args"], entry["env"]["SANDGLASS_MCP_REGISTRATION"],
        );
        if text.contains("\r\n") {
            table = table.replace('\n', "\r\n");
        }
        if remove {
            text.replacen(&table, "", 1)
        } else {
            let separator = if text.is_empty() || text.ends_with('\n') {
                ""
            } else if text.contains("\r\n") {
                "\r\n"
            } else {
                "\n"
            };
            format!("{text}{separator}{table}")
        }
    } else if id == "gemini" {
        edit_json(
            text,
            &strip_jsonc(text, false).ok_or(FORMAT)?,
            entry,
            remove,
        )?
    } else {
        edit_json(text, text, entry, remove)?
    };
    let actual = parse(id, &output)?;
    if remove {
        let servers = expected[section].as_object_mut().ok_or(FORMAT)?;
        servers.remove(NAME);
        if codex && servers.is_empty() && actual.get(section).is_none() {
            expected.as_object_mut().ok_or(FORMAT)?.remove(section);
        }
    } else {
        expected[section][NAME] = entry.clone();
    }
    (actual == expected).then_some(output).ok_or(FORMAT)
}
