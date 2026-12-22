//! New versions, published on GitHub: looked for once a day, installed only when asked.

use std::{
    sync::{
        atomic::{AtomicI64, Ordering},
        Mutex,
    },
    time::Duration,
};

use tauri::{async_runtime::block_on, menu::MenuItem, AppHandle, Emitter, Manager, Wry};
use tauri_plugin_updater::{Update, UpdaterExt};
use tauri_plugin_window_state::{AppHandleExt, StateFlags};

use crate::{
    shell::{self, Intent},
    store::{Store, DAY_MS},
    vault::now,
};

/// The version that started an update, so that the next one can say it worked.
const UPDATING_FROM: &str = "updating_from";

pub struct Updates {
    found: Mutex<Option<Update>>,
    checked: AtomicI64,
    tray_item: MenuItem<Wry>,
}

impl Updates {
    pub fn new(tray_item: MenuItem<Wry>) -> Self {
        Self {
            found: Mutex::new(None),
            checked: AtomicI64::new(0),
            tray_item,
        }
    }

    pub fn version(&self) -> Option<String> {
        let found = self.found.lock().unwrap();
        found.as_ref().map(|update| update.version.clone())
    }
}

fn current(app: &AppHandle) -> String {
    app.package_info().version.to_string()
}

pub fn is_automatic(store: &Store) -> Result<bool, String> {
    let setting = store.with(|vault| vault.setting("check_updates"))?;
    Ok(setting.as_deref() != Some("off"))
}

pub fn check_if_due(app: &AppHandle) {
    let last = app.state::<Updates>().checked.load(Ordering::SeqCst);
    let wanted = is_automatic(&app.state::<Store>()).unwrap_or(false);
    if wanted && now() - last >= DAY_MS {
        // Without internet it simply tries again later.
        let _ = block_on(check(app));
    }
}

/// Answers the newer version, if there is one.
pub async fn check(app: &AppHandle) -> Result<Option<String>, String> {
    let look = async {
        let builder = app.updater_builder().timeout(Duration::from_secs(30));
        builder.build()?.check().await
    };
    let mut found = look
        .await
        .map_err(|error| format!("Couldn't check for updates: {error}"))?;
    if let Some(update) = &mut found {
        update.timeout = Some(Duration::from_secs(10 * 60));
    }

    let updates = app.state::<Updates>();
    updates.checked.store(now(), Ordering::SeqCst);
    *updates.found.lock().unwrap() = found;
    let version = updates.version();
    let _ = updates.tray_item.set_text(match &version {
        Some(version) => format!("Update to {version}"),
        None => "Check for updates".into(),
    });
    let _ = app.emit("settings", ());
    Ok(version)
}

/// Downloads the update that was found and starts its installer, which opens the app again. Only
/// returns if that failed, after saying so in the main window.
pub async fn install(app: &AppHandle) {
    let updates = app.state::<Updates>();
    // Taking it out means a second click does nothing.
    let Some(update) = updates.found.lock().unwrap().take() else {
        return;
    };
    if let Err(error) = try_install(app, &update).await {
        *updates.found.lock().unwrap() = Some(update);
        let _ = app.emit("settings", ());
        say(app, format!("Not updated: {error}"));
    }
}

async fn try_install(app: &AppHandle, update: &Update) -> Result<(), String> {
    // Also checks that the file was signed with this project's key.
    let installer = update
        .download(|_, _| {}, || {})
        .await
        .map_err(|error| error.to_string())?;
    shell::close_main(app);

    let store = app.state::<Store>();
    if store.is_open() {
        // An older version can't open a vault that a newer one has changed.
        store
            .back_up()
            .map_err(|error| format!("the backup failed. {error}"))?;
        store.with(|vault| vault.set_setting(UPDATING_FROM, &current(app)))?;
    }
    let _ = app.save_window_state(StateFlags::all());
    update.install(installer).map_err(|error| error.to_string())
}

/// After an update, something to tell the user when the app starts.
pub fn news(app: &AppHandle) -> Option<Intent> {
    let store = app.state::<Store>();
    let from = store.with(|vault| vault.setting(UPDATING_FROM)).ok()??;
    if from.is_empty() {
        return None;
    }
    let _ = store.with(|vault| vault.set_setting(UPDATING_FROM, ""));
    let text = format!("Updated to version {}", current(app));
    (from != current(app)).then_some(Intent::Say { text })
}

pub fn from_tray(app: &AppHandle) {
    if app.state::<Updates>().version().is_some() {
        return block_on(install(app));
    }
    say(
        app,
        match block_on(check(app)) {
            Ok(Some(version)) => format!("Version {version} is available"),
            Ok(None) => format!("You have the newest version, {}", current(app)),
            Err(error) => error,
        },
    );
}

fn say(app: &AppHandle, text: String) {
    shell::open_main(app, Some(Intent::Say { text }));
}
