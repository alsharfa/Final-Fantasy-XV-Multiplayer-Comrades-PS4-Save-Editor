#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod operation_gate;

use ffxv_editor_core::EditorSession;
use operation_gate::{CloseRequest, OperationGate, OperationGuard};
use serde_json::Value;
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tauri::{AppHandle, Manager, State, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

struct DesktopState {
    session: Mutex<EditorSession>,
    gate: Arc<OperationGate>,
    form_dirty: AtomicBool,
}

impl DesktopState {
    fn begin(state: &Arc<Self>) -> Result<OperationGuard, String> {
        state.gate.begin()
    }

    fn pending(&self) -> bool {
        self.form_dirty.load(Ordering::SeqCst)
            || self
                .session
                .try_lock()
                .map(|s| s.has_pending())
                .unwrap_or(true)
    }
}

fn resolve_core(app: &AppHandle) -> PathBuf {
    let name = if cfg!(windows) {
        "ForgeCore.exe"
    } else {
        "ForgeCore"
    };
    let beside_exe = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join(name)));
    if let Some(path) = beside_exe.as_ref().filter(|p| p.is_file()) {
        return path.clone();
    }
    if let Ok(resources) = app.path().resource_dir() {
        let path = resources.join(name);
        if path.is_file() {
            return path;
        }
    }
    // Development fallback is compiled out of release builds.
    #[cfg(debug_assertions)]
    {
        let target = env!("FFXV_BUILD_TARGET");
        let suffix = if cfg!(windows) { ".exe" } else { "" };
        let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("binaries")
            .join(format!("ForgeCore-{target}{suffix}"));
        if path.is_file() {
            return path;
        }
    }
    beside_exe.unwrap_or_else(|| PathBuf::from(name))
}

fn confirm_replace(app: &AppHandle, message: &str) -> bool {
    let mut dialog = app
        .dialog()
        .message(message)
        .title("Unsaved changes")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            "Continue".into(),
            "Keep editing".into(),
        ));
    if let Some(window) = app.get_webview_window("main") {
        dialog = dialog.parent(&window);
    }
    dialog.blocking_show()
}

fn file_picker(app: &AppHandle, title: &str) -> tauri_plugin_dialog::FileDialogBuilder<tauri::Wry> {
    let mut dialog = app.dialog().file().set_title(title);
    if let Some(window) = app.get_webview_window("main") {
        dialog = dialog.set_parent(&window);
    }
    dialog
}

async fn background<F>(state: Arc<DesktopState>, operation: F) -> Result<Value, String>
where
    F: FnOnce(&mut EditorSession) -> Result<Value, String> + Send + 'static,
{
    let guard = DesktopState::begin(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let mut session = state
            .session
            .lock()
            .map_err(|_| "The editing session is unavailable. Restart the editor.".to_string())?;
        operation(&mut session)
    })
    .await
    .map_err(|e| format!("The operation could not finish: {e}"))?
}

#[tauri::command]
async fn status(state: State<'_, Arc<DesktopState>>) -> Result<Value, String> {
    let shared = Arc::clone(state.inner());
    // A status request must not block the native event loop while a save
    // operation owns the session mutex.
    tauri::async_runtime::spawn_blocking(move || {
        let session = shared
            .session
            .lock()
            .map_err(|_| "The editing session is unavailable.".to_string())?;
        Ok(session.status())
    })
    .await
    .map_err(|e| format!("Could not read the editor status: {e}"))?
}

#[tauri::command]
fn set_form_dirty(dirty: bool, state: State<'_, Arc<DesktopState>>) {
    state.form_dirty.store(dirty, Ordering::SeqCst);
}

#[tauri::command]
async fn open_gameplay(
    app: AppHandle,
    state: State<'_, Arc<DesktopState>>,
) -> Result<Option<Value>, String> {
    let shared = Arc::clone(state.inner());
    let guard = DesktopState::begin(&shared)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        if shared.pending() && !confirm_replace(&app, "Opening another save replaces the current editing session. Export your applied changes first if you want to keep them.") { return Ok(None); }
        let Some(file) = file_picker(&app, "Open COMRADES gameplay0.save")
            .add_filter("COMRADES save", &["save"]).blocking_pick_file() else { return Ok(None); };
        let path = file.into_path().map_err(|_| "Choose a file on this computer.".to_string())?;
        let value = shared.session.lock().map_err(|_| "The editing session is unavailable.".to_string())?.open_gameplay(&path)?;
        shared.form_dirty.store(false, Ordering::SeqCst);
        Ok(Some(value))
    }).await.map_err(|e| format!("Could not open the save: {e}"))?
}

#[tauri::command]
async fn load_avatar(
    app: AppHandle,
    state: State<'_, Arc<DesktopState>>,
    character_form_dirty: Option<bool>,
) -> Result<Option<Value>, String> {
    let shared = Arc::clone(state.inner());
    let guard = DesktopState::begin(&shared)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let avatar_pending = shared.session.lock()
            .map_err(|_| "The editing session is unavailable.".to_string())?
            .status()["dirty"].as_array()
            .is_some_and(|dirty| dirty.iter().any(|kind| kind.as_str() == Some("avatar0")));
        if (character_form_dirty.unwrap_or(false) || avatar_pending) && !confirm_replace(&app, "Loading another character file replaces the current character edits. Export applied character changes first if you want to keep them.") { return Ok(None); }
        let Some(file) = file_picker(&app, "Load matching avatar0.save")
            .add_filter("COMRADES save", &["save"]).blocking_pick_file() else { return Ok(None); };
        let path = file.into_path().map_err(|_| "Choose a file on this computer.".to_string())?;
        let value = shared.session.lock().map_err(|_| "The editing session is unavailable.".to_string())?.load_avatar(&path)?;
        // Other pages can still contain typed edits. The frontend re-syncs the
        // actual form state after adopting only the new avatar summary.
        Ok(Some(value))
    }).await.map_err(|e| format!("Could not load the avatar: {e}"))?
}

