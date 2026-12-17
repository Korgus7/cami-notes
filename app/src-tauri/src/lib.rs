mod device_key;
mod file_drag;
mod updater;

use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};

#[cfg(target_os = "windows")]
mod single_instance {
    use std::ffi::c_void;
    use std::sync::atomic::{AtomicIsize, Ordering};
    use tauri::AppHandle;

    type Handle = *mut c_void;
    const ERROR_ALREADY_EXISTS: u32 = 183;
    const EVENT_MODIFY_STATE: u32 = 0x0002;
    const INFINITE: u32 = 0xFFFF_FFFF;

    static MUTEX_HANDLE: AtomicIsize = AtomicIsize::new(0);
    static WAKE_EVENT_HANDLE: AtomicIsize = AtomicIsize::new(0);

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn CreateMutexW(
            lp_mutex_attributes: *const c_void,
            b_initial_owner: i32,
            lp_name: *const u16,
        ) -> Handle;
        fn GetLastError() -> u32;
        fn CreateEventW(
            lp_event_attributes: *const c_void,
            b_manual_reset: i32,
            b_initial_state: i32,
            lp_name: *const u16,
        ) -> Handle;
        fn OpenEventW(
            dw_desired_access: u32,
            b_inherit_handle: i32,
            lp_name: *const u16,
        ) -> Handle;
        fn SetEvent(h_event: Handle) -> i32;
        fn WaitForSingleObject(h_handle: Handle, dw_milliseconds: u32) -> u32;
        fn CloseHandle(h_object: Handle) -> i32;
    }

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// Ensures only one CamiNotes desktop instance runs per Windows user session.
    /// Uses a distinct mutex name in debug (`tauri dev`) builds so local testing never collides with an installed release.
    pub fn acquire_or_signal_existing() -> bool {
        #[cfg(debug_assertions)]
        let (mutex_id, wake_id) = (
            "Local\\sk.cami.notes.SingleInstance.dev",
            "Local\\sk.cami.notes.WakeUp.dev",
        );
        #[cfg(not(debug_assertions))]
        let (mutex_id, wake_id) = (
            "Local\\sk.cami.notes.SingleInstance",
            "Local\\sk.cami.notes.WakeUp",
        );

        let mutex_name = to_wide(mutex_id);
        let wake_name = to_wide(wake_id);

        unsafe {
            let mutex = CreateMutexW(std::ptr::null(), 1, mutex_name.as_ptr());
            if mutex.is_null() {
                return true;
            }
            if GetLastError() == ERROR_ALREADY_EXISTS {
                let _ = CloseHandle(mutex);
                let ev = OpenEventW(EVENT_MODIFY_STATE, 0, wake_name.as_ptr());
                if !ev.is_null() {
                    let _ = SetEvent(ev);
                    let _ = CloseHandle(ev);
                }
                return false;
            }
            MUTEX_HANDLE.store(mutex as isize, Ordering::SeqCst);

            let ev = CreateEventW(std::ptr::null(), 0, 0, wake_name.as_ptr());
            if !ev.is_null() {
                WAKE_EVENT_HANDLE.store(ev as isize, Ordering::SeqCst);
            }
            true
        }
    }

    pub fn start_wake_listener(app: AppHandle) {
        let raw = WAKE_EVENT_HANDLE.load(Ordering::SeqCst);
        if raw == 0 {
            return;
        }
        std::thread::spawn(move || {
            let ev = raw as Handle;
            loop {
                let res = unsafe { WaitForSingleObject(ev, INFINITE) };
                if res != 0 {
                    break;
                }
                let app_clone = app.clone();
                let _ = app.run_on_main_thread(move || {
                    super::show_and_expand_window(&app_clone);
                });
            }
        });
    }
}

#[cfg(desktop)]
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    PhysicalPosition, PhysicalSize, UserAttentionType, WindowEvent,
};

#[cfg(desktop)]
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PanelState {
    pub edge: String,
    pub always_on_top: bool,
    pub collapsed: bool,
    pub shortcut_active: bool,
    pub shortcut_label: String,
    pub is_desktop: bool,
}

