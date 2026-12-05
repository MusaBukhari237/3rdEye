use std::{
    env,
    fs::{self, File},
    io::Write,
    path::PathBuf,
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};

use reqwest::Method;
use serde::Serialize;
use serde_json::{json, Value};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    webview::{PermissionKind, PermissionResponse},
    AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

use crate::{
    connection,
    desktop_api::{self, Api},
    dock::{self, Preferences},
    outbox::{self, Destination, Pending},
    platform,
    screen::{Bounds, Image},
    Paths, MAIN,
};

const RECORDER: &str = "recorder";
const SCREENSHOT: &str = "screenshot";
const CLIP: &str = "clipboard";
const QUICK: &str = "quick";

struct Recording {
    id: String,
    target: String,
    file: File,
    size: u64,
}

struct Screenshot {
    image: Image,
    window: Option<Bounds>,
    target: String,
}

struct Clipboard {
    sequence: u32,
    expires: Instant,
}

#[derive(Default)]
pub struct Desktop {
    pub preferences: Preferences,
    pub active_settings: Value,
    pub shortcut_errors: Vec<String>,
    pub editing: bool,
    editing_since: Option<Instant>,
    dragging: bool,
    show_dock: bool,
    pub dock_ready: bool,
    recording: Option<Recording>,
    screenshot: Option<Screenshot>,
    screenshot_busy: bool,
    clipboard: Option<Clipboard>,
    inbox: Vec<PathBuf>,
}

fn queue(app: &AppHandle) -> PathBuf {
    app.state::<Paths>().data.join("desktop-outbox")
}

