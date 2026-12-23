// Reading the mouse, and on macOS the one way to watch the app's own mouse events and that a key was pressed (docs/design/reports.md "One state
// per window", the modules)

/// Whether the left button is held
#[cfg(target_os = "macos")]
pub(crate) fn left_button_held() -> bool {
    pressed_buttons() & 1 != 0
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn left_button_held() -> bool {
    false
}

/// Whether any mouse button is held
#[cfg(target_os = "macos")]
pub(crate) fn any_button_held() -> bool {
    pressed_buttons() != 0
}

#[cfg(windows)]
pub(crate) fn any_button_held() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_MBUTTON, VK_RBUTTON};
    // The high bit is set while the button is down
    [VK_LBUTTON, VK_RBUTTON, VK_MBUTTON].iter().any(|vk| unsafe { GetAsyncKeyState(vk.0 as i32) } as u16 & 0x8000 != 0)
}

#[cfg(target_os = "linux")]
pub(crate) fn any_button_held() -> bool {
    crate::xconn::buttons_down()
}

#[cfg(target_os = "macos")]
fn pressed_buttons() -> usize {
    use objc2::{class, msg_send};
    unsafe { msg_send![class!(NSEvent), pressedMouseButtons] }
}

/// The pointer in AppKit's global points (the space that spans every display, origin at the bottom left), as the
/// windows' frames are
#[cfg(target_os = "macos")]
pub(crate) fn location() -> (f64, f64) {
    use objc2::{class, msg_send};
    use objc2_foundation::NSPoint;
    let p: NSPoint = unsafe { msg_send![class!(NSEvent), mouseLocation] };
    (p.x, p.y)
}

#[cfg(target_os = "macos")]
#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) enum MouseKind {
    LeftDown,
    LeftUp,
    LeftDragged,
}

#[cfg(target_os = "macos")]
impl MouseKind {
    /// NSEventType
    fn event_type(self) -> usize {
        match self {
            MouseKind::LeftDown => 1,
            MouseKind::LeftUp => 2,
            MouseKind::LeftDragged => 6,
        }
    }

    fn from_event_type(ty: usize) -> Option<Self> {
        [MouseKind::LeftDown, MouseKind::LeftUp, MouseKind::LeftDragged].into_iter().find(|k| k.event_type() == ty)
    }
}

/// Whether an event's window is `win`
#[cfg(target_os = "macos")]
pub(crate) fn is_window(window: *mut objc2::runtime::AnyObject, win: &tauri::WebviewWindow) -> bool {
    !window.is_null() && win.ns_window().is_ok_and(|p| std::ptr::eq(p as *const _, window as *const _))
}

/// An event the local monitor saw, valid only inside its handler
#[cfg(target_os = "macos")]
pub(crate) struct MouseEvent {
    pub kind: MouseKind,
    window: *mut objc2::runtime::AnyObject,
    event: *mut objc2::runtime::AnyObject,
}

#[cfg(target_os = "macos")]
impl MouseEvent {
    /// Whether the event is in `win`
    pub(crate) fn is_in(&self, win: &tauri::WebviewWindow) -> bool {
        is_window(self.window, win)
    }

    /// Whether the event is above the window's content layout rect: its title bar (the web view runs under it)
    pub(crate) fn in_title_bar(&self) -> bool {
        use objc2::msg_send;
        let Some(w) = (unsafe { (self.window as *const objc2_app_kit::NSWindow).as_ref() }) else { return false };
        let at: objc2_foundation::NSPoint = unsafe { msg_send![self.event, locationInWindow] };
        let content = w.contentLayoutRect();
        at.y >= content.origin.y + content.size.height
    }

    /// Whether the event's window is a non-activating panel
    pub(crate) fn in_nonactivating_panel(&self) -> bool {
        use objc2_app_kit::NSWindowStyleMask;
        let w = unsafe { (self.window as *const objc2_app_kit::NSWindow).as_ref() };
        w.is_some_and(|w| w.styleMask().contains(NSWindowStyleMask::NonactivatingPanel))
    }
}

