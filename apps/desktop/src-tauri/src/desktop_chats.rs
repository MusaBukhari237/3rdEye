use std::{
    io::Read,
    process::{Command, Stdio},
    sync::atomic::Ordering,
    thread,
    time::{Duration, Instant},
};

use reqwest::Method;
use serde::Serialize;
use serde_json::{json, Value};
use tauri::{menu::CheckMenuItem, AppHandle, Manager, WebviewWindow};
use uuid::Uuid;

use crate::{config, connection, desktop_api::Api, desktop_services, platform, Paths, State, MAIN};

const MAX_BYTES: u64 = 1024 * 1024;
const REFRESH: Duration = Duration::from_secs(180);

pub struct Tray(pub CheckMenuItem<tauri::Wry>);

#[derive(Serialize)]
pub struct Sharing {
    destination: Option<String>,
    enabled: bool,
}

fn current(app: &AppHandle) -> Sharing {
    let state = app.state::<State>();
    let running = state.running.lock().unwrap();
    let destination = match (&running.config.mode, &running.url) {
        (Some(config::Mode::Remote { url }), Some(active)) if active.origin() == url.origin() => {
            Some(url.origin().ascii_serialization())
        }
        _ => None,
    };
    let enabled = destination
        .as_ref()
        .is_some_and(|address| running.config.chat_sharing.get(address) == Some(&true));
    Sharing {
        destination,
        enabled,
    }
}

pub fn refresh_tray(app: &AppHandle) {
    let Some(tray) = app.try_state::<Tray>() else {
        return;
    };
    let state = current(app);
    let title = match state.destination.as_deref() {
        Some(address) => format!("Send my AI chats to 3rdEye at {address}"),
        None => "Send my AI chats to a 3rdEye server".into(),
    };
    let _ = tray.0.set_text(title);
    let _ = tray.0.set_enabled(state.destination.is_some());
    let _ = tray.0.set_checked(state.enabled);
}

pub fn toggle_from_tray(app: &AppHandle) {
    let result = (|| {
        let current = current(app);
        let address = current
            .destination
            .ok_or("Connect to your server before sharing AI chats.")?;
        let next = !current.enabled;
        let state = app.state::<State>();
        let mut running = state.running.lock().unwrap();
        if state.switching.load(Ordering::Acquire)
            || running
                .url
                .as_ref()
                .map(|url| url.origin().ascii_serialization())
                != Some(address.clone())
        {
            return Err("Wait for 3rdEye to finish connecting, then try again.");
        }
        let mut config = running.config.clone();
        if next && config.chat_source.is_none() {
            config.chat_source = Some(Uuid::new_v4());
        }
        config.chat_sharing.insert(address, next);
        config::save(&app.state::<Paths>().config, &config)
            .map_err(|_| "Could not save your sharing choice. Try again.")?;
        running.config = config;
        Ok::<_, &str>(())
    })();
    refresh_tray(app);
    if let Err(error) = result {
        desktop_services::alert(app, "3rdEye", error, None);
    }
}

#[tauri::command]
pub async fn desktop_chat_sharing(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<Sharing, String> {
    let state = app.state::<State>();
    let origin = state
        .running
        .lock()
        .unwrap()
        .url
        .as_ref()
        .map(url::Url::origin);
    if window.label() != MAIN || !window.url().is_ok_and(|url| Some(url.origin()) == origin) {
        return Err("Open the 3rdEye window first.".into());
    }
    Ok(current(&app))
}

fn snapshot(paths: &Paths) -> Result<Value, String> {
    let bundle = platform::plain_path(&paths.bundle);
    let executable = bundle.join("node.exe");
    let script = bundle.join("read-ai-chats.mjs");
    if !executable.is_file() || !script.is_file() {
        return Err("The AI chat reader is missing from this copy of 3rdEye.".into());
    }
    let mut command = Command::new(executable);
    platform::child_environment(&mut command, &bundle)
        .map_err(|_| "Could not open the AI chat reader.")?;
    command
        .arg(script)
        .current_dir(&bundle)
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    if paths.isolated {
        let fixture = paths.data.join("chat-fixture");
        command.args([
            fixture.join("home"),
            fixture.join("appdata"),
            fixture.join("local"),
        ]);
    }
    let mut child = command
        .spawn()
        .map_err(|_| "Could not open the AI chat reader.")?;
    let group = platform::ChildGroup::attach(&child);
    if group.is_err() {
        let _ = child.kill();
        let _ = child.wait();
        return Err("Could not open the AI chat reader.".into());
    }
    let result = child.stdout.take().expect("piped stdout");
    let mut bytes = Vec::new();
    let read = result.take(MAX_BYTES + 1).read_to_end(&mut bytes);
    if read.is_err() || bytes.len() as u64 > MAX_BYTES {
        let _ = child.kill();
        let _ = child.wait();
        return Err("Could not read the AI chats on this computer.".into());
    }
    if !child.wait().is_ok_and(|status| status.success()) {
        return Err("Could not read the AI chats on this computer.".into());
    }
    serde_json::from_slice(&bytes)
        .map_err(|_| "Could not read the AI chats on this computer.".into())
}

fn consent(app: &AppHandle, api: &Api) -> Option<(Uuid, bool)> {
    if api.destination == "pc" {
        return None;
    }
    let state = app.state::<State>();
    if state.switching.load(Ordering::Acquire) {
        return None;
    }
    let running = state.running.lock().unwrap();
    if running.url.as_ref() != Some(&api.url) {
        return None;
    }
    Some((
        running.config.chat_source?,
        *running.config.chat_sharing.get(&api.destination)?,
    ))
}

fn forget_removal(app: &AppHandle, address: &str) {
    let state = app.state::<State>();
    let mut running = state.running.lock().unwrap();
    if running.config.chat_sharing.get(address) != Some(&false) {
        return;
    }
    let mut config = running.config.clone();
    config.chat_sharing.remove(address);
    if config::save(&app.state::<Paths>().config, &config).is_ok() {
        running.config = config;
    }
}

pub fn run(app: AppHandle) {
    let Ok(client) = connection::client() else {
        return;
    };
    let mut last_sent: Option<(String, Instant)> = None;
    let mut last_problem = None;
    loop {
        thread::sleep(Duration::from_secs(3));
        if app.state::<State>().quitting.load(Ordering::Acquire) {
            return;
        }
        let Ok(api) = Api::current(&app) else {
            continue;
        };
        let Some((id, enabled)) = consent(&app, &api) else {
            last_sent = None;
            continue;
        };
        let path = format!("desktop/ai-chats/{id}");
        if !enabled {
            last_sent = None;
            if api
                .json::<Value>(&client, Method::DELETE, &path, &json!(null))
                .is_ok()
            {
                forget_removal(&app, &api.destination);
            }
            continue;
        }
        if last_sent
            .as_ref()
            .is_some_and(|(address, when)| address == &api.destination && when.elapsed() < REFRESH)
        {
            continue;
        }
        last_sent = Some((api.destination.clone(), Instant::now()));
        let result = snapshot(&app.state::<Paths>()).and_then(|body| {
            if consent(&app, &api) != Some((id, true)) {
                return Ok(());
            }
            api.json::<Value>(&client, Method::PUT, &path, &body)
                .map(|_| ())
        });
        if let Err(error) = result {
            if last_problem.as_ref() != Some(&error) {
                desktop_services::alert(&app, "AI chats could not be sent", &error, None);
                last_problem = Some(error);
            }
        } else {
            last_problem = None;
        }
    }
}