fn overlay(app: &AppHandle, label: &'static str, focusable: bool) -> tauri::Result<WebviewWindow> {
    if let Some(window) = app.get_webview_window(label) {
        return Ok(window);
    }
    let mut args = crate::BROWSER_ARGS.to_owned();
    if label == RECORDER
        && app.state::<Paths>().isolated
        && env::var_os("THIRDEYE_TEST_MIC").is_some()
    {
        args.push_str(" --use-fake-device-for-media-stream --use-fake-ui-for-media-stream");
    }
    WebviewWindowBuilder::new(
        app,
        label,
        WebviewUrl::App(format!("overlay.html#{}", label).into()),
    )
    .title("3rdEye")
    .decorations(false)
    .shadow(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .transparent(label != SCREENSHOT)
    .focused(false)
    .focusable(focusable)
    .visible(false)
    .data_directory(app.state::<Paths>().data.join(format!("desktop-{label}")))
    .additional_browser_args(&args)
    .on_navigation(|url| {
        matches!(url.scheme(), "tauri" | "http" | "https")
            && (url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost"))
            && url.path() == "/overlay.html"
    })
    .on_permission_request(move |_, kind| {
        if label == RECORDER && kind == PermissionKind::Microphone {
            PermissionResponse::Allow
        } else {
            PermissionResponse::Deny
        }
    })
    .build()
}

fn hide(app: &AppHandle, label: &str) {
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.hide();
    }
}

fn dismiss_clip(app: &AppHandle) {
    app.state::<Mutex<Desktop>>().lock().unwrap().clipboard = None;
    hide(app, CLIP);
}

fn placed_overlay(
    app: &AppHandle,
    label: &'static str,
    width: f64,
    height: f64,
    focus: bool,
) -> Result<WebviewWindow, String> {
    let monitor =
        dock::current_monitor(app).ok_or("Move your pointer onto a screen and try again.")?;
    if platform::fullscreen_bounds()
        .and_then(|rect| rect.intersection(dock::bounds(&monitor)))
        .is_some()
    {
        return Err("Leave full screen to use 3rdEye.".into());
    }
    let window = overlay(app, label, focus).map_err(|error| error.to_string())?;
    dock::overlay_position(&window, &monitor, width, height);
    window.show().map_err(|error| error.to_string())?;
    if focus {
        let _ = window.set_focus();
    }
    Ok(window)
}

pub fn navigate(app: &AppHandle, href: &str) -> Result<(), String> {
    if !href.starts_with('/')
        || href.starts_with("//")
        || href.contains('\\')
        || href.chars().any(char::is_control)
    {
        return Err("That page could not be opened.".into());
    }
    let (base, _) = desktop_api::target(app)?;
    let url = base
        .join(href)
        .map_err(|_| "That page could not be opened.")?;
    if url.origin() != base.origin() {
        return Err("That page could not be opened.".into());
    }
    let window = app.get_webview_window(MAIN).ok_or("Open 3rdEye first.")?;
    let result = window.navigate(url).map_err(|error| error.to_string());
    crate::show(app);
    result
}

pub fn action(app: &AppHandle, action: &str) -> Result<(), String> {
    match action {
        "open" => {
            crate::show(app);
            Ok(())
        }
        "chat" => navigate(app, "/chat"),
        "today" => navigate(app, "/"),
        "capture" => navigate(app, "/capture"),
        "quick-capture" => {
            if desktop_api::target(app).is_err() {
                crate::show(app);
                return Ok(());
            }
            placed_overlay(app, QUICK, 360.0, 226.0, true)?
                .eval("window.dispatchEvent(new Event('thirdeye-quick'))")
                .ok();
            Ok(())
        }
        "mic" => {
            desktop_api::target(app)?;
            let exists = app.get_webview_window(RECORDER).is_some();
            let window = placed_overlay(app, RECORDER, 410.0, 154.0, false)?;
            if exists {
                let _ = window.eval("window.dispatchEvent(new Event('thirdeye-record'))");
            }
            Ok(())
        }
        "screenshot" => screenshot(app),
        "dock" => {
            app.state::<Mutex<Desktop>>().lock().unwrap().show_dock = true;
            Ok(())
        }
        "heartbeat" => {
            let client = connection::client()?;
            let _: Value =
                Api::current(app)?.json(&client, Method::POST, "heartbeat/run", &json!({}))?;
            Ok(())
        }
        _ => Err("That action is unavailable.".into()),
    }
}

pub fn run_action(app: &AppHandle, name: &'static str) {
    let app = app.clone();
    thread::spawn(move || {
        if let Err(error) = action(&app, name) {
            crate::desktop_services::alert(&app, "3rdEye", &error, None);
        }
    });
}

pub fn reset_dock(app: &AppHandle) {
    let desktop = app.state::<Mutex<Desktop>>();
    let mut state = desktop.lock().unwrap();
    state.editing = false;
    state.editing_since = None;
    state.dragging = false;
}

pub struct DockState {
    pub preferences: Preferences,
    pub editing: bool,
    pub dragging: bool,
    pub shortcut: bool,
    pub clipboard: bool,
    pub blocked: bool,
    pub ready: bool,
}

pub fn dock_state(app: &AppHandle) -> DockState {
    let desktop = app.state::<Mutex<Desktop>>();
    let mut state = desktop.lock().unwrap();
    if state
        .editing_since
        .is_some_and(|since| since.elapsed() > Duration::from_secs(300))
    {
        state.editing = false;
        state.editing_since = None;
    }
    let shortcut = std::mem::take(&mut state.show_dock);
    DockState {
        preferences: state.preferences.clone(),
        editing: state.editing,
        dragging: state.dragging,
        shortcut,
        clipboard: state
            .active_settings
            .get("desktop.screenshot_chip")
            .and_then(Value::as_bool)
            .unwrap_or(true),
        blocked: state.recording.is_some() || state.screenshot.is_some() || state.screenshot_busy,
        ready: state.dock_ready,
    }
}

pub fn toggle_dock(app: &AppHandle) -> Result<(), String> {
    update_dock(app, |dock| dock.enabled = !dock.enabled)
}

fn update_dock(app: &AppHandle, update: impl FnOnce(&mut Preferences)) -> Result<(), String> {
    let client = connection::client()?;
    let api = Api::current(app)?;
    let settings: Value = api.get(&client, "settings")?;
    let mut preferences = settings
        .get("dock")
        .cloned()
        .and_then(|value| serde_json::from_value(value).ok())
        .unwrap_or_default();
    update(&mut preferences);
    let _: Value = api.json(
        &client,
        Method::PUT,
        "settings",
        &json!({ "dock": preferences }),
    )?;
    app.state::<Mutex<Desktop>>().lock().unwrap().preferences = preferences;
    Ok(())
}

#[tauri::command]
pub async fn dock_action(
    app: AppHandle,
    window: WebviewWindow,
    name: String,
) -> Result<Option<Value>, String> {
    let (base, _) = desktop_api::target(&app)?;
    if window.label() != dock::DOCK
        || !window
            .url()
            .is_ok_and(|url| url.origin() == base.origin() && url.path() == "/dock")
    {
        return Err("Open the 3rdEye dock first.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let desktop = app.state::<Mutex<Desktop>>();
        match name.as_str() {
            "state" => {
                let state = desktop.lock().unwrap();
                Ok(Some(json!({ "edge": state.preferences.edge, "shortcutErrors": state.shortcut_errors })))
            }
            "edit" | "done" => {
                let mut state = desktop.lock().unwrap();
                state.editing = name == "edit";
                state.editing_since = state.editing.then(Instant::now);
                Ok(None)
            }
            "drag-start" => { desktop.lock().unwrap().dragging = true; Ok(None) }
            "drag-cancel" => { desktop.lock().unwrap().dragging = false; Ok(None) }
            "drag-end" => {
                desktop.lock().unwrap().dragging = false;
                let monitor = dock::current_monitor(&app).ok_or("Move the dock onto a screen.")?;
                let edge = dock::nearest_edge(dock::bounds(&monitor), platform::cursor());
                update_dock(&app, |preferences| preferences.edge = edge)?;
                Ok(Some(json!({ "edge": edge })))
            }
            "mic" | "screenshot" | "today" | "chat" | "capture" => {
                if matches!(name.as_str(), "mic" | "screenshot") { hide(&app, dock::DOCK); }
                action(&app, &name)?;
                Ok(None)
            }
            _ => Err("That action is unavailable.".into()),
        }
    }).await.map_err(|error| error.to_string())?
}

#[derive(Serialize)]
pub struct OverlayState {
    destination: Destination,
    window_capture: bool,
}

#[tauri::command]
pub fn overlay_state(app: AppHandle) -> OverlayState {
    let desktop = app.state::<Mutex<Desktop>>();
    let state = desktop.lock().unwrap();
    OverlayState {
        destination: if state
            .active_settings
            .get("desktop.mic_destination")
            .and_then(Value::as_str)
            == Some("chat")
        {
            Destination::Chat
        } else {
            Destination::Capture
        },
        window_capture: state
            .screenshot
            .as_ref()
            .is_some_and(|screen| screen.window.is_some()),
    }
}

#[tauri::command]
pub fn recording_start(app: AppHandle) -> Result<(), String> {
    let (_, target) = desktop_api::target(&app)?;
    let desktop = app.state::<Mutex<Desktop>>();
    let mut state = desktop.lock().unwrap();
    if state.recording.is_some() {
        return Err("Recording is already running.".into());
    }
    let (id, file) = outbox::reserve(&queue(&app))?;
    state.recording = Some(Recording {
        id,
        target,
        file,
        size: 0,
    });
    Ok(())
}

#[tauri::command]
pub fn recording_chunk(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Could not read the recording.".into());
    };
    let desktop = app.state::<Mutex<Desktop>>();
    let mut state = desktop.lock().unwrap();
    let recording = state.recording.as_mut().ok_or("Start a recording first.")?;
    if recording.size + bytes.len() as u64 > outbox::MAX_BYTES {
        return Err("The recording reached 200 MB. Stop to save what you recorded.".into());
    }
    recording
        .file
        .write_all(bytes)
        .map_err(|error| format!("Could not save the recording. {error}"))?;
    recording.size += bytes.len() as u64;
    Ok(())
}

