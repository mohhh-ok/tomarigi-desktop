// ---- Settings window (docs/design/settings-window.md "Settings window") ----
//
// A standard window of its own (label `settings`) loading the same frontend with `?view=settings`. Built when opened and
// destroyed when closed. Its size and place are saved to settings-window.json and restored when it is built again.
// In floating mode the app is an Accessory app and the floating panel never takes focus, so opening activates the app
// for this window and closing gives the front back to the app that was there before

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

use crate::append_log;
use crate::window::{current_mode, on_any_monitor, WindowMode};

pub(crate) const LABEL: &str = "settings";
const DEFAULT_SIZE: (f64, f64) = (760.0, 560.0);
const MIN_SIZE: (f64, f64) = (560.0, 420.0);
const SAVE_SETTLE_MS: u64 = 400;

#[derive(Serialize, Deserialize, Clone, Copy)]
struct Frame {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

/// The app that was in front when the settings window was opened in floating mode (its pid), brought back on close
static PREVIOUS_APP: Mutex<Option<i32>> = Mutex::new(None);
static SAVE_GENERATION: AtomicU64 = AtomicU64::new(0);

fn frame_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("settings-window.json"))
}

/// A section id is only letters and `-` (the page checks it against its list; this keeps the URL plain)
fn valid_section(section: &str) -> bool {
    !section.is_empty() && section.len() <= 32 && section.bytes().all(|b| b.is_ascii_lowercase() || b == b'-')
}

/// The page's URL: the settings view, the section when one is asked for, and `mock=1` when the app runs on mock data
fn page_url(section: Option<&str>, mock: bool) -> String {
    let mut url = base_url(section, mock);
    // The page's test runs in the first window only, not again when the test reopens it
    static PAGE_TEST_ASKED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if self_test() && !PAGE_TEST_ASKED.swap(true, Ordering::SeqCst) {
        url.push_str("&selftest=1");
    }
    url
}

fn base_url(section: Option<&str>, mock: bool) -> String {
    let mut url = String::from("index.html?view=settings");
    if let Some(s) = section.filter(|s| valid_section(s)) {
        url.push_str("&section=");
        url.push_str(s);
    }
    if mock {
        url.push_str("&mock=1");
    }
    url
}

/// Where every window the app builds in Rust starts (the settings and report windows). wry's web view refuses the first
/// press on an inactive window unless `accept_first_mouse` is set, and `tauri.conf.json`'s setting reaches only the
/// window described there (docs/design/reports.md, "The report window", the first press)
pub(crate) fn window_builder<'a>(
    app: &'a AppHandle,
    label: &str,
    url: String,
) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    mark_front_on_release(label);
    WebviewWindowBuilder::new(app, label, WebviewUrl::App(url.into()))
        .accept_first_mouse(true)
        .theme(Some(tauri::Theme::Dark))
        // The pages' own background, so no white shows before they paint
        .background_color(tauri::window::Color(24, 24, 30, 255))
}

#[tauri::command]
pub(crate) fn open_settings(app: AppHandle, section: Option<String>) {
    let handle = app.clone();
    app.run_on_main_thread(move || open(&handle, section.as_deref())).ok();
}

