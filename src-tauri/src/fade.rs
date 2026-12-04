use serde::Deserialize;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

use crate::append_log;
use crate::window::{current_mode, WindowMode};
#[cfg(target_os = "macos")]
use crate::window::{find_backdrop, ns_window};

// ---- Fade until hovered (docs/design/fade-until-hovered.md "Fade until hovered") ----
// At rest the floating window's Garden shows only the birds, the window handles ("Tomarigi" in the header, and the
// Garden's empty message while it has no birds) and the concierge's speech bubble, and
// clicks go through to the window below (ignoresMouseEvents; set_ignore_cursor_events on Windows / Linux). The WebView
// then gets no mouse events, so the cursor is
// watched here: on a bird, a handle or the concierge's bubble the window takes clicks while staying faded, and clicking
// the handle (reveal_garden) shows the whole window. garden-fade.ts sends the bird rectangles, the rectangles of what
// else takes clicks (src/perch/fade-targets.ts) and whether the fade
// applies, and receives "garden-fade" (true = faded) to fade the page itself

/// A bird's rectangle, or one of what else takes clicks at rest (fade-targets.ts), in window content coordinates (CSS
/// px = points, origin at the top left)
#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
pub(crate) struct BirdRect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl BirdRect {
    fn contains(&self, x: f64, y: f64) -> bool {
        x >= self.x && y >= self.y && x < self.x + self.width && y < self.y + self.height
    }
}

struct Fade {
    /// From garden-fade.ts: floating window, Garden tab, and at least one bird
    wanted: bool,
    birds: Vec<BirdRect>,
    handles: Vec<BirdRect>,
    /// Whether the fade was in effect at the last tick (false in the standard window, while hidden, etc.)
    active: bool,
    /// Shown at full strength (the handle was clicked and the cursor hasn't left the window yet)
    revealed: bool,
    /// Taking clicks: shown, or faded with the cursor on a bird, a handle or the concierge's bubble (or a drag started
    /// there still held)
    interactive: bool,
    /// Faded with the cursor on a bird (or a drag started on one still held): the page makes the handle stand out
    on_bird: bool,
    /// The handle was clicked; shown on the next tick
    reveal: bool,
    /// Emit the current state on the next tick even if it didn't change. The page may have lost it: reloaded
    /// (data-fade is gone while clicks still go through), enabled flipped off and on within a tick, or an emit
    /// arrived before the page's listener was registered
    resync: bool,
}

static FADE: Mutex<Fade> = Mutex::new(Fade {
    wanted: false,
    birds: Vec::new(),
    handles: Vec::new(),
    active: false,
    revealed: false,
    interactive: false,
    on_bird: false,
    reveal: false,
    resync: false,
});
const FADE_TICK_MS: u64 = 50;

/// TOMARIGI_FADE_TEST (README): until then the cursor counts as inside the window, so a reveal stays without the
/// cursor being moved
static HOLD_INSIDE_UNTIL: Mutex<Option<std::time::Instant>> = Mutex::new(None);

fn holding_inside() -> bool {
    let until = *HOLD_INSIDE_UNTIL.lock().unwrap_or_else(|e| e.into_inner());
    until.is_some_and(|t| std::time::Instant::now() < t)
}

/// A panic while holding the lock mustn't leave the window stuck letting clicks through, so a poisoned lock is
/// still used
fn fade_state() -> std::sync::MutexGuard<'static, Fade> {
    FADE.lock().unwrap_or_else(|e| e.into_inner())
}

/// resync: garden-fade.ts sets it on its first call after mounting (after its listener is registered)
#[tauri::command]
pub(crate) fn set_garden_fade(
    enabled: bool,
    birds: Vec<BirdRect>,
    handles: Vec<BirdRect>,
    resync: bool,
) {
    let mut fade = fade_state();
    if resync || fade.wanted != enabled {
        fade.resync = true;
    }
    fade.wanted = enabled;
    fade.birds = birds;
    fade.handles = handles;
}

