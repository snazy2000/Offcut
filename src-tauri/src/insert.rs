//! Puts a snippet on the clipboard and pastes it into the app you were using, or takes what is
//! selected there.

use std::{
    slice,
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};

use serde::Serialize;
use windows::{
    core::{w, Error, Result, PCWSTR},
    Win32::{
        Foundation::{CloseHandle, GlobalFree, HANDLE, HGLOBAL, HWND, RECT},
        Security::{
            GetSidSubAuthority, GetSidSubAuthorityCount, GetTokenInformation, TokenIntegrityLevel,
            TOKEN_MANDATORY_LABEL, TOKEN_QUERY,
        },
        System::{
            DataExchange::{
                CloseClipboard, EmptyClipboard, EnumClipboardFormats, GetClipboardData,
                GetClipboardSequenceNumber, IsClipboardFormatAvailable, OpenClipboard,
                RegisterClipboardFormatW, SetClipboardData,
            },
            Memory::{GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE},
            Ole::{
                CF_BITMAP, CF_DIB, CF_DIBV5, CF_ENHMETAFILE, CF_METAFILEPICT, CF_OEMTEXT,
                CF_PALETTE, CF_TEXT, CF_UNICODETEXT, CLIPBOARD_FORMAT,
            },
            Threading::{
                GetCurrentProcessId, OpenProcess, OpenProcessToken,
                PROCESS_QUERY_LIMITED_INFORMATION,
            },
        },
        UI::{
            Input::KeyboardAndMouse::{
                GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT,
                KEYBD_EVENT_FLAGS, KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_CONTROL,
                VK_INSERT, VK_LEFT, VK_LWIN, VK_MENU, VK_RETURN, VK_RWIN, VK_SHIFT, VK_SPACE, VK_V,
            },
            WindowsAndMessaging::{
                GetForegroundWindow, GetShellWindow, GetWindowRect, GetWindowThreadProcessId,
                IsWindow, SetForegroundWindow,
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

/// The mark that password managers and this app put on a secret.
const PRIVATE: PCWSTR = w!("ExcludeClipboardContentFromMonitorProcessing");

/// How long an app gets to read what is pasted, before the clipboard is put back.
const PASTE_TAKES: Duration = Duration::from_millis(1500);

/// Which change to the clipboard was the last one, to notice when another follows.
#[derive(Clone, Copy, PartialEq)]
pub struct Moment(u32);

impl Moment {
    fn now() -> Self {
        Self(unsafe { GetClipboardSequenceNumber() })
    }
}

/// What this app put on the clipboard last, and when that has to be off it again.
static OURS: Mutex<Option<(Moment, Option<Instant>)>> = Mutex::new(None);

/// Remembers that this app just filled the clipboard, and empties it at `clear_at` unless something
/// else has been copied since.
fn remember(clear_at: Option<Instant>) -> Moment {
    let copied = Moment::now();
    *OURS.lock().unwrap_or_else(|error| error.into_inner()) = Some((copied, clear_at));
    if let Some(clear_at) = clear_at {
        thread::spawn(move || {
            thread::sleep(clear_at.saturating_duration_since(Instant::now()));
            if Moment::now() == copied {
                let _ = with_clipboard(|| unsafe { EmptyClipboard() });
            }
        });
    }
    copied
}

/// Copies `text`. A secret is kept out of clipboard history and other devices, and is cleared after
/// 30 seconds unless something else has been copied since.
pub fn copy(text: &str, secret: bool) -> Result<Moment> {
    with_clipboard(|| unsafe {
        EmptyClipboard()?;
        let wide: Vec<u8> = text
            .encode_utf16()
            .chain([0])
            .flat_map(u16::to_le_bytes)
            .collect();
        set_data(CF_UNICODETEXT.0.into(), &wide)?;
        if secret {
            keep_out_of_history()?;
        }
        Ok(())
    })?;
    Ok(remember(secret.then(|| Instant::now() + SECRET_STAYS)))
}

/// Marks what is on the clipboard as not for clipboard history, other devices or other programs that
/// keep what is copied.
unsafe fn keep_out_of_history() -> Result<()> {
    for format in [
        PRIVATE,
        w!("CanIncludeInClipboardHistory"),
        w!("CanUploadToCloudClipboard"),
    ] {
        set_data(register(format)?, &0u32.to_le_bytes())?;
    }
    Ok(())
}

/// The text on the clipboard, or "" if there is something else on it.
pub fn clipboard_text() -> Result<String> {
    with_clipboard(|| unsafe {
        if IsClipboardFormatAvailable(CF_UNICODETEXT.0.into()).is_err() {
            return Ok(String::new());
        }
        let bytes = get_data(CF_UNICODETEXT.0.into())?;
        let wide = bytes
            .chunks_exact(2)
            .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
            .take_while(|unit| *unit != 0);
        let text: String = char::decode_utf16(wide)
            .map(|c| c.unwrap_or(char::REPLACEMENT_CHARACTER))
            .collect();
        Ok(text.replace("\r\n", "\n"))
    })
}

/// Everything that was on the clipboard, in every form it was offered in.
pub struct Saved {
    forms: Vec<(u32, Vec<u8>)>,
    /// A secret has to leave the clipboard on time, also after it was put back.
    clear_at: Option<Instant>,
}

/// Keeps what is on the clipboard, to put it back later. `None` if that takes too much memory or
/// time, as copying part of it would lose the rest.
pub fn save_clipboard() -> Option<Saved> {
    const MOST_BYTES: usize = 100 << 20;
    const LONGEST: Duration = Duration::from_millis(400);
    let start = Instant::now();
    with_clipboard(|| unsafe {
        let ole = [
            register(w!("DataObject"))?,
            register(w!("Ole Private Data"))?,
        ];
        let private = register(PRIVATE)?;
        let mut saved: Vec<(u32, Vec<u8>)> = Vec::new();
        let mut bytes = 0;
        let mut format = 0;
        loop {
            format = EnumClipboardFormats(format);
            if format == 0 {
                let clear_at = clear_at(saved.iter().any(|(format, _)| *format == private));
                return Ok(Some(Saved {
                    forms: saved,
                    clear_at,
                }));
            }
            let has = |other: u16| saved.iter().any(|(format, _)| *format == u32::from(other));
            // Windows makes these from the others, and the two for OLE only work for their owner.
            let is_copy = match u16::try_from(format).map(CLIPBOARD_FORMAT) {
                Ok(CF_TEXT | CF_OEMTEXT) => {
                    IsClipboardFormatAvailable(CF_UNICODETEXT.0.into()).is_ok()
                }
                Ok(CF_DIB) => has(CF_DIBV5.0),
                Ok(CF_DIBV5) => has(CF_DIB.0),
                _ => ole.contains(&format),
            };
            if is_copy || !is_memory(format) {
                continue;
            }
            // An app may offer a form that it then can't make.
            if let Ok(data) = get_data(format) {
                bytes += data.len();
                saved.push((format, data));
            }
            if bytes > MOST_BYTES || start.elapsed() > LONGEST {
                return Ok(None);
            }
        }
    })
    .ok()
    .flatten()
}

/// When what is on the clipboard now has to be off it. `private` is whether it is marked as such.
fn clear_at(private: bool) -> Option<Instant> {
    match *OURS.lock().unwrap_or_else(|error| error.into_inner()) {
        Some((copied, clear_at)) if copied == Moment::now() => clear_at,
        // A password manager clears what it copied itself, but may not know it once it is put back.
        _ => private.then(|| Instant::now() + SECRET_STAYS),
    }
}

/// Whether the clipboard holds this format as a block of memory, instead of as a picture handle or
/// something that belongs to the app that copied it.
fn is_memory(format: u32) -> bool {
    let picture = [CF_BITMAP, CF_METAFILEPICT, CF_PALETTE, CF_ENHMETAFILE];
    let owned = (0x80..=0x8f).contains(&format) || (0x200..=0x3ff).contains(&format);
    !owned && !picture.iter().any(|other| u32::from(other.0) == format)
}

/// Puts `saved` back, unless something else was copied since `copied`.
fn restore_clipboard(saved: &Saved, copied: Moment) -> Result<()> {
    let restored = with_clipboard(|| unsafe {
        if Moment::now() != copied {
            return Ok(false);
        }
        EmptyClipboard()?;
        for (format, data) in &saved.forms {
            set_data(*format, data)?;
        }
        // It is in the clipboard history already, from when it was copied.
        if !saved.forms.is_empty() {
            keep_out_of_history()?;
        }
        Ok(true)
    })?;
    if restored {
        remember(saved.clear_at);
    }
    Ok(())
}

/// Puts `saved` back once the app has had time to read what was pasted.
pub fn restore_clipboard_soon(saved: Saved, copied: Moment) {
    thread::spawn(move || {
        thread::sleep(PASTE_TAKES);
        let _ = restore_clipboard(&saved, copied);
    });
}

/// Another program may be holding the clipboard for a moment, so this tries for a while.
fn with_clipboard<T>(work: impl FnOnce() -> Result<T>) -> Result<T> {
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

unsafe fn get_data(format: u32) -> Result<Vec<u8>> {
    let memory = HGLOBAL(GetClipboardData(format)?.0);
    let source = GlobalLock(memory);
    if source.is_null() {
        return Err(Error::from_thread());
    }
    let bytes = slice::from_raw_parts(source.cast::<u8>(), GlobalSize(memory)).to_vec();
    // Reports an error when it succeeds and nothing else has it locked.
    let _ = GlobalUnlock(memory);
    Ok(bytes)
}

unsafe fn set_data(format: u32, bytes: &[u8]) -> Result<()> {
    // Windows refuses to lock an empty block.
    let memory = GlobalAlloc(GMEM_MOVEABLE, bytes.len().max(1))?;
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

/// The middle of `window`, or `None` if there is none or it is the desktop, which covers every screen.
pub fn middle_of(window: isize) -> Option<(f64, f64)> {
    let window = HWND(window as *mut _);
    let mut area = RECT::default();
    unsafe {
        if window == GetShellWindow() {
            return None;
        }
        GetWindowRect(window, &mut area).ok()?;
    }
    let middle = |from: i32, to: i32| (f64::from(from) + f64::from(to)) / 2.0;
    Some((middle(area.left, area.right), middle(area.top, area.bottom)))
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
    active && keys_released() && send(&with_ctrl(VK_V))
}

/// Moves the cursor in `window` back over the last `steps` characters that were pasted.
pub fn move_back(window: isize, steps: usize) {
    /// Beyond this it would take visibly long.
    const MOST: usize = 5_000;
    // Some apps paste a moment after the key press.
    thread::sleep(Duration::from_millis(150));
    if steps > MOST || active_window() != window || !keys_released() {
        return;
    }
    let step = [press(VK_LEFT, false), press(VK_LEFT, true)];
    send(&step.repeat(steps));
}

/// Copies what is selected in the active window and answers it, leaving the clipboard as it was.
/// `None` if nothing was copied.
pub fn selected_text() -> Option<String> {
    if !keys_released() {
        return None;
    }
    let saved = save_clipboard();
    let before = Moment::now();
    // Not Ctrl+C, which would stop the running program in a terminal without a selection.
    if !send(&with_ctrl(VK_INSERT)) || !wait_until(|| Moment::now() != before) {
        return None;
    }
    // Some apps copy in a few steps.
    thread::sleep(Duration::from_millis(60));
    let text = clipboard_text().ok();
    if let Some(saved) = saved {
        let _ = restore_clipboard(&saved, Moment::now());
    }
    text.filter(|text| !text.trim().is_empty())
}

/// Waits until the keys of a shortcut are let go, as they would change the keys sent after it.
fn keys_released() -> bool {
    let held = [
        VK_RETURN, VK_SPACE, VK_CONTROL, VK_SHIFT, VK_MENU, VK_LWIN, VK_RWIN,
    ];
    wait_until(|| held.iter().all(|key| !is_down(*key)))
}

fn with_ctrl(key: VIRTUAL_KEY) -> [INPUT; 4] {
    [
        press(VK_CONTROL, false),
        press(key, false),
        press(key, true),
        press(VK_CONTROL, true),
    ]
}

fn send(keys: &[INPUT]) -> bool {
    let sent = unsafe { SendInput(keys, size_of::<INPUT>() as i32) };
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
    let mut flags = KEYBD_EVENT_FLAGS(0);
    if up {
        flags |= KEYEVENTF_KEYUP;
    }
    // Without this they are the keys on the number pad.
    if [VK_INSERT, VK_LEFT].contains(&key) {
        flags |= KEYEVENTF_EXTENDEDKEY;
    }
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

    /// Uses the real clipboard, and leaves it as it was.
    #[test]
    fn puts_the_clipboard_back() {
        let Some(original) = save_clipboard() else {
            return;
        };
        let html = unsafe { register(w!("HTML Format")) }.unwrap();
        with_clipboard(|| unsafe {
            EmptyClipboard()?;
            let wide: Vec<u8> = "caf\u{e9} \u{1f600}\r\nend\0"
                .encode_utf16()
                .flat_map(u16::to_le_bytes)
                .collect();
            set_data(CF_UNICODETEXT.0.into(), &wide)?;
            set_data(html, b"<b>bold</b>")
        })
        .unwrap();
        assert_eq!(clipboard_text().unwrap(), "caf\u{e9} \u{1f600}\nend");

        let saved = save_clipboard().unwrap();
        let copied = copy("snippet", false).unwrap();
        assert_eq!(clipboard_text().unwrap(), "snippet");
        restore_clipboard(&saved, copied).unwrap();
        assert_eq!(clipboard_text().unwrap(), "caf\u{e9} \u{1f600}\nend");
        let kept = with_clipboard(|| unsafe { get_data(html) }).unwrap();
        assert!(kept.starts_with(b"<b>bold</b>"));

        // Something copied in the meantime is left alone.
        copy("newer", false).unwrap();
        restore_clipboard(&saved, copied).unwrap();
        assert_eq!(clipboard_text().unwrap(), "newer");

        // A secret keeps its deadline when it is put back, however often that is.
        copy("secret", true).unwrap();
        let deadline = save_clipboard().unwrap().clear_at;
        assert!(deadline.unwrap() <= Instant::now() + SECRET_STAYS);
        for _ in 0..2 {
            let saved = save_clipboard().unwrap();
            restore_clipboard(&saved, copy("snippet", false).unwrap()).unwrap();
            assert_eq!(clipboard_text().unwrap(), "secret");
            assert_eq!(save_clipboard().unwrap().clear_at, deadline);
        }
        let late = Saved {
            clear_at: Some(Instant::now()),
            ..save_clipboard().unwrap()
        };
        restore_clipboard(&late, Moment::now()).unwrap();
        assert!(wait_until(
            || clipboard_text().is_ok_and(|text| text.is_empty())
        ));

        // One from a password manager gets a deadline, and anything else has none.
        with_clipboard(|| unsafe {
            EmptyClipboard()?;
            keep_out_of_history()
        })
        .unwrap();
        assert!(save_clipboard().unwrap().clear_at.is_some());
        copy("plain", false).unwrap();
        assert!(save_clipboard().unwrap().clear_at.is_none());
        restore_clipboard(&original, Moment::now()).unwrap();
    }
}