/// Opens the settings window, or brings it to the front at `section`. Call on the main thread
pub(crate) fn open(app: &AppHandle, section: Option<&str>) {
    if current_mode() == WindowMode::Floating {
        remember_front_app();
    }
    if let Some(win) = app.get_webview_window(LABEL) {
        win.unminimize().ok();
        if let Some(s) = section.filter(|s| valid_section(s)) {
            win.emit_to(LABEL, "settings-section", s).ok();
        }
        focus(&win);
        focus_later(app, LABEL);
        return;
    }
    let mock = std::env::var("TOMARIGI_MOCK").is_ok_and(|v| v == "1");
    let built = window_builder(app, LABEL, page_url(section, mock))
        .title("tomarigi")
        .inner_size(DEFAULT_SIZE.0, DEFAULT_SIZE.1)
        .min_inner_size(MIN_SIZE.0, MIN_SIZE.1)
        .resizable(true)
        .visible(false)
        .build();
    let win = match built {
        Ok(w) => w,
        Err(e) => {
            append_log(&format!("[settings-window] build failed: {e}"));
            return;
        }
    };
    restore_frame(&win);
    let handle = app.clone();
    let w = win.clone();
    win.on_window_event(move |event| match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => schedule_save(&handle),
        WindowEvent::Focused(true) => note_focused(&w),
        WindowEvent::Destroyed => give_front_back(),
        WindowEvent::DragDrop(event) => crate::report_attach::on_file_drag(&w, event, "settings-drag"),
        _ => {}
    });
    focus(&win);
    focus_later(app, LABEL);
    append_log("[settings-window] opened");
}

/// Focuses the window again once it is on screen and its page has started: right after building, macOS sometimes left
/// the key window where it was (observed with the self-test)
pub(crate) fn focus_later(app: &AppHandle, label: &str) {
    let handle = app.clone();
    let label = label.to_string();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(250));
        let h = handle.clone();
        handle
            .run_on_main_thread(move || {
                if let Some(w) = h.get_webview_window(&label) {
                    focus(&w);
                }
            })
            .ok();
    });
}

/// Shows the window and makes it the key window. Call on the main thread, instead of `show()` and `set_focus()`.
/// In floating mode (Accessory) the app isn't active, so it is activated first; the activation policy isn't changed,
/// so no Dock icon shows (checked on macOS; docs/design/settings-window.md "Settings window").
/// The window is shown and made key only once the app is active. WebKit reads whether its window is active only when
/// the window becomes or resigns key, not when the app becomes active; activation is asynchronous, and a window made key
/// before it (observed: key, then active 1 ms later) kept its page inactive: fields took typing but drew no caret, and
/// `document.hasFocus()` stayed false (docs/design/reports.md, the report window). `show()` makes the window key too, so
/// it waits as well
pub(crate) fn focus(win: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    {
        use objc2::runtime::AnyObject;
        use objc2::{class, msg_send};
        if !app_is_active() {
            key_when_active(win);
            let ns_app: *mut AnyObject = unsafe { msg_send![class!(NSApplication), sharedApplication] };
            let _: () = unsafe { msg_send![ns_app, activateIgnoringOtherApps: true] };
            return;
        }
    }
    show_and_key(win);
}

/// A window built hidden doesn't give its page the keyboard (wry does that only for a window built visible), so the
/// page is made the first responder too
fn show_and_key(win: &WebviewWindow) {
    win.show().ok();
    win.set_focus().ok();
    AsRef::<tauri::Webview>::as_ref(win).set_focus().ok();
}

/// Windows waiting for the app to become active before they are shown and made key (labels)
#[cfg(target_os = "macos")]
static WAITING_FOR_ACTIVE: Mutex<Vec<String>> = Mutex::new(Vec::new());
/// macOS may refuse to bring the app forward (no user action, or the user is typing in another app); the window is
/// shown then anyway, so it never stays hidden
#[cfg(target_os = "macos")]
const ACTIVE_WAIT_MS: u64 = 500;

/// Windows that became key while the app wasn't active (labels): their pages are told again once it is
#[cfg(target_os = "macos")]
static KEYED_WHILE_INACTIVE: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// The kept windows to tell WebKit about again when the app has become active: the one still key, once
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn rekey_after_active(kept: Vec<String>, key: Option<&str>) -> Vec<String> {
    let mut out: Vec<String> = kept.into_iter().filter(|l| Some(l.as_str()) == key).collect();
    out.dedup();
    out
}