/// The handle was clicked while faded (garden-fade.ts): show the whole window
#[tauri::command]
pub(crate) fn reveal_garden() {
    let mut fade = fade_state();
    if fade.active {
        fade.reveal = true;
    }
}

/// Faded, whether the point takes clicks: on a bird, or on what else garden-fade.ts sent (the handles, the session
/// names and the whole box of the concierge's bubble: src/perch/fade-targets.ts)
fn takes_clicks_at(birds: &[BirdRect], handles: &[BirdRect], x: f64, y: f64) -> bool {
    birds.iter().chain(handles.iter()).any(|b| b.contains(x, y))
}

/// Next revealed state. Only a handle click shows the window; once shown, it stays until the cursor leaves the window
/// (kept while a mouse button is held, so resizing from the edge or dragging the window isn't cut off midway)
fn next_revealed(revealed: bool, reveal: bool, inside: bool, button_down: bool) -> bool {
    reveal || (revealed && (inside || button_down))
}

/// Next interactive state. Faded, the window takes clicks only with the cursor on a bird, a handle or the concierge's
/// bubble (takes_clicks_at). A drag started
/// there keeps it until the button is released, even off them; a press that started elsewhere (e.g. in the window
/// below) doesn't turn it on
fn next_interactive(interactive: bool, revealed: bool, on_target: bool, button_down: bool) -> bool {
    revealed || if button_down { interactive } else { on_target }
}

/// Cursor position in the window's content coordinates, the content size, and whether a mouse button is held
#[cfg(target_os = "macos")]
fn cursor_in_window(win: &WebviewWindow) -> Option<(f64, f64, f64, f64, bool)> {
    use objc2::{class, msg_send};
    use objc2_foundation::NSPoint;
    let ns = ns_window(win)?;
    // Screen coordinates with the origin at the bottom left, in points (same as the window frame)
    let mouse: NSPoint = unsafe { msg_send![class!(NSEvent), mouseLocation] };
    let pressed: usize = unsafe { msg_send![class!(NSEvent), pressedMouseButtons] };
    let frame = ns.frame();
    let x = mouse.x - frame.origin.x;
    let y = frame.origin.y + frame.size.height - mouse.y;
    Some((x, y, frame.size.width, frame.size.height, pressed != 0))
}

/// Windows / Linux: the cursor in physical screen pixels, converted to the content's CSS px (the window is
/// borderless while floating, so the content starts at the inner position)
#[cfg(not(target_os = "macos"))]
fn cursor_in_window(win: &WebviewWindow) -> Option<(f64, f64, f64, f64, bool)> {
    let cursor = win.cursor_position().ok()?;
    let pos = win.inner_position().ok()?;
    let size = win.inner_size().ok()?;
    let scale = win.scale_factor().ok()?;
    let x = (cursor.x - pos.x as f64) / scale;
    let y = (cursor.y - pos.y as f64) / scale;
    Some((x, y, size.width as f64 / scale, size.height as f64 / scale, mouse_button_down()))
}

#[cfg(target_os = "macos")]
pub(crate) fn mouse_button_down() -> bool {
    use objc2::{class, msg_send};
    let pressed: usize = unsafe { msg_send![class!(NSEvent), pressedMouseButtons] };
    pressed != 0
}

#[cfg(windows)]
pub(crate) fn mouse_button_down() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_MBUTTON, VK_RBUTTON};
    // The high bit is set while the button is down
    [VK_LBUTTON, VK_RBUTTON, VK_MBUTTON].iter().any(|vk| unsafe { GetAsyncKeyState(vk.0 as i32) } as u16 & 0x8000 != 0)
}

#[cfg(target_os = "linux")]
pub(crate) fn mouse_button_down() -> bool {
    crate::xconn::buttons_down()
}

/// Whether clicks go through (at rest, not on a bird, a handle or the concierge's bubble)
#[cfg(target_os = "macos")]
fn apply_click_through(win: &WebviewWindow, through: bool) {
    let Some(ns) = ns_window(win) else { return };
    ns.setIgnoresMouseEvents(through);
}

