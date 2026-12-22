//! Puts a snippet on the clipboard and pastes it into the app you were using.

use std::{
    thread,
    time::{Duration, Instant},
};

use serde::Serialize;
use windows::{
    core::{w, Error, Result, PCWSTR},
    Win32::{
        Foundation::{CloseHandle, GlobalFree, HANDLE, HWND},
        Security::{
            GetSidSubAuthority, GetSidSubAuthorityCount, GetTokenInformation, TokenIntegrityLevel,
            TOKEN_MANDATORY_LABEL, TOKEN_QUERY,
        },
        System::{
            DataExchange::{
                CloseClipboard, EmptyClipboard, GetClipboardSequenceNumber, OpenClipboard,
                RegisterClipboardFormatW, SetClipboardData,
            },
            Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE},
            Ole::CF_UNICODETEXT,
            Threading::{
                GetCurrentProcessId, OpenProcess, OpenProcessToken,
                PROCESS_QUERY_LIMITED_INFORMATION,
            },
        },
        UI::{
            Input::KeyboardAndMouse::{
                GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT,
                KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_CONTROL, VK_LWIN, VK_MENU,
                VK_RETURN, VK_RWIN, VK_SHIFT, VK_V,
            },
            WindowsAndMessaging::{
                GetForegroundWindow, GetWindowThreadProcessId, IsWindow, SetForegroundWindow,
            },
        },
    },
};

/// What came of using a snippet. In every case it is on the clipboard.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Outcome {
    Copied,
    Pasted,
    /// The app runs as administrator, and Windows ignores key presses sent to it by this one.
    Blocked,
    /// The app is gone, or didn't come back to the front.
    Failed,
}

const SECRET_STAYS: Duration = Duration::from_secs(30);

/// Copies `text`. A secret is kept out of clipboard history and other devices, and is cleared after
/// 30 seconds unless something else has been copied since.
pub fn copy(text: &str, secret: bool) -> Result<()> {
    with_clipboard(|| unsafe {
        EmptyClipboard()?;
        let wide: Vec<u8> = text
            .encode_utf16()
            .chain([0])
            .flat_map(u16::to_le_bytes)
            .collect();
        set_data(CF_UNICODETEXT.0.into(), &wide)?;
        if secret {
            for format in [
                w!("ExcludeClipboardContentFromMonitorProcessing"),
                w!("CanIncludeInClipboardHistory"),
                w!("CanUploadToCloudClipboard"),
            ] {
                set_data(register(format)?, &0u32.to_le_bytes())?;
            }
        }
        Ok(())
    })?;
    if secret {
        let copied = unsafe { GetClipboardSequenceNumber() };
        thread::spawn(move || {
            thread::sleep(SECRET_STAYS);
            if unsafe { GetClipboardSequenceNumber() } == copied {
                let _ = with_clipboard(|| unsafe { EmptyClipboard() });
            }
        });
    }
    Ok(())
}

/// Another program may be holding the clipboard for a moment, so this tries for a while.
fn with_clipboard(work: impl FnOnce() -> Result<()>) -> Result<()> {
    let start = Instant::now();
    while let Err(error) = unsafe { OpenClipboard(None) } {
        if start.elapsed() > Duration::from_millis(500) {
            return Err(error);
        }
        thread::sleep(Duration::from_millis(10));
    }
    let result = work();
    unsafe { CloseClipboard()? };
    result
}

unsafe fn register(name: PCWSTR) -> Result<u32> {
    match RegisterClipboardFormatW(name) {
        0 => Err(Error::from_thread()),
        format => Ok(format),
    }
}

unsafe fn set_data(format: u32, bytes: &[u8]) -> Result<()> {
    let memory = GlobalAlloc(GMEM_MOVEABLE, bytes.len())?;
    let target = GlobalLock(memory);
    if target.is_null() {
        let error = Error::from_thread();
        let _ = GlobalFree(Some(memory));
        return Err(error);
    }
    target
        .cast::<u8>()
        .copy_from_nonoverlapping(bytes.as_ptr(), bytes.len());
    // Reports an error when it succeeds and nothing else has it locked.
    let _ = GlobalUnlock(memory);
    // From here on the memory belongs to Windows, unless this fails.
    if let Err(error) = SetClipboardData(format, Some(HANDLE(memory.0))) {
        let _ = GlobalFree(Some(memory));
        return Err(error);
    }
    Ok(())
}