#[tauri::command]
pub fn recording_finish(
    app: AppHandle,
    keep: bool,
    destination: Destination,
) -> Result<(), String> {
    let desktop = app.state::<Mutex<Desktop>>();
    let mut state = desktop.lock().unwrap();
    if let Some(recording) = state.recording.as_mut() {
        if keep && recording.size > 0 {
            recording.file.flush().map_err(|error| error.to_string())?;
            outbox::commit(
                &queue(&app),
                &recording.id,
                Pending {
                    target: recording.target.clone(),
                    destination,
                    from: "dock",
                    text: String::new(),
                    name: "Voice recording.webm".into(),
                    mime: "audio/webm".into(),
                },
            )?;
            state.recording.take();
        } else {
            let recording = state.recording.take().unwrap();
            drop(recording.file);
            outbox::discard(&queue(&app), &recording.id);
            if keep {
                return Err("This recording is empty. Try again.".into());
            }
        }
    }
    drop(state);
    hide(&app, RECORDER);
    Ok(())
}

fn screenshot(app: &AppHandle) -> Result<(), String> {
    let (_, target) = desktop_api::target(app)?;
    let _taking = ScreenshotGuard::start(app, true)?;
    let monitor = dock::current_monitor(app).ok_or("Move your pointer onto a screen.")?;
    let screen = dock::bounds(&monitor);
    let previous = platform::foreground_bounds()
        .and_then(|rect| rect.intersection(platform::desktop_bounds()));
    hide(app, dock::DOCK);
    hide(app, CLIP);
    thread::sleep(Duration::from_millis(90));
    let image = platform::capture(screen).map_err(|_| "Could not take a screenshot. Try again.")?;
    app.state::<Mutex<Desktop>>().lock().unwrap().screenshot = Some(Screenshot {
        image,
        window: previous,
        target,
    });
    let existing = app.get_webview_window(SCREENSHOT).is_some();
    let window = match overlay(app, SCREENSHOT, true) {
        Ok(window) => window,
        Err(error) => {
            app.state::<Mutex<Desktop>>().lock().unwrap().screenshot = None;
            return Err(format!("Could not open the screenshot window. {error}"));
        }
    };
    let _ = window.set_position(PhysicalPosition::new(screen.x, screen.y));
    let _ = window.set_size(PhysicalSize::new(screen.width as u32, screen.height as u32));
    if existing {
        let _ = window.eval("window.dispatchEvent(new Event('thirdeye-screenshot'))");
    }
    let _ = window.show();
    let _ = window.set_focus();
    Ok(())
}

