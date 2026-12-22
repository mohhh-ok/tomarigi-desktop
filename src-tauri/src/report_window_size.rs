//! The size the user left the report window at, so the next one opens at it, maximized too (docs/design/reports.md
//! "The size the user left"). Not its place: a window opened by itself goes to the display the pointer is on

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::append_log;

const SAVE_SETTLE_MS: u64 = 400;

/// Logical. While maximized, `width` and `height` are the size it goes back to
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub(crate) struct Left {
    pub(crate) width: f64,
    pub(crate) height: f64,
    pub(crate) maximized: bool,
}

static GENERATION: AtomicU64 = AtomicU64::new(0);
/// The size the app gave the window it opened last
static GIVEN: Mutex<Option<(f64, f64)>> = Mutex::new(None);

fn path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("report-window.json"))
}

pub(crate) fn left(app: &AppHandle) -> Option<Left> {
    let left: Left = serde_json::from_str(&std::fs::read_to_string(path(app)?).ok()?).ok()?;
    (left.width.is_finite() && left.height.is_finite()).then_some(left)
}

pub(crate) fn given(size: (f64, f64)) {
    *GIVEN.lock().unwrap() = Some(size);
}

/// What to keep once the window has settled at `seen`. A maximized window's own size isn't one to go back to, and the
/// size the app gave may have been shrunk for a small display, so neither takes the place of the size kept before
fn kept(before: Option<Left>, given: Option<(f64, f64)>, seen: Left) -> Left {
    let near = |g: (f64, f64)| (g.0 - seen.width).abs() < 1.5 && (g.1 - seen.height).abs() < 1.5;
    if !seen.maximized && !given.is_some_and(near) {
        return seen;
    }
    let (width, height) = before.map(|b| (b.width, b.height)).or(given).unwrap_or((seen.width, seen.height));
    Left { width, height, maximized: seen.maximized }
}

/// The window's size is read now, as closing may destroy the window before it settles; written once it has settled, so
/// the sizes on the way to maximized aren't kept. Full screen counts as maximized: the green button of a window opened
/// by a click goes there, and the next window fills the screen without a Space of its own
pub(crate) fn resized(win: &WebviewWindow) {
    if win.is_minimized().unwrap_or(false) {
        GENERATION.fetch_add(1, Ordering::SeqCst);
        return;
    }
    let (Ok(size), Ok(scale)) = (win.inner_size(), win.scale_factor()) else { return };
    let size = size.to_logical::<f64>(scale);
    let maximized = win.is_maximized().unwrap_or(false) || win.is_fullscreen().unwrap_or(false);
    let seen = Left { width: size.width, height: size.height, maximized };
    let generation = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    let app = win.app_handle().clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(SAVE_SETTLE_MS));
        if GENERATION.load(Ordering::SeqCst) == generation {
            save(&app, seen);
        }
    });
}

fn save(app: &AppHandle, seen: Left) {
    let before = left(app);
    let now = kept(before, *GIVEN.lock().unwrap(), seen);
    if before == Some(now) {
        return;
    }
    let Some(path) = path(app) else { return };
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).ok();
    }
    let Ok(json) = serde_json::to_string(&now) else { return };
    match std::fs::write(&path, json) {
        Ok(()) => append_log(&format!("[reports] window size kept: {}x{} maximized={}", now.width, now.height, now.maximized)),
        Err(e) => append_log(&format!("[reports] window size not kept: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(width: f64, height: f64, maximized: bool) -> Left {
        Left { width, height, maximized }
    }

    #[test]
    fn the_size_the_user_left_is_kept_and_not_one_the_app_made() {
        let given = Some((1200.0, 720.0));
        let cases = [
            ("a size the user set", None, given, at(900.0, 600.0, false), at(900.0, 600.0, false)),
            ("maximized the first time", None, given, at(1600.0, 870.0, true), at(1200.0, 720.0, true)),
            ("maximized from a kept size", Some(at(900.0, 600.0, false)), Some((900.0, 600.0)), at(1600.0, 870.0, true), at(900.0, 600.0, true)),
            ("back from maximized", Some(at(1200.0, 720.0, true)), given, at(1200.0, 720.0, false), at(1200.0, 720.0, false)),
            ("shrunk by the app for a small display", Some(at(1500.0, 900.0, false)), Some((1100.0, 600.0)), at(1100.0, 600.0, false), at(1500.0, 900.0, false)),
        ];
        for (name, before, given, seen, want) in cases {
            assert_eq!(kept(before, given, seen), want, "{name}");
        }
    }
}
