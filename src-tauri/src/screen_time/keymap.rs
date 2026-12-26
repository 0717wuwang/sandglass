//! Anonymous physical keycode mapping and common-shortcut allowlist.
//! Never records text characters, keystroke order, timestamps or clipboard data.

use std::collections::BTreeMap;

#[derive(Default, Clone, Debug, PartialEq, Eq)]
pub(super) struct KeyBatch {
    pub(super) keys: BTreeMap<&'static str, u32>,
    pub(super) combos: BTreeMap<&'static str, u32>,
}

impl KeyBatch {
    pub(super) fn is_empty(&self) -> bool {
        self.keys.is_empty() && self.combos.is_empty()
    }

    pub(super) fn record(&mut self, code: &'static str, primary_modifier: bool) {
        let count = self.keys.entry(code).or_default();
        *count = count.saturating_add(1);
        if primary_modifier && is_common_shortcut(code) {
            let combo = self.combos.entry(code).or_default();
            *combo = combo.saturating_add(1);
        }
    }

    pub(super) fn merge_into(
        &self,
        key_heat: &mut BTreeMap<String, u32>,
        combos: &mut BTreeMap<String, u32>,
    ) {
        for (&code, &n) in &self.keys {
            if n == 0 {
                continue;
            }
            let slot = key_heat.entry(code.to_owned()).or_default();
            *slot = slot.saturating_add(n);
        }
        for (&code, &n) in &self.combos {
            if n == 0 {
                continue;
            }
            let slot = combos.entry(code.to_owned()).or_default();
            *slot = slot.saturating_add(n);
        }
    }
}

/// Common shortcut allowlist (paired with Cmd on macOS or Ctrl on Windows).
pub(super) fn is_common_shortcut(code: &str) -> bool {
    matches!(
        code,
        "KeyC"
            | "KeyV"
            | "KeyZ"
            | "KeyS"
            | "KeyF"
            | "KeyX"
            | "KeyA"
            | "KeyN"
            | "KeyW"
            | "KeyK"
            | "KeyB"
    )
}

/// Maps macOS virtual keycodes (`CGKeyCode` / Carbon HIToolbox `kVK_*`) to canonical DOM codes.
#[cfg(any(target_os = "macos", test))]
pub(super) fn mac_keycode(code: u16) -> Option<&'static str> {
    Some(match code {
        0x00 => "KeyA",
        0x01 => "KeyS",
        0x02 => "KeyD",
        0x03 => "KeyF",
        0x04 => "KeyH",
        0x05 => "KeyG",
        0x06 => "KeyZ",
        0x07 => "KeyX",
        0x08 => "KeyC",
        0x09 => "KeyV",
        0x0B => "KeyB",
        0x0C => "KeyQ",
        0x0D => "KeyW",
        0x0E => "KeyE",
        0x0F => "KeyR",
        0x10 => "KeyY",
        0x11 => "KeyT",
        0x12 => "Digit1",
        0x13 => "Digit2",
        0x14 => "Digit3",
        0x15 => "Digit4",
        0x16 => "Digit6",
        0x17 => "Digit5",
        0x18 => "Equal",
        0x19 => "Digit9",
        0x1A => "Digit7",
        0x1B => "Minus",
        0x1C => "Digit8",
        0x1D => "Digit0",
        0x1E => "BracketRight",
        0x1F => "KeyO",
        0x20 => "KeyU",
        0x21 => "BracketLeft",
        0x22 => "KeyI",
        0x23 => "KeyP",
        0x24 => "Enter",
        0x25 => "KeyL",
        0x26 => "KeyJ",
        0x27 => "Quote",
        0x28 => "KeyK",
        0x29 => "Semicolon",
        0x2A => "Backslash",
        0x2B => "Comma",
        0x2C => "Slash",
        0x2D => "KeyN",
        0x2E => "KeyM",
        0x2F => "Period",
        0x30 => "Tab",
        0x31 => "Space",
        0x32 => "Backquote",
        0x33 => "Backspace",
        0x35 => "Escape",
        0x36 => "MetaRight",
        0x37 => "MetaLeft",
        0x38 => "ShiftLeft",
        0x39 => "CapsLock",
        0x3A => "AltLeft",
        0x3B => "ControlLeft",
        0x3C => "ShiftRight",
        0x3D => "AltRight",
        0x3E => "ControlRight",
        0x3F => "Fn",
        0x41 => "NumpadDecimal",
        0x43 => "NumpadMultiply",
        0x45 => "NumpadAdd",
        0x47 => "NumLock",
        0x4B => "NumpadDivide",
        0x4C => "NumpadEnter",
        0x4E => "NumpadSubtract",
        0x52 => "Numpad0",
        0x53 => "Numpad1",
        0x54 => "Numpad2",
        0x55 => "Numpad3",
        0x56 => "Numpad4",
        0x57 => "Numpad5",
        0x58 => "Numpad6",
        0x59 => "Numpad7",
        0x5B => "Numpad8",
        0x5C => "Numpad9",
        0x60 => "F5",
        0x61 => "F6",
        0x62 => "F7",
        0x63 => "F3",
        0x64 => "F8",
        0x65 => "F9",
        0x67 => "F11",
        0x6D => "F10",
        0x6F => "F12",
        0x72 => "Insert",
        0x73 => "Home",
        0x74 => "PageUp",
        0x75 => "Delete",
        0x76 => "F4",
        0x77 => "End",
        0x78 => "F2",
        0x79 => "PageDown",
        0x7A => "F1",
        0x7B => "ArrowLeft",
        0x7C => "ArrowRight",
        0x7D => "ArrowDown",
        0x7E => "ArrowUp",
        _ => return None,
    })
}

