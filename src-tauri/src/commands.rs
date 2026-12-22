//! What the pages can ask the app to do.

use std::{collections::HashMap, path::PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Emitter, State, WebviewWindow};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

use crate::{
    export,
    insert::{self, Outcome},
    shell::{self, in_background, Intent, Shell},
    store::Store,
    update::{self, Updates},
    vault::{Change, Filter, Folder, Patch, Snippet, SnippetRow, Tag, Version},
};

type Answer<T> = Result<T, String>;

/// A shortcut that works in every app.
pub struct Hotkey {
    /// Of the setting that holds its keys. They are empty if it is turned off.
    name: &'static str,
    default: &'static str,
    action: fn(&AppHandle),
}

pub const HOTKEYS: [Hotkey; 2] = [
    Hotkey {
        name: "hotkey",
        default: "Ctrl+Shift+Space",
        action: shell::toggle_quick,
    },
    Hotkey {
        name: "save_hotkey",
        default: "Ctrl+Alt+Shift+Space",
        action: shell::save_selection,
    },
];

impl Hotkey {
    /// The default if the vault is locked, so that the shortcut still opens the app.
    pub fn keys(&self, store: &Store) -> String {
        let saved = store.with(|vault| vault.setting(self.name));
        saved.ok().flatten().unwrap_or_else(|| self.default.into())
    }

    pub fn register(&self, app: &AppHandle, keys: &str) -> Result<(), String> {
        if keys.is_empty() {
            return Ok(());
        }
        let action = self.action;
        app.global_shortcut()
            .on_shortcut(keys, move |app, _, event| {
                if event.state() == ShortcutState::Pressed {
                    in_background(app, action);
                }
            })
            .map_err(|error| error.to_string())
    }

    fn works(&self, app: &AppHandle, keys: &str) -> bool {
        keys.is_empty() || app.global_shortcut().is_registered(keys)
    }
}

/// Tells every window to load its lists again.
fn changed(app: &AppHandle) {
    let _ = app.emit("changed", ());
}

/// Tells every window that everything may be different, settings included.
fn replaced(app: &AppHandle) {
    changed(app);
    let _ = app.emit("settings", ());
}

/// Runs a change to the vault, then tells the windows about it.
fn change<T>(
    app: &AppHandle,
    store: &Store,
    work: impl FnOnce(&mut crate::vault::Vault) -> rusqlite::Result<T>,
) -> Answer<T> {
    let result = store.with(work)?;
    changed(app);
    Ok(result)
}

fn clean_name(name: &str) -> Answer<&str> {
    match name.trim() {
        "" => Err("A folder needs a name.".into()),
        name => Ok(name),
    }
}

// Folders and tags

#[tauri::command]
pub fn folders(store: State<Store>) -> Answer<Vec<Folder>> {
    store.with(|vault| vault.folders())
}

#[tauri::command]
pub fn tags(store: State<Store>) -> Answer<Vec<Tag>> {
    store.with(|vault| vault.tags())
}

#[tauri::command]
pub fn create_folder(
    app: AppHandle,
    store: State<Store>,
    parent_id: Option<i64>,
    name: String,
) -> Answer<i64> {
    let name = clean_name(&name)?;
    change(&app, &store, |vault| vault.create_folder(parent_id, name))
}

#[tauri::command]
pub fn rename_folder(app: AppHandle, store: State<Store>, id: i64, name: String) -> Answer<()> {
    let name = clean_name(&name)?;
    change(&app, &store, |vault| vault.rename_folder(id, name))
}

#[tauri::command]
pub fn move_folder(
    app: AppHandle,
    store: State<Store>,
    id: i64,
    parent_id: Option<i64>,
) -> Answer<()> {
    change(&app, &store, |vault| vault.move_folder(id, parent_id))
}

#[tauri::command]
pub fn delete_folder(app: AppHandle, store: State<Store>, id: i64) -> Answer<()> {
    change(&app, &store, |vault| vault.delete_folder(id))
}

// Snippets

#[tauri::command]
pub fn find(
    store: State<Store>,
    filter: Filter,
    query: String,
    limit: u32,
) -> Answer<Vec<SnippetRow>> {
    store.with(|vault| vault.find(&filter, &query, limit))
}

#[tauri::command]
pub fn snippet(store: State<Store>, id: i64) -> Answer<Snippet> {
    store.with(|vault| vault.snippet(id))
}

#[tauri::command]
pub fn create_snippet(app: AppHandle, store: State<Store>, folder_id: Option<i64>) -> Answer<i64> {
    change(&app, &store, |vault| vault.create(folder_id))
}

#[tauri::command]
pub fn duplicate_snippet(app: AppHandle, store: State<Store>, id: i64) -> Answer<i64> {
    change(&app, &store, |vault| vault.duplicate(id))
}

#[tauri::command]
pub fn update_snippet(app: AppHandle, store: State<Store>, id: i64, patch: Patch) -> Answer<()> {
    change(&app, &store, |vault| vault.update(id, &patch))
}

#[tauri::command]
pub fn change_snippets(
    app: AppHandle,
    store: State<Store>,
    ids: Vec<i64>,
    what: Change,
) -> Answer<()> {
    change(&app, &store, |vault| vault.change(&ids, &what))
}

#[tauri::command]
pub fn empty_trash(app: AppHandle, store: State<Store>) -> Answer<()> {
    change(&app, &store, |vault| vault.empty_trash())
}

// History

#[tauri::command]
pub fn checkpoint(store: State<Store>, id: i64) -> Answer<()> {
    store.with(|vault| vault.checkpoint(id))
}

#[tauri::command]
pub fn versions(store: State<Store>, id: i64) -> Answer<Vec<Version>> {
    store.with(|vault| vault.versions(id))
}

#[tauri::command]
pub fn restore_version(app: AppHandle, store: State<Store>, version_id: i64) -> Answer<()> {
    change(&app, &store, |vault| vault.restore_version(version_id))
}

#[tauri::command]
pub fn clear_history(store: State<Store>, id: i64) -> Answer<()> {
    store.with(|vault| vault.clear_history(id))
}

// Using a snippet

/// Copies `text`, which is the snippet with its placeholders filled in, and pastes it into the app
/// that was active before the search window. If that doesn't work the search window stays, or comes
/// back, to say so. After pasting, the cursor moves back over the last `back` characters.
#[tauri::command(async)]
pub fn insert_snippet(
    app: AppHandle,
    store: State<Store>,
    shell: State<Shell>,
    id: i64,
    text: String,
    paste: bool,
    back: usize,
) -> Answer<Outcome> {
    let (secret, put_back) = store.with(|vault| {
        let secret = vault.snippet(id)?.row.secret;
        let after = vault.setting("after_paste")?;
        Ok((secret, after.as_deref() != Some("keep")))
    })?;
    let saved = (paste && put_back).then(insert::save_clipboard).flatten();
    let copied = insert::copy(&text, secret).map_err(|error| error.to_string())?;
    change(&app, &store, |vault| vault.mark_used(id))?;
    if !paste {
        return Ok(Outcome::Copied);
    }
    let window = shell.previous_window();
    if insert::is_out_of_reach(window) {
        return Ok(Outcome::Blocked);
    }
    shell::hide_quick(&app);
    if !insert::paste_into(window) {
        shell::show_quick_again(&app);
        return Ok(Outcome::Failed);
    }
    if let Some(saved) = saved {
        insert::restore_clipboard_soon(saved, copied);
    }
    if back > 0 {
        insert::move_back(window, back);
    }
    Ok(Outcome::Pasted)
}

/// For the placeholder that is filled in with what was copied last.
#[tauri::command(async)]
pub fn clipboard_text() -> Answer<String> {
    insert::clipboard_text().map_err(|error| error.to_string())
}

// Vault

#[tauri::command]
pub fn is_unlocked(store: State<Store>) -> bool {
    store.is_open()
}

#[tauri::command]
pub fn unlock(app: AppHandle, store: State<Store>, recovery_key: String) -> Answer<()> {
    store.unlock(&recovery_key)?;
    replaced(&app);
    Ok(())
}

#[tauri::command]
pub fn recovery_key(store: State<Store>) -> Answer<String> {
    store.recovery_key()
}

#[tauri::command(async)]
pub fn copy_recovery_key(store: State<Store>) -> Answer<()> {
    insert::copy(&store.recovery_key()?, true).map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command(async)]
pub fn back_up(store: State<Store>) -> Answer<PathBuf> {
    store.back_up()
}

#[tauri::command(async)]
pub fn restore_backup(
    app: AppHandle,
    store: State<Store>,
    path: PathBuf,
    recovery_key: String,
) -> Answer<()> {
    store.restore(&path, &recovery_key)?;
    replaced(&app);
    Ok(())
}

#[derive(Serialize)]
pub struct Exported {
    path: PathBuf,
    count: usize,
}

#[tauri::command(async)]
pub fn export_all(
    store: State<Store>,
    path: PathBuf,
    extensions: HashMap<String, String>,
) -> Answer<Exported> {
    let result = store.with(|vault| Ok(export::export(vault, &path, &extensions)))?;
    let (path, count) = result.map_err(|error| error.to_string())?;
    Ok(Exported { path, count })
}