#[cfg(target_os = "macos")]
fn app_is_active() -> bool {
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    let ns_app: *mut AnyObject = unsafe { msg_send![class!(NSApplication), sharedApplication] };
    unsafe { msg_send![ns_app, isActive] }
}

#[cfg(target_os = "macos")]
fn is_key(win: &WebviewWindow) -> bool {
    let Ok(ptr) = win.ns_window() else { return false };
    let ns_window = unsafe { &*(ptr as *const objc2_app_kit::NSWindow) };
    ns_window.isKeyWindow()
}

/// A report or settings window got the focus (`WindowEvent::Focused(true)`). A press on an inactive app's window makes
/// the window key and activates the app in an order the app doesn't choose, and WebKit reads whether its window is
/// active only when a window becomes or resigns key; a window keyed first kept its page inactive (no caret, no cursors)
pub(crate) fn note_focused(win: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    {
        if app_is_active() {
            return;
        }
        observe_active(win.app_handle());
        let label = win.label().to_string();
        let mut kept = KEYED_WHILE_INACTIVE.lock().unwrap();
        if !kept.contains(&label) {
            kept.push(label);
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = win;
}

/// Posts `NSWindowDidBecomeKeyNotification` again for a window that is already key, which WebKit listens to before it
/// reads `isKeyWindow` again. Not `resignKeyWindow` and back: Apple's docs say never to call it directly
#[cfg(target_os = "macos")]
fn tell_webkit_key(win: &WebviewWindow) {
    use objc2::runtime::AnyObject;
    use objc2_foundation::{NSNotificationCenter, NSString};
    let Ok(ptr) = win.ns_window() else { return };
    let object = unsafe { &*(ptr as *const AnyObject) };
    let name = NSString::from_str("NSWindowDidBecomeKeyNotification");
    unsafe { NSNotificationCenter::defaultCenter().postNotificationName_object(&name, Some(object)) };
    append_log(&format!("[window] {} keyed before the app was active, told again", win.label()));
}

#[cfg(target_os = "macos")]
fn observe_active(app: &AppHandle) {
    use block2::RcBlock;
    use objc2_foundation::{NSNotification, NSNotificationCenter, NSString};
    use std::ptr::NonNull;
    static ONCE: std::sync::Once = std::sync::Once::new();
    let observed = app.clone();
    ONCE.call_once(move || {
        let block = RcBlock::new(move |_: NonNull<NSNotification>| {
            let labels = std::mem::take(&mut *WAITING_FOR_ACTIVE.lock().unwrap());
            for label in labels {
                if let Some(w) = observed.get_webview_window(&label) {
                    show_and_key(&w);
                }
            }
            let kept = std::mem::take(&mut *KEYED_WHILE_INACTIVE.lock().unwrap());
            let key = kept.iter().find(|l| observed.get_webview_window(l).is_some_and(|w| is_key(&w))).cloned();
            for label in rekey_after_active(kept, key.as_deref()) {
                if let Some(w) = observed.get_webview_window(&label) {
                    tell_webkit_key(&w);
                }
            }
        });
        let name = NSString::from_str("NSApplicationDidBecomeActiveNotification");
        let observer = unsafe {
            NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(Some(&name), None, None, &block)
        };
        // Kept for the app's life
        std::mem::forget(observer);
    });
}

#[cfg(target_os = "macos")]
fn key_when_active(win: &WebviewWindow) {
    let app = win.app_handle().clone();
    observe_active(&app);
    let label = win.label().to_string();
    {
        let mut waiting = WAITING_FOR_ACTIVE.lock().unwrap();
        if !waiting.contains(&label) {
            waiting.push(label.clone());
        }
    }
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(ACTIVE_WAIT_MS));
        let h = app.clone();
        app.run_on_main_thread(move || {
            let still = {
                let mut waiting = WAITING_FOR_ACTIVE.lock().unwrap();
                let at = waiting.iter().position(|l| *l == label);
                at.map(|i| waiting.remove(i)).is_some()
            };
            if still {
                // Without the app in front the caret and the mouse cursors don't show in this window
                append_log(&format!("[window] app not in front after {ACTIVE_WAIT_MS} ms, showing {label} anyway"));
                if let Some(w) = h.get_webview_window(&label) {
                    show_and_key(&w);
                }
            }
        })
        .ok();
    });
}

/// Windows that bring the app forward when a press on them is released while another app is in front (labels)
static FRONT_ON_RELEASE: Mutex<Vec<String>> = Mutex::new(Vec::new());

fn mark_front_on_release(label: &str) {
    let mut marked = FRONT_ON_RELEASE.lock().unwrap();
    if !marked.iter().any(|l| l == label) {
        marked.push(label.to_string());
    }
}

/// A press on a marked window while another app was in front: the window and that app (its pid)
#[derive(Clone, PartialEq, Debug)]
pub(crate) struct Press {
    label: String,
    front: Option<i32>,
}

/// What a press does: the press to keep for the release, and whether to activate the app now. A non-activating panel
/// (a report window opened by itself) keeps the app inactive through the press, and WebKit then made no drag selection
/// (docs/design/reports.md "A press on a window opened by itself"), so the app is activated at the press for it
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn on_press(marked: Option<&str>, active: bool, front: Option<i32>, nonactivating: bool) -> (Option<Press>, bool) {
    match marked {
        Some(_) if !active && nonactivating => (None, true),
        Some(label) if !active => (Some(Press { label: label.to_string(), front }), false),
        _ => (None, false),
    }
}

/// Whether the first click's handling of a window opened by itself runs now: in the middle of a drag, making the window
/// key and its page the first responder cut the drag, so it waits for the release
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn focus_now(button_held: bool) -> bool {
    !button_held
}

/// Windows whose `focus` waits for the left button's release (labels)
#[cfg(target_os = "macos")]
static FOCUS_AT_RELEASE: Mutex<Vec<String>> = Mutex::new(Vec::new());

#[derive(Clone, Copy, PartialEq, Debug)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
enum LeftEdge {
    Down,
    Up,
}

/// The windows kept for the release after a left press or release, and those whose `focus` runs now. A press drops
/// what an earlier press kept: when that press dragged a media out of the window, its release ended in AppKit's
/// dragging loop and never reached the monitor, and a later release elsewhere would bring the window forward
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn focus_kept_step(kept: Vec<String>, edge: LeftEdge) -> (Vec<String>, Vec<String>) {
    match edge {
        LeftEdge::Down => (Vec::new(), Vec::new()),
        LeftEdge::Up => (Vec::new(), kept),
    }
}

#[cfg(target_os = "macos")]
fn step_focus_kept(edge: LeftEdge) -> Vec<String> {
    let mut kept = FOCUS_AT_RELEASE.lock().unwrap();
    let (after, now) = focus_kept_step(std::mem::take(&mut *kept), edge);
    *kept = after;
    now
}

/// `focus`, or at the release when the left button is held
pub(crate) fn focus_or_at_release(win: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    {
        use objc2::{class, msg_send};
        let buttons: usize = unsafe { msg_send![class!(NSEvent), pressedMouseButtons] };
        if !focus_now(buttons & 1 == 1) {
            let mut kept = FOCUS_AT_RELEASE.lock().unwrap();
            if !kept.iter().any(|l| l == win.label()) {
                kept.push(win.label().to_string());
            }
            append_log(&format!("[window] {} focus kept for the release", win.label()));
            return;
        }
    }
    focus(win);
}