struct InternalPanelState {
    public: PanelState,
    expanded_width_logical: u32,
    collapsed_height_logical: u32,
}

struct AppPanelState(Mutex<InternalPanelState>);

fn get_state_snapshot(app: &AppHandle) -> PanelState {
    if let Some(state) = app.try_state::<AppPanelState>() {
        if let Ok(guard) = state.0.lock() {
            return guard.public.clone();
        }
    }
    PanelState {
        edge: "right".to_string(),
        always_on_top: false,
        collapsed: false,
        shortcut_active: false,
        shortcut_label: "Alt + N".to_string(),
        is_desktop: cfg!(desktop),
    }
}

#[cfg(desktop)]
fn apply_window_geometry(
    app: &AppHandle,
    edge: &str,
    collapsed: bool,
    width_override: Option<u32>,
    collapsed_height_override: Option<u32>,
) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;

    let monitor = window
        .current_monitor()
        .map_err(|e| e.to_string())?
        .or_else(|| window.primary_monitor().ok().flatten())
        .ok_or_else(|| "No monitor detected".to_string())?;

    let work_area = monitor.work_area();
    let scale = monitor.scale_factor();

    let (expanded_w_logical, collapsed_h_logical) = {
        let mut expanded_w = width_override.unwrap_or(420);
        let mut collapsed_h = collapsed_height_override.unwrap_or(320);

        if let Some(state) = app.try_state::<AppPanelState>() {
            if let Ok(mut guard) = state.0.lock() {
                // Before collapsing, remember current logical width if currently expanded
                if collapsed && !guard.public.collapsed {
                    if let Ok(outer) = window.outer_size() {
                        let current_logical = ((outer.width as f64) / scale).round() as u32;
                        if current_logical >= 320 {
                            guard.expanded_width_logical = current_logical;
                        }
                    }
                }
                if let Some(w) = width_override {
                    if w >= 320 {
                        guard.expanded_width_logical = w;
                    }
                }
                if let Some(h) = collapsed_height_override {
                    guard.collapsed_height_logical = h.clamp(140, 860);
                }
                guard.public.edge = if edge == "left" {
                    "left".to_string()
                } else {
                    "right".to_string()
                };
                guard.public.collapsed = collapsed;
                expanded_w = guard.expanded_width_logical;
                collapsed_h = guard.collapsed_height_logical;
            }
        }
        (expanded_w, collapsed_h)
    };

    let (width_px, height_px, y) = if collapsed {
        let w = (36.0 * scale).round() as u32;
        let top_offset = (12.0 * scale).round() as i32;
        let max_h = work_area.size.height.saturating_sub(24).max(160);
        let h = (((collapsed_h_logical as f64) * scale).round() as u32).min(max_h);
        let top_y = work_area.position.y + top_offset;
        let _ = window.set_resizable(false);
        (w, h, top_y)
    } else {
        let min_w = (320.0 * scale).round() as u32;
        let max_w = ((work_area.size.width as f64) * 0.85).round() as u32;
        let desired_w = ((expanded_w_logical as f64) * scale).round() as u32;
        let w = desired_w.clamp(min_w, max_w.max(min_w));
        let h = work_area.size.height;
        let _ = window.set_resizable(true);
        (w, h, work_area.position.y)
    };

    let x = if edge == "left" {
        work_area.position.x
    } else {
        work_area.position.x + (work_area.size.width as i32) - (width_px as i32)
    };

    window
        .set_size(PhysicalSize::new(width_px, height_px))
        .map_err(|e| e.to_string())?;
    window
        .set_position(PhysicalPosition::new(x, y))
        .map_err(|e| e.to_string())?;

    let _ = app.emit("panel-state-changed", get_state_snapshot(app));
    Ok(())
}

#[cfg(desktop)]
fn dock_main_window(app: &AppHandle, edge: &str, width_logical: Option<u32>) -> Result<(), String> {
    let collapsed = get_state_snapshot(app).collapsed;
    apply_window_geometry(app, edge, collapsed, width_logical, None)
}

