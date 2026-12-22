//! The app's two windows. The search window is loaded once and put to sleep while hidden, which costs
//! little memory and wakes at once; the main window is closed for real.

use std::{
    collections::HashMap,
    env, fs,
    io::Write,
    sync::{
        atomic::{AtomicIsize, AtomicU64, Ordering},
        Mutex,
    },
    thread,
    time::{Duration, Instant},
};

use serde::Serialize;
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalRect, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder,
};
use webview2_com::{
    Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Controller, ICoreWebView2Environment, ICoreWebView2Environment8,
        ICoreWebView2_19, ICoreWebView2_3, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
    },
    TrySuspendCompletedHandler,
};
use windows::{
    core::{Interface, Result},
    Win32::{
        Foundation::CloseHandle,
        System::{
            ProcessStatus::EmptyWorkingSet,
            Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SET_QUOTA},
        },
    },
};

use crate::insert;

pub const QUICK: &str = "quick";
pub const MAIN: &str = "main";

const QUICK_SIZE: LogicalSize<f64> = LogicalSize::new(760.0, 460.0);

#[derive(Default)]
pub struct Shell {
    /// When each window was asked for; cleared once it has painted.
    opening: Mutex<HashMap<String, Instant>>,
    /// Changes whenever the search window is shown or hidden, so an old sleep timer knows to stop.
    quick_changes: AtomicU64,
    /// Whether the search window is asleep. Held while showing it or putting it to sleep, so a
    /// timer can't do that just as it is being shown.
    quick_asleep: Mutex<bool>,
    /// The window that was active before the search window, to paste into.
    previous: AtomicIsize,
    intent: Mutex<Option<Intent>>,
}

/// What the main window should do once it is open.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Intent {
    Open {
        id: i64,
    },
    Create,
    /// Make a snippet from text that was selected in another app.
    Save {
        text: String,
    },
    Say {
        text: String,
    },
    /// Show what is new since version `from`.
    Updated {
        from: String,
    },
}

impl Shell {
    pub fn previous_window(&self) -> isize {
        self.previous.load(Ordering::SeqCst)
    }

    pub fn take_intent(&self) -> Option<Intent> {
        self.intent.lock().unwrap().take()
    }
}

/// Runs off the main thread: building a window inside an event handler deadlocks on Windows.
pub fn in_background(app: &AppHandle, action: impl FnOnce(&AppHandle) + Send + 'static) {
    let app = app.clone();
    thread::spawn(move || action(&app));
}

/// Loads the search window without showing it, so that the first use is quick too.
pub fn preload_quick(app: &AppHandle) {
    if app.get_webview_window(QUICK).is_none() {
        build_quick(app);
        sleep_later(app);
    }
}

