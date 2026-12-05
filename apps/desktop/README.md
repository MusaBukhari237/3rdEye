# 3rdEye for Windows

On first launch, choose **Set up on this PC** to start 3rdEye with its own Node runtime and vault. The window signs in automatically. Choose **I already have a 3rdEye** to open an existing server. Enter an IP and port, a domain, or an HTTP or HTTPS URL. The desktop app checks the address before opening it.

Use **Choose where 3rdEye runs** in the tray to switch modes. Closing the window keeps the app running. **Quit** closes the app and its local server. **Start with Windows** is optional. The tray can open the local data folder and the vault folder. To use the vault in Obsidian, choose **Open folder as vault** in Obsidian and select that folder.

The desktop stores its settings in `%APPDATA%\3rdEye\config.json` and local server data in `%LOCALAPPDATA%\3rdEye Data\data`. If startup fails, check `server.log` in that folder.

## Upgrade from Musa Home

1. Choose **Quit** from the old Musa Home tray menu.
2. Run the 3rdEye installer. It runs the old uninstaller and transfers the **Start with Windows** setting.
3. Start 3rdEye. It reads the saved address in `%APPDATA%\MusaHome\config.json` on its first launch. Sign in again if prompted.

## Loose ends from this PC

When 3rdEye runs on this PC, Loose ends can read local chats after you add the tool. When it runs on your server, use **Send my AI chats to 3rdEye at …** in the tray to share this PC's recent Claude Code, Codex and T3 Code chats. It starts off for each address. About every three minutes, the desktop app sends titles and recent messages using your 3rdEye sign-in. Both computers filter likely credentials. The server keeps the latest copy for this PC. Turning sharing off stops new copies and removes the old copy when the server is reachable.

The older Rust reader remains available as `thirdeye.exe --read-unread-chats [home] [appData]`. It reads T3 Code and Claude excerpts and writes one JSON array to standard output. The desktop sharing flow uses the same readers as Loose ends through `read-ai-chats.mjs`.

## Dock and shortcuts

Rest the pointer at the right screen edge to show the dock. Edit the dock to change its buttons or drag it to another edge. You can also turn it off in the tray.

| Action | Default shortcut |
| --- | --- |
| Open 3rdEye | Ctrl+Alt+E |
| Quick capture | Ctrl+Alt+C |
| Record a voice note | Ctrl+Alt+M |
| Take a screenshot | Ctrl+Alt+S |
| Show the dock | Ctrl+Alt+D |

The mic records Opus in WebM. Choose Capture or New chat in the recorder. A recording that could not be sent stays on this computer and retries for the original destination. To share a file from Explorer, choose **Send to 3rdEye**. The tray can turn the clipboard screenshot offer off.

## Build

On x64 Windows, use Node 22, pnpm 10.33.2, Rust with the MSVC toolchain, Visual Studio Build Tools with a Windows SDK, and WebView2. Run from the repository root.

```powershell
pnpm install --frozen-lockfile
cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
node apps/desktop/prepare-bundle.mjs
Push-Location apps/desktop
pnpm dlx @tauri-apps/cli@2.12.5 build --config src-tauri/tauri.bundle.conf.json
Pop-Location
```

The executable is under `apps/desktop/src-tauri/target/release`. The installer is in its `bundle/nsis` subfolder. The installer places the server resources beside the installed app.

For an unpackaged test, set `TAURI_CONFIG` to the contents of `apps/desktop/src-tauri/tauri.dev.conf.json` before building. That gives the build its own Windows app identifier. Point `THIRDEYE_DESKTOP_BUNDLE` at the server bundle and `THIRDEYE_DESKTOP_HOME` at an empty folder before launch. The test folder holds the settings, browser profiles, data, and fixture chat sources, and turns off autostart changes. Set `THIRDEYE_TEST_MIC=1` with that folder to use WebView2's fake microphone.

The bundle includes Node.js and MinGit with their licenses. The MinGit source is available from the [Git for Windows release](https://github.com/git-for-windows/git/releases/tag/v2.56.1.windows.2). The local Library can use `yt-dlp` and FFmpeg if installed on the PC.