#[cfg(not(target_os = "macos"))]
fn apply_click_through(win: &WebviewWindow, through: bool) {
    win.set_ignore_cursor_events(through).ok();
}

/// Faded: the Acrylic disappears on Windows. The rest of the page fades in CSS. While faded the window takes only
/// clicks on birds, the handles and the concierge's bubble, so it doesn't take focus from the terminal then
/// (WS_EX_NOACTIVATE on Windows, accept-focus on X11); shown, it takes focus again so the settings inputs can be typed in
#[cfg(not(target_os = "macos"))]
fn apply_fade(win: &WebviewWindow, faded: bool) {
    crate::window::set_backdrop(win, !faded);
    win.set_focusable(!faded).ok();
    win.emit("garden-fade", faded).ok();
}

/// Faded: the frosted glass and shadow disappear. The rest of the page fades in CSS
#[cfg(target_os = "macos")]
fn apply_fade(win: &WebviewWindow, faded: bool) {
    use objc2::msg_send;
    let Some(ns) = ns_window(win) else { return };
    if let Some(view) = find_backdrop(ns) {
        let alpha: f64 = if faded { 0.0 } else { 1.0 };
        let _: () = unsafe { msg_send![view, setAlphaValue: alpha] };
    }
    ns.setHasShadow(!faded);
    if !faded {
        ns.invalidateShadow();
    }
    win.emit("garden-fade", faded).ok();
}

/// Called on the main thread every FADE_TICK_MS. The state is decided under the lock; the window, the emit, and the
/// log are touched after releasing it
fn fade_tick(app: &AppHandle) {
    let Some(win) = app.get_webview_window("main") else { return };
    let visible = win.is_visible().unwrap_or(false);
    let Some((x, y, w, h, button_down)) = cursor_in_window(&win) else { return };
    let inside = (x >= 0.0 && y >= 0.0 && x <= w && y <= h) || holding_inside();
    let change = {
        let mut fade = fade_state();
        let active = fade.wanted && current_mode() == WindowMode::Floating && visible;
        let reveal = std::mem::take(&mut fade.reveal);
        let revealed = if !active {
            false
        } else if fade.active {
            next_revealed(fade.revealed, reveal, inside, button_down)
        } else {
            // When the fade starts (e.g. back to the Garden tab), stay shown while the cursor is still in the window
            inside
        };
        let interactive = if !active {
            true
        } else {
            let on_target = takes_clicks_at(&fade.birds, &fade.handles, x, y);
            next_interactive(fade.interactive, revealed, on_target, button_down)
        };
        let over_bird = fade.birds.iter().any(|b| b.contains(x, y));
        let on_bird = active && !revealed && if button_down { fade.on_bird } else { over_bird };
        let changed = active != fade.active || (active && revealed != fade.revealed);
        let bird_changed = on_bird != fade.on_bird;
        let through_changed = active != fade.active || interactive != fade.interactive;
        let resync = std::mem::take(&mut fade.resync);
        fade.active = active;
        fade.revealed = revealed;
        fade.interactive = interactive;
        fade.on_bird = on_bird;
        (changed || through_changed || bird_changed || resync)
            .then_some((active, revealed, interactive, on_bird, changed, through_changed, bird_changed, resync))
    };
    let Some((active, revealed, interactive, on_bird, changed, through_changed, bird_changed, resync)) = change else {
        return;
    };
    apply_click_through(&win, !interactive);
    // Taking clicks over a bird, a handle or the concierge's bubble doesn't change how the window looks, so only a reveal
    // or fade emits
    if changed || resync {
        apply_fade(&win, active && !revealed);
    }
    if bird_changed || resync {
        win.emit("garden-fade-bird", on_bird).ok();
    }
    if changed {
        append_log(&if active { format!("[fade] revealed={revealed}") } else { "[fade] off".to_string() });
    } else if through_changed && active && !revealed {
        append_log(&format!("[fade] clicks={}", if interactive { "on" } else { "through" }));
    }
}