struct ScreenshotGuard<'a>(&'a AppHandle);

impl<'a> ScreenshotGuard<'a> {
    fn start(app: &'a AppHandle, fresh: bool) -> Result<Self, String> {
        let desktop = app.state::<Mutex<Desktop>>();
        let mut state = desktop.lock().unwrap();
        if state.screenshot_busy || fresh && state.screenshot.is_some() {
            return Err("Finish the current screenshot first.".into());
        }
        state.screenshot_busy = true;
        Ok(Self(app))
    }
}

impl Drop for ScreenshotGuard<'_> {
    fn drop(&mut self) {
        self.0
            .state::<Mutex<Desktop>>()
            .lock()
            .unwrap()
            .screenshot_busy = false;
    }
}

#[tauri::command]
pub async fn screenshot_preview(app: AppHandle) -> Result<Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let desktop = app.state::<Mutex<Desktop>>();
        let state = desktop.lock().unwrap();
        let image = &state
            .screenshot
            .as_ref()
            .ok_or("Take a screenshot first.")?
            .image;
        image
            .png(image.bounds)
            .map(Response::new)
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

fn persist_screenshot(
    app: &AppHandle,
    target: String,
    image: &Image,
    bounds: Bounds,
    text: String,
) -> Result<(), String> {
    let png = image.png(bounds).map_err(|error| error.to_string())?;
    outbox::stage(
        &queue(app),
        png.as_slice(),
        Pending {
            target,
            text,
            destination: Destination::Capture,
            from: "screenshot",
            name: "Screenshot.png".into(),
            mime: "image/png".into(),
        },
    )
}

