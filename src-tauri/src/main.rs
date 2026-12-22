//! SimpleSnipMan: an encrypted snippet manager that waits in the tray.

// Tests keep a console, otherwise their results are invisible.
#![cfg_attr(not(any(debug_assertions, test)), windows_subsystem = "windows")]

mod commands;
mod export;
mod insert;
mod key;
mod shell;
mod store;
mod update;
mod vault;

use std::{env, path::PathBuf, thread, time::Duration};

use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    App, AppHandle, Manager, RunEvent, WindowEvent,
};
use tauri_plugin_autostart::MacosLauncher;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_window_state::StateFlags;

use shell::{in_background, Intent, Shell, MAIN, QUICK};
use store::Store;
use update::Updates;

/// Passed when Windows starts the app at sign-in, to stay out of the way.
const TRAY_ONLY: &str = "--tray";

/// A folder to use instead of the real vault, for trying things out.
const TEST_DIR: &str = "SNIP_DATA_DIR";

/// From the tray menu, and from launching the app again, such as `simplesnipman.exe --quick`.
fn run_action(app: &AppHandle, action: &str) {
    match action.trim_start_matches("--") {
        "quick" => in_background(app, shell::open_quick),
        "hide" => in_background(app, shell::hide_quick),
        "main" => in_background(app, |app| shell::open_main(app, None)),
        "new" => in_background(app, |app| shell::open_main(app, Some(Intent::Create))),
        "close-main" => in_background(app, |app| {
            if let Some(window) = app.get_webview_window(MAIN) {
                let _ = window.close();
            }
        }),
        "update" => in_background(app, update::from_tray),
        "quit" => in_background(app, shell::quit),
        _ => {}
    }
}

fn set_up(app: &mut App) -> Result<(), Box<dyn std::error::Error>> {
    let dir = match env::var_os(TEST_DIR) {
        Some(dir) => PathBuf::from(dir),
        None => app.path().app_local_data_dir()?.join("vault"),
    };
    let store = Store::start(dir)?;
    let hotkey = store
        .with(|vault| vault.setting("hotkey"))
        .ok()
        .flatten()
        .unwrap_or_else(|| commands::DEFAULT_HOTKEY.into());
    app.manage(store);

    // If another app has the hotkey, the settings page says so.
    match app.global_shortcut().register(hotkey.as_str()) {
        Ok(()) => shell::log("hotkey registered"),
        Err(error) => shell::log(&format!("hotkey unavailable: {error}")),
    }

    let item = |id, text| MenuItem::with_id(app, id, text, true, None::<&str>);
    let update_item = item("update", "Check for updates")?;
    let menu = Menu::with_items(
        app,
        &[
            &item("quick", "Search snippets")?,
            &item("new", "New snippet")?,
            &item("main", "Open SimpleSnipMan")?,
            &update_item,
            &item("quit", "Quit")?,
        ],
    )?;
    app.manage(Updates::new(update_item));
    TrayIconBuilder::new()
        .icon(app.default_window_icon().ok_or("missing icon")?.clone())
        .tooltip("SimpleSnipMan")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| run_action(app, event.id().as_ref()))
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                run_action(tray.app_handle(), "main");
            }
        })
        .build(app)?;

    in_background(app.handle(), |app| {
        let news = update::news(app);
        if news.is_some() || !env::args().any(|arg| arg == TRAY_ONLY) {
            shell::open_main(app, news);
        }
        shell::preload_quick(app);
    });
    in_background(app.handle(), |app| loop {
        app.state::<Store>().back_up_if_due();
        // Right after sign-in there may be no internet yet.
        thread::sleep(Duration::from_secs(60));
        update::check_if_due(app);
        thread::sleep(Duration::from_secs(60 * 60));
    });
    Ok(())
}

fn main() {
    let mut context: tauri::Context = tauri::generate_context!();
    if env::var_os(TEST_DIR).is_some() {
        // Makes it a separate app, which can run next to the real one.
        context.config_mut().identifier += ".test";
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            let mut actions = args
                .iter()
                .skip(1)
                .filter(|arg| *arg != TRAY_ONLY)
                .peekable();
            if actions.peek().is_none() {
                run_action(app, "main");
            }
            actions.for_each(|action| run_action(app, action));
        }))
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec![TRAY_ONLY]),
        ))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
                .with_denylist(&[QUICK])
                .build(),
        )
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _, event| {
                    if event.state() == ShortcutState::Pressed {
                        in_background(app, shell::toggle_quick);
                    }
                })
                .build(),
        )
        .manage(Shell::default())
        .invoke_handler(tauri::generate_handler![
            commands::folders,
            commands::tags,
            commands::create_folder,
            commands::rename_folder,
            commands::move_folder,
            commands::delete_folder,
            commands::find,
            commands::snippet,
            commands::create_snippet,
            commands::duplicate_snippet,
            commands::update_snippet,
            commands::move_snippet,
            commands::set_trashed,
            commands::purge,
            commands::checkpoint,
            commands::versions,
            commands::restore_version,
            commands::clear_history,
            commands::insert_snippet,
            commands::is_unlocked,
            commands::unlock,
            commands::recovery_key,
            commands::copy_recovery_key,
            commands::back_up,
            commands::restore_backup,
            commands::export_all,
            commands::settings,
            commands::set_setting,
            commands::set_autostart,
            commands::set_hotkey,
            commands::check_update,
            commands::install_update,
            commands::page_ready,
            commands::page_painted,
            commands::hide_quick,
            commands::take_intent,
            commands::open_main,
        ])
        .on_window_event(|window, event| match (window.label(), event) {
            // While measuring, losing focus must not hide the window being measured.
            (QUICK, WindowEvent::Focused(false)) if !shell::is_measuring() => {
                shell::hide_quick(window.app_handle());
            }
            // Now that it is gone, the memory it shared with the sleeping window can be freed.
            (MAIN, WindowEvent::Destroyed) => {
                let app = window.app_handle();
                let quick = app.get_webview_window(QUICK);
                if quick.is_some_and(|quick| !quick.is_visible().unwrap_or(true)) {
                    shell::sleep_later(app);
                }
            }
            _ => {}
        })
        .setup(set_up)
        .build(context)
        .expect("could not start SimpleSnipMan")
        .run(|_, event| {
            // Closing the last window leaves the tray program running; only Quit passes a code.
            if let RunEvent::ExitRequested {
                api, code: None, ..
            } = event
            {
                api.prevent_exit();
            }
        });
}
