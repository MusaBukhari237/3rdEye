use std::{
    fs::File,
    io::{Cursor, Read},
    path::Path,
    time::Duration,
};

use reqwest::blocking::{Body, Client, RequestBuilder};
use serde::de::DeserializeOwned;
use serde_json::Value;
use tauri::{AppHandle, Manager};
use url::Url;

use crate::{State, MAIN, SESSION_COOKIE};

pub struct Api {
    pub url: Url,
    pub destination: String,
    cookie: String,
}

impl Api {
    pub fn current(app: &AppHandle) -> Result<Self, String> {
        let (url, destination) = target(app)?;
        let window = app
            .get_webview_window(MAIN)
            .ok_or("Open 3rdEye to connect.")?;
        let cookies = window
            .cookies_for_url(url.clone())
            .map_err(|_| "Open 3rdEye to sign in.")?;
        let cookie = cookies
            .iter()
            .find(|cookie| cookie.name() == SESSION_COOKIE)
            .ok_or("Open 3rdEye to sign in.")?;
        Ok(Self {
            url,
            destination,
            cookie: format!("{SESSION_COOKIE}={}", cookie.value()),
        })
    }

    pub fn request(&self, builder: RequestBuilder) -> RequestBuilder {
        builder
            .header("cookie", &self.cookie)
            .header("origin", self.url.origin().ascii_serialization())
    }

    pub fn endpoint(&self, path: &str) -> Url {
        self.url
            .join(&format!("/api/proxy/{path}"))
            .expect("internal API path")
    }

    pub fn get<T: DeserializeOwned>(&self, client: &Client, path: &str) -> Result<T, String> {
        read(self.request(client.get(self.endpoint(path))))
    }

    pub fn json<T: DeserializeOwned>(
        &self,
        client: &Client,
        method: reqwest::Method,
        path: &str,
        value: &Value,
    ) -> Result<T, String> {
        read(
            self.request(client.request(method, self.endpoint(path)))
                .json(value),
        )
    }

    pub fn upload(
        &self,
        client: &Client,
        path: &Path,
        name: &str,
        mime: &str,
    ) -> Result<Value, String> {
        let file = File::open(path).map_err(|_| "The saved file could not be opened.")?;
        let bytes = file
            .metadata()
            .map_err(|_| "The saved file could not be opened.")?
            .len();
        let boundary = format!(
            "3rdEye-{}-{:x}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        );
        let name = name.replace(['"', '\\', '\r', '\n'], "_");
        let prefix = format!("--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\nContent-Type: {mime}\r\n\r\n");
        let suffix = format!("\r\n--{boundary}--\r\n");
        let size = bytes + prefix.len() as u64 + suffix.len() as u64;
        let body = Cursor::new(prefix).chain(file).chain(Cursor::new(suffix));
        read(
            self.request(client.post(self.endpoint("files")))
                .timeout(Duration::from_secs(300))
                .header(
                    "content-type",
                    format!("multipart/form-data; boundary={boundary}"),
                )
                .body(Body::sized(body, size)),
        )
    }
}

pub fn target(app: &AppHandle) -> Result<(Url, String), String> {
    let state = app.state::<State>();
    let running = state.running.lock().unwrap();
    let url = running
        .url
        .clone()
        .ok_or("Open 3rdEye to choose where to save.")?;
    let destination = if running.local.is_some() {
        "pc".into()
    } else {
        url.origin().ascii_serialization()
    };
    Ok((url, destination))
}

fn read<T: DeserializeOwned>(request: RequestBuilder) -> Result<T, String> {
    let response = request
        .send()
        .map_err(|_| "Could not reach 3rdEye. We'll try again.")?;
    let status = response.status();
    if !status.is_success() {
        return Err(if status.as_u16() == 401 {
            "Open 3rdEye to sign in.".into()
        } else {
            response
                .json::<Value>()
                .ok()
                .and_then(|body| body.get("error")?.as_str().map(str::to_owned))
                .unwrap_or_else(|| format!("3rdEye could not save this ({status})."))
        });
    }
    response
        .json()
        .map_err(|_| "3rdEye returned an unexpected reply.".into())
}
