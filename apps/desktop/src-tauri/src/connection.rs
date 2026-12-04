use std::{io::Read, time::Duration};

use reqwest::{blocking::Client, redirect::Policy, StatusCode};
use url::Url;

use crate::config;

pub fn client() -> Result<Client, String> {
    Client::builder()
        .connect_timeout(Duration::from_secs(3))
        .timeout(Duration::from_secs(6))
        .redirect(Policy::none())
        .no_proxy()
        .build()
        .map_err(|_| "Could not initialize the connection.".into())
}

pub fn connect(address: &str) -> Result<Url, String> {
    let candidates = config::candidates(address)?;
    let client = client()?;
    let mut wrong_app = false;
    let mut use_https = false;
    for url in candidates {
        let mut identity = url.join("/api/proxy/identity").unwrap();
        for _ in 0..2 {
            let Ok(response) = client.get(identity.clone()).send() else {
                break;
            };
            if response.status().is_redirection() {
                let destination = response
                    .headers()
                    .get("location")
                    .and_then(|value| value.to_str().ok())
                    .and_then(|value| identity.join(value).ok());
                if let Some(next) = destination {
                    if identity.scheme() == "http"
                        && next.scheme() == "https"
                        && next.host() == identity.host()
                        && next.path() == identity.path()
                        && next.username().is_empty()
                        && next.password().is_none()
                    {
                        use_https = true;
                        identity = next;
                        continue;
                    }
                }
                wrong_app = true;
                break;
            }
            wrong_app = true;
            if response.status() != StatusCode::OK {
                break;
            }
            let mut body = Vec::new();
            let valid = response.take(1025).read_to_end(&mut body).is_ok()
                && body.len() <= 1024
                && serde_json::from_slice::<serde_json::Value>(&body).is_ok_and(|json| {
                    json.get("app").and_then(|app| app.as_str()) == Some("3rdEye")
                });
            if valid {
                let mut selected = identity;
                selected.set_path(url.path());
                selected.set_query(url.query());
                return Ok(selected);
            }
            break;
        }
    }
    if use_https {
        Err("The server redirected to HTTPS, but its secure address could not be verified. Check the certificate and address.".into())
    } else if wrong_app {
        Err(
            "That address responded, but 3rdEye was not found. Check the server address and port."
                .into(),
        )
    } else {
        Err("Could not reach 3rdEye at that address. Check that the server is running and the address and port are correct.".into())
    }
}