/// Watches the app's own mouse events of `kinds` before they are dispatched (no permission needed), for the app's
/// life. Every event goes on unchanged
#[cfg(target_os = "macos")]
pub(crate) fn add_local_monitor(kinds: &[MouseKind], name: &str, handler: impl Fn(&MouseEvent) + 'static) {
    use objc2::msg_send;
    watch_local(monitor_mask(kinds), name, move |event| {
        let ty: usize = unsafe { msg_send![event, type] };
        if let Some(kind) = MouseKind::from_event_type(ty) {
            handler(&MouseEvent { kind, window: unsafe { msg_send![event, window] }, event });
        }
        false
    });
}

/// `handler` says whether it took the event, which then goes no further
#[cfg(target_os = "macos")]
fn watch_local(mask: u64, name: &str, handler: impl Fn(*mut objc2::runtime::AnyObject) -> bool + 'static) {
    use block2::RcBlock;
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    let block = RcBlock::new(move |ev: *mut AnyObject| -> *mut AnyObject {
        if !ev.is_null() && handler(ev) {
            return std::ptr::null_mut();
        }
        ev
    });
    let monitor: *mut AnyObject =
        unsafe { msg_send![class!(NSEvent), addLocalMonitorForEventsMatchingMask: mask, handler: &*block] };
    std::mem::forget(block);
    log_if_not_installed(name, monitor);
}

#[cfg(target_os = "macos")]
fn monitor_mask(kinds: &[MouseKind]) -> u64 {
    kinds.iter().fold(0, |m, k| m | 1 << k.event_type())
}

#[cfg(target_os = "macos")]
fn log_if_not_installed(name: &str, monitor: *mut objc2::runtime::AnyObject) {
    if monitor.is_null() {
        crate::append_log(&format!("[window] {name} monitor not installed"));
    }
}

/// Calls `handler` on each left press that goes to another app, for the app's life. Mouse events need no permission
/// for a global monitor (key events would need Accessibility)
#[cfg(target_os = "macos")]
pub(crate) fn on_left_press_in_other_apps(name: &str, handler: impl Fn() + 'static) {
    use block2::RcBlock;
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    let block = RcBlock::new(move |_: *mut AnyObject| handler());
    let monitor: *mut AnyObject = unsafe {
        msg_send![class!(NSEvent), addGlobalMonitorForEventsMatchingMask: monitor_mask(&[MouseKind::LeftDown]), handler: &*block]
    };
    std::mem::forget(block);
    log_if_not_installed(name, monitor);
}

/// Calls `handler` with the window of each key press the app gets, before it is dispatched, for the app's life. The
/// press goes to the window `handler` gives instead, when it gives one. The press itself isn't given: what is typed is
/// never read, only whether ⌘ is held
#[cfg(target_os = "macos")]
pub(crate) fn on_key_down(
    name: &str,
    handler: impl Fn(*mut objc2::runtime::AnyObject) -> Option<objc2::rc::Retained<objc2_app_kit::NSWindow>> + 'static,
) {
    use objc2::msg_send;
    const KEY_DOWN: u64 = 1 << 10;
    /// NSEventModifierFlagCommand
    const COMMAND: usize = 1 << 20;
    watch_local(KEY_DOWN, name, move |event| {
        let Some(window) = handler(unsafe { msg_send![event, window] }) else { return false };
        // The app itself finds the shortcut of a key with ⌘, in the key window and the menu
        let flags: usize = unsafe { msg_send![event, modifierFlags] };
        if flags & COMMAND != 0 {
            return false;
        }
        // A window gives a key press to its first responder whichever window the press names. The event as it came: one
        // made anew for the window put the kana key into the text as a control character
        let _: () = unsafe { msg_send![&*window, sendEvent: event] };
        true
    });
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn each_kind_is_its_own_event_type() {
        for k in [MouseKind::LeftDown, MouseKind::LeftUp, MouseKind::LeftDragged] {
            assert_eq!(MouseKind::from_event_type(k.event_type()), Some(k));
        }
        assert_eq!(MouseKind::from_event_type(3), None);
    }
}
