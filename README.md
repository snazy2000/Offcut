# SimpleSnipMan

A snippet manager for Windows that waits in the tray. Press Ctrl+Shift+Space anywhere, type a few
letters, and Enter pastes the snippet into the app you were using.

- Folders, tags, favourites, version history and placeholders to fill in
- An editor that knows most programming languages
- Everything is encrypted on your PC, so it is safe for API keys. Nothing is sent anywhere; the app
  only asks GitHub once a day whether there is a newer version, and you can turn that off.

## Install

Download the `-setup.exe` file from the [latest release](../../releases/latest) and run it. The app
is not signed with a paid certificate, so Windows may warn you: choose **More info**, then **Run
anyway**. After that it updates itself when you click **Update** in the app.

## Build

Needs Node, pnpm, Rust, the Visual Studio C++ build tools and Perl (for the encryption library).

```powershell
pnpm install
pnpm tauri build
```

`scripts\release.ps1 0.1.3` publishes a new version: GitHub tests, builds and signs it, and the app
then offers it as an update.
