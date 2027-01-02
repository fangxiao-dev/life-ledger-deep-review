mod backup;
mod shell;

pub fn run() {
    tauri::Builder::default()
        .plugin(backup::plugin())
        .plugin(shell::plugin())
        .invoke_handler(tauri::generate_handler![
            backup::android_pick_import,
            backup::android_pick_export,
            backup::android_document_length,
            backup::android_backup_open_write,
            backup::android_backup_write_chunk,
            backup::android_backup_close_write,
            backup::android_backup_open_read,
            backup::android_backup_read_chunk,
            backup::android_backup_close_read,
            shell::android_haptic,
            shell::android_ringer_mode,
            shell::android_insets,
            shell::android_system_bars,
            shell::android_clipboard_text,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}