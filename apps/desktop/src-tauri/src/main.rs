#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod chats;
mod config;
mod connection;
mod desktop;
mod desktop_api;
mod desktop_chats;
mod desktop_services;
mod dock;
mod links;
mod local;
mod outbox;
mod platform;
mod screen;

use desktop::{
    clipboard_send, desktop_capture, dismiss_quick, dock_action, overlay_state, recorder_default,
    recorder_error, recording_chunk, recording_finish, recording_start, screenshot_finish,
    screenshot_preview,
};
use desktop_chats::desktop_chat_sharing;

use std::{
    env, fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    thread,
    time::Duration,
};

use auto_launch::{AutoLaunch, AutoLaunchBuilder, WindowsEnableMode};
use serde::Serialize;
use tauri::{
    ipc::CapabilityBuilder,
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    webview::{Cookie, NewWindowResponse, PermissionKind, PermissionResponse},
    AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_window_state::{AppHandleExt, StateFlags};
use url::Url;

use config::{Config, Mode};
use local::LocalServer;

const APP_NAME: &str = "3rdEye";
const MAIN: &str = "main";
const SETUP: &str = "setup";
const SESSION_COOKIE: &str = "thirdeye_session";
const HIDDEN_ARG: &str = "--hidden";
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,IntensiveWakeUpThrottling \
    --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows";

struct Paths {
    config: PathBuf,
    profile: PathBuf,
    local_profile: PathBuf,
    setup_profile: PathBuf,
    bundle: PathBuf,
    data: PathBuf,
    vault: PathBuf,
    isolated: bool,
}

struct Running {
    config: Config,
    url: Option<Url>,
    local: Option<LocalServer>,
    status: Option<String>,
}

struct State {
    running: Mutex<Running>,
    switching: AtomicBool,
    quitting: AtomicBool,
}

struct Transition<'a>(&'a AtomicBool);

impl Drop for Transition<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

fn transition(state: &State) -> Result<Transition<'_>, String> {
    if state.quitting.load(Ordering::Acquire)
        || state
            .switching
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
    {
        return Err("3rdEye is already switching modes. Try again in a moment.".into());
    }
    Ok(Transition(&state.switching))
}

fn window_flags() -> StateFlags {
    StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED
}

fn open_in_browser(url: Url) {
    thread::spawn(move || {
        let _ = tauri_plugin_opener::open_url(url.as_str(), None::<&str>);
    });
}

fn show(app: &AppHandle) {
    if let Some(window) = app
        .get_webview_window(MAIN)
        .or_else(|| app.get_webview_window(SETUP))
    {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    } else {
        let app = app.clone();
        thread::spawn(move || {
            let _ = open_setup(&app);
        });
    }
}

fn open_setup(app: &AppHandle) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window(SETUP) {
        window.show()?;
        return window.set_focus();
    }
    WebviewWindowBuilder::new(app, SETUP, WebviewUrl::App("setup.html".into()))
        .title("Set up 3rdEye")
        .inner_size(1120.0, 740.0)
        .min_inner_size(480.0, 460.0)
        .center()
        .background_color(tauri::webview::Color(7, 10, 22, 255))
        .data_directory(app.state::<Paths>().setup_profile.clone())
        .additional_browser_args(BROWSER_ARGS)
        .build()?;
    Ok(())
}

fn build_main(
    app: &AppHandle,
    url: &Url,
    session: Option<String>,
    visible: bool,
) -> tauri::Result<()> {
    let origin = url.origin().ascii_serialization();
    app.add_capability(
        CapabilityBuilder::new(format!("web-app:{origin}"))
            .local(false)
            .remote(format!("{origin}/*"))
            .window(MAIN)
            .permission("notification:default")
            .permission("allow-desktop-chat-sharing"),
    )?;
    if let Some(window) = app.get_webview_window(MAIN) {
        if !app.state::<Paths>().isolated {
            let _ = app.save_window_state(window_flags());
        }
        window.destroy()?;
    }
    let paths = app.state::<Paths>();
    let navigation = url.clone();
    let popup = url.clone();
    let popup_app = app.clone();
    let initial = if session.is_some() {
        Url::parse("about:blank").unwrap()
    } else {
        url.clone()
    };
    let window = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::External(initial))
        .title(APP_NAME)
        .inner_size(1200.0, 800.0)
        .min_inner_size(480.0, 400.0)
        .center()
        .visible(false)
        .background_color(tauri::webview::Color(7, 10, 22, 255))
        .data_directory(if session.is_some() {
            paths.local_profile.clone()
        } else {
            paths.profile.clone()
        })
        .additional_browser_args(BROWSER_ARGS)
        .disable_drag_drop_handler()
        .on_navigation(move |url| match links::target(&navigation, url) {
            links::Target::App => true,
            links::Target::Browser => {
                open_in_browser(url.clone());
                false
            }
            links::Target::Blocked => false,
        })
        .on_new_window(move |url, _| {
            match links::target(&popup, &url) {
                links::Target::App if matches!(url.scheme(), "http" | "https") => {
                    let app = popup_app.clone();
                    let expected = popup.origin();
                    thread::spawn(move || {
                        if app
                            .state::<State>()
                            .running
                            .lock()
                            .unwrap()
                            .url
                            .as_ref()
                            .map(Url::origin)
                            == Some(expected)
                        {
                            if let Some(window) = app.get_webview_window(MAIN) {
                                let _ = window.navigate(url);
                            }
                        }
                    });
                }
                links::Target::Browser => open_in_browser(url),
                _ => {}
            }
            NewWindowResponse::Deny
        })
        .on_permission_request(|_, kind| match kind {
            PermissionKind::Notifications => PermissionResponse::Allow,
            _ => PermissionResponse::Default,
        })
        .build()?;
    if let Some(session) = session {
        let cookie = Cookie::build((SESSION_COOKIE, session))
            .domain("127.0.0.1")
            .path("/")
            .http_only(true)
            .same_site(cookie::SameSite::Strict)
            .build();
        window.set_cookie(cookie)?;
        window.navigate(url.clone())?;
    }
    if visible {
        window.show()?;
        window.set_focus()?;
    }
    if let Some(setup) = app.get_webview_window(SETUP) {
        let _ = setup.destroy();
    }
    Ok(())
}

fn activate(app: &AppHandle, mode: Mode, persist: bool, visible: bool) -> Result<(), String> {
    let paths = app.state::<Paths>();
    let state = app.state::<State>();
    let (url, new_local, session) = match &mode {
        Mode::Remote { url } => (url.clone(), None, None),
        Mode::Local => {
            let mut running = state.running.lock().unwrap();
            if running.local.as_mut().is_some_and(|local| !local.stopped()) {
                drop(running);
                if let Some(setup) = app.get_webview_window(SETUP) {
                    let _ = setup.destroy();
                }
                if visible {
                    show(app);
                }
                return Ok(());
            }
            running.status = Some("Starting the local server…".into());
            drop(running);
            let (server, ready) =
                LocalServer::start(&paths.bundle, &paths.data, &paths.vault, paths.isolated)?;
            (
                Url::parse(&format!("http://127.0.0.1:{}", ready.port)).unwrap(),
                Some(server),
                Some(ready.session),
            )
        }
    };
    if state.quitting.load(Ordering::Acquire) {
        return Err("3rdEye is closing.".into());
    }

    app.state::<Mutex<desktop::Desktop>>()
        .lock()
        .unwrap()
        .dock_ready = false;
    if persist {
        let mut running = state.running.lock().unwrap();
        let config = Config {
            mode: Some(mode),
            ..running.config.clone()
        };
        config::save(&paths.config, &config)
            .map_err(|error| format!("Could not save the selected mode. {error}"))?;
        running.config = config;
    }

    build_main(app, &url, session, visible)
        .map_err(|error| format!("Could not open the 3rdEye window. {error}"))?;
    let old = {
        let mut running = state.running.lock().unwrap();
        running.url = Some(url);
        running.status = None;
        std::mem::replace(&mut running.local, new_local)
    };
    if let Some(mut old) = old {
        old.stop();
    }
    desktop_chats::refresh_tray(app);
    Ok(())
}

#[derive(Serialize)]
struct Setup {
    address: String,
    status: Option<String>,
    busy: bool,
}

#[tauri::command]
fn get_setup(app: AppHandle) -> Setup {
    let state = app.state::<State>();
    let running = state.running.lock().unwrap();
    Setup {
        address: match &running.config.mode {
            Some(Mode::Remote { url }) => url.as_str().trim_end_matches('/').to_owned(),
            _ => String::new(),
        },
        status: running.status.clone(),
        busy: state.switching.load(Ordering::Acquire),
    }
}

fn select(app: AppHandle, address: Option<String>) -> Result<(), String> {
    let state = app.state::<State>();
    let _transition = transition(&state)?;
    state.running.lock().unwrap().status = Some(if address.is_some() {
        "Checking the server…".into()
    } else {
        "Starting the local server…".into()
    });
    let result = (|| {
        let mode = match address {
            Some(address) => Mode::Remote {
                url: connection::connect(&address)?,
            },
            None => Mode::Local,
        };
        activate(&app, mode, true, true)
    })();
    if let Err(error) = &result {
        state.running.lock().unwrap().status = Some(error.clone());
    }
    result
}

#[tauri::command]
async fn choose_local(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || select(app, None))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn connect_server(app: AppHandle, address: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || select(app, Some(address)))
        .await
        .map_err(|error| error.to_string())?
}

fn restart_local(app: &AppHandle, visible: bool) {
    let state = app.state::<State>();
    let Ok(_transition) = transition(&state) else {
        return;
    };
    state.running.lock().unwrap().status = Some("Starting the local server…".into());
    if visible {
        let _ = open_setup(app);
    }
    if let Err(error) = activate(app, Mode::Local, false, visible) {
        state.running.lock().unwrap().status = Some(error);
        let _ = open_setup(app);
    }
}

fn supervise(app: AppHandle) {
    let mut failures = 0;
    let mut previous = std::time::Instant::now();
    loop {
        thread::sleep(Duration::from_secs(1));
        let state = app.state::<State>();
        if state.quitting.load(Ordering::Acquire) {
            return;
        }
        if state.switching.load(Ordering::Acquire) {
            continue;
        }
        let crashed = {
            let mut running = state.running.lock().unwrap();
            if running.local.as_mut().is_some_and(LocalServer::stopped) {
                running.local = None;
                running.url = None;
                true
            } else {
                false
            }
        };
        if !crashed {
            continue;
        }
        if previous.elapsed() > Duration::from_secs(60) {
            failures = 0;
        }
        previous = std::time::Instant::now();
        failures += 1;
        let visible = app
            .get_webview_window(MAIN)
            .is_some_and(|window| window.is_visible().unwrap_or(false));
        if failures > 3 {
            state.running.lock().unwrap().status = Some("The local server keeps stopping. Check server.log in the data folder, then try again.".into());
            let _ = open_setup(&app);
        } else {
            restart_local(&app, visible);
        }
    }
}

fn autostart() -> Result<AutoLaunch, Box<dyn std::error::Error>> {
    let exe = format!("\"{}\"", env::current_exe()?.display());
    Ok(AutoLaunchBuilder::new()
        .set_app_name(APP_NAME)
        .set_app_path(&exe)
        .set_args(&[HIDDEN_ARG])
        .set_windows_enable_mode(WindowsEnableMode::CurrentUser)
        .build()?)
}

fn open_folder(path: PathBuf) {
    thread::spawn(move || {
        if fs::create_dir_all(&path).is_ok() {
            let _ = tauri_plugin_opener::open_path(path.display().to_string(), None::<&str>);
        }
    });
}

fn quit(app: &AppHandle) {
    let app = app.clone();
    let state = app.state::<State>();
    if state.quitting.swap(true, Ordering::AcqRel) {
        return;
    }
    thread::spawn(move || {
        let state = app.state::<State>();
        desktop::cleanup(&app);
        let server = state.running.lock().unwrap().local.take();
        if let Some(mut local) = server {
            local.stop();
        }
        app.exit(0);
    });
}

fn build_tray(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let launcher = if app.state::<Paths>().isolated {
        None
    } else {
        Some(autostart()?)
    };
    let show_item = MenuItem::with_id(app, "show", "Show 3rdEye", true, None::<&str>)?;
    let change = MenuItem::with_id(
        app,
        "change",
        "Choose where 3rdEye runs",
        true,
        None::<&str>,
    )?;
    let reload = MenuItem::with_id(app, "reload", "Reload", true, None::<&str>)?;
    let dock = MenuItem::with_id(app, "dock", "Turn dock on or off", true, None::<&str>)?;
    let record = MenuItem::with_id(app, "mic", "Record a voice note", true, None::<&str>)?;
    let heartbeat = MenuItem::with_id(app, "heartbeat", "Run heartbeat now", true, None::<&str>)?;
    let chip = CheckMenuItem::with_id(
        app,
        "chip",
        "Offer to send clipboard screenshots",
        true,
        true,
        None::<&str>,
    )?;
    let data = MenuItem::with_id(app, "data", "Open local data folder", true, None::<&str>)?;
    let share = CheckMenuItem::with_id(
        app,
        "ai-chats",
        "Send my AI chats to a 3rdEye server",
        false,
        false,
        None::<&str>,
    )?;
    app.manage(desktop_chats::Tray(share.clone()));
    let vault = MenuItem::with_id(
        app,
        "vault",
        "Open local Obsidian vault folder",
        true,
        None::<&str>,
    )?;
    let start = CheckMenuItem::with_id(
        app,
        "autostart",
        "Start with Windows",
        launcher.is_some(),
        launcher
            .as_ref()
            .is_some_and(|launcher| launcher.is_enabled().unwrap_or(false)),
        None::<&str>,
    )?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &show_item,
            &change,
            &reload,
            &PredefinedMenuItem::separator(app)?,
            &dock,
            &record,
            &heartbeat,
            &chip,
            &share,
            &PredefinedMenuItem::separator(app)?,
            &data,
            &vault,
            &PredefinedMenuItem::separator(app)?,
            &start,
            &PredefinedMenuItem::separator(app)?,
            &quit_item,
        ],
    )?;

    let mut tray = TrayIconBuilder::with_id("tray")
        .tooltip(APP_NAME)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "show" => show(app),
            "change" => {
                let app = app.clone();
                thread::spawn(move || {
                    let _ = open_setup(&app);
                });
            }
            "reload" => {
                if let Some(window) = app.get_webview_window(MAIN) {
                    let _ = window.reload();
                }
                show(app);
            }
            "data" => open_folder(app.state::<Paths>().data.clone()),
            "vault" => open_folder(app.state::<Paths>().vault.clone()),
            "dock" => {
                let app = app.clone();
                thread::spawn(move || {
                    if let Err(error) = desktop::toggle_dock(&app) {
                        desktop_services::alert(&app, APP_NAME, &error, None);
                    }
                });
            }
            "mic" => desktop::run_action(app, "mic"),
            "ai-chats" => {
                let app = app.clone();
                thread::spawn(move || desktop_chats::toggle_from_tray(&app));
            }
            "heartbeat" => desktop::run_action(app, "heartbeat"),
            "chip" => {
                let app = app.clone();
                let enabled = chip.is_checked().unwrap_or(true);
                let chip = chip.clone();
                thread::spawn(move || {
                    if let Err(error) = desktop::save_preference(
                        &app,
                        "desktop.screenshot_chip",
                        serde_json::json!(enabled),
                    ) {
                        let _ = chip.set_checked(!enabled);
                        desktop_services::alert(&app, APP_NAME, &error, None);
                    }
                });
            }
            "autostart" => {
                if let Some(launcher) = &launcher {
                    if launcher.is_enabled().unwrap_or(false) {
                        let _ = launcher.disable();
                    } else {
                        let _ = launcher.enable();
                    }
                    let _ = start.set_checked(launcher.is_enabled().unwrap_or(false));
                }
            }
            "quit" => quit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                show(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

fn main() {
    let arguments: Vec<_> = env::args().collect();
    if arguments
        .get(1)
        .is_some_and(|arg| arg == "--read-unread-chats")
    {
        let mut paths = arguments.iter().skip(2).map(PathBuf::from);
        let fixture = env::var_os("THIRDEYE_DESKTOP_HOME").map(PathBuf::from);
        let home = paths
            .next()
            .or_else(|| fixture.as_ref().map(|path| path.join("chat-fixture/home")))
            .or_else(|| env::var_os("USERPROFILE").map(PathBuf::from));
        let app_data = paths
            .next()
            .or_else(|| {
                fixture
                    .as_ref()
                    .map(|path| path.join("chat-fixture/appdata"))
            })
            .or_else(|| env::var_os("APPDATA").map(PathBuf::from));
        if let (Some(home), Some(app_data)) = (home, app_data) {
            let _ =
                serde_json::to_writer(std::io::stdout().lock(), &chats::collect(&home, &app_data));
        }
        return;
    }
    let builder = tauri::Builder::default();
    let context = tauri::generate_context!();
    // Test instances use separate storage and never interact with an installed instance or autostart.
    let isolated = env::var_os("THIRDEYE_DESKTOP_HOME")
        .map(PathBuf::from)
        .or_else(|| {
            (cfg!(debug_assertions) || context.config().identifier.ends_with(".v3dev"))
                .then(|| env::temp_dir().join("3rdEye-v3-dev"))
        });
    let builder = if isolated.is_none() {
        builder.plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if !desktop::share_files(app, &args) && !args.iter().any(|arg| arg == HIDDEN_ARG) {
                show(app);
            }
        }))
    } else {
        builder
    };
    let builder = if isolated.is_none() {
        builder.plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(window_flags())
                .with_denylist(&[
                    SETUP,
                    dock::DOCK,
                    "recorder",
                    "screenshot",
                    "clipboard",
                    "quick",
                ])
                .build(),
        )
    } else {
        builder
    };
    builder
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            get_setup,
            choose_local,
            connect_server,
            dock_action,
            overlay_state,
            recording_start,
            recording_chunk,
            recording_finish,
            recorder_default,
            recorder_error,
            screenshot_preview,
            screenshot_finish,
            clipboard_send,
            desktop_capture,
            desktop_chat_sharing,
            dismiss_quick
        ])
        .setup(move |app| {
            let app_data = app.path().data_dir()?;
            let local_data = app.path().local_data_dir()?;
            let resource = app.path().resource_dir()?;
            let config_root = isolated.clone().unwrap_or_else(|| app_data.join(APP_NAME));
            let local_root = isolated
                .clone()
                // Not the program folder (%LOCALAPPDATA%\3rdEye), which belongs to the installer.
                .unwrap_or_else(|| local_data.join("3rdEye Data"));
            let data = local_root.join("data");
            let paths = Paths {
                config: config_root.join("config.json"),
                profile: local_root.join("browser"),
                local_profile: local_root.join("local-browser"),
                setup_profile: local_root.join("setup-browser"),
                bundle: env::var_os("THIRDEYE_DESKTOP_BUNDLE")
                    .map(PathBuf::from)
                    .unwrap_or(resource.join("server")),
                vault: data.join("vault"),
                data,
                isolated: isolated.is_some(),
            };
            let legacy = app_data.join("MusaHome/config.json");
            let loaded = config::load(&paths.config, (!paths.isolated).then_some(legacy.as_path()));
            let (config, error) = match loaded {
                Ok(config) => (config, None),
                Err(error) => (Config::default(), Some(error)),
            };
            let mode = config.mode.clone();
            app.manage(paths);
            app.manage(State {
                running: Mutex::new(Running {
                    config,
                    url: None,
                    local: None,
                    status: error,
                }),
                switching: AtomicBool::new(false),
                quitting: AtomicBool::new(false),
            });
            app.manage(Mutex::new(desktop::Desktop::default()));
            let handle = app.handle().clone();
            build_tray(&handle)?;
            let sharing = desktop::share_files(&handle, &arguments);
            let visible = !sharing && !arguments.iter().any(|arg| arg == HIDDEN_ARG);
            desktop_services::start(&handle);
            thread::spawn(move || match mode {
                Some(Mode::Local) => restart_local(&handle, visible),
                Some(mode @ Mode::Remote { .. }) => {
                    let state = handle.state::<State>();
                    if let Ok(_transition) = transition(&state) {
                        if let Err(error) = activate(&handle, mode, false, visible) {
                            state.running.lock().unwrap().status = Some(error);
                            let _ = open_setup(&handle);
                        }
                    };
                }
                None => {
                    let _ = open_setup(&handle);
                }
            });
            let handle = app.handle().clone();
            thread::spawn(move || supervise(handle));
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == MAIN {
                    api.prevent_close();
                    if !window.app_handle().state::<Paths>().isolated {
                        let _ = window.app_handle().save_window_state(window_flags());
                    }
                    let _ = window.hide();
                } else if window.label() == SETUP
                    && window.app_handle().get_webview_window(MAIN).is_none()
                {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .build(context)
        .expect("failed to build 3rdEye")
        .run(|app, event| {
            if let tauri::RunEvent::ExitRequested { api, .. } = event {
                if !app.state::<State>().quitting.load(Ordering::Acquire) {
                    api.prevent_exit();
                }
            }
        });
}