#[tauri::command]
pub async fn screenshot_finish(
    app: AppHandle,
    mode: String,
    region: Option<[f64; 4]>,
    text: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _taking = ScreenshotGuard::start(&app, false)?;
        let desktop = app.state::<Mutex<Desktop>>();
        let screenshot = desktop
            .lock()
            .unwrap()
            .screenshot
            .take()
            .ok_or("Take a screenshot first.")?;
        if mode == "cancel" {
            hide(&app, SCREENSHOT);
            return Ok(());
        }
        let text: String = text.trim().chars().take(2000).collect();
        let result = (|| {
            let image = &screenshot.image;
            match mode.as_str() {
                "region" => {
                    let [left, top, right, bottom] = region
                        .filter(|region| region.iter().all(|value| (0.0..=1.0).contains(value)))
                        .ok_or("Select part of the screen first.")?;
                    let rect = image.bounds;
                    let crop = Bounds {
                        x: rect.x + (left * f64::from(rect.width)).round() as i32,
                        y: rect.y + (top * f64::from(rect.height)).round() as i32,
                        width: ((right - left) * f64::from(rect.width)).round() as i32,
                        height: ((bottom - top) * f64::from(rect.height)).round() as i32,
                    };
                    persist_screenshot(&app, screenshot.target.clone(), image, crop, text)
                }
                "window" | "full" => {
                    let bounds = if mode == "full" {
                        platform::desktop_bounds()
                    } else {
                        screenshot
                            .window
                            .ok_or("Open the window you want to capture first.")?
                    };
                    hide(&app, SCREENSHOT);
                    thread::sleep(Duration::from_millis(100));
                    let bitmap = platform::capture(bounds)
                        .map_err(|_| "Could not take a screenshot. Try again.")?;
                    persist_screenshot(&app, screenshot.target.clone(), &bitmap, bounds, text)
                }
                _ => Err("Choose what to capture.".into()),
            }
        })();
        if result.is_ok() {
            hide(&app, SCREENSHOT);
        } else {
            desktop.lock().unwrap().screenshot = Some(screenshot);
            if let Some(window) = app.get_webview_window(SCREENSHOT) {
                let _ = window.show();
            }
        }
        result
    })
    .await
    .map_err(|error| error.to_string())?
}

pub fn clipboard_chip(app: &AppHandle, sequence: u32, monitor: &tauri::Monitor) {
    let expires = Instant::now() + Duration::from_secs(6);
    let Ok(window) = overlay(app, CLIP, false) else {
        return;
    };
    app.state::<Mutex<Desktop>>().lock().unwrap().clipboard = Some(Clipboard { sequence, expires });
    dock::overlay_position(&window, monitor, 256.0, 68.0);
    let _ = window.show();
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(6));
        let desktop = app.state::<Mutex<Desktop>>();
        if desktop
            .lock()
            .unwrap()
            .clipboard
            .as_ref()
            .is_some_and(|clip| clip.sequence == sequence)
        {
            dismiss_clip(&app);
        }
    });
}