#[tauri::command]
async fn apply_gameplay(
    edits: Value,
    state: State<'_, Arc<DesktopState>>,
) -> Result<Value, String> {
    background(Arc::clone(state.inner()), move |s| s.apply_gameplay(edits)).await
}

#[tauri::command]
async fn apply_avatar(edits: Value, state: State<'_, Arc<DesktopState>>) -> Result<Value, String> {
    background(Arc::clone(state.inner()), move |s| s.apply_avatar(edits)).await
}

#[tauri::command]
async fn catalog(state: State<'_, Arc<DesktopState>>) -> Result<Value, String> {
    background(Arc::clone(state.inner()), |s| s.catalog()).await
}

#[tauri::command]
async fn weapon_options(state: State<'_, Arc<DesktopState>>) -> Result<Value, String> {
    background(Arc::clone(state.inner()), |s| s.weapon_options()).await
}

#[tauri::command]
async fn export_saves(
    app: AppHandle,
    state: State<'_, Arc<DesktopState>>,
) -> Result<Option<Value>, String> {
    let shared = Arc::clone(state.inner());
    let guard = DesktopState::begin(&shared)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let Some(folder) =
            file_picker(&app, "Choose a separate folder for edited saves").blocking_pick_folder()
        else {
            return Ok(None);
        };
        let path = folder
            .into_path()
            .map_err(|_| "Choose a folder on this computer.".to_string())?;
        let result = shared
            .session
            .lock()
            .map_err(|_| "The editing session is unavailable.".to_string())?
            .export_saves(&path)?;
        Ok(Some(result))
    })
    .await
    .map_err(|e| format!("Could not export the saves: {e}"))?
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let session = EditorSession::new(resolve_core(app.handle()));
            app.manage(Arc::new(DesktopState {
                session: Mutex::new(session), gate: Arc::new(OperationGate::default()),
                form_dirty: AtomicBool::new(false),
            }));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![status, set_form_dirty, open_gameplay, load_avatar,
            apply_gameplay, apply_avatar, export_saves, catalog, weapon_options])
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let state = window.state::<Arc<DesktopState>>();
                match state.gate.request_close() {
                    CloseRequest::Allowed => return,
                    CloseRequest::ConfirmationOpen => {
                        api.prevent_close();
                        return;
                    }
                    CloseRequest::OperationInProgress => {
                        api.prevent_close();
                        window.dialog().message("Please wait for the current save operation to finish before closing.")
                            .title("Operation in progress").parent(window).show(|_| {});
                        return;
                    }
                    CloseRequest::CheckChanges => {}
                }
                if state.pending() {
                    api.prevent_close();
                    let shared = Arc::clone(state.inner());
                    let app = window.app_handle().clone();
                    let label = window.label().to_string();
                    window.dialog().message("There are changes that have not been exported, or form values that have not been applied. Close and discard those changes?")
                        .title("Unsaved changes")
                        .parent(window)
                        .kind(MessageDialogKind::Warning)
                        .buttons(MessageDialogButtons::OkCancelCustom("Discard and close".into(), "Keep editing".into()))
                        .show(move |discard| {
                            if shared.gate.finish_close(discard) && discard {
                                if let Some(window) = app.get_webview_window(&label) {
                                    if let Err(error) = window.close() {
                                        shared.gate.close_failed();
                                        window.dialog().message(format!("The editor could not close: {error}"))
                                            .title("Could not close").kind(MessageDialogKind::Error)
                                            .parent(&window).show(|_| {});
                                    }
                                } else {
                                    shared.gate.close_failed();
                                }
                            }
                        });
                } else {
                    state.gate.finish_close(true);
                }
            }
        })
        .build(tauri::generate_context!());
    let app = match app {
        Ok(app) => app,
        Err(error) => {
            show_startup_error(&format!("The editor could not start.\n\n{error}\n\nKeep all files from the ZIP together and ensure Microsoft Edge WebView2 Runtime is installed."));
            std::process::exit(1);
        }
    };
    // App::run exits the process directly. Explicitly clean private save copies
    // on Exit, and use run_return so ordinary Rust teardown also runs.
    let exit_code = app.run_return(|handle, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            let state = handle.state::<Arc<DesktopState>>();
            if let Ok(mut session) = state.session.lock() {
                if let Err(error) = session.cleanup() {
                    eprintln!("Could not remove the temporary editing workspace: {error}");
                }
            };
        }
    });
    if exit_code != 0 {
        std::process::exit(exit_code);
    }
}

fn show_startup_error(message: &str) {
    // The release binary has no console. Display startup errors even when the
    // webview cannot be created, before the Tauri dialog plugin is available.
    #[cfg(windows)]
    {
        #[link(name = "user32")]
        unsafe extern "system" {
            fn MessageBoxW(
                window: *mut std::ffi::c_void,
                text: *const u16,
                caption: *const u16,
                flags: u32,
            ) -> i32;
        }
        let text: Vec<u16> = message.encode_utf16().chain(Some(0)).collect();
        let title: Vec<u16> = "FFXV COMRADES Save Editor"
            .encode_utf16()
            .chain(Some(0))
            .collect();
        // Both pointers remain valid and null-terminated throughout the call.
        unsafe {
            MessageBoxW(std::ptr::null_mut(), text.as_ptr(), title.as_ptr(), 0x10);
        }
    }
    #[cfg(not(windows))]
    eprintln!("{message}");
}
