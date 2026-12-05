use std::{collections::BTreeMap, fs, io, path::Path};

use serde::{Deserialize, Serialize};
use url::{Host, Url};
use uuid::Uuid;

#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "snake_case")]
pub enum Mode {
    Local,
    Remote { url: Url },
}

#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Config {
    #[serde(flatten)]
    pub mode: Option<Mode>,
    #[serde(default)]
    pub chat_sharing: BTreeMap<String, bool>,
    #[serde(default)]
    pub chat_source: Option<Uuid>,
}

#[derive(Deserialize)]
struct Legacy {
    url: String,
}

fn parse_web_url(raw: &str) -> Result<Url, String> {
    let url = Url::parse(raw).map_err(|_| "Enter an IP address, domain, or full server URL.")?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return Err("Use an HTTP or HTTPS server address without a username or password.".into());
    }
    Ok(url)
}

pub fn candidates(raw: &str) -> Result<Vec<Url>, String> {
    let raw = raw.trim();
    if raw.is_empty() || raw.starts_with('/') || raw.chars().any(|c| c.is_whitespace() || c == '\\')
    {
        return Err("Enter an IP address, domain, or full server URL.".into());
    }
    if raw.contains("://") {
        return parse_web_url(raw).map(|url| vec![url]);
    }
    let https = parse_web_url(&format!("https://{raw}"))?;
    let http = parse_web_url(&format!("http://{raw}"))?;
    // LAN addresses are usually plain HTTP. DNS names normally use HTTPS.
    let local_address = !matches!(https.host(), Some(Host::Domain(name)) if name != "localhost");
    Ok(if local_address {
        vec![http, https]
    } else {
        vec![https, http]
    })
}

pub fn save(path: &Path, config: &Config) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let temporary = path.with_extension("json.tmp");
    fs::write(&temporary, serde_json::to_vec_pretty(config)?)?;
    fs::rename(temporary, path)
}

pub fn load(path: &Path, legacy: Option<&Path>) -> Result<Config, String> {
    match fs::read_to_string(path) {
        Ok(text) => {
            let config: Config = serde_json::from_str(text.trim_start_matches('\u{feff}'))
                .map_err(|_| "The saved 3rdEye settings could not be read.")?;
            if let Some(Mode::Remote { url }) = &config.mode {
                parse_web_url(url.as_str())?;
            }
            Ok(config)
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            let Some(legacy) = legacy else {
                return Ok(Config::default());
            };
            let text = match fs::read_to_string(legacy) {
                Ok(text) => text,
                Err(error) if error.kind() == io::ErrorKind::NotFound => {
                    return Ok(Config::default())
                }
                Err(_) => return Err("The old Musa Home server address could not be read.".into()),
            };
            let legacy: Legacy = serde_json::from_str(text.trim_start_matches('\u{feff}'))
                .map_err(|_| "The old Musa Home server address was invalid.")?;
            let url = parse_web_url(legacy.url.trim())?;
            let config = Config {
                mode: Some(Mode::Remote { url }),
                ..Config::default()
            };
            save(path, &config)
                .map_err(|_| "The old server address could not be saved in 3rdEye.")?;
            Ok(config)
        }
        Err(_) => Err("The saved 3rdEye settings could not be opened.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_addresses_in_expected_order() {
        assert_eq!(
            candidates("192.168.1.1:4321").unwrap()[0].as_str(),
            "http://192.168.1.1:4321/"
        );
        assert_eq!(
            candidates(" eye.example.com ").unwrap()[0].as_str(),
            "https://eye.example.com/"
        );
        assert_eq!(
            candidates("[::1]:4321").unwrap()[0].as_str(),
            "http://[::1]:4321/"
        );
        assert_eq!(candidates("http://eye.example.com/login").unwrap().len(), 1);
        for bad in [
            "",
            "file:///C:/foo",
            "http://u:p@localhost:123",
            "localhost:abc",
            "//localhost",
        ] {
            assert!(candidates(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn migrates_a_legacy_address_and_keeps_sharing_off() {
        let dir = std::env::temp_dir().join(format!("thirdeye-migrate-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let old = dir.join("old.json");
        let new = dir.join("new.json");
        fs::write(&old, "\u{feff}{\"url\":\"https://example.com\"}").unwrap();
        let config = load(&new, Some(&old)).unwrap();
        assert!(
            matches!(config.mode, Some(Mode::Remote { url }) if url.as_str() == "https://example.com/")
        );
        assert!(config.chat_sharing.is_empty());
        fs::write(&old, "corrupt").unwrap();
        assert!(load(&new, Some(&old)).is_ok());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn older_consent_does_not_enable_the_new_chat_reader() {
        let config: Config = serde_json::from_str(
            r#"{"mode":"remote","url":"https://example.com/","share_unread":true}"#,
        )
        .unwrap();
        assert!(config.chat_sharing.is_empty());
        assert!(config.chat_source.is_none());
    }
}
