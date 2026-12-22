<div align="center">

<img src="app-icon.svg" width="120" alt="">

# Offcut

**Your snippets, one shortcut away, and encrypted on your own PC.**

[![Latest version](https://img.shields.io/github/v/release/snazy2000/Offcut?label=version&color=5e6ad2)](../../releases/latest)
[![Build](https://github.com/snazy2000/Offcut/actions/workflows/build.yml/badge.svg)](../../actions/workflows/build.yml)

[Install](#install) · [Shortcuts](#shortcuts) · [Your data](#your-data) · [What's new](CHANGELOG.md) · [Build it yourself](#build-it-yourself)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/main-dark.png">
  <img src="docs/main-light.png" width="900" alt="The main window, with folders and tags on the left, a list of snippets, and one open in the editor">
</picture>

</div>

Offcut is a snippet manager for Windows that waits in the tray. Press **Ctrl+Shift+Space** in any app,
type a few letters, and **Enter** pastes the snippet where you were typing. It is named after the piece
of wood you keep because it will come in handy.

- **Find it fast.** Search titles, notes, text, tags and languages, or type `#tag`. What you use often
  comes first.
- **Save it fast.** Select text in any app and press **Ctrl+Alt+Shift+Space** to make a snippet from it.
- **Fill in the blanks.** Placeholders are asked for when you use a snippet, or fill themselves in.
- **A real editor.** Highlighting for more than 140 languages and file formats, and the common ones
  are recognised when you paste.
- **Keep it tidy.** Folders inside folders, tags, notes, favourites, and a trash to undo mistakes.
  Select several snippets to change them together.
- **Go back.** Compare a snippet with its older versions, and restore any of them.
- **Safe for keys.** The whole vault is encrypted, and snippets marked as secret get extra care.
- **Light.** The search window sleeps while hidden, and the main window is really closed when you
  close it.

## Search from anywhere

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/quick-dark.png">
  <img src="docs/quick-light.png" width="640" alt="The search window, with results on the left and the chosen snippet on the right">
</picture>

After pasting, the clipboard holds what you had copied before.

Windows doesn't let normal apps paste into one that runs as administrator. There, the snippet is
copied instead, and you press Ctrl+V yourself.

## Placeholders

Write `{{name}}`, `{{name:default}}` to suggest a value, or `{{name:one|two|three}}` to choose from a
list:

```bash
ssh -N -L {{local port:5433}}:{{database host:localhost}}:5432 {{user}}@{{server:dev|staging|live}}
```

When you use the snippet, you are asked for each one:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/fill-dark.png">
  <img src="docs/fill-light.png" width="640" alt="A form with a field for each placeholder in the snippet">
</picture>

These fill themselves in:

| Placeholder | What it becomes |
| --- | --- |
| `{{date}}` | Today, such as 2026-12-22 |
| `{{date:D MMMM YYYY}}` | Today or now in your own format, with `YYYY` `YY` `MMMM` `MMM` `MM` `dddd` `ddd` `DD` `D` `HH` `mm` `ss` |
| `{{clipboard}}` | The text you copied last |
| `{{cursor}}` | Nothing. After pasting, you carry on typing there. |

Templates written with spaces, such as `{{ name }}` in Vue or Jinja, are left alone.

## Shortcuts

| Where | Keys | What it does |
| --- | --- | --- |
| Anywhere | <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>Space</kbd> | Open search |
| | <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>Space</kbd> | Save the selected text as a snippet |
| Search window | <kbd>Enter</kbd> | Paste |
| | <kbd>Ctrl</kbd> <kbd>Enter</kbd> | Copy without pasting |
| | <kbd>Ctrl</kbd> <kbd>E</kbd> | Edit the snippet |
| | <kbd>Ctrl</kbd> <kbd>N</kbd> | New snippet |
| Main window | <kbd>Ctrl</kbd> <kbd>K</kbd> | Search snippets and commands |
| | <kbd>Ctrl</kbd> <kbd>N</kbd> | New snippet |
| | <kbd>Ctrl</kbd> <kbd>F</kbd> | Search the list, or the text when you are in the editor |
| | <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>C</kbd> | Copy the snippet |
| | <kbd>Ctrl</kbd> <kbd>H</kbd> | History |
| | <kbd>Ctrl</kbd> <kbd>,</kbd> | Settings |
| List of snippets | <kbd>Ctrl</kbd> or <kbd>Shift</kbd> and click | Select several |
| | <kbd>Ctrl</kbd> <kbd>A</kbd> | Select all |
| | <kbd>Delete</kbd> | Move to the trash |

You can change the two that work anywhere in the settings.

## Install

Download the `-setup.exe` file from the [latest release](../../releases/latest) and run it. It is
about 6 MB and needs 64-bit Windows.

The app is not signed with a paid certificate, so Windows may warn you: choose **More info**, then
**Run anyway**. After that, new versions show up in the app, and are installed when you click
**Update**.

## Your data

Everything stays on your PC. The app only asks GitHub once a day whether there is a newer version,
and you can turn that off.

**Encryption.** Snippets, history, settings and the search index are in one database, encrypted with
[SQLCipher](https://www.zetetic.net/sqlcipher/) (256-bit AES). Your Windows sign-in unlocks it, so
there is no extra password.

**Recovery key.** You need it to open your snippets on another PC, or after Windows was reset. The app
shows it the first time you open it. Keep it somewhere else, because without it they can't be
recovered.

**Secret snippets.** Use the lock button for keys and passwords. Their text is hidden in the list, the
history and the search window. When you copy one, it stays out of the Windows clipboard history and is cleared
from the clipboard after 30 seconds.

**Backups.** One is made every day, encrypted too, and the newest 14 are kept. They start out on the
same PC, so choose a synced folder such as OneDrive in the settings.

**Moving to another PC.** Install the app there, go to **Settings**, then **Restore a backup**, and
enter your recovery key.

**What it can't protect against.** Anyone using your PC while you are signed in can open the app, and
malware running under your account could read what you can read. Files you export are not encrypted.

## Build it yourself

You need Node, pnpm, Rust, the Visual Studio C++ build tools, and Perl for the encryption library.

```powershell
pnpm install
pnpm tauri dev      # run it while you make changes
pnpm tauri build    # make the installer
```

Set `SNIP_DATA_DIR` to an empty folder first, to try things out away from your real snippets.

To run the tests:

```powershell
cd src-tauri
cargo test --release -- --test-threads=1
```

To publish version 0.2.0, describe it in [CHANGELOG.md](CHANGELOG.md) and run
`scripts\release.ps1 0.2.0`: GitHub tests, builds and signs it, and the app
then offers it as an update.

Made with [Tauri](https://tauri.app), [React](https://react.dev),
[CodeMirror](https://codemirror.net) and [SQLCipher](https://www.zetetic.net/sqlcipher/).