/// Maps Windows DirectInput keyboard offsets (`DIK_*` in `c_dfDIKeyboard`) to canonical DOM codes.
#[cfg(any(windows, test))]
pub(super) fn dik_keycode(ofs: u32) -> Option<&'static str> {
    Some(match ofs {
        0x01 => "Escape",
        0x02 => "Digit1",
        0x03 => "Digit2",
        0x04 => "Digit3",
        0x05 => "Digit4",
        0x06 => "Digit5",
        0x07 => "Digit6",
        0x08 => "Digit7",
        0x09 => "Digit8",
        0x0A => "Digit9",
        0x0B => "Digit0",
        0x0C => "Minus",
        0x0D => "Equal",
        0x0E => "Backspace",
        0x0F => "Tab",
        0x10 => "KeyQ",
        0x11 => "KeyW",
        0x12 => "KeyE",
        0x13 => "KeyR",
        0x14 => "KeyT",
        0x15 => "KeyY",
        0x16 => "KeyU",
        0x17 => "KeyI",
        0x18 => "KeyO",
        0x19 => "KeyP",
        0x1A => "BracketLeft",
        0x1B => "BracketRight",
        0x1C => "Enter",
        0x1D => "ControlLeft",
        0x1E => "KeyA",
        0x1F => "KeyS",
        0x20 => "KeyD",
        0x21 => "KeyF",
        0x22 => "KeyG",
        0x23 => "KeyH",
        0x24 => "KeyJ",
        0x25 => "KeyK",
        0x26 => "KeyL",
        0x27 => "Semicolon",
        0x28 => "Quote",
        0x29 => "Backquote",
        0x2A => "ShiftLeft",
        0x2B => "Backslash",
        0x2C => "KeyZ",
        0x2D => "KeyX",
        0x2E => "KeyC",
        0x2F => "KeyV",
        0x30 => "KeyB",
        0x31 => "KeyN",
        0x32 => "KeyM",
        0x33 => "Comma",
        0x34 => "Period",
        0x35 => "Slash",
        0x36 => "ShiftRight",
        0x37 => "NumpadMultiply",
        0x38 => "AltLeft",
        0x39 => "Space",
        0x3A => "CapsLock",
        0x3B => "F1",
        0x3C => "F2",
        0x3D => "F3",
        0x3E => "F4",
        0x3F => "F5",
        0x40 => "F6",
        0x41 => "F7",
        0x42 => "F8",
        0x43 => "F9",
        0x44 => "F10",
        0x45 => "NumLock",
        0x46 => "ScrollLock",
        0x47 => "Numpad7",
        0x48 => "Numpad8",
        0x49 => "Numpad9",
        0x4A => "NumpadSubtract",
        0x4B => "Numpad4",
        0x4C => "Numpad5",
        0x4D => "Numpad6",
        0x4E => "NumpadAdd",
        0x4F => "Numpad1",
        0x50 => "Numpad2",
        0x51 => "Numpad3",
        0x52 => "Numpad0",
        0x53 => "NumpadDecimal",
        0x57 => "F11",
        0x58 => "F12",
        0x9C => "NumpadEnter",
        0x9D => "ControlRight",
        0xB5 => "NumpadDivide",
        0xB7 => "PrintScreen",
        0xB8 => "AltRight",
        0xC5 => "Pause",
        0xC7 => "Home",
        0xC8 => "ArrowUp",
        0xC9 => "PageUp",
        0xCB => "ArrowLeft",
        0xCD => "ArrowRight",
        0xCF => "End",
        0xD0 => "ArrowDown",
        0xD1 => "PageDown",
        0xD2 => "Insert",
        0xD3 => "Delete",
        0xDB => "MetaLeft",
        0xDC => "MetaRight",
        0xDD => "ContextMenu",
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_mac_and_windows_physical_keys_and_common_shortcuts() {
        assert_eq!(mac_keycode(0x31), Some("Space"));
        assert_eq!(mac_keycode(0x37), Some("MetaLeft"));
        assert_eq!(mac_keycode(0x3F), Some("Fn"));
        assert_eq!(mac_keycode(0x7E), Some("ArrowUp"));
        assert_eq!(dik_keycode(0x39), Some("Space"));
        assert_eq!(dik_keycode(0xDB), Some("MetaLeft"));
        assert_eq!(dik_keycode(0x52), Some("Numpad0"));
        assert_eq!(dik_keycode(0xC9), Some("PageUp"));

        let mut batch = KeyBatch::default();
        batch.record("KeyC", true);
        batch.record("KeyC", false);
        batch.record("KeyQ", true); // Not in common shortcut allowlist.
        assert_eq!(batch.keys.get("KeyC"), Some(&2));
        assert_eq!(batch.keys.get("KeyQ"), Some(&1));
        assert_eq!(batch.combos.get("KeyC"), Some(&1));
        assert_eq!(batch.combos.get("KeyQ"), None);
    }
}