fn build_quick(app: &AppHandle) {
    let window = WebviewWindowBuilder::new(app, QUICK, WebviewUrl::default())
        .title("Search snippets")
        .inner_size(QUICK_SIZE.width, QUICK_SIZE.height)
        .center()
        .decorations(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .build();
    if let Err(error) = window {
        log(&format!("error opening search: {error}"));
    }
}

pub fn open_quick(app: &AppHandle) {
    let shell = app.state::<Shell>();
    let mut asleep = shell.quick_asleep.lock().unwrap();
    shell.quick_changes.fetch_add(1, Ordering::SeqCst);
    shell
        .previous
        .store(insert::active_window(), Ordering::SeqCst);
    started(&shell, QUICK);
    let Some(window) = app.get_webview_window(QUICK) else {
        // `ready` shows it once the page has loaded.
        return build_quick(app);
    };
    if std::mem::take(&mut *asleep) {
        wake_up(&window);
    }
    move_to_active_screen(&window);
    let _ = window.show();
    let _ = window.set_focus();
    let _ = window.emit_to(QUICK, "quick-shown", ());
}

/// Puts the search window in the middle of the screen with the active app on it. If there is no
/// active app, that is the screen with the mouse on it.
fn move_to_active_screen(window: &WebviewWindow) {
    let shell = window.state::<Shell>();
    let mouse = || window.cursor_position().ok().map(|at| (at.x, at.y));
    let point = insert::middle_of(shell.previous_window()).or_else(mouse);
    let screen = point.and_then(|(x, y)| window.monitor_from_point(x, y).ok().flatten());
    let Some(screen) = screen else {
        let _ = window.center();
        return;
    };
    let position = middle_position(screen.work_area(), screen.scale_factor());
    let _ = window.set_position(position);
    // On a screen with another scale the window gets another size, which moves its middle.
    let _ = window.set_size(QUICK_SIZE);
    let _ = window.set_position(position);
}

/// Where the search window's top left corner goes, to be in the middle of `area`.
fn middle_position(area: &PhysicalRect<i32, u32>, scale: f64) -> PhysicalPosition<i32> {
    let size = QUICK_SIZE.to_physical::<i32>(scale);
    PhysicalPosition::new(
        area.position.x + (area.size.width as i32 - size.width) / 2,
        area.position.y + (area.size.height as i32 - size.height) / 2,
    )
}

/// Makes a snippet from what is selected in the active app, and opens it to be given a name.
pub fn save_selection(app: &AppHandle) {
    let text = if insert::is_out_of_reach(insert::active_window()) {
        Err("That app runs as administrator, and Windows doesn't let other apps copy from it.")
    } else {
        insert::selected_text().ok_or("No text was selected, so there is nothing to save.")
    };
    let intent = match text {
        Ok(text) => Intent::Save { text },
        Err(problem) => Intent::Say {
            text: problem.into(),
        },
    };
    open_main(app, Some(intent));
}

/// Undoes hiding the search window a moment ago, with the page as it was.
pub fn show_quick_again(app: &AppHandle) {
    let shell = app.state::<Shell>();
    let _asleep = shell.quick_asleep.lock().unwrap();
    shell.quick_changes.fetch_add(1, Ordering::SeqCst);
    if let Some(window) = app.get_webview_window(QUICK) {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn hide_quick(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(QUICK) {
        let _ = window.hide();
        sleep_later(app);
    }
}

pub fn toggle_quick(app: &AppHandle) {
    let window = app.get_webview_window(QUICK);
    if window.is_some_and(|window| window.is_visible().unwrap_or(false)) {
        hide_quick(app);
    } else {
        open_quick(app);
    }
}

/// Opens the main window, or brings it forward.
pub fn open_main(app: &AppHandle, intent: Option<Intent>) {
    let shell = app.state::<Shell>();
    if intent.is_some() {
        *shell.intent.lock().unwrap() = intent;
    }
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        let _ = window.emit_to(MAIN, "intent", ());
        return;
    }
    started(&shell, MAIN);
    let window = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::default())
        .title("Offcut")
        .inner_size(1240.0, 800.0)
        .min_inner_size(820.0, 480.0)
        .center()
        .decorations(false)
        // Otherwise dragging inside the page, such as a snippet to a folder, doesn't work.
        .disable_drag_drop_handler()
        .visible(false)
        .build();
    if let Err(error) = window {
        log(&format!("error opening the main window: {error}"));
    }
}

/// Closes the main window, and waits until it has saved what was just typed.
pub fn close_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.close();
        let start = Instant::now();
        while app.get_webview_window(MAIN).is_some() && start.elapsed() < Duration::from_secs(2) {
            thread::sleep(Duration::from_millis(20));
        }
    }
}

pub fn quit(app: &AppHandle) {
    close_main(app);
    app.exit(0);
}

