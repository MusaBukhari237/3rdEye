use std::{
    thread,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Manager, Monitor, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use url::Url;

use crate::{desktop, desktop_api, platform, screen::Bounds, Paths, State};

pub const DOCK: &str = "dock";

#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Edge {
    Left,
    #[default]
    Right,
    Top,
    Bottom,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(default)]
pub struct Preferences {
    pub enabled: bool,
    pub edge: Edge,
    pub items: Vec<String>,
}

impl Default for Preferences {
    fn default() -> Self {
        Self {
            enabled: true,
            edge: Edge::Right,
            items: ["chat", "today", "capture", "mic", "screenshot"]
                .map(str::to_owned)
                .to_vec(),
        }
    }
}

pub fn bounds(monitor: &Monitor) -> Bounds {
    Bounds {
        x: monitor.position().x,
        y: monitor.position().y,
        width: monitor.size().width as i32,
        height: monitor.size().height as i32,
    }
}

pub fn work(monitor: &Monitor) -> Bounds {
    let area = monitor.work_area();
    Bounds {
        x: area.position.x,
        y: area.position.y,
        width: area.size.width as i32,
        height: area.size.height as i32,
    }
}

pub fn current_monitor(app: &AppHandle) -> Option<Monitor> {
    let point = platform::cursor();
    app.available_monitors()
        .ok()?
        .into_iter()
        .find(|monitor| bounds(monitor).contains(point))
}

fn at_edge(rect: Bounds, (x, y): (i32, i32), edge: Edge, margin: i32) -> bool {
    match edge {
        Edge::Left => x < rect.x + margin,
        Edge::Right => x >= rect.right() - margin,
        Edge::Top => y < rect.y + margin,
        Edge::Bottom => y >= rect.bottom() - margin,
    }
}

pub fn nearest_edge(rect: Bounds, (x, y): (i32, i32)) -> Edge {
    [
        (x - rect.x, Edge::Left),
        (rect.right() - 1 - x, Edge::Right),
        (y - rect.y, Edge::Top),
        (rect.bottom() - 1 - y, Edge::Bottom),
    ]
    .into_iter()
    .min_by_key(|(distance, _)| *distance)
    .unwrap()
    .1
}

fn place(window: &WebviewWindow, monitor: &Monitor, edge: Edge, editing: bool) -> Bounds {
    let available = work(monitor);
    let vertical = matches!(edge, Edge::Left | Edge::Right);
    let (width, height) = match (editing, vertical) {
        (true, _) => (350.0, 440.0),
        (false, true) => (82.0, 382.0),
        (false, false) => (382.0, 82.0),
    };
    let scale = monitor.scale_factor();
    let pad = (8.0 * scale).round() as i32;
    let width = ((width * scale).round() as i32)
        .min(available.width - 2 * pad)
        .max(1);
    let height = ((height * scale).round() as i32)
        .min(available.height - 2 * pad)
        .max(1);
    let center_x = available.x + (available.width - width) / 2;
    let center_y = available.y + (available.height - height) / 2;
    let (x, y) = match edge {
        Edge::Left => (available.x + pad, center_y),
        Edge::Right => (available.right() - width - pad, center_y),
        Edge::Top => (center_x, available.y + pad),
        Edge::Bottom => (center_x, available.bottom() - height - pad),
    };
    let _ = window.set_position(PhysicalPosition::new(x, y));
    let _ = window.set_size(PhysicalSize::new(width as u32, height as u32));
    Bounds {
        x,
        y,
        width,
        height,
    }
}

pub fn overlay_position(window: &WebviewWindow, monitor: &Monitor, width: f64, height: f64) {
    let area = work(monitor);
    let scale = monitor.scale_factor();
    let pad = (14.0 * scale).round() as i32;
    let size = PhysicalSize::new(
        (width * scale).round() as u32,
        (height * scale).round() as u32,
    );
    let _ = window.set_position(PhysicalPosition::new(
        area.right() - size.width as i32 - pad,
        area.y + pad,
    ));
    let _ = window.set_size(size);
}

