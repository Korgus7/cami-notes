//! Drag an attachment out of the app (e.g. onto the desktop or into Explorer).
//!
//! WebView2 cannot hand a real file to Windows from an HTML5 drag, so the
//! attachment is written to a temporary folder and a native OLE drag is
//! started from the main window with that file.

#[cfg(target_os = "windows")]
mod imp {
    use base64::Engine;
    use std::path::PathBuf;
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    const DRAG_ICON: &[u8] = include_bytes!("../icons/64x64.png");
    const TEMP_DIR_NAME: &str = "CamiNotes-drag";
    const MAX_AGE: Duration = Duration::from_secs(24 * 60 * 60);

    fn sanitize_file_name(name: &str) -> String {
        let cleaned: String = name
            .chars()
            .map(|c| match c {
                '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
                c if c.is_control() => '_',
                c => c,
            })
            .collect();
        let trimmed = cleaned.trim().trim_end_matches(['.', ' ']).to_string();
        if trimmed.is_empty() {
            "subor".to_string()
        } else {
            trimmed
        }
    }

    fn cleanup_old(base: &PathBuf) {
        let Ok(entries) = std::fs::read_dir(base) else {
            return;
        };
        let now = SystemTime::now();
        for entry in entries.flatten() {
            let old = entry
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| now.duration_since(t).ok())
                .map(|age| age > MAX_AGE)
                .unwrap_or(false);
            if old {
                let _ = std::fs::remove_dir_all(entry.path());
            }
        }
    }

    fn write_temp_file(name: &str, data_url_or_base64: &str) -> Result<PathBuf, String> {
        let b64 = match data_url_or_base64.find(',') {
            Some(i) if data_url_or_base64.starts_with("data:") => &data_url_or_base64[i + 1..],
            _ => data_url_or_base64,
        };
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(b64.trim())
            .map_err(|e| format!("Neplatné dáta prílohy: {e}"))?;

        let base = std::env::temp_dir().join(TEMP_DIR_NAME);
        cleanup_old(&base);

        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = base.join(format!("{stamp}"));
        std::fs::create_dir_all(&dir).map_err(|e| format!("Nepodarilo sa vytvoriť priečinok: {e}"))?;

        let path = dir.join(sanitize_file_name(name));
        std::fs::write(&path, bytes).map_err(|e| format!("Nepodarilo sa zapísať súbor: {e}"))?;
        Ok(path)
    }

    pub async fn start(
        window: tauri::WebviewWindow,
        name: String,
        data: String,
    ) -> Result<bool, String> {
        let path = write_temp_file(&name, &data)?;

        let (tx, rx) = std::sync::mpsc::channel::<Result<bool, String>>();
        let w = window.clone();
        window
            .run_on_main_thread(move || {
                let done = tx.clone();
                let result = drag::start_drag(
                    &w,
                    drag::DragItem::Files(vec![path]),
                    drag::Image::Raw(DRAG_ICON.to_vec()),
                    move |res, _pos| {
                        let _ = done.send(Ok(matches!(res, drag::DragResult::Dropped)));
                    },
                    drag::Options::default(),
                );
                if let Err(e) = result {
                    let _ = tx.send(Err(e.to_string()));
                }
            })
            .map_err(|e| e.to_string())?;

        tauri::async_runtime::spawn_blocking(move || {
            rx.recv_timeout(Duration::from_secs(600))
                .unwrap_or(Ok(false))
        })
        .await
        .map_err(|e| e.to_string())?
    }
}

/// Returns `true` when the file was dropped somewhere, `false` when cancelled.
#[tauri::command]
pub async fn start_attachment_drag(
    window: tauri::WebviewWindow,
    name: String,
    data: String,
) -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        imp::start(window, name, data).await
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (window, name, data);
        Err("Ťahanie súborov von je podporované len vo Windows.".into())
    }
}
