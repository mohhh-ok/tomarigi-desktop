// Moving the floating window by dragging (docs/design/window-and-menu-bar.md "Moving the floating window by
// dragging"). On macOS the app moves the window itself from the press to the release: the drag AppKit runs for a
// borderless window (performWindowDragWithEvent:, behind Tauri's startDragging) moved it a few points and stopped, or
// not at all, on macOS 27.2. Windows and Linux keep startDragging.
use tauri::{AppHandle, Manager};

#[derive(Clone, Copy, PartialEq, Debug, Default)]
pub(crate) struct Point {
    pub x: f64,
    pub y: f64,
}

/// A left press in the main window: the pointer and the window's frame origin then (AppKit's global points, origin
/// at the bottom left)
#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) struct Press {
    pub mouse: Point,
    pub origin: Point,
}

#[derive(Clone, Copy, PartialEq, Debug, Default)]
pub(crate) struct MoveState {
    /// The current press, until its release
    press: Option<Press>,
    /// Set once the page asked to move the window during that press
    moving: Option<Press>,
}

pub(crate) enum MoveEvent {
    /// A left press; None when it is in another window
    Down(Option<Press>),
    Dragged(Point),
    Up,
    /// The page asked to move the window (`window_move_start`)
    Start { button_held: bool, mouse: Point },
}

/// Where the window goes for the pointer at `mouse`: as far from the press as the pointer is
pub(crate) fn dragged_origin(press: Press, mouse: Point) -> Point {
    Point { x: press.origin.x + mouse.x - press.mouse.x, y: press.origin.y + mouse.y - press.mouse.y }
}

/// Keeps the window's top edge at or below `visible_top` (the top of the display's visible frame, under the menu
/// bar), so the handle can be grabbed again. Sideways and downward are not limited
pub(crate) fn limit_top(origin: Point, height: f64, visible_top: f64) -> Point {
    Point { x: origin.x, y: origin.y.min(visible_top - height) }
}

