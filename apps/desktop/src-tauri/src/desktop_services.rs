use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    io::{BufRead, BufReader},
    sync::{atomic::Ordering, Mutex},
    thread,
    time::{Duration, Instant},
};

use reqwest::{blocking::Client, Method};
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

use crate::{
    connection,
    desktop::{self, Desktop},
    desktop_api::{self, Api},
    outbox, platform, Paths, State, MAIN,
};

const SHORTCUTS: [(&str, &str, &str); 5] = [
    ("open", "Open 3rdEye", "Ctrl+Alt+E"),
    ("quick-capture", "Quick capture", "Ctrl+Alt+C"),
    ("mic", "Record a voice note", "Ctrl+Alt+M"),
    ("screenshot", "Take a screenshot", "Ctrl+Alt+S"),
    ("dock", "Show the dock", "Ctrl+Alt+D"),
];

pub fn alert(app: &AppHandle, title: &str, body: &str, href: Option<&str>) {
    let activate = href.map(|href| {
        let app = app.clone();
        let href = href.to_owned();
        let destination = desktop_api::target(&app)
            .ok()
            .map(|(_, destination)| destination);
        move || {
            let app = app.clone();
            let href = href.clone();
            let destination = destination.clone();
            thread::spawn(move || {
                if desktop_api::target(&app)
                    .ok()
                    .map(|(_, destination)| destination)
                    == destination
                {
                    let _ = desktop::navigate(&app, &href);
                }
            });
        }
    });
    platform::notification(
        &app.config().identifier,
        app.state::<Paths>().isolated,
        title,
        body,
        activate,
    );
}

fn shortcuts(app: &AppHandle, choices: &Value) {
    let shortcuts = app.global_shortcut();
    let _ = shortcuts.unregister_all();
    let mut messages = Vec::new();
    for (id, label, default) in SHORTCUTS {
        let keys = choices.get(id).and_then(Value::as_str).unwrap_or(default);
        if keys.is_empty() {
            continue;
        }
        if shortcuts
            .on_shortcut(keys, move |app, _, event| {
                if event.state == ShortcutState::Pressed {
                    desktop::run_action(app, id);
                }
            })
            .is_err()
        {
            messages.push(format!(
                "{label}: {keys} is unavailable. Choose another shortcut."
            ));
        }
    }
    let desktop = app.state::<Mutex<Desktop>>();
    let mut state = desktop.lock().unwrap();
    for message in &messages {
        if !state.shortcut_errors.contains(message) {
            alert(app, "3rdEye shortcut", message, Some("/settings"));
        }
    }
    state.shortcut_errors = messages;
}

fn settings(app: &AppHandle, settings: Value, previous: &mut Value) {
    let inputs = settings
        .get("shortcuts")
        .cloned()
        .unwrap_or_else(|| json!({}));
    if *previous != inputs {
        shortcuts(app, &inputs);
        *previous = inputs;
    }
    let preferences = settings
        .get("dock")
        .cloned()
        .and_then(|value| serde_json::from_value(value).ok())
        .unwrap_or_default();
    let desktop = app.state::<Mutex<Desktop>>();
    let mut state = desktop.lock().unwrap();
    state.preferences = preferences;
    state.active_settings = settings;
}

fn quitting(app: &AppHandle) -> bool {
    app.state::<State>().quitting.load(Ordering::Acquire)
}

#[derive(Deserialize)]
struct Notice {
    id: String,
    title: String,
    body: String,
    href: String,
}

#[derive(Default)]
struct NoticeStream {
    cursors: Mutex<BTreeMap<String, String>>,
    seen: Mutex<HashSet<String>>,
}

fn notify(app: &AppHandle, destination: &str, notice: Notice) {
    if !desktop_api::target(app).is_ok_and(|(_, active)| active == destination) {
        return;
    }
    let stream = app.state::<NoticeStream>();
    let key = format!("{destination}/{}", notice.id);
    let mut seen = stream.seen.lock().unwrap();
    if seen.len() > 8192 {
        seen.clear();
    }
    if !seen.insert(key) {
        return;
    }
    drop(seen);
    alert(app, &notice.title, &notice.body, Some(&notice.href));
}

fn catch_up(app: &AppHandle, api: &Api, client: &Client) {
    let stream = app.state::<NoticeStream>();
    let cursor = stream
        .cursors
        .lock()
        .unwrap()
        .get(&api.destination)
        .cloned();
    let path = match cursor {
        Some(id) => format!("notices?after={id}"),
        None => "notices".into(),
    };
    if let Ok(notices) = api.get::<Vec<Notice>>(client, &path) {
        let mut newest = None;
        for notice in notices {
            if notice.id.len() == 26 && notice.id.bytes().all(|byte| byte.is_ascii_alphanumeric()) {
                if newest.as_ref().is_none_or(|id| &notice.id > id) {
                    newest = Some(notice.id.clone());
                }
                notify(app, &api.destination, notice);
            }
        }
        if let Some(newest) = newest {
            let mut cursors = stream.cursors.lock().unwrap();
            if cursors.len() > 50 {
                cursors.clear();
            }
            cursors.insert(api.destination.clone(), newest);
            let file = app.state::<Paths>().data.join("notice-cursors.json");
            if let Some(directory) = file.parent() {
                let _ = fs::create_dir_all(directory);
            }
            let temporary = file.with_extension("tmp");
            if let Ok(bytes) = serde_json::to_vec(&*cursors) {
                if fs::write(&temporary, bytes).is_ok() {
                    let _ = fs::rename(temporary, file);
                }
            }
        }
    }
}