#[cfg(not(desktop))]
fn dock_main_window(_app: &AppHandle, _edge: &str, _width_logical: Option<u32>) -> Result<(), String> {
    Ok(())
}

#[cfg(desktop)]
fn show_and_expand_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let edge = get_state_snapshot(app).edge;
        let _ = apply_window_geometry(app, &edge, false, None, None);
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        let _ = app.emit("panel-shown", ());
    }
}

#[cfg(desktop)]
fn collapse_main_window(app: &AppHandle, height_logical: Option<u32>) {
    if let Some(window) = app.get_webview_window("main") {
        let edge = get_state_snapshot(app).edge;
        let _ = apply_window_geometry(app, &edge, true, None, height_logical);
        let _ = window.show();
    }
}

#[cfg(desktop)]
fn toggle_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let is_visible = window.is_visible().unwrap_or(false);
        let is_minimized = window.is_minimized().unwrap_or(false);
        let state = get_state_snapshot(app);

        if !is_visible || is_minimized || state.collapsed {
            show_and_expand_window(app);
        } else {
            collapse_main_window(app, None);
        }
    }
}

#[tauri::command]
fn get_panel_state(state: State<'_, AppPanelState>) -> PanelState {
    state
        .0
        .lock()
        .map(|s| s.public.clone())
        .unwrap_or(PanelState {
            edge: "right".to_string(),
            always_on_top: false,
            collapsed: false,
            shortcut_active: false,
            shortcut_label: "Alt + N".to_string(),
            is_desktop: cfg!(desktop),
        })
}

#[tauri::command]
fn dock_window(app: AppHandle, edge: String, width: Option<u32>) -> Result<PanelState, String> {
    dock_main_window(&app, &edge, width)?;
    Ok(get_state_snapshot(&app))
}

#[tauri::command]
fn set_panel_collapsed(
    app: AppHandle,
    collapsed: bool,
    tab_strip_height: Option<u32>,
) -> Result<PanelState, String> {
    #[cfg(desktop)]
    {
        let edge = get_state_snapshot(&app).edge;
        apply_window_geometry(&app, &edge, collapsed, None, tab_strip_height)?;
        if !collapsed {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            let _ = app.emit("panel-shown", ());
        }
    }
    #[cfg(not(desktop))]
    let _ = (collapsed, tab_strip_height);

    Ok(get_state_snapshot(&app))
}

#[tauri::command]
fn set_always_on_top(app: AppHandle, always_on_top: bool) -> Result<PanelState, String> {
    #[cfg(desktop)]
    {
        if let Some(window) = app.get_webview_window("main") {
            window
                .set_always_on_top(always_on_top)
                .map_err(|e| e.to_string())?;
        }
    }
    if let Some(state) = app.try_state::<AppPanelState>() {
        if let Ok(mut guard) = state.0.lock() {
            guard.public.always_on_top = always_on_top;
        }
    }
    let snapshot = get_state_snapshot(&app);
    let _ = app.emit("panel-state-changed", snapshot.clone());
    Ok(snapshot)
}