/// The next state, and where the window goes, if it moves
pub(crate) fn session_step(state: MoveState, event: MoveEvent) -> (MoveState, Option<Point>) {
    match event {
        // A new press closes a session whose release was missed
        MoveEvent::Down(press) => (MoveState { press, moving: None }, None),
        MoveEvent::Up => (MoveState::default(), None),
        MoveEvent::Start { button_held, mouse } => match (button_held, state.moving.or(state.press)) {
            (true, Some(press)) => (MoveState { press: Some(press), moving: Some(press) }, Some(dragged_origin(press, mouse))),
            _ => (state, None),
        },
        MoveEvent::Dragged(mouse) => (state, state.moving.map(|press| dragged_origin(press, mouse))),
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    use objc2_foundation::{NSPoint, NSRect};
    use std::sync::Mutex;

    static STATE: Mutex<MoveState> = Mutex::new(MoveState { press: None, moving: None });

    fn mouse_location() -> Point {
        let p: NSPoint = unsafe { msg_send![class!(NSEvent), mouseLocation] };
        Point { x: p.x, y: p.y }
    }

    fn left_button_held() -> bool {
        let pressed: usize = unsafe { msg_send![class!(NSEvent), pressedMouseButtons] };
        pressed & 1 != 0
    }

    /// The top of the visible frame of the display the pointer is on
    fn visible_top_at(mouse: Point) -> Option<f64> {
        unsafe {
            let screens: *mut AnyObject = msg_send![class!(NSScreen), screens];
            let screens = screens.as_ref()?;
            let count: usize = msg_send![screens, count];
            for i in 0..count {
                let screen: *mut AnyObject = msg_send![screens, objectAtIndex: i];
                let frame: NSRect = msg_send![screen, frame];
                let inside = mouse.x >= frame.origin.x
                    && mouse.x < frame.origin.x + frame.size.width
                    && mouse.y >= frame.origin.y
                    && mouse.y < frame.origin.y + frame.size.height;
                if inside {
                    let visible: NSRect = msg_send![screen, visibleFrame];
                    return Some(visible.origin.y + visible.size.height);
                }
            }
        }
        None
    }

    fn step(event: MoveEvent) -> Option<Point> {
        let mut state = STATE.lock().unwrap_or_else(|e| e.into_inner());
        let (next, origin) = session_step(*state, event);
        *state = next;
        origin
    }

    fn move_to(app: &AppHandle, origin: Point, mouse: Point) {
        let Some(win) = app.get_webview_window("main") else { return };
        let Some(ns) = crate::window::ns_window(&win) else { return };
        let height = ns.frame().size.height;
        let origin = match visible_top_at(mouse) {
            Some(top) => limit_top(origin, height, top),
            None => origin,
        };
        ns.setFrameOrigin(NSPoint::new(origin.x, origin.y));
    }

    /// The local monitor sees the app's mouse events before they are dispatched; it needs no permission. While the
    /// button is held, AppKit keeps sending dragged events to the window that took the press, also outside it
    pub(crate) fn install(app: &AppHandle) {
        use block2::RcBlock;
        // LeftMouseDown (1) | LeftMouseUp (2) | LeftMouseDragged (6)
        let mask: u64 = (1 << 1) | (1 << 2) | (1 << 6);
        let handle = app.clone();
        let block = RcBlock::new(move |ev: *mut AnyObject| -> *mut AnyObject {
            if ev.is_null() {
                return ev;
            }
            let ty: usize = unsafe { msg_send![ev, type] };
            match ty {
                1 => {
                    let ev_window: *mut AnyObject = unsafe { msg_send![ev, window] };
                    let press = handle.get_webview_window("main").and_then(|win| {
                        let ns = crate::window::ns_window(&win)?;
                        let is_main = std::ptr::eq(ev_window as *const AnyObject, ns as *const _ as *const AnyObject);
                        is_main.then(|| {
                            let o = ns.frame().origin;
                            Press { mouse: mouse_location(), origin: Point { x: o.x, y: o.y } }
                        })
                    });
                    step(MoveEvent::Down(press));
                }
                2 => {
                    step(MoveEvent::Up);
                }
                6 => {
                    let mouse = mouse_location();
                    if let Some(origin) = step(MoveEvent::Dragged(mouse)) {
                        move_to(&handle, origin, mouse);
                    }
                }
                _ => {}
            }
            ev
        });
        let monitor: *mut AnyObject =
            unsafe { msg_send![class!(NSEvent), addLocalMonitorForEventsMatchingMask: mask, handler: &*block] };
        // The monitor lives as long as the app
        std::mem::forget(block);
        if monitor.is_null() {
            crate::append_log("[window] move monitor not installed");
        }
    }

    pub(crate) fn start(app: &AppHandle) {
        let mouse = mouse_location();
        if let Some(origin) = step(MoveEvent::Start { button_held: left_button_held(), mouse }) {
            move_to(app, origin, mouse);
        }
    }
}

/// Installs what follows the pointer on macOS (once, at startup)
pub(crate) fn install(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    mac::install(app);
    let _ = app;
}

/// The page's one way to start moving the floating window (src/perch/window-move.ts)
#[tauri::command]
pub(crate) fn window_move_start(app: AppHandle) {
    #[cfg(target_os = "macos")]
    {
        let handle = app.clone();
        app.run_on_main_thread(move || mac::start(&handle)).ok();
    }
    #[cfg(not(target_os = "macos"))]
    if let Some(win) = app.get_webview_window("main") {
        win.start_dragging().ok();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PRESS: Press = Press { mouse: Point { x: 500.0, y: 400.0 }, origin: Point { x: 300.0, y: 200.0 } };

    #[test]
    fn the_window_keeps_its_distance_from_the_pointer() {
        assert_eq!(dragged_origin(PRESS, Point { x: 500.0, y: 400.0 }), PRESS.origin);
        assert_eq!(dragged_origin(PRESS, Point { x: 420.0, y: 460.0 }), Point { x: 220.0, y: 260.0 });
        // Onto a display left of and below the main one (negative global coordinates)
        assert_eq!(dragged_origin(PRESS, Point { x: -700.0, y: -300.0 }), Point { x: -900.0, y: -500.0 });
    }

    #[test]
    fn the_top_edge_stays_under_the_menu_bar() {
        // Visible top 1050, window 480 tall: its origin can be at most 570
        assert_eq!(limit_top(Point { x: 10.0, y: 700.0 }, 480.0, 1050.0), Point { x: 10.0, y: 570.0 });
        assert_eq!(limit_top(Point { x: 10.0, y: 100.0 }, 480.0, 1050.0), Point { x: 10.0, y: 100.0 });
        // Downward and sideways are not limited
        assert_eq!(limit_top(Point { x: -5000.0, y: -900.0 }, 480.0, 1050.0), Point { x: -5000.0, y: -900.0 });
    }

    #[test]
    fn a_move_runs_from_the_press_asked_for_to_the_release() {
        let s = MoveState::default();
        // Dragging before the page asks (a bird's own drag, or under 4px on the handle) doesn't move the window
        let (s, moved) = session_step(s, MoveEvent::Down(Some(PRESS)));
        assert_eq!(moved, None);
        let (s, moved) = session_step(s, MoveEvent::Dragged(Point { x: 503.0, y: 400.0 }));
        assert_eq!(moved, None);
        // Asked after the pointer moved 4px: the window catches up at once
        let (s, moved) = session_step(s, MoveEvent::Start { button_held: true, mouse: Point { x: 504.0, y: 400.0 } });
        assert_eq!(moved, Some(Point { x: 304.0, y: 200.0 }));
        let (s, moved) = session_step(s, MoveEvent::Dragged(Point { x: 600.0, y: 350.0 }));
        assert_eq!(moved, Some(Point { x: 400.0, y: 150.0 }));
        // Released: later drags don't move it
        let (s, _) = session_step(s, MoveEvent::Up);
        let (_, moved) = session_step(s, MoveEvent::Dragged(Point { x: 700.0, y: 350.0 }));
        assert_eq!(moved, None);
    }

    #[test]
    fn a_move_needs_a_press_in_the_window_still_held() {
        let mouse = Point { x: 510.0, y: 400.0 };
        // Asked after the release (the request came late)
        let (s, _) = session_step(MoveState::default(), MoveEvent::Down(Some(PRESS)));
        let (s, _) = session_step(s, MoveEvent::Up);
        assert_eq!(session_step(s, MoveEvent::Start { button_held: true, mouse }).1, None);
        // The button is no longer held
        let (s, _) = session_step(MoveState::default(), MoveEvent::Down(Some(PRESS)));
        assert_eq!(session_step(s, MoveEvent::Start { button_held: false, mouse }).1, None);
        // The press was in another window (a report or the settings window)
        let (s, _) = session_step(MoveState::default(), MoveEvent::Down(None));
        assert_eq!(session_step(s, MoveEvent::Start { button_held: true, mouse }).1, None);
    }

    #[test]
    fn a_new_press_closes_a_move_whose_release_was_missed() {
        let (s, _) = session_step(MoveState::default(), MoveEvent::Down(Some(PRESS)));
        let (s, _) = session_step(s, MoveEvent::Start { button_held: true, mouse: PRESS.mouse });
        let (s, _) = session_step(s, MoveEvent::Down(Some(PRESS)));
        assert_eq!(session_step(s, MoveEvent::Dragged(Point { x: 600.0, y: 400.0 })).1, None);
    }
}
