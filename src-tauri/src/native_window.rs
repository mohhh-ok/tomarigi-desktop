// What the OS says of a window, for any window of the app
use tauri::WebviewWindow;

#[cfg(target_os = "macos")]
pub(crate) fn ns_window(win: &WebviewWindow) -> Option<&objc2_app_kit::NSWindow> {
    let ptr = win.ns_window().ok()? as *const objc2_app_kit::NSWindow;
    unsafe { ptr.as_ref() }
}

/// In full screen, or on the way in or out, where tao's is_fullscreen can still be false (observed)
pub(crate) fn is_or_goes_fullscreen(win: &WebviewWindow) -> bool {
    win.is_fullscreen().unwrap_or(false) || in_fullscreen_transition(win)
}

/// Whether AppKit is midway through entering or leaving full screen. Switching to NSPanel midway runs tao's
/// windowDidResize with the content view detached, and it crashes on the contentView unwrap (observed). tao's
/// is_fullscreen becomes false as soon as the exit is requested, so look at AppKit's styleMask
pub(crate) fn in_fullscreen_transition(win: &WebviewWindow) -> bool {
    #[cfg(target_os = "macos")]
    if let Some(ns) = ns_window(win) {
        use objc2_app_kit::NSWindowStyleMask;
        return ns.styleMask().contains(NSWindowStyleMask::FullScreen) || ns.contentView().is_none();
    }
    let _ = win;
    false
}