#[tauri::command]
fn hide_window(app: AppHandle) -> Result<(), String> {
    #[cfg(desktop)]
    {
        if let Some(window) = app.get_webview_window("main") {
            window.hide().map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
fn toggle_window(app: AppHandle) {
    #[cfg(desktop)]
    toggle_main_window(&app);
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
fn request_user_attention(app: AppHandle, active: bool) {
    #[cfg(desktop)]
    {
        if let Some(window) = app.get_webview_window("main") {
            let mode = if active {
                Some(UserAttentionType::Informational)
            } else {
                None
            };
            let _ = window.request_user_attention(mode);
        }
    }
    #[cfg(not(desktop))]
    let _ = (app, active);
}

#[cfg(target_os = "windows")]
const AUTOSTART_REG_PATH: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
#[cfg(target_os = "windows")]
const AUTOSTART_VALUE_NAME: &str = "CamiNotes";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedImagePayload {
    pub name: String,
    pub mime_type: String,
    pub size: usize,
    pub data_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingAndroidAction {
    pub id: String,
    pub kind: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub images: Vec<SharedImagePayload>,
    #[serde(default)]
    pub created_at: u64,
}

#[tauri::command]
fn take_pending_android_actions(app: AppHandle) -> Vec<PendingAndroidAction> {
    #[cfg(target_os = "android")]
    {
        use std::path::PathBuf;

        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Ok(dir) = app.path().app_data_dir() {
            candidates.push(dir.join("pending_android_actions.json"));
            if let Some(parent) = dir.parent() {
                candidates.push(parent.join("pending_android_actions.json"));
            }
        }
        if let Ok(dir) = app.path().app_local_data_dir() {
            candidates.push(dir.join("pending_android_actions.json"));
        }
        if let Ok(dir) = app.path().app_cache_dir() {
            if let Some(parent) = dir.parent() {
                candidates.push(parent.join("files").join("pending_android_actions.json"));
            }
        }

        let mut unique: Vec<PathBuf> = Vec::new();
        for p in candidates {
            if !unique.contains(&p) {
                unique.push(p);
            }
        }

        let mut actions: Vec<PendingAndroidAction> = Vec::new();
        for path in unique {
            if !path.exists() {
                continue;
            }
            let taking = path.with_extension("taking.json");
            let read_target = if std::fs::rename(&path, &taking).is_ok() {
                taking
            } else {
                path.clone()
            };
            if let Ok(raw) = std::fs::read_to_string(&read_target) {
                if let Ok(mut parsed) = serde_json::from_str::<Vec<PendingAndroidAction>>(&raw) {
                    actions.append(&mut parsed);
                }
            }
            let _ = std::fs::remove_file(&read_target);
        }
        actions
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Vec::new()
    }
}

#[tauri::command]
fn get_autostart() -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::HKEY_CURRENT_USER;
        use winreg::RegKey;

        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let Ok(run_key) = hkcu.open_subkey(AUTOSTART_REG_PATH) else {
            return Ok(false);
        };
        let val: Result<String, _> = run_key.get_value(AUTOSTART_VALUE_NAME);
        return Ok(val.map(|s| !s.trim().is_empty()).unwrap_or(false));
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(false)
    }
}

#[tauri::command]
fn set_autostart(enabled: bool) -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::{HKEY_CURRENT_USER, KEY_SET_VALUE};
        use winreg::RegKey;

        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let run_key = hkcu
            .open_subkey_with_flags(AUTOSTART_REG_PATH, KEY_SET_VALUE)
            .map_err(|e| format!("Nepodarilo sa otvoriť register Windowsu: {e}"))?;

        if enabled {
            let exe = std::env::current_exe()
                .map_err(|e| format!("Nepodarilo sa zistiť cestu k aplikácii: {e}"))?;
            let cmd = format!("\"{}\" --autostart", exe.display());
            run_key
                .set_value(AUTOSTART_VALUE_NAME, &cmd)
                .map_err(|e| format!("Nepodarilo sa zapísať Autostart: {e}"))?;
            Ok(true)
        } else {
            let _ = run_key.delete_value(AUTOSTART_VALUE_NAME);
            Ok(false)
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = enabled;
        Ok(false)
    }
}

#[cfg(desktop)]
fn setup_desktop(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    // 1. Dock side panel to right edge on startup (start collapsed to tabs when launched via --autostart)
    let started_from_autostart = std::env::args().any(|a| a == "--autostart");
    let _ = apply_window_geometry(
        app.handle(),
        "right",
        started_from_autostart,
        Some(420),
        None,
    );
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_always_on_top(false);
    }

    // 2. Intercept window close -> hide to System Tray
    if let Some(window) = app.get_webview_window("main") {
        let win_clone = window.clone();
        window.on_window_event(move |event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = win_clone.hide();
            }
        });
    }

    // 3. System Tray icon & menu
    let toggle_item =
        MenuItem::with_id(app, "toggle", "Rozbaliť / Zasunúť (Alt+N)", true, None::<&str>)?;
    let hide_tray_item =
        MenuItem::with_id(app, "hide_tray", "Skryť úplne do lišty", true, None::<&str>)?;
    let dock_right_item =
        MenuItem::with_id(app, "dock_right", "Pripnúť k pravému okraju", true, None::<&str>)?;
    let dock_left_item =
        MenuItem::with_id(app, "dock_left", "Pripnúť k ľavému okraju", true, None::<&str>)?;
    let pin_top_item =
        CheckMenuItem::with_id(app, "always_on_top", "Vždy navrchu", true, false, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "quit", "Ukončiť", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &toggle_item,
            &hide_tray_item,
            &dock_right_item,
            &dock_left_item,
            &pin_top_item,
            &sep,
            &quit_item,
        ],
    )?;

    let pin_top_handle = pin_top_item.clone();
    let mut tray_builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .tooltip("Poznámky (Alt + N)")
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "toggle" => toggle_main_window(app),
            "hide_tray" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            }
            "dock_right" => {
                let _ = dock_main_window(app, "right", None);
            }
            "dock_left" => {
                let _ = dock_main_window(app, "left", None);
            }
            "always_on_top" => {
                let next = !get_state_snapshot(app).always_on_top;
                let _ = pin_top_handle.set_checked(next);
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.set_always_on_top(next);
                }
                if let Some(state) = app.try_state::<AppPanelState>() {
                    if let Ok(mut guard) = state.0.lock() {
                        guard.public.always_on_top = next;
                    }
                }
                let _ = app.emit("panel-state-changed", get_state_snapshot(app));
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        tray_builder = tray_builder.icon(icon);
    }
    let _tray = tray_builder.build(app)?;

    // 4. Register global shortcut Alt + N
    let shortcut = Shortcut::new(Some(Modifiers::ALT), Code::KeyN);
    let plugin_result = app.handle().plugin(
        tauri_plugin_global_shortcut::Builder::new()
            .with_handler(move |app, sc, event| {
                if sc == &shortcut && event.state() == ShortcutState::Pressed {
                    toggle_main_window(app);
                }
            })
            .build(),
    );

    let mut shortcut_active = false;
    if plugin_result.is_ok() {
        if app.global_shortcut().register(shortcut).is_ok() {
            shortcut_active = true;
        }
    }

    if let Some(state) = app.try_state::<AppPanelState>() {
        if let Ok(mut guard) = state.0.lock() {
            guard.public.shortcut_active = shortcut_active;
        }
    }

    #[cfg(target_os = "windows")]
    single_instance::start_wake_listener(app.handle().clone());

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "windows")]
    if !single_instance::acquire_or_signal_existing() {
        return;
    }

    let initial_state = AppPanelState(Mutex::new(InternalPanelState {
        public: PanelState {
            edge: "right".to_string(),
            always_on_top: false,
            collapsed: false,
            shortcut_active: false,
            shortcut_label: "Alt + N".to_string(),
            is_desktop: cfg!(desktop),
        },
        expanded_width_logical: 420,
        collapsed_height_logical: 320,
    }));

    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default()
        .manage(initial_state)
        .plugin(tauri_plugin_opener::init());

    #[cfg(mobile)]
    {
        builder = builder.plugin(tauri_plugin_biometric::init());
    }

    builder
        .setup(|app| {
            #[cfg(desktop)]
            setup_desktop(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_panel_state,
            dock_window,
            set_panel_collapsed,
            set_always_on_top,
            hide_window,
            toggle_window,
            quit_app,
            request_user_attention,
            take_pending_android_actions,
            get_autostart,
            set_autostart,
            device_key::protect_device_key,
            device_key::unprotect_device_key,
            file_drag::start_attachment_drag,
            updater::get_app_version,
            updater::check_for_update,
            updater::install_windows_update
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