/// Takes `NonactivatingPanel` off a window made a non-activating panel, so a press on it activates the app as on any
/// window. tauri-nspanel's `set_style_mask` keeps the window server's activation in step with the flag
pub(crate) fn make_activating(win: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::NSWindowStyleMask;
        use tauri_nspanel::ManagerExt;
        if let Ok(p) = win.app_handle().get_webview_panel(win.label()) {
            let mask = p.as_panel().styleMask();
            if mask.contains(NSWindowStyleMask::NonactivatingPanel) {
                if let Err(e) = p.set_style_mask(mask - NSWindowStyleMask::NonactivatingPanel) {
                    append_log(&format!("[window] {} still non-activating: {e:?}", win.label()));
                }
            }
        }
    }
    let _ = win;
}

/// The window to bring forward on the release. WebKit and AppKit left the app behind after a press on a window behind
/// another app's (docs/design/reports.md "Coming forward after the press"). An app that came in front during the press
/// (the one a media was dropped on) keeps the front
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn front_after_release(press: Option<Press>, active: bool, front: Option<i32>) -> Option<String> {
    press.filter(|p| !active && p.front == front).map(|p| p.label)
}

#[cfg(target_os = "macos")]
static PRESSED: Mutex<Option<Press>> = Mutex::new(None);