#[tauri::command]
pub async fn clipboard_send(app: AppHandle, send: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let desktop = app.state::<Mutex<Desktop>>();
        let clip = desktop.lock().unwrap().clipboard.take();
        hide(&app, CLIP);
        if !send {
            return Ok(());
        }
        let result = (|| {
            let clip = clip
                .filter(|clip| Instant::now() < clip.expires)
                .ok_or("Take another screenshot to send it.")?;
            let (_, target) = desktop_api::target(&app)?;
            let image =
                platform::clipboard_image(clip.sequence).map_err(|error| error.to_string())?;
            persist_screenshot(&app, target, &image, image.bounds, String::new())
        })();
        if let Err(error) = &result {
            crate::desktop_services::alert(&app, "Screenshot could not be sent", error, None);
        }
        result
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn desktop_capture(app: AppHandle, text: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let text = text.trim();
        if text.is_empty() {
            return Err("Write something to capture.");
        }
        let client = connection::client().map_err(|_| "Could not connect.")?;
        let api = Api::current(&app).map_err(|_| "Open 3rdEye to sign in first.")?;
        let _: Value = api
            .json(
                &client,
                Method::POST,
                "captures",
                &json!({ "content": text, "from": "dock" }),
            )
            .map_err(|_| "Could not save. Check your connection and try again.")?;
        hide(&app, QUICK);
        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(str::to_owned)
}

#[tauri::command]
pub fn dismiss_quick(app: AppHandle) {
    hide(&app, QUICK);
}

pub fn share_files(app: &AppHandle, args: &[String]) -> bool {
    let Some(start) = args.iter().position(|arg| arg == "--send-to") else {
        return false;
    };
    let files = args[start + 1..]
        .iter()
        .take(30)
        .map(PathBuf::from)
        .filter(|path| path.is_absolute() && path.is_file());
    app.state::<Mutex<Desktop>>()
        .lock()
        .unwrap()
        .inbox
        .extend(files);
    if desktop_api::target(app).is_err() {
        crate::show(app);
    }
    true
}

pub fn stage_shared_files(app: &AppHandle, target: &str) {
    let desktop = app.state::<Mutex<Desktop>>();
    let files = std::mem::take(&mut desktop.lock().unwrap().inbox);
    for path in files {
        let name = path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        let result = File::open(&path)
            .map_err(|_| "Could not read the file.".into())
            .and_then(|file| {
                outbox::stage(
                    &queue(app),
                    file,
                    Pending {
                        target: target.into(),
                        destination: Destination::Capture,
                        from: "share",
                        name: name.clone(),
                        mime: "application/octet-stream".into(),
                        text: String::new(),
                    },
                )
            });
        if let Err(error) = result {
            crate::desktop_services::alert(app, &name, &error, None);
        }
    }
}

pub fn outbox(app: &AppHandle) -> PathBuf {
    queue(app)
}

pub fn save_preference(app: &AppHandle, key: &str, value: Value) -> Result<(), String> {
    let client = connection::client()?;
    let api = Api::current(app)?;
    let settings: Value = api.json(&client, Method::PUT, "settings", &json!({ (key): value }))?;
    app.state::<Mutex<Desktop>>()
        .lock()
        .unwrap()
        .active_settings = settings;
    Ok(())
}

#[tauri::command]
pub async fn recorder_default(app: AppHandle, destination: Destination) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        save_preference(&app, "desktop.mic_destination", json!(destination))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn recorder_error(app: AppHandle, message: String) {
    crate::desktop_services::alert(&app, "3rdEye microphone", &message, None);
}

pub fn cleanup(app: &AppHandle) {
    if let Some(recording) = app
        .state::<Mutex<Desktop>>()
        .lock()
        .unwrap()
        .recording
        .take()
    {
        drop(recording.file);
        if recording.size == 0 {
            outbox::discard(&queue(app), &recording.id);
        } else {
            let _ = outbox::commit(
                &queue(app),
                &recording.id,
                Pending {
                    target: recording.target,
                    destination: Destination::Capture,
                    from: "dock",
                    text: String::new(),
                    name: "Voice recording.webm".into(),
                    mime: "audio/webm".into(),
                },
            );
        }
    }
    let _ = fs::create_dir_all(queue(app));
}