// Settings

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    theme: String,
    enter: String,
    after_paste: String,
    hotkey: String,
    hotkey_works: bool,
    save_hotkey: String,
    save_hotkey_works: bool,
    autostart: bool,
    backup_dir: PathBuf,
    last_backup: Option<i64>,
    recovery_saved: bool,
    version: String,
    check_updates: bool,
    /// A newer version that can be installed.
    update: Option<String>,
}

#[tauri::command]
pub fn settings(app: AppHandle, store: State<Store>, updates: State<Updates>) -> Answer<Settings> {
    let get = |name: &str| store.with(|vault| vault.setting(name));
    let [search, save] = &HOTKEYS;
    let (hotkey, save_hotkey) = (search.keys(&store), save.keys(&store));
    let backup_dir = get("backup_dir")?.filter(|dir| !dir.is_empty());
    Ok(Settings {
        theme: get("theme")?.unwrap_or_else(|| "system".into()),
        enter: get("enter")?.unwrap_or_else(|| "paste".into()),
        after_paste: get("after_paste")?.unwrap_or_else(|| "restore".into()),
        hotkey_works: search.works(&app, &hotkey),
        hotkey,
        save_hotkey_works: save.works(&app, &save_hotkey),
        save_hotkey,
        autostart: app.autolaunch().is_enabled().unwrap_or(false),
        backup_dir: backup_dir.map_or_else(|| store.default_backup_dir(), Into::into),
        last_backup: get("last_backup")?.and_then(|time| time.parse().ok()),
        recovery_saved: get("recovery_saved")?.is_some(),
        version: app.package_info().version.to_string(),
        check_updates: update::is_automatic(&store)?,
        update: updates.version(),
    })
}

#[tauri::command]
pub fn set_setting(app: AppHandle, store: State<Store>, name: String, value: String) -> Answer<()> {
    let known = [
        "theme",
        "enter",
        "after_paste",
        "backup_dir",
        "recovery_saved",
        "check_updates",
    ];
    if !known.contains(&name.as_str()) {
        return Err(format!("There is no setting called {name}."));
    }
    store.with(|vault| vault.set_setting(&name, &value))?;
    let _ = app.emit("settings", ());
    Ok(())
}

#[tauri::command]
pub fn set_autostart(app: AppHandle, enabled: bool) -> Answer<()> {
    let autostart = app.autolaunch();
    let result = if enabled {
        autostart.enable()
    } else {
        autostart.disable()
    };
    result.map_err(|error| error.to_string())
}

/// Switches to `keys` only if they are free; otherwise the old ones keep working.
#[tauri::command]
pub fn set_hotkey(app: AppHandle, store: State<Store>, name: String, keys: String) -> Answer<()> {
    let hotkey = HOTKEYS.iter().find(|hotkey| hotkey.name == name);
    let hotkey = hotkey.ok_or_else(|| format!("There is no shortcut called {name}."))?;
    let old = hotkey.keys(&store);
    if keys != old || !hotkey.works(&app, &old) {
        hotkey
            .register(&app, &keys)
            .map_err(|_| format!("{keys} can't be used. Another app may have it already."))?;
        if keys != old && !old.is_empty() {
            let _ = app.global_shortcut().unregister(old.as_str());
        }
    }
    store.with(|vault| vault.set_setting(hotkey.name, &keys))?;
    let _ = app.emit("settings", ());
    Ok(())
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> Answer<Option<String>> {
    update::check(&app).await
}

#[tauri::command]
pub async fn install_update(app: AppHandle) {
    update::install(&app).await;
}

// Windows

#[tauri::command]
pub fn page_ready(window: WebviewWindow) {
    shell::page_ready(&window);
}

#[tauri::command]
pub fn page_painted(window: WebviewWindow) {
    shell::page_painted(&window);
}

#[tauri::command]
pub fn hide_quick(app: AppHandle) {
    shell::hide_quick(&app);
}

#[tauri::command]
pub fn take_intent(shell: State<Shell>) -> Option<Intent> {
    shell.take_intent()
}

/// Opens the main window, at a snippet or at a new one.
#[tauri::command(async)]
pub fn open_main(app: AppHandle, id: Option<i64>, create: bool) {
    let intent = match id {
        Some(id) => Some(Intent::Open { id }),
        None => create.then_some(Intent::Create),
    };
    shell::hide_quick(&app);
    shell::open_main(&app, intent);
}
