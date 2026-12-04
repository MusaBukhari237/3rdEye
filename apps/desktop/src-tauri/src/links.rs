//! Which addresses stay inside the app window.

use url::Url;

#[derive(Debug, PartialEq)]
pub enum Target {
    /// Load in the app window.
    App,
    /// Hand to the default browser (or mail / phone handler).
    Browser,
    Blocked,
}

pub fn target(app: &Url, url: &Url) -> Target {
    match url.scheme() {
        "about" | "blob" | "data" => Target::App,
        "http" | "https" if url.origin() == app.origin() => Target::App,
        "http" | "https" | "mailto" | "tel" => Target::Browser,
        _ => Target::Blocked,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn check(url: &str) -> Target {
        let app = Url::parse("https://eye.example.test").unwrap();
        target(&app, &Url::parse(url).unwrap())
    }

    #[test]
    fn same_origin_stays_in_the_app() {
        assert_eq!(check("https://eye.example.test/todos?q=1#x"), Target::App);
        assert_eq!(check("https://EYE.example.test:443/"), Target::App);
        assert_eq!(check("about:blank"), Target::App);
    }

    #[test]
    fn other_origins_open_in_the_browser() {
        for url in [
            "https://example.com/",
            "http://eye.example.test/",
            "https://eye.example.test:8443/",
            "https://eye.example.test.evil.test/",
            "https://eye.example.test@evil.test/",
            "mailto:someone@example.com",
        ] {
            assert_eq!(check(url), Target::Browser, "{url}");
        }
    }

    #[test]
    fn other_schemes_are_blocked() {
        for url in [
            "file:///C:/Windows/win.ini",
            "javascript:alert(1)",
            "ms-settings:privacy",
        ] {
            assert_eq!(check(url), Target::Blocked, "{url}");
        }
    }
}
