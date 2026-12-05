use std::{
    fs::{self, File, OpenOptions},
    io::{self, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

use reqwest::{blocking::Client, Method};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::desktop_api::Api;

pub const MAX_BYTES: u64 = 200 * 1024 * 1024;

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Destination {
    Capture,
    Chat,
}

#[derive(Deserialize, Serialize)]
pub struct Pending {
    pub target: String,
    pub destination: Destination,
    pub from: &'static str,
    pub text: String,
    pub name: String,
    pub mime: String,
}

#[derive(Deserialize, Serialize)]
struct Entry {
    target: String,
    destination: Destination,
    from: String,
    text: String,
    name: String,
    mime: String,
    file_id: Option<String>,
    chat_id: Option<String>,
}

static NEXT: AtomicU64 = AtomicU64::new(0);

fn io_error(error: io::Error) -> String {
    format!("Could not save on this PC. {error}")
}

pub fn reserve(directory: &Path) -> Result<(String, File), String> {
    fs::create_dir_all(directory).map_err(io_error)?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_micros();
    let sequence = NEXT.fetch_add(1, Ordering::Relaxed);
    let id = format!("{now}-{}-{sequence}", std::process::id());
    let file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(directory.join(format!("{id}.data")))
        .map_err(io_error)?;
    Ok((id, file))
}

fn store(path: &Path, entry: &Entry) -> Result<(), String> {
    let temporary = path.with_extension("tmp");
    fs::write(
        &temporary,
        serde_json::to_vec(entry).map_err(|error| error.to_string())?,
    )
    .map_err(io_error)?;
    fs::rename(temporary, path).map_err(io_error)
}

pub fn commit(directory: &Path, id: &str, pending: Pending) -> Result<(), String> {
    store(
        &directory.join(format!("{id}.json")),
        &Entry {
            target: pending.target,
            destination: pending.destination,
            from: pending.from.into(),
            text: pending.text,
            name: pending.name,
            mime: pending.mime,
            file_id: None,
            chat_id: None,
        },
    )
}

pub fn discard(directory: &Path, id: &str) {
    let _ = fs::remove_file(directory.join(format!("{id}.data")));
}

pub fn stage(directory: &Path, reader: impl io::Read, pending: Pending) -> Result<(), String> {
    let (id, mut file) = reserve(directory)?;
    let result = (|| {
        let copied = io::copy(&mut reader.take(MAX_BYTES + 1), &mut file).map_err(io_error)?;
        if copied == 0 || copied > MAX_BYTES {
            return Err("Choose a file between 1 byte and 200 MB.".into());
        }
        file.flush().map_err(io_error)?;
        drop(file);
        commit(directory, &id, pending)
    })();
    if result.is_err() {
        discard(directory, &id);
    }
    result
}

pub fn entries(directory: &Path) -> Vec<PathBuf> {
    let Ok(files) = fs::read_dir(directory) else {
        return Vec::new();
    };
    let mut files: Vec<_> = files
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            path.extension()
                .is_some_and(|extension| extension == "json")
        })
        .collect();
    files.sort();
    files
}

fn response_id(value: &Value) -> Result<String, String> {
    value
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| {
            id.len() <= 80
                && !id.is_empty()
                && id
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
        })
        .map(str::to_owned)
        .ok_or_else(|| "3rdEye did not return a saved item.".into())
}

pub fn deliver(path: &Path, api: &Api, client: &Client) -> Result<Option<String>, String> {
    let mut entry: Entry = serde_json::from_slice(&fs::read(path).map_err(io_error)?)
        .map_err(|_| "Could not read the saved upload.".to_owned())?;
    if entry.target != api.destination {
        return Ok(None);
    }
    let file = path.with_extension("data");
    if entry.file_id.is_none() {
        entry.file_id = Some(response_id(&api.upload(
            client,
            &file,
            &entry.name,
            &entry.mime,
        )?)?);
        store(path, &entry)?;
    }
    let href = match entry.destination {
        Destination::Capture => {
            let result: Value = api.json(
                client,
                Method::POST,
                "captures",
                &json!({
                    "content": entry.text, "files": [entry.file_id], "from": entry.from,
                }),
            )?;
            format!("/capture?id={}", response_id(&result)?)
        }
        Destination::Chat => {
            if entry.chat_id.is_none() {
                let result: Value = api.json(
                    client,
                    Method::POST,
                    "chat/sessions",
                    &json!({ "origin": "dock" }),
                )?;
                entry.chat_id = Some(response_id(&result)?);
                store(path, &entry)?;
            }
            let id = entry.chat_id.as_deref().unwrap();
            let _: Value = api.json(client, Method::POST, &format!("chat/sessions/{id}/messages"), &json!({
                "text": "Listen to this recording and help with what I ask.", "files": [entry.file_id],
            }))?;
            format!("/chat?s={id}")
        }
    };
    fs::remove_file(path).map_err(io_error)?;
    let _ = fs::remove_file(file);
    Ok(Some(href))
}