/// Watches the cursor while the fade is wanted. Hops to the main thread only then, since AppKit windows are
/// touched only there
pub(crate) fn start_fade_watch(app: &AppHandle) {
    // Self-test: 4 seconds after launch, reveal as a handle click would, and keep it shown for 6 seconds as if the
    // cursor were in the window (for screenshots of both states without moving the cursor)
    if std::env::var("TOMARIGI_FADE_TEST").is_ok() {
        std::thread::spawn(|| {
            std::thread::sleep(std::time::Duration::from_secs(4));
            *HOLD_INSIDE_UNTIL.lock().unwrap_or_else(|e| e.into_inner()) =
                Some(std::time::Instant::now() + std::time::Duration::from_secs(6));
            append_log("[fade-test] reveal");
            reveal_garden();
        });
    }
    let handle = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(FADE_TICK_MS));
        let busy = {
            let fade = fade_state();
            fade.wanted || fade.active || fade.resync
        };
        if busy {
            let h = handle.clone();
            handle.run_on_main_thread(move || fade_tick(&h)).ok();
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Fade until hovered (docs/design/fade-until-hovered.md "Fade until hovered"): only a handle click shows the window, only leaving the
    /// window fades it
    #[test]
    fn fade_reveals_on_a_handle_click_and_fades_only_after_leaving_the_window() {
        // At rest: moving inside the window, on a bird or not, keeps it faded
        assert!(!next_revealed(false, false, true, false));
        assert!(next_revealed(false, true, true, false));
        // Shown: moving within the window keeps it shown
        assert!(next_revealed(true, false, true, false));
        // Shown: leaving the window fades it, unless a button is held (resizing from the edge)
        assert!(!next_revealed(true, false, false, false));
        assert!(next_revealed(true, false, false, true));
        let bird = BirdRect { x: 10.0, y: 20.0, width: 40.0, height: 40.0 };
        assert!(bird.contains(10.0, 20.0));
        assert!(!bird.contains(50.0, 30.0));
    }

    /// Faded, clicks are taken over the rectangles sent, the concierge's bubble box included, and go through elsewhere
    #[test]
    fn faded_window_takes_clicks_over_the_rectangles_sent() {
        let bird = BirdRect { x: 10.0, y: 20.0, width: 40.0, height: 40.0 };
        // The concierge's bubble as a whole box (fade-targets.ts .fade-box)
        let bubble = BirdRect { x: 0.0, y: 70.0, width: 200.0, height: 80.0 };
        let birds = [bird];
        let handles = [bubble];
        let cases = [
            ("bubble's empty space", 190.0, 140.0, true),
            ("bubble's text", 20.0, 80.0, true),
            ("bird", 30.0, 40.0, true),
            ("beside the bubble", 210.0, 100.0, false),
            ("below the bubble", 100.0, 150.0, false),
        ];
        for (what, x, y, want) in cases {
            assert_eq!(takes_clicks_at(&birds, &handles, x, y), want, "{what}");
        }
        assert!(!takes_clicks_at(&[], &[], 30.0, 40.0));
    }

    /// Faded, clicks are taken only on a bird or what else takes clicks at rest (a handle, the concierge's bubble), and
    /// a drag started there keeps them until released
    #[test]
    fn faded_window_takes_clicks_only_on_a_bird_or_another_target() {
        assert!(!next_interactive(false, false, false, false));
        assert!(next_interactive(false, false, true, false));
        // Dragging off the bird, handle or bubble keeps clicks until the button is released
        assert!(next_interactive(true, false, false, true));
        assert!(!next_interactive(true, false, false, false));
        // A press that started elsewhere doesn't take clicks when it passes over a bird
        assert!(!next_interactive(false, false, true, true));
        // Shown: the whole window takes clicks
        assert!(next_interactive(false, true, false, false));
    }
}
