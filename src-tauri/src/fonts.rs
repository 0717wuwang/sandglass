#[derive(serde::Serialize)]
pub struct FontFamily {
    family: String,
    label: String,
}

// 只在打开字体选择器时列出字族。保留原名供 CSS 使用，本地化名称用于展示和搜索。
#[tauri::command]
pub async fn list_system_fonts(_app: tauri::AppHandle) -> Vec<FontFamily> {
    #[cfg(target_os = "macos")]
    {
        let (tx, mut rx) = tauri::async_runtime::channel(1);
        let _ = _app.run_on_main_thread(move || {
            let Some(mtm) = objc2::MainThreadMarker::new() else {
                return;
            };
            let manager = objc2_app_kit::NSFontManager::sharedFontManager(mtm);
            let fonts = manager
                .availableFontFamilies()
                .iter()
                .map(|name| FontFamily {
                    family: name.to_string(),
                    label: manager.localizedNameForFamily_face(&name, None).to_string(),
                })
                .collect();
            let _ = tx.try_send(fonts);
        });
        rx.recv().await.unwrap_or_default()
    }
    #[cfg(windows)]
    {
        windows_fonts().unwrap_or_default()
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    Vec::new()
}

#[cfg(windows)]
fn windows_fonts() -> Option<Vec<FontFamily>> {
    use windows::core::{w, PCWSTR};
    use windows::Win32::Graphics::DirectWrite::{
        DWriteCreateFactory, IDWriteFactory, DWRITE_FACTORY_TYPE_SHARED,
    };

    // DirectWrite 的系统集合不含未下载的字体，单个字族读取失败时跳过它。
    unsafe {
        let factory: IDWriteFactory = DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED).ok()?;
        let mut collection = None;
        factory
            .GetSystemFontCollection(&mut collection, true)
            .ok()?;
        let collection = collection?;
        let fonts = (0..collection.GetFontFamilyCount()).filter_map(|i| {
            let names = collection.GetFontFamily(i).ok()?.GetFamilyNames().ok()?;
            let read = |locale: PCWSTR| {
                let mut index = 0;
                let mut found = Default::default();
                names.FindLocaleName(locale, &mut index, &mut found).ok()?;
                if !found.as_bool() {
                    index = 0;
                }
                let mut buffer = [0u16; 129];
                names.GetString(index, &mut buffer).ok()?;
                let end = buffer.iter().position(|&c| c == 0)?;
                String::from_utf16(&buffer[..end]).ok()
            };
            let family = read(w!("en-us"))?;
            let label = read(w!("zh-cn")).unwrap_or_else(|| family.clone());
            Some(FontFamily { family, label })
        });
        Some(fonts.collect())
    }
}
