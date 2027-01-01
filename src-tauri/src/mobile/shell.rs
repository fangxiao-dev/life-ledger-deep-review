// App commands in front of ShellPlugin.kt: haptics, ringer mode, safe-area insets, the system bars' icons and the
// clipboard's text.
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::{plugin::PluginHandle, Manager, State, Wry};

pub const PLUGIN_NAME: &str = "life-ledger-shell";
// Kotlin package of ShellPlugin.kt: the same in both variants, not the application id.
const PLUGIN_CLASS: &str = "app.zubinli.lifeledger.shell";

pub struct ShellHandle(pub(crate) Mutex<PluginHandle<Wry>>);

async fn call(shell: State<'_, ShellHandle>, command: &str, payload: Value) -> Result<Value, String> {
    let handle = shell.0.lock().map_err(|_| "shell plugin unavailable".to_string())?.clone();
    handle
        .run_mobile_plugin_async::<Value>(command, payload)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn android_haptic(shell: State<'_, ShellHandle>, kind: String) -> Result<Value, String> {
    call(shell, "haptic", json!({ "type": kind })).await
}

#[tauri::command]
pub async fn android_ringer_mode(shell: State<'_, ShellHandle>) -> Result<Value, String> {
    call(shell, "ringerMode", json!({})).await
}

#[tauri::command]
pub async fn android_insets(shell: State<'_, ShellHandle>) -> Result<Value, String> {
    call(shell, "insets", json!({})).await
}

#[tauri::command]
pub async fn android_system_bars(shell: State<'_, ShellHandle>, dark: bool) -> Result<Value, String> {
    call(shell, "systemBars", json!({ "dark": dark })).await
}

#[tauri::command]
pub async fn android_clipboard_text(shell: State<'_, ShellHandle>) -> Result<Value, String> {
    call(shell, "clipboardText", json!({})).await
}

pub fn plugin() -> tauri::plugin::TauriPlugin<Wry> {
    tauri::plugin::Builder::new(PLUGIN_NAME)
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            {
                let handle = api
                    .register_android_plugin(PLUGIN_CLASS, "ShellPlugin")
                    .map_err(|e| e.to_string())?;
                app.manage(ShellHandle(Mutex::new(handle)));
            }
            #[cfg(not(target_os = "android"))]
            {
                let _ = (app, api, PLUGIN_CLASS);
            }
            Ok(())
        })
        .build()
}
