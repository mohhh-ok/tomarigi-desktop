//! The size the user left the report window at, so the next one opens at it, maximized too (docs/design/reports.md
//! "The size the user left"). Not its place: a window opened by itself goes to the display the pointer is on

use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::append_log;
use crate::window_store::{self, Settled};

const SAVE_SETTLE_MS: u64 = 400;
const FILE: &str = "report-window.json";

/// Logical. While maximized, `width` and `height` are the size it goes back to
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub(crate) struct ReportSize {
    pub(crate) width: f64,
    pub(crate) height: f64,
    pub(crate) maximized: bool,
}

static SETTLED: Settled = Settled::new();
/// The size the app gave the window it opened last; `maximized` when that size stands in for maximized
static GIVEN: Mutex<Option<ReportSize>> = Mutex::new(None);

pub(crate) fn left(app: &AppHandle) -> Option<ReportSize> {
    window_store::read(app, FILE)
}

pub(crate) fn given(size: ReportSize) {
    *GIVEN.lock().unwrap() = Some(size);
}

/// What to keep once the window has settled at `seen`. The size the app gave isn't the user's (it may have been shrunk
/// for a small display, and macOS calls a window as large as the work area maximized), and a maximized window's own size
/// isn't one to go back to, so neither takes the place of the size kept before
fn kept(before: Option<ReportSize>, given: Option<ReportSize>, seen: ReportSize) -> ReportSize {
    let as_given = given.filter(|g| (g.width - seen.width).abs() < 1.5 && (g.height - seen.height).abs() < 1.5);
    // Maximized on a display no larger than the size given, it looks the same as given: it was left maximized before
    let still = seen.maximized && before.is_some_and(|b| b.maximized);
    let maximized = as_given.map_or(seen.maximized, |g| g.maximized || still);
    if as_given.is_none() && !maximized {
        return seen;
    }
    let back_to = before.or(given).unwrap_or(seen);
    ReportSize { maximized, ..back_to }
}

/// The window's size is read now, as closing may destroy the window before it settles. Full screen counts as maximized:
/// the green button of a window opened by a click goes there, and the next window fills the screen without a Space of
/// its own
pub(crate) fn resized(win: &WebviewWindow) {
    if win.is_minimized().unwrap_or(false) {
        return;
    }
    let (Ok(size), Ok(scale)) = (win.inner_size(), win.scale_factor()) else { return };
    let size = size.to_logical::<f64>(scale);
    let maximized = win.is_maximized().unwrap_or(false) || crate::native_window::is_or_goes_fullscreen(win);
    let seen = ReportSize { width: size.width, height: size.height, maximized };
    SETTLED.after(SAVE_SETTLE_MS, win.app_handle(), move |app| {
        let before = left(app);
        let now = kept(before, *GIVEN.lock().unwrap(), seen);
        if before != Some(now) {
            window_store::write(app, FILE, &now);
            append_log(&format!("[reports] window size kept: {}x{} maximized={}", now.width, now.height, now.maximized));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(width: f64, height: f64, maximized: bool) -> ReportSize {
        ReportSize { width, height, maximized }
    }

    #[test]
    fn the_size_the_user_left_is_kept_and_not_one_the_app_made() {
        let usual = at(1200.0, 720.0, false);
        let small = at(900.0, 600.0, false);
        let large = at(1500.0, 900.0, false);
        let shrunk = at(1100.0, 600.0, false);
        let cases = [
            ("a size the user set", None, usual, small, small),
            ("maximized the first time", None, usual, at(1600.0, 870.0, true), at(1200.0, 720.0, true)),
            ("maximized from a kept size", Some(small), small, at(1600.0, 870.0, true), at(900.0, 600.0, true)),
            ("back from maximized", Some(at(1200.0, 720.0, true)), usual, usual, usual),
            ("shrunk by the app for a small display", Some(large), shrunk, shrunk, large),
            ("shrunk to the work area, which macOS calls maximized", Some(large), shrunk, at(1100.0, 600.0, true), large),
            (
                "left maximized, opened on a smaller display",
                Some(at(1500.0, 900.0, true)),
                shrunk,
                at(1100.0, 600.0, true),
                at(1500.0, 900.0, true),
            ),
            (
                "given the work area to stand in for maximized",
                Some(at(900.0, 600.0, true)),
                at(1600.0, 870.0, true),
                at(1600.0, 870.0, false),
                at(900.0, 600.0, true),
            ),
        ];
        for (name, before, given, seen, want) in cases {
            assert_eq!(kept(before, Some(given), seen), want, "{name}");
        }
    }
}
