# 3rdEye for Windows

On first launch, choose **Run on this PC** to start 3rdEye with its own Node runtime and vault. The window signs in automatically. Choose **Connect to my server** to open an existing 3rdEye server. Enter an IP and port, a domain, or an HTTP or HTTPS URL. The desktop app checks the address before opening it.

Use **Choose where 3rdEye runs** in the tray to switch modes. Closing the window keeps the app running. **Quit** closes the app and its local server. **Start with Windows** is optional. The tray can open the local data folder and the vault folder. To use the vault in Obsidian, choose **Open folder as vault** in Obsidian and select that folder.

The desktop stores its settings in `%APPDATA%\3rdEye\config.json` and local server data in `%LOCALAPPDATA%\3rdEye Data\data`. If startup fails, check `server.log` in that folder.

## Upgrade from Musa Home

1. Choose **Quit** from the old Musa Home tray menu.
2. Run the 3rdEye installer. It runs the old uninstaller and transfers the **Start with Windows** setting.
3. Start 3rdEye. It reads the saved address in `%APPDATA%\MusaHome\config.json` on its first launch. Sign in again if prompted.

## Unread AI chats

**Share unread AI chats** is off by default. If you turn it on, 3rdEye checks T3 Code and Claude Desktop every three minutes. It sends the title, activity time, and up to 600 characters of the last available assistant answer to the 3rdEye server you are using. It filters likely credentials, skips archived chats, and updates each signal using the window's login. Turning it off stops new sharing.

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

The executable is under `apps/desktop/src-tauri/target/release`. The installer is in its `bundle/nsis` subfolder. The installer places the server resources beside the installed app. For an unpackaged test, start the executable with `THIRDEYE_DESKTOP_BUNDLE` pointing at the absolute `apps/desktop/bundle/server` path and `THIRDEYE_DESKTOP_HOME` pointing at an empty folder. The latter isolates the app's configuration, browser profiles, data, and test chat sources and disables autostart changes.

The bundle includes Node.js and MinGit with their licenses. The MinGit source is available from the [Git for Windows release](https://github.com/git-for-windows/git/releases/tag/v2.56.1.windows.2). The local Library can use `yt-dlp` and FFmpeg if installed on the PC.