pub fn active_window() -> isize {
    unsafe { GetForegroundWindow() }.0 as isize
}

/// Whether Windows will ignore key presses this app sends to `window`. It does so without reporting
/// an error, so this has to be asked beforehand.
pub fn is_out_of_reach(window: isize) -> bool {
    let mut process = 0;
    unsafe { GetWindowThreadProcessId(HWND(window as *mut _), Some(&mut process)) };
    process != 0 && is_above_this_app(process)
}

/// Windows gives every process a level, and one can't control another with a higher level.
fn is_above_this_app(process: u32) -> bool {
    let own = unsafe { level(GetCurrentProcessId()) };
    let other = unsafe { level(process) };
    // Only processes with more rights refuse to answer.
    own.is_ok_and(|own| other.map_or(true, |other| other > own))
}

unsafe fn level(process: u32) -> Result<u32> {
    let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, process)?;
    let mut token = HANDLE::default();
    let opened = OpenProcessToken(handle, TOKEN_QUERY, &mut token);
    CloseHandle(handle)?;
    opened?;

    // Holds a label followed by the identifier it points to, 8-byte aligned as the label needs.
    let mut buffer = [0u64; 16];
    let size = size_of_val(&buffer) as u32;
    let read = GetTokenInformation(
        token,
        TokenIntegrityLevel,
        Some(buffer.as_mut_ptr().cast()),
        size,
        &mut 0,
    );
    CloseHandle(token)?;
    read?;
    let id = (*buffer.as_ptr().cast::<TOKEN_MANDATORY_LABEL>()).Label.Sid;
    let last = *GetSidSubAuthorityCount(id) - 1;
    Ok(*GetSidSubAuthority(id, last.into()))
}

/// Goes back to `window` and presses Ctrl+V there. Gives up, leaving the text on the clipboard, if
/// that window can't be made active, so nothing is ever pasted into the wrong app.
pub fn paste_into(window: isize) -> bool {
    let window = HWND(window as *mut _);
    if !unsafe { IsWindow(Some(window)) }.as_bool() {
        return false;
    }
    let _ = unsafe { SetForegroundWindow(window) };
    let active = wait_until(|| unsafe { GetForegroundWindow() } == window);
    // Keys still held from the shortcut would turn Ctrl+V into something else.
    let held = [VK_RETURN, VK_CONTROL, VK_SHIFT, VK_MENU, VK_LWIN, VK_RWIN];
    let released = wait_until(|| held.iter().all(|key| !is_down(*key)));
    if !active || !released {
        return false;
    }
    let keys = [
        press(VK_CONTROL, false),
        press(VK_V, false),
        press(VK_V, true),
        press(VK_CONTROL, true),
    ];
    let sent = unsafe { SendInput(&keys, size_of::<INPUT>() as i32) };
    sent as usize == keys.len()
}

fn wait_until(done: impl Fn() -> bool) -> bool {
    let start = Instant::now();
    while !done() {
        if start.elapsed() > Duration::from_secs(1) {
            return false;
        }
        thread::sleep(Duration::from_millis(5));
    }
    true
}

fn is_down(key: VIRTUAL_KEY) -> bool {
    unsafe { GetAsyncKeyState(key.0.into()) < 0 }
}

fn press(key: VIRTUAL_KEY, up: bool) -> INPUT {
    let flags = if up {
        KEYEVENTF_KEYUP
    } else {
        KEYBD_EVENT_FLAGS(0)
    };
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: key,
                dwFlags: flags,
                ..Default::default()
            },
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_which_processes_are_out_of_reach() {
        assert!(!is_above_this_app(std::process::id()));
        const SYSTEM: u32 = 4;
        assert!(is_above_this_app(SYSTEM));
        assert!(!is_out_of_reach(0), "no window at all");
    }
}