fn listen(app: AppHandle) {
    let Ok(client) = Client::builder()
        .connect_timeout(Duration::from_secs(3))
        .timeout(Duration::from_secs(45))
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .build()
    else {
        return;
    };
    while !quitting(&app) {
        if let Ok(api) = Api::current(&app) {
            let request = api
                .request(client.get(api.endpoint("events")))
                .header("accept", "text/event-stream");
            if let Ok(response) = request.send() {
                if response.status().is_success() {
                    for line in BufReader::new(response).lines().map_while(Result::ok) {
                        if quitting(&app)
                            || desktop_api::target(&app).ok().map(|(url, _)| url)
                                != Some(api.url.clone())
                        {
                            break;
                        }
                        let Some(event) = line
                            .strip_prefix("data:")
                            .and_then(|line| serde_json::from_str::<Value>(line.trim()).ok())
                        else {
                            continue;
                        };
                        if event.get("type").and_then(Value::as_str) == Some("notice")
                            && event.pointer("/places/desktop").and_then(Value::as_bool)
                                == Some(true)
                        {
                            if let Some(notice) = event
                                .get("notice")
                                .cloned()
                                .and_then(|value| serde_json::from_value(value).ok())
                            {
                                notify(&app, &api.destination, notice);
                            }
                        }
                    }
                }
            }
        }
        thread::sleep(Duration::from_secs(2));
    }
}

fn status(app: AppHandle) {
    let Ok(client) = connection::client() else {
        return;
    };
    let mut previous = Value::Null;
    let mut presence = None;
    settings(&app, json!({}), &mut previous);
    while !quitting(&app) {
        let mut dock_ready = false;
        if let Ok(api) = Api::current(&app) {
            if let Ok(value) = api.get(&client, "settings") {
                settings(&app, value, &mut previous);
                dock_ready = desktop_api::target(&app).is_ok_and(|(url, _)| url == api.url);
            }
            let open = app
                .get_webview_window(MAIN)
                .is_some_and(|window| window.is_focused().unwrap_or(false));
            let should_report = presence.as_ref().is_none_or(
                |(url, reported, when): &(url::Url, bool, Instant)| {
                    *url != api.url || *reported != open || when.elapsed() > Duration::from_secs(30)
                },
            );
            if should_report {
                let result = api.json::<Value>(
                    &client,
                    Method::POST,
                    "presence",
                    &json!({ "open": open, "client": "desktop" }),
                );
                if result.is_ok() {
                    presence = Some((api.url.clone(), open, Instant::now()));
                }
            }
            catch_up(&app, &api, &client);
        }
        app.state::<Mutex<Desktop>>().lock().unwrap().dock_ready = dock_ready;
        thread::sleep(Duration::from_secs(3));
    }
}

fn upload(app: AppHandle) {
    let Ok(client) = connection::client() else {
        return;
    };
    let mut failed = HashMap::new();
    let directory = desktop::outbox(&app);
    while !quitting(&app) {
        if let Ok((_, target)) = desktop_api::target(&app) {
            desktop::stage_shared_files(&app, &target);
        }
        let entries = outbox::entries(&directory);
        if !entries.is_empty() {
            if let Ok(api) = Api::current(&app) {
                for entry in entries {
                    if quitting(&app) {
                        break;
                    }
                    match outbox::deliver(&entry, &api, &client) {
                        Ok(Some(href)) => {
                            failed.remove(&entry);
                            alert(&app, "Saved to 3rdEye", "Open the saved item.", Some(&href));
                            if href.starts_with("/chat?s=") {
                                let _ = desktop::navigate(&app, &href);
                            }
                        }
                        Ok(None) => {}
                        Err(error) => {
                            if failed.get(&entry) != Some(&error) {
                                alert(&app, "Saved on this PC", &error, None);
                                failed.insert(entry, error);
                            }
                        }
                    }
                }
            }
        }
        thread::sleep(Duration::from_secs(5));
    }
}

pub fn start(app: &AppHandle) {
    let file = app.state::<Paths>().data.join("notice-cursors.json");
    let cursors = fs::read(file)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    app.manage(NoticeStream {
        cursors: Mutex::new(cursors),
        ..NoticeStream::default()
    });
    for run in [
        status,
        listen,
        upload,
        crate::dock::run,
        crate::desktop_chats::run,
    ] {
        let app = app.clone();
        thread::spawn(move || run(app));
    }
}