/// Shows a new window once its page is there, so there is no white flash.
pub fn page_ready(window: &WebviewWindow) {
    let shell = window.state::<Shell>();
    let wanted = shell.opening.lock().unwrap().contains_key(window.label());
    if wanted {
        if window.label() == QUICK {
            move_to_active_screen(window);
        }
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn page_painted(window: &WebviewWindow) {
    let shell = window.state::<Shell>();
    let started = shell.opening.lock().unwrap().remove(window.label());
    if let Some(started) = started {
        let label = window.label();
        log(&format!("{label} {}", started.elapsed().as_millis()));
    }
}

fn started(shell: &Shell, label: &str) {
    let mut opening = shell.opening.lock().unwrap();
    opening.insert(label.into(), Instant::now());
}

/// Whether a script is timing the app, which writes the times to this file.
pub fn is_measuring() -> bool {
    env::var_os("SNIP_BENCH_LOG").is_some()
}

pub fn log(line: &str) {
    let Some(path) = env::var_os("SNIP_BENCH_LOG") else {
        return;
    };
    if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(file, "{line}");
    }
}

/// Puts the search window to sleep in a few seconds, unless it is used again before that.
pub fn sleep_later(app: &AppHandle) {
    let shell = app.state::<Shell>();
    let change = shell.quick_changes.fetch_add(1, Ordering::SeqCst) + 1;
    in_background(app, move |app| {
        let delay = if is_measuring() { 2 } else { 10 };
        thread::sleep(Duration::from_secs(delay));
        let shell = app.state::<Shell>();
        let mut asleep = shell.quick_asleep.lock().unwrap();
        if shell.quick_changes.load(Ordering::SeqCst) != change {
            return;
        }
        if let Some(window) = app.get_webview_window(QUICK) {
            put_to_sleep(&window);
            *asleep = true;
        }
    });
}

/// Pauses the hidden search page and offers its memory back to Windows, without closing it.
fn put_to_sleep(window: &WebviewWindow) {
    // The main window shares WebView2's processes, so leave their memory alone while it is open.
    let trim = window.app_handle().get_webview_window(MAIN).is_none();
    on_page(window, move |controller, environment| unsafe {
        let page = controller.CoreWebView2()?;
        // WebView2 refuses to suspend a page it thinks is visible.
        controller.SetIsVisible(false)?;
        page.cast::<ICoreWebView2_19>()?
            .SetMemoryUsageTargetLevel(COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW)?;
        let done = TrySuspendCompletedHandler::create(Box::new(move |result, suspended| {
            log(&format!("suspended {suspended}"));
            result?;
            if suspended && trim {
                trim_memory(&environment)?;
            }
            Ok(())
        }));
        page.cast::<ICoreWebView2_3>()?.TrySuspend(&done)
    });
}

fn wake_up(window: &WebviewWindow) {
    on_page(window, |controller, _| unsafe {
        controller
            .CoreWebView2()?
            .cast::<ICoreWebView2_19>()?
            .SetMemoryUsageTargetLevel(COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL)?;
        // Making it visible also resumes it.
        controller.SetIsVisible(true)
    });
}

fn on_page(
    window: &WebviewWindow,
    action: impl FnOnce(ICoreWebView2Controller, ICoreWebView2Environment) -> Result<()>
        + Send
        + 'static,
) {
    let result = window.with_webview(move |webview| {
        if let Err(error) = action(webview.controller(), webview.environment()) {
            log(&format!("error changing sleep: {error}"));
        }
    });
    if let Err(error) = result {
        log(&format!("error reaching the page: {error}"));
    }
}

/// Lets Windows reuse the physical memory of the sleeping WebView2 processes. Nothing is lost: what
/// is needed again comes back when the window wakes up.
unsafe fn trim_memory(environment: &ICoreWebView2Environment) -> Result<()> {
    let processes = environment
        .cast::<ICoreWebView2Environment8>()?
        .GetProcessInfos()?;
    let mut count = 0;
    processes.Count(&mut count)?;
    for index in 0..count {
        let mut id = 0;
        processes.GetValueAtIndex(index)?.ProcessId(&mut id)?;
        let access = PROCESS_SET_QUOTA | PROCESS_QUERY_LIMITED_INFORMATION;
        // A process may have just ended, or be one we may not touch; skip it.
        if let Ok(process) = OpenProcess(access, false, id as u32) {
            let _ = EmptyWorkingSet(process);
            CloseHandle(process)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::PhysicalSize;

    #[test]
    fn search_opens_in_the_middle_of_any_screen() {
        let area = |x, y, width, height| PhysicalRect {
            position: PhysicalPosition::new(x, y),
            size: PhysicalSize::new(width, height),
        };
        let middle = |area, scale| {
            let at = middle_position(&area, scale);
            (at.x, at.y)
        };
        assert_eq!(middle(area(0, 0, 1920, 1040), 1.0), (580, 290));
        // To the left of the main screen, and above it with a scale of 150%.
        assert_eq!(middle(area(-1920, 0, 1920, 1040), 1.0), (-1340, 290));
        assert_eq!(middle(area(0, -2160, 3840, 2160), 1.5), (1350, -1425));
    }
}