/// Watches the app's left presses and releases (a local monitor, no permission needed); every event goes on unchanged
pub(crate) fn install_front_on_release(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    {
        use block2::RcBlock;
        use objc2::runtime::AnyObject;
        use objc2::{class, msg_send};
        // LeftMouseDown (1) | LeftMouseUp (2)
        let mask: u64 = (1 << 1) | (1 << 2);
        let handle = app.clone();
        let block = RcBlock::new(move |ev: *mut AnyObject| -> *mut AnyObject {
            if ev.is_null() {
                return ev;
            }
            let ty: usize = unsafe { msg_send![ev, type] };
            match ty {
                1 => {
                    step_focus_kept(LeftEdge::Down);
                    let ev_window: *mut AnyObject = unsafe { msg_send![ev, window] };
                    let label = FRONT_ON_RELEASE.lock().unwrap().iter().find(|l| {
                        handle.get_webview_window(l).is_some_and(|w| {
                            w.ns_window().is_ok_and(|p| std::ptr::eq(p as *const AnyObject, ev_window as *const AnyObject))
                        })
                    }).cloned();
                    let nonactivating = {
                        use objc2_app_kit::NSWindowStyleMask;
                        let w = unsafe { (ev_window as *const objc2_app_kit::NSWindow).as_ref() };
                        w.is_some_and(|w| w.styleMask().contains(NSWindowStyleMask::NonactivatingPanel))
                    };
                    let (press, activate) = on_press(label.as_deref(), app_is_active(), front_app(), nonactivating);
                    *PRESSED.lock().unwrap() = press;
                    if let Some(w) = label.as_deref().filter(|_| activate).and_then(|l| handle.get_webview_window(l)) {
                        make_activating(&w);
                        observe_active(&handle);
                        let ns_app: *mut AnyObject = unsafe { msg_send![class!(NSApplication), sharedApplication] };
                        let _: () = unsafe { msg_send![ns_app, activateIgnoringOtherApps: true] };
                        append_log(&format!("[window] {} pressed while inactive, activated", w.label()));
                    }
                }
                2 => {
                    for w in step_focus_kept(LeftEdge::Up).iter().filter_map(|l| handle.get_webview_window(l)) {
                        focus(&w);
                    }
                    let press = PRESSED.lock().unwrap().take();
                    if let Some(label) = front_after_release(press, app_is_active(), front_app()) {
                        if let Some(w) = handle.get_webview_window(&label) {
                            append_log(&format!("[window] {label} brought forward after the press"));
                            focus(&w);
                        }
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
            append_log("[window] front-on-release monitor not installed");
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}

/// The app in front when it isn't this one
#[cfg(target_os = "macos")]
pub(crate) fn front_app() -> Option<i32> {
    use objc2_app_kit::NSWorkspace;
    let front = NSWorkspace::sharedWorkspace().frontmostApplication().map(|a| a.processIdentifier());
    let own = std::process::id() as i32;
    front.filter(|&pid| pid != own)
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn front_app() -> Option<i32> {
    None
}

pub(crate) fn remember_front_app() {
    // Opening again while the settings window is in front keeps the app remembered the first time
    if let Some(pid) = front_app() {
        *PREVIOUS_APP.lock().unwrap() = Some(pid);
        append_log(&format!("[settings-window] front app before opening pid={pid}"));
    }
}

/// When the window closes in floating mode, the app that was in front before comes back. In standard mode the app has
/// its own window in front, so nothing is done (and nothing was remembered)
pub(crate) fn give_front_back() {
    let Some(pid) = PREVIOUS_APP.lock().unwrap().take() else { return };
    give_front_to(pid);
}

pub(crate) fn give_front_to(pid: i32) {
    if current_mode() != WindowMode::Floating {
        return;
    }
    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::{NSApplicationActivationOptions, NSRunningApplication};
        if let Some(app) = NSRunningApplication::runningApplicationWithProcessIdentifier(pid) {
            app.activateWithOptions(NSApplicationActivationOptions::empty());
        }
    }
    let _ = pid;
}

fn schedule_save(app: &AppHandle) {
    let generation = SAVE_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(SAVE_SETTLE_MS));
        if SAVE_GENERATION.load(Ordering::SeqCst) != generation {
            return;
        }
        let h = handle.clone();
        handle
            .run_on_main_thread(move || {
                if let Some(w) = h.get_webview_window(LABEL) {
                    save_frame(&w);
                }
            })
            .ok();
    });
}

fn save_frame(win: &WebviewWindow) {
    if win.is_minimized().unwrap_or(false) || win.is_maximized().unwrap_or(false) || win.is_fullscreen().unwrap_or(false)
    {
        return;
    }
    let (Ok(pos), Ok(size)) = (win.outer_position(), win.inner_size()) else { return };
    let frame = Frame { x: pos.x, y: pos.y, width: size.width, height: size.height };
    let Some(path) = frame_path(win.app_handle()) else { return };
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(json) = serde_json::to_string(&frame) {
        let _ = std::fs::write(path, json);
    }
}

/// The saved size and place; centered on the main display when nothing is saved or the place isn't on any display
fn restore_frame(win: &WebviewWindow) {
    let saved = frame_path(win.app_handle())
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|text| serde_json::from_str::<Frame>(&text).ok());
    if let Some(f) = saved {
        append_log(&format!("[settings-window] saved frame x={} y={} w={} h={}", f.x, f.y, f.width, f.height));
    }
    match saved {
        Some(f) => {
            win.set_size(tauri::PhysicalSize::new(f.width, f.height)).ok();
            if on_any_monitor(win, f.x, f.y) {
                win.set_position(tauri::PhysicalPosition::new(f.x, f.y)).ok();
            } else {
                win.center().ok();
            }
        }
        None => {
            win.center().ok();
        }
    }
}

/// TOMARIGI_SETTINGS_TEST=1 (debug builds only; the verify .app and dev): a self-test for checks where synthetic clicks
/// can't be used, like TOMARIGI_MODE_TEST. It opens the settings window the way the menu item does, opens it again at a
/// section, hides the floating window while the page (`selftest=1`) changes settings through its own controls, then
/// closes the window and opens it again. Each step is logged as `[settings-test]`
fn self_test() -> bool {
    cfg!(debug_assertions) && std::env::var("TOMARIGI_SETTINGS_TEST").is_ok_and(|v| v == "1")
}

fn log_state(step: &str, app: &AppHandle) {
    let count = app.webview_windows().keys().filter(|l| l.as_str() == LABEL).count();
    let Some(win) = app.get_webview_window(LABEL) else {
        #[cfg(target_os = "macos")]
        let front = objc2_app_kit::NSWorkspace::sharedWorkspace()
            .frontmostApplication()
            .map(|a| a.processIdentifier())
            .unwrap_or(0);
        #[cfg(not(target_os = "macos"))]
        let front = 0;
        append_log(&format!("[settings-test] {step}: no settings window, frontPid={front} ownPid={}", std::process::id()));
        return;
    };
    #[cfg(target_os = "macos")]
    let (key, active, policy, front) = unsafe {
        use objc2::runtime::AnyObject;
        use objc2::{class, msg_send};
        use objc2_app_kit::NSWorkspace;
        let ns_app: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
        let active: bool = msg_send![ns_app, isActive];
        let policy: isize = msg_send![ns_app, activationPolicy];
        let key = crate::window::ns_window(&win).map(|n| n.isKeyWindow()).unwrap_or(false);
        let front = NSWorkspace::sharedWorkspace().frontmostApplication().map(|a| a.processIdentifier()).unwrap_or(0);
        (key, active, policy, front)
    };
    #[cfg(not(target_os = "macos"))]
    let (key, active, policy, front) = (win.is_focused().unwrap_or(false), true, 0isize, 0i32);
    let size = win.inner_size().map(|s| format!("{}x{}", s.width, s.height)).unwrap_or_default();
    append_log(&format!(
        "[settings-test] {step}: windows={count} key={key} appActive={active} policy={policy} frontPid={front} ownPid={} size={size} main_visible={}",
        std::process::id(),
        app.get_webview_window("main").and_then(|w| w.is_visible().ok()).unwrap_or(false)
    ));
}

pub(crate) fn start_self_test(app: &AppHandle) {
    if !self_test() {
        return;
    }
    let handle = app.clone();
    std::thread::spawn(move || {
        let step = |wait_ms: u64, name: &'static str, f: fn(&AppHandle)| {
            std::thread::sleep(std::time::Duration::from_millis(wait_ms));
            let h = handle.clone();
            handle
                .run_on_main_thread(move || {
                    f(&h);
                    append_log(&format!("[settings-test] did {name}"));
                })
                .ok();
            std::thread::sleep(std::time::Duration::from_millis(1500));
            let h = handle.clone();
            handle.run_on_main_thread(move || log_state(name, &h)).ok();
        };
        step(4000, "open-from-menu", |h| open(h, None));
        step(1500, "open-again-at-concierge", |h| open(h, Some("concierge")));
        // The page's own test (settings-selftest.ts) runs now, with the floating window hidden
        step(500, "hide-floating", |h| {
            h.get_webview_window("main").map(|w| w.hide());
        });
        // After the page switched the window mode to standard and back to floating: the settings window keeps the focus
        step(19000, "after-page-test", |_| {});
        step(1500, "show-floating", crate::window::show_window);
        step(2000, "close", |h| {
            h.get_webview_window(LABEL).map(|w| w.close());
        });
        step(2000, "reopen", |h| open(h, None));
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_url_names_the_view_and_a_valid_section_only() {
        assert_eq!(base_url(None, false), "index.html?view=settings");
        assert_eq!(base_url(Some("updates"), false), "index.html?view=settings&section=updates");
        assert_eq!(base_url(Some("ai"), true), "index.html?view=settings&section=ai&mock=1");
        assert_eq!(base_url(Some("x&y=1"), false), "index.html?view=settings");
        assert_eq!(base_url(Some(""), false), "index.html?view=settings");
    }

    #[test]
    fn only_the_kept_window_still_key_is_told_again() {
        let v = |ls: &[&str]| ls.iter().map(|l| l.to_string()).collect::<Vec<_>>();
        assert!(rekey_after_active(v(&[]), None).is_empty());
        assert!(rekey_after_active(v(&[]), Some("settings")).is_empty());
        assert_eq!(rekey_after_active(v(&["settings"]), Some("settings")), v(&["settings"]));
        // Another window became key since, or none is (the kept one closed)
        assert!(rekey_after_active(v(&["report-a"]), Some("settings")).is_empty());
        assert!(rekey_after_active(v(&["report-a"]), None).is_empty());
        assert_eq!(rekey_after_active(v(&["report-a", "report-b"]), Some("report-b")), v(&["report-b"]));
    }

    #[test]
    fn a_press_behind_another_app_brings_its_window_forward_on_release_unless_another_app_took_the_front() {
        const TERMINAL: Option<i32> = Some(100);
        const FINDER: Option<i32> = Some(200);
        let press = || on_press(Some("report-a"), false, TERMINAL, false).0;
        // (press, active at the release, front at the release, want)
        let cases: [(Option<Press>, bool, Option<i32>, Option<&str>); 7] = [
            (press(), false, TERMINAL, Some("report-a")),
            // The press itself brought the app forward (the note field)
            (press(), true, None, None),
            // A media dropped on Finder: Finder keeps the front
            (press(), false, FINDER, None),
            // Pressed while the app was in front
            (on_press(Some("report-a"), true, None, false).0, false, TERMINAL, None),
            // Pressed outside the marked windows (the floating panel, another window)
            (on_press(None, false, TERMINAL, false).0, false, TERMINAL, None),
            // No other app in front at the press nor at the release
            (on_press(Some("settings"), false, None, false).0, false, None, Some("settings")),
            // No press seen (a release whose press went to a nested loop)
            (None, false, TERMINAL, None),
        ];
        for (i, (p, active, front, want)) in cases.into_iter().enumerate() {
            assert_eq!(front_after_release(p, active, front).as_deref(), want, "case {i}");
        }
    }

    #[test]
    fn a_press_on_a_non_activating_panel_behind_another_app_activates_the_app_at_once() {
        const TERMINAL: Option<i32> = Some(100);
        // (marked, active, nonactivating, kept for the release, activate now)
        let cases = [
            (Some("report-a"), false, true, false, true),
            (Some("report-a"), false, false, true, false),
            // The app already in front: nothing either way
            (Some("report-a"), true, true, false, false),
            (Some("report-a"), true, false, false, false),
            // Not a marked window (the floating panel is non-activating too)
            (None, false, true, false, false),
        ];
        for (i, (marked, active, nonactivating, kept, activate)) in cases.into_iter().enumerate() {
            let (press, now) = on_press(marked, active, TERMINAL, nonactivating);
            assert_eq!((press.is_some(), now), (kept, activate), "case {i}");
        }
    }

    #[test]
    fn a_kept_focus_runs_at_its_release_and_a_new_press_drops_one_left_over() {
        let v = |ls: &[&str]| ls.iter().map(|l| l.to_string()).collect::<Vec<_>>();
        // (kept, edge, kept after, run now)
        let cases = [
            // The press's own release runs it
            (v(&["report-a"]), LeftEdge::Up, v(&[]), v(&["report-a"])),
            // A media was dragged out: no release came, and the next press drops it
            (v(&["report-a"]), LeftEdge::Down, v(&[]), v(&[])),
            (v(&[]), LeftEdge::Up, v(&[]), v(&[])),
            (v(&[]), LeftEdge::Down, v(&[]), v(&[])),
        ];
        for (i, (kept, edge, after, now)) in cases.into_iter().enumerate() {
            assert_eq!(focus_kept_step(kept, edge), (after, now), "case {i}");
        }
    }

    #[test]
    fn the_first_clicks_focus_waits_for_the_release_while_the_button_is_held() {
        assert!(focus_now(false));
        assert!(!focus_now(true));
    }

    #[test]
    fn every_window_from_the_builder_is_marked_once() {
        mark_front_on_release("report-test-mark");
        mark_front_on_release("report-test-mark");
        let marked = FRONT_ON_RELEASE.lock().unwrap();
        assert_eq!(marked.iter().filter(|l| *l == "report-test-mark").count(), 1);
    }
}