fn new_window(app: &AppHandle, mut base: Url, destination: &str) -> tauri::Result<WebviewWindow> {
    base.set_path("/dock");
    base.set_query(None);
    base.set_fragment(None);
    let origin = base.origin();
    let navigation_origin = origin.clone();
    app.add_capability(
        tauri::ipc::CapabilityBuilder::new(format!("dock:{origin:?}"))
            .local(false)
            .remote(format!("{}/*", origin.ascii_serialization()))
            .window(DOCK)
            .permission("allow-dock-action"),
    )?;
    let paths = app.state::<Paths>();
    WebviewWindowBuilder::new(app, DOCK, WebviewUrl::External(base))
        .title("3rdEye dock")
        .decorations(false)
        .shadow(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .visible(false)
        .resizable(false)
        .data_directory(if destination == "pc" {
            paths.local_profile.clone()
        } else {
            paths.profile.clone()
        })
        .additional_browser_args(crate::BROWSER_ARGS)
        .on_navigation(move |url| url.origin() == navigation_origin && url.path() == "/dock")
        .build()
}

fn hide(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(DOCK) {
        let _ = window.set_ignore_cursor_events(true);
        let _ = window.hide();
    }
}

pub fn run(app: AppHandle) {
    let mut target = None;
    let mut hover = None;
    let mut stay_until = Instant::now();
    let mut manual_until = Instant::now();
    let mut window_rect = None;
    let mut layout = None;
    let mut old_clipboard = platform::clipboard_sequence();
    loop {
        thread::sleep(Duration::from_millis(45));
        if app
            .state::<State>()
            .quitting
            .load(std::sync::atomic::Ordering::Acquire)
        {
            return;
        }
        let Ok((base, destination)) = desktop_api::target(&app) else {
            if window_rect.take().is_some() {
                hide(&app);
            }
            continue;
        };
        if target.as_ref() != Some(&base) {
            if let Some(window) = app.get_webview_window(DOCK) {
                let _ = window.destroy();
            }
            target = Some(base.clone());
            window_rect = None;
            layout = None;
            desktop::reset_dock(&app);
        }
        let state = desktop::dock_state(&app);
        let Some(monitor) = current_monitor(&app) else {
            continue;
        };
        let screen = bounds(&monitor);
        let point = platform::cursor();
        let fullscreen = platform::fullscreen_bounds();
        let in_fullscreen = fullscreen.is_some_and(|rect| rect.intersection(screen).is_some());
        let was_fullscreen = fullscreen
            .is_some_and(|rect| window_rect.is_some_and(|dock| rect.intersection(dock).is_some()));
        let clipboard = platform::clipboard_sequence();
        if clipboard != old_clipboard {
            old_clipboard = clipboard;
            if state.clipboard
                && !in_fullscreen
                && !state.blocked
                && platform::clipboard_has_image()
            {
                desktop::clipboard_chip(&app, clipboard, &monitor);
            }
        }
        let now = Instant::now();
        if state.shortcut {
            manual_until = now + Duration::from_millis(3600);
        }
        if !state.ready || state.blocked || in_fullscreen || was_fullscreen {
            if window_rect.is_some() {
                hide(&app);
            }
            window_rect = None;
            hover = None;
            continue;
        }
        let edge = state.preferences.edge;
        let tip = state.preferences.enabled
            && at_edge(
                screen,
                point,
                edge,
                (3.0 * monitor.scale_factor()).ceil() as i32,
            );
        let arrived = if tip {
            let rest = hover.get_or_insert((screen, point, now));
            if rest.0 != screen || rest.1 != point {
                *rest = (screen, point, now);
            }
            rest.2.elapsed() >= Duration::from_millis(260)
        } else {
            hover = None;
            false
        };
        if arrived || window_rect.is_some_and(|rect: Bounds| rect.contains(point)) {
            stay_until = now + Duration::from_millis(550);
        }
        let show = state.editing
            || state.dragging
            || now < manual_until
            || (state.preferences.enabled && now < stay_until);
        if show {
            let window = app
                .get_webview_window(DOCK)
                .or_else(|| new_window(&app, base, &destination).ok());
            if let Some(window) = window {
                let next = (screen, monitor.scale_factor(), edge, state.editing);
                if window_rect.is_none() || layout != Some(next) && !state.dragging {
                    let previous = layout;
                    window_rect = Some(place(&window, &monitor, edge, state.editing));
                    layout = Some(next);
                    let direction = serde_json::to_string(&edge).unwrap();
                    let _ = window.eval(format!("window.dispatchEvent(new CustomEvent('thirdeye-dock-edge',{{detail:{direction}}}));"));
                    let _ = window.set_ignore_cursor_events(false);
                    let _ = window.set_focusable(state.editing);
                    let _ = window.show();
                    if state.editing && !previous.is_some_and(|value| value.3) {
                        let _ = window.set_focus();
                    }
                }
            }
        } else if window_rect.take().is_some() {
            hide(&app);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identifies_edges_on_displays_with_negative_coordinates() {
        let rect = Bounds {
            x: -1920,
            y: -100,
            width: 1920,
            height: 1080,
        };
        for (point, edge) in [
            ((-1920, 230), Edge::Left),
            ((-1, 230), Edge::Right),
            ((-1300, -99), Edge::Top),
            ((-500, 979), Edge::Bottom),
        ] {
            assert_eq!(nearest_edge(rect, point), edge);
            assert!(at_edge(rect, point, edge, 3));
        }
    }
}
