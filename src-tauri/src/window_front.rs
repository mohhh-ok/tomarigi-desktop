// Bringing the settings and report windows forward and giving them the keys (docs/design/reports.md "The report
// window", the first press, and "One state per window"). Each window built here has one state; `step` gives the
// next state and what to do for each thing that happens to it.

use std::collections::HashMap;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

use crate::append_log;

/// How a window was opened
#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) enum Opened {
    /// The settings window, or a report opened from its line
    ByClick,
    /// A report opened when it came (R17): the app in front then, and whether the window has had the focus since
    ByItself { front_before: Option<i32>, focused: bool },
}

#[derive(Clone, Copy, PartialEq, Debug, Default)]
enum AtRelease {
    #[default]
    Nothing,
    /// Pressed while another app (this pid) was in front: come forward if that app is still in front
    FrontIfStill(Option<i32>),
    /// The first focus, kept for the release
    Focus,
    /// The first focus during a press on a panel's title bar: the panel is made activating with it at the release
    FocusActivating,
    /// A panel pressed on its title bar while the app was inactive: made activating and the app activated at the
    /// release, then focused when its first focus came during the press
    Activate { focus: bool },
}

/// What waits for the app to become active
#[derive(Clone, Copy, PartialEq, Debug, Default)]
struct AtActive {
    /// `focus` waits to show the window and make it key
    show: bool,
    /// It became key while the app wasn't active, so WebKit is told again
    tell_key: bool,
}

#[derive(Clone, Copy, PartialEq, Debug, Default)]
struct Tracked {
    /// None for a window only waiting for the app to become active (the floating window)
    opened: Option<Opened>,
    at_release: AtRelease,
    /// The left button is held since a press on this window's title bar
    title_bar_held: bool,
    at_active: AtActive,
    /// A press brought the app forward from behind this window: closing gives the front back even if the window never
    /// got the focus (a press on its close button)
    took_front: bool,
}

impl Tracked {
    fn is_empty(&self) -> bool {
        *self == Tracked::default()
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
enum WindowKind {
    Ordinary,
    NonactivatingPanel,
}

/// A left press in this window, read from the window and the app at the press
#[derive(Clone, Copy, PartialEq, Debug)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
struct PressedHere {
    kind: WindowKind,
    active: bool,
    front: Option<i32>,
    title_bar: bool,
}

#[derive(Clone, Copy, PartialEq, Debug)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
enum Event {
    Built(Opened),
    /// A left press anywhere in the app: Some when it is in this window
    Press(Option<PressedHere>),
    Release { active: bool, front: Option<i32> },
    Focused { active: bool, button_held: bool },
    FocusAsked { active: bool },
    BecameActive,
    /// After `BecameActive` reached every window: whether this one is the key window now
    KeyRead { key: bool },
    ActiveWaitOver,
    Closed,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Note {
    ActivatedAtPress,
    ActivatedAtRelease,
    FocusKept,
    BroughtForward,
    ShownAnyway,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Action {
    MakeActivating,
    ActivateApp,
    Focus,
    ShowAndKey,
    StartActiveWait,
    TellWebKitKey,
    GiveFrontBack,
    GiveFrontTo(i32),
    Log(Note),
}

fn step(state: Tracked, event: Event) -> (Tracked, Vec<Action>) {
    use Action::*;
    let mut t = state;
    let mut todo = Vec::new();
    match event {
        Event::Built(opened) => t.opened = Some(opened),
        Event::Press(here) => {
            // A release that went to AppKit's dragging loop never came: what that press kept goes
            t.at_release = AtRelease::Nothing;
            t.title_bar_held = here.is_some_and(|p| p.title_bar);
            match here.filter(|p| t.opened.is_some() && !p.active) {
                Some(PressedHere { kind: WindowKind::Ordinary, front, .. }) => t.at_release = AtRelease::FrontIfStill(front),
                // Taking NonactivatingPanel off while the title bar is held stops the window's drag: the window server
                // moves it and AppKit puts it back on the release (tools/panel-drag-probe.swift, 12 and 13)
                Some(PressedHere { kind: WindowKind::NonactivatingPanel, title_bar: true, .. }) => {
                    t.took_front = true;
                    t.at_release = AtRelease::Activate { focus: false };
                }
                // The panel keeps the app inactive through the press, and WebKit made no drag selection then
                Some(PressedHere { kind: WindowKind::NonactivatingPanel, .. }) => {
                    t.took_front = true;
                    todo = vec![MakeActivating, ActivateApp, Log(Note::ActivatedAtPress)]
                }
                None => {}
            }
        }
        Event::Release { active, front } => {
            t.title_bar_held = false;
            match std::mem::take(&mut t.at_release) {
                AtRelease::FrontIfStill(at_press) if !active && at_press == front => {
                    todo = vec![Log(Note::BroughtForward), Focus]
                }
                AtRelease::Focus => todo = vec![Focus],
                AtRelease::FocusActivating => todo = vec![MakeActivating, Focus],
                AtRelease::Activate { focus } => {
                    todo = vec![MakeActivating, ActivateApp, Log(Note::ActivatedAtRelease)];
                    if focus {
                        todo.push(Focus);
                    }
                }
                _ => {}
            }
        }
        Event::Focused { active, button_held } => match t.opened {
            Some(Opened::ByItself { front_before, focused: false }) => {
                t.opened = Some(Opened::ByItself { front_before, focused: true });
                t.at_active.tell_key |= !active;
                // Making the window key and its page the first responder in the middle of a drag cut the drag; on the
                // title bar, so did taking NonactivatingPanel off
                if button_held && t.title_bar_held {
                    t.at_release = match t.at_release {
                        AtRelease::Activate { .. } => AtRelease::Activate { focus: true },
                        _ => AtRelease::FocusActivating,
                    };
                    todo.push(Log(Note::FocusKept));
                } else if button_held {
                    todo.push(MakeActivating);
                    t.at_release = AtRelease::Focus;
                    todo.push(Log(Note::FocusKept));
                } else {
                    todo.push(MakeActivating);
                    todo.push(Focus);
                }
            }
            Some(_) => t.at_active.tell_key |= !active,
            None => {}
        },
        Event::FocusAsked { active: true } => todo = vec![ShowAndKey],
        Event::FocusAsked { active: false } => {
            t.at_active.show = true;
            todo = vec![StartActiveWait, ActivateApp];
        }
        Event::BecameActive => {
            if std::mem::take(&mut t.at_active.show) {
                todo = vec![ShowAndKey];
            }
        }
        Event::KeyRead { key } => {
            if std::mem::take(&mut t.at_active.tell_key) && key {
                todo = vec![TellWebKitKey];
            }
        }
        Event::ActiveWaitOver => {
            if std::mem::take(&mut t.at_active.show) {
                todo = vec![Log(Note::ShownAnyway), ShowAndKey];
            }
        }
        Event::Closed => {
            todo = match t.opened {
                Some(Opened::ByClick) => vec![GiveFrontBack],
                Some(Opened::ByItself { front_before: Some(pid), focused }) if focused || t.took_front => {
                    vec![GiveFrontTo(pid)]
                }
                _ => Vec::new(),
            };
            t = Tracked::default();
        }
    }
    (t, todo)
}

/// Every window with a state, by label
static WINDOWS: Mutex<Option<HashMap<String, Tracked>>> = Mutex::new(None);

/// Steps one window's state; the actions are done by the caller once the lock is let go
fn apply(label: &str, event: Event) -> Vec<Action> {
    let mut guard = WINDOWS.lock().unwrap();
    let windows = guard.get_or_insert_with(HashMap::new);
    let (next, todo) = step(windows.get(label).copied().unwrap_or_default(), event);
    if next.is_empty() {
        windows.remove(label);
    } else {
        windows.insert(label.to_string(), next);
    }
    todo
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn labels() -> Vec<String> {
    WINDOWS.lock().unwrap().as_ref().map(|w| w.keys().cloned().collect()).unwrap_or_default()
}

fn run(app: &AppHandle, label: &str, todo: Vec<Action>) {
    let win = || app.get_webview_window(label);
    for action in todo {
        match action {
            Action::MakeActivating => {
                if let Some(w) = win() {
                    make_activating(&w);
                }
            }
            Action::ActivateApp => activate_app(),
            Action::Focus => {
                if let Some(w) = win() {
                    focus(&w);
                }
            }
            Action::ShowAndKey => {
                if let Some(w) = win() {
                    show_and_key(&w);
                }
            }
            Action::StartActiveWait => start_active_wait(app, label),
            Action::TellWebKitKey => {
                if let Some(w) = win() {
                    tell_webkit_key(&w);
                }
            }
            Action::GiveFrontBack => give_front_back(),
            Action::GiveFrontTo(pid) => give_front_to(pid),
            Action::Log(note) => append_log(&match note {
                Note::ActivatedAtPress => format!("[window] {label} pressed while inactive, activated"),
                Note::ActivatedAtRelease => format!("[window] {label} title bar pressed while inactive, activated at the release"),
                Note::FocusKept => format!("[window] {label} focus kept for the release"),
                Note::BroughtForward => format!("[window] {label} brought forward after the press"),
                // Without the app in front the caret and the mouse cursors don't show in this window
                Note::ShownAnyway => format!("[window] app not in front after {ACTIVE_WAIT_MS} ms, showing {label} anyway"),
            }),
        }
    }
}

/// The only way to build a settings or report window. wry's web view refuses the first press on an inactive window
/// unless `accept_first_mouse` is set, and `tauri.conf.json`'s setting reaches only the window described there
pub(crate) fn build<'a>(
    app: &'a AppHandle,
    label: &str,
    url: String,
    opened: Opened,
    configure: impl FnOnce(WebviewWindowBuilder<'a, tauri::Wry, AppHandle>) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle>,
) -> tauri::Result<WebviewWindow> {
    let builder = WebviewWindowBuilder::new(app, label, WebviewUrl::App(url.into()))
        .accept_first_mouse(true)
        .theme(Some(tauri::Theme::Dark))
        // The pages' own background, so no white shows before they paint
        .background_color(tauri::window::Color(24, 24, 30, 255));
    let win = configure(builder).build()?;
    apply(label, Event::Built(opened));
    let w = win.clone();
    win.on_window_event(move |event| {
        let event = match event {
            WindowEvent::Focused(true) => {
                Event::Focused { active: app_is_active(), button_held: crate::mouse::left_button_held() }
            }
            WindowEvent::Destroyed => {
                forget_lowered(w.label());
                Event::Closed
            }
            _ => return,
        };
        run(w.app_handle(), w.label(), apply(w.label(), event));
    });
    Ok(win)
}

/// The URL `build` gives a window for `page`, to navigate a window already built to another of the app's pages. Tauri
/// resolves `WebviewUrl::App` only inside the builder (its app URL is crate-private), so this follows the same steps:
/// the dev server in a dev build, `frontendDist` when it is a URL, else the app's own scheme
pub(crate) fn app_page_url(app: &AppHandle, page: &str) -> Option<tauri::Url> {
    let build = &app.config().build;
    let dist = match &build.frontend_dist {
        Some(tauri::utils::config::FrontendDist::Url(u)) => Some(u),
        _ => None,
    };
    page_url(tauri::is_dev(), build.dev_url.as_ref(), dist, cfg!(windows), page)
}

fn page_url(
    dev: bool,
    dev_url: Option<&tauri::Url>,
    dist_url: Option<&tauri::Url>,
    http_scheme: bool,
    page: &str,
) -> Option<tauri::Url> {
    let base = match if dev { dev_url } else { dist_url } {
        Some(u) => u.clone(),
        None => (if http_scheme { "http://tauri.localhost" } else { "tauri://localhost" }).parse().ok()?,
    };
    if page == "index.html" {
        Some(base)
    } else {
        base.join(page).ok()
    }
}

/// A report panel hidden to be used again instead of destroyed: closed as for `Destroyed` (docs/design/reports.md
/// "Opening by itself", Closing it)
pub(crate) fn closed(win: &WebviewWindow) {
    // Kept lowered, the hidden window would be put back and ordered in when its full-screen window goes
    level_normal(win);
    run(win.app_handle(), win.label(), apply(win.label(), Event::Closed));
}

/// A kept report panel shown again: its state starts anew, as for a window just built
pub(crate) fn reopened(win: &WebviewWindow, opened: Opened) {
    if let Some(windows) = WINDOWS.lock().unwrap().as_mut() {
        windows.remove(win.label());
    }
    run(win.app_handle(), win.label(), apply(win.label(), Event::Built(opened)));
}

/// Focuses the window again once it is on screen and its page has started: right after building, macOS sometimes left
/// the key window where it was (observed with the self-test)
pub(crate) fn focus_later(app: &AppHandle, label: &str) {
    let label = label.to_string();
    on_main_later(app, std::time::Duration::from_millis(250), move |app| {
        if let Some(w) = app.get_webview_window(&label) {
            focus(&w);
        }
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
    // Before the app is activated: activating it takes the user to the Space its window is on
    to_space_in_view(win);
    run(win.app_handle(), win.label(), apply(win.label(), Event::FocusAsked { active: app_is_active() }));
}

/// A window built hidden doesn't give its page the keyboard (wry does that only for a window built visible), so the
/// page is made the first responder too
fn show_and_key(win: &WebviewWindow) {
    level_normal(win);
    win.show().ok();
    win.set_focus().ok();
    AsRef::<tauri::Webview>::as_ref(win).set_focus().ok();
}

/// macOS may refuse to bring the app forward (no user action, or the user is typing in another app); the window is
/// shown then anyway, so it never stays hidden
const ACTIVE_WAIT_MS: u64 = 500;

fn start_active_wait(app: &AppHandle, label: &str) {
    let label = label.to_string();
    on_main_later(app, std::time::Duration::from_millis(ACTIVE_WAIT_MS), move |app| {
        run(app, &label, apply(&label, Event::ActiveWaitOver))
    });
}

#[cfg(target_os = "macos")]
pub(crate) fn app_is_active() -> bool {
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    let ns_app: *mut AnyObject = unsafe { msg_send![class!(NSApplication), sharedApplication] };
    unsafe { msg_send![ns_app, isActive] }
}

/// Windows and Linux have no app to activate before a window: the window takes the focus itself
#[cfg(not(target_os = "macos"))]
pub(crate) fn app_is_active() -> bool {
    true
}

pub(crate) fn activate_app() {
    #[cfg(target_os = "macos")]
    {
        use objc2::runtime::AnyObject;
        use objc2::{class, msg_send};
        let ns_app: *mut AnyObject = unsafe { msg_send![class!(NSApplication), sharedApplication] };
        let _: () = unsafe { msg_send![ns_app, activateIgnoringOtherApps: true] };
    }
}

/// Takes `NonactivatingPanel` off a window made a non-activating panel, so a press on it activates the app as on any
/// window. tauri-nspanel's `set_style_mask` keeps the window server's activation in step with the flag
fn make_activating(win: &WebviewWindow) {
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

/// Posts `NSWindowDidBecomeKeyNotification` again for a window that is already key, which WebKit listens to before it
/// reads `isKeyWindow` again. Not `resignKeyWindow` and back: Apple's docs say never to call it directly
fn tell_webkit_key(win: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    {
        use objc2::runtime::AnyObject;
        use objc2_foundation::{NSNotificationCenter, NSString};
        let Ok(ptr) = win.ns_window() else { return };
        let object = unsafe { &*(ptr as *const AnyObject) };
        let name = NSString::from_str("NSWindowDidBecomeKeyNotification");
        unsafe { NSNotificationCenter::defaultCenter().postNotificationName_object(&name, Some(object)) };
        append_log(&format!("[window] {} keyed before the app was active, told again", win.label()));
    }
    let _ = win;
}

#[cfg(target_os = "macos")]
pub(crate) fn is_key(win: &WebviewWindow) -> bool {
    crate::native_window::ns_window(win).is_some_and(|n| n.isKeyWindow())
}

/// What a report window is checked after
#[cfg(any(target_os = "macos", test))]
#[derive(Clone, Copy, PartialEq, Debug)]
enum After {
    Click,
    CameForward,
}

#[cfg(any(target_os = "macos", test))]
#[derive(Clone, Copy, PartialEq, Debug)]
struct Repair {
    /// The window isn't the key window though it was just clicked: keys go to another window of the app
    make_key: bool,
    focus_page: bool,
}

/// `may_take`: the app is active, no button is held, the window is shown and no dialog (a file picker) has the keys
#[cfg(any(target_os = "macos", test))]
fn input_repair(after: After, may_take: bool, key: bool, page_has_keys: bool) -> Repair {
    let make_key = may_take && !key && after == After::Click;
    Repair { make_key, focus_page: may_take && (key || make_key) && !page_has_keys }
}

/// Whether a dialog that runs over the whole app (a file picker's `runModal`) is open
#[cfg(target_os = "macos")]
fn app_modal_open() -> bool {
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    let ns_app: *mut AnyObject = unsafe { msg_send![class!(NSApplication), sharedApplication] };
    let modal: *mut AnyObject = unsafe { msg_send![ns_app, modalWindow] };
    !modal.is_null()
}

/// TOMARIGI_SHOT_ON_FILE=<path> (debug builds only): each time a file is put at that path it is taken away, and what
/// the web view of each report window and of the settings shows is written to `<the path the file holds>-<window>.tiff`,
/// and Hatobumi's menu bar icon to `…-icon.tiff`. `screencapture` from
/// `ssh` isn't allowed on the check machine; an app may always draw its own web view (tools/README.md "report-app-shot.sh")
#[cfg(all(debug_assertions, target_os = "macos"))]
pub(crate) fn shot_on_file_from_env(app: &AppHandle) {
    let app = app.clone();
    // Seen between being made and being written, the file is still empty
    crate::on_file_from_env("TOMARIGI_SHOT_ON_FILE", |out| !out.trim().is_empty(), move |out| {
        for (label, win) in app.webview_windows() {
            if is_report(&label) || label == crate::settings_window::LABEL {
                shot_page(&win, format!("{}-{label}.tiff", out.trim()));
            }
        }
        if crate::this_app::is_hatobumi() {
            crate::hatobumi::menu::shot_icon(&app, format!("{}-icon.tiff", out.trim()));
        }
    });
}

#[cfg(all(debug_assertions, target_os = "macos"))]
fn shot_page(win: &WebviewWindow, out: String) {
    use objc2::{msg_send, runtime::AnyObject};
    use objc2_foundation::NSData;
    let _ = win.with_webview(move |webview| {
        let page = webview.inner().cast::<AnyObject>();
        let done = block2::RcBlock::new(move |image: *mut AnyObject, _error: *mut AnyObject| {
            let written = if image.is_null() {
                false
            } else {
                let data: Option<objc2::rc::Retained<NSData>> = unsafe { msg_send![image, TIFFRepresentation] };
                data.is_some_and(|d| std::fs::write(&out, d.to_vec()).is_ok())
            };
            append_log(&format!("[window] shot (TOMARIGI_SHOT_ON_FILE) written={written}"));
        });
        let none: *const AnyObject = std::ptr::null();
        let _: () = unsafe { msg_send![page, takeSnapshotWithConfiguration: none, completionHandler: &*done] };
    });
}

// A window can stay key across app activation, with the window or its container receiving keys instead of WebKit.
// Recheck inside the main-thread callback: another window may have become key in the meantime.
#[cfg(target_os = "macos")]
fn restore_report_input(win: &WebviewWindow, after: After) {
    use objc2_app_kit::NSView;
    if !is_report(win.label()) {
        return;
    }
    let label = win.label().to_string();
    let _ = win.with_webview(move |webview| {
        // Tauri lends the WKWebView (an NSView subclass) for the duration of this callback.
        let Some(page) = (unsafe { webview.inner().cast::<NSView>().as_ref() }) else { return };
        let Some(window) = page.window() else { return };
        let page_has_keys = window.firstResponder().is_some_and(|responder| {
            responder.downcast_ref::<NSView>().is_some_and(|view| view.isDescendantOf(page))
        });
        let key = window.isKeyWindow();
        let may_take = app_is_active()
            && !crate::mouse::left_button_held()
            && window.isVisible()
            && window.attachedSheet().is_none()
            && !app_modal_open();
        let repair = input_repair(after, may_take, key, page_has_keys);
        if repair.make_key {
            window.makeKeyAndOrderFront(None);
            append_log(&format!("[window] {label} clicked but not key, made key={}", window.isKeyWindow()));
        }
        if repair.focus_page && !window.makeFirstResponder(Some(page)) {
            append_log("[window] report webview could not take keyboard focus");
        }
    });
}

/// Whether a key press for the window `to` went astray: another of the app's windows is the key window
#[cfg(any(target_os = "macos", test))]
fn is_astray(key: Option<&str>, to: Option<&str>) -> bool {
    matches!((key, to), (Some(key), Some(to)) if key != to)
}

/// Makes the key window key anew. The window server can go on sending the keys to the floating window after AppKit made
/// another window key (docs/design/reports.md "Typing in a report (#69)"), and AppKit does nothing when asked to make the
/// window it has as key the key window, so `other` is made key between
#[cfg(target_os = "macos")]
fn key_anew(key: &objc2_app_kit::NSWindow, other: &objc2_app_kit::NSWindow) {
    let responder = key.firstResponder();
    other.makeKeyWindow();
    key.makeKeyWindow();
    key.makeFirstResponder(responder.as_deref());
}

/// Sets the keys right for a window just brought to the Space in view, before anything is typed. Not while a button is
/// held (it would cut a drag), and only in floating mode: an ordinary main window may be on another Space.
/// `take_astray_key` is left for those
#[cfg(target_os = "macos")]
fn key_anew_once_brought(app: &AppHandle, win: &WebviewWindow) {
    let in_background = (crate::report_host::get().in_background)();
    if !in_background || !app_is_active() || !is_key(win) || crate::mouse::left_button_held() {
        return;
    }
    let main = app.get_webview_window("main").filter(|m| m.label() != win.label());
    if let (Some(key), Some(main)) = (crate::native_window::ns_window(win), main.as_ref().and_then(crate::native_window::ns_window)) {
        key_anew(key, main);
    }
}

/// The key window when a key press came for another of the app's windows (`to`), made key anew: it gets the press
#[cfg(target_os = "macos")]
fn take_astray_key(
    app: &AppHandle,
    to: *mut objc2::runtime::AnyObject,
) -> Option<objc2::rc::Retained<objc2_app_kit::NSWindow>> {
    use objc2::Message;
    let windows = app.webview_windows();
    let key = windows.iter().find(|(_, w)| is_key(w));
    let to = windows.iter().find(|(_, w)| crate::mouse::is_window(to, w));
    if !is_astray(key.map(|(l, _)| l.as_str()), to.map(|(l, _)| l.as_str())) {
        return None;
    }
    let ((key_label, key), (to_label, to)) = (key?, to?);
    let (key, to) = (crate::native_window::ns_window(key)?, crate::native_window::ns_window(to)?);
    key_anew(key, to);
    append_log(&format!("[window] a key came for {to_label} while {key_label} is key, {key_label} made key again"));
    Some(key.retain())
}

/// Watches the app's left presses and releases and the app becoming active (macOS; once, at startup)
pub(crate) fn install(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    {
        use crate::mouse::{add_local_monitor, MouseKind};
        let handle = app.clone();
        add_local_monitor(&[MouseKind::LeftDown, MouseKind::LeftUp], "front-on-release", move |ev| {
            let (active, front) = (app_is_active(), front_app());
            let labels = labels();
            let here = match ev.kind {
                MouseKind::LeftDown => {
                    let kind = if ev.in_nonactivating_panel() { WindowKind::NonactivatingPanel } else { WindowKind::Ordinary };
                    labels
                        .iter()
                        .find(|l| handle.get_webview_window(l).is_some_and(|w| ev.is_in(&w)))
                        .map(|l| (l.clone(), PressedHere { kind, active, front, title_bar: ev.in_title_bar() }))
                }
                _ => None,
            };
            for label in &labels {
                let event = match ev.kind {
                    MouseKind::LeftDown => {
                        Event::Press(here.as_ref().filter(|(l, _)| l == label).map(|(_, p)| *p))
                    }
                    _ => Event::Release { active, front },
                };
                run(&handle, label, apply(label, event));
            }
            if matches!(ev.kind, MouseKind::LeftUp) && !ev.in_title_bar() {
                let mut reports = labels.iter().filter(|l| is_report(l)).filter_map(|l| handle.get_webview_window(l));
                if let Some(win) = reports.find(|w| ev.is_in(w)) {
                    restore_report_input(&win, After::Click);
                }
            }
        });
        let handle = app.clone();
        crate::mouse::on_key_down("astray-keys", move |window| take_astray_key(&handle, window));
        observe_active(app);
        let handle = app.clone();
        crate::mouse::on_left_press_in_other_apps("report-behind", move || lower_later(&handle));
        observe_other_app_active(app);
        observe_space_changed(app);
    }
    let _ = app;
}

/// A window on screen, front to back
#[derive(Clone, Copy, PartialEq, Debug)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
struct OnScreen {
    number: i64,
    pid: i32,
    layer: i64,
    /// x, y, width, height in screen points
    bounds: (i64, i64, i64, i64),
    /// Drawn by the desktop (the wallpaper or the desktop's icons) at or below `DESKTOP_ICON_LAYER`
    desktop: bool,
}

/// `kCGDesktopIconWindowLevel`: the desktop's windows are at it or below
const DESKTOP_ICON_LAYER: i64 = -2147483603;

/// The apps whose windows at the desktop's layers are the desktop: the wallpaper (`WallpaperAgent`, the Dock before
/// it) and the desktop's icons (Finder). WindowManager and the window server have windows there on a full-screen Space too
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const DESKTOP_APPS: &[&str] = &["com.apple.wallpaper.agent", "com.apple.dock", "com.apple.finder"];

/// A display, in the same points as a window's bounds
#[derive(Clone, Copy, PartialEq, Debug)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
struct Screen {
    /// x, y, width, height, the menu bar included
    frame: (i64, i64, i64, i64),
    /// The menu bar's height
    menu_bar: i64,
    /// The height of the camera housing at the top (`NSScreen.safeAreaInsets.top`), 0 without one: there a full-screen
    /// window may start below it
    housing: i64,
    /// The desktop (its wallpaper or icons) is on screen on this display: the Space in view there isn't a full-screen one
    desktop_shown: bool,
}

impl Screen {
    /// A full-screen window fills the display, or the part below the menu bar or the camera housing when the menu bar
    /// stays in full screen. A window zoomed to fill the screen has the same bounds when the Dock is hidden or at a side
    /// (and the whole display when the menu bar hides too), so none counts while the desktop shows on the display
    fn filled_by(&self, b: (i64, i64, i64, i64)) -> bool {
        let (x, y, w, h) = self.frame;
        let below = |top: i64| top > 0 && b == (x, y + top, w, h - top);
        !self.desktop_shown && (b == self.frame || below(self.menu_bar) || below(self.housing))
    }

    fn contains(&self, b: (i64, i64, i64, i64)) -> bool {
        let (x, y, w, h) = self.frame;
        x <= b.0 && y <= b.1 && b.0 + b.2 <= x + w && b.1 + b.3 <= y + h
    }
}

/// The displays, each marked with whether a desktop window covering it is on screen
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn with_desktop(screens: &[Screen], order: &[OnScreen]) -> Vec<Screen> {
    screens
        .iter()
        .map(|s| Screen {
            desktop_shown: order.iter().any(|w| w.desktop && w.layer <= DESKTOP_ICON_LAYER && w.bounds == s.frame),
            ..*s
        })
        .collect()
}

/// The report windows in front of a full-screen window of the app in front on the same display, each with that window:
/// on a full-screen app's Space macOS keeps the full-screen window under every other app's window, so a press there
/// doesn't put them behind it (docs/design/reports.md "Going behind a full-screen app's window"). Any other window of
/// the front app comes in front of them by itself, so only a full-screen one counts
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn windows_to_lower(order: &[OnScreen], screens: &[Screen], reports: &[i64], front: Option<i32>) -> Vec<(i64, OnScreen)> {
    let Some(front) = front else { return Vec::new() };
    let full_screen_under = |w: &OnScreen, r: &OnScreen| {
        w.pid == front && w.layer == 0 && screens.iter().any(|s| s.filled_by(w.bounds) && s.contains(r.bounds))
    };
    order
        .iter()
        .enumerate()
        .filter(|(_, r)| r.layer == 0 && reports.contains(&r.number))
        .filter_map(|(i, r)| {
            let behind = order[i + 1..].iter().find(|w| full_screen_under(w, r))?;
            // Behind one of the front app's full-screen windows already: that one is the window on top of it
            let in_front = order[..i].iter().any(|w| full_screen_under(w, r));
            (!in_front).then_some((r.number, *behind))
        })
        .collect()
}

/// A lowered window goes back when the window it went behind is no longer on screen as it was: closed, or out of full
/// screen (its bounds changed). Still there as it was: the user came back to the full-screen Space
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn back_from_lowered(order: &[OnScreen], behind: OnScreen) -> bool {
    !order.iter().any(|w| w.number == behind.number && w.bounds == behind.bounds)
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn is_report(label: &str) -> bool {
    label.starts_with(crate::report_windows::PREFIX)
}

/// The lowered report windows by label, each with the window it went behind
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
static LOWERED: Mutex<Option<HashMap<String, OnScreen>>> = Mutex::new(None);

/// A margin chosen to wait for the window server's order, which changes a while after the press or the activation
#[cfg(target_os = "macos")]
const LOWER_AFTER: std::time::Duration = std::time::Duration::from_millis(200);

/// At the Space change notice a window hasn't moved to the new Space yet
#[cfg(target_os = "macos")]
const SPACE_SETTLED_AFTER: std::time::Duration = std::time::Duration::from_millis(500);

/// How long a report window stays on every Space when it is brought to the Space in view: taken off at once, a panel
/// goes back to the Space it was last on
#[cfg(target_os = "macos")]
const ON_EVERY_SPACE_FOR: std::time::Duration = std::time::Duration::from_millis(500);

pub(crate) fn on_main_later(app: &AppHandle, after: std::time::Duration, f: impl FnOnce(&AppHandle) + Send + 'static) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(after);
        let h = app.clone();
        app.run_on_main_thread(move || f(&h)).ok();
    });
}

/// Which time each window was last put on every Space, by label: only the last time's end takes it off, so a window
/// shown again within `ON_EVERY_SPACE_FOR` stays on every Space for the whole of its own time
#[cfg(any(target_os = "macos", test))]
#[derive(Default)]
struct EverySpace(std::collections::BTreeMap<String, u64>);

#[cfg(any(target_os = "macos", test))]
impl EverySpace {
    fn begin(&mut self, label: &str) -> u64 {
        let turn = self.0.entry(label.to_string()).or_default();
        *turn += 1;
        *turn
    }

    fn is_last(&self, label: &str, turn: u64) -> bool {
        self.0.get(label) == Some(&turn)
    }
}

#[cfg(target_os = "macos")]
static EVERY_SPACE: Mutex<EverySpace> = Mutex::new(EverySpace(std::collections::BTreeMap::new()));

/// Puts a window on every Space for `ON_EVERY_SPACE_FOR`, so showing it (and activating the app) brings it to the
/// Space in view instead of taking the user to the Space it is on
pub(crate) fn on_every_space_briefly(win: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    if let Some(ns) = crate::native_window::ns_window(win) {
        use objc2_app_kit::NSWindowCollectionBehavior as B;
        ns.setCollectionBehavior(ns.collectionBehavior() | B::CanJoinAllSpaces);
        let label = win.label().to_string();
        let turn = EVERY_SPACE.lock().unwrap().begin(&label);
        on_main_later(win.app_handle(), ON_EVERY_SPACE_FOR, move |app| {
            if !EVERY_SPACE.lock().unwrap().is_last(&label, turn) {
                return;
            }
            let Some(win) = app.get_webview_window(&label) else { return };
            if let Some(ns) = crate::native_window::ns_window(&win) {
                ns.setCollectionBehavior(ns.collectionBehavior() & !B::CanJoinAllSpaces);
            }
            key_anew_once_brought(app, &win);
        });
    }
    let _ = win;
}

/// A report window on another Space (left behind a full-screen app, or shown there before) is brought to the Space in
/// view when the app brings it forward
fn to_space_in_view(win: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    if is_report(win.label()) && crate::native_window::ns_window(win).is_some_and(|n| n.isVisible() && !n.isOnActiveSpace()) {
        on_every_space_briefly(win);
        append_log(&format!("[window] {} brought to the Space in view", win.label()));
    }
    let _ = win;
}

#[cfg(target_os = "macos")]
fn lower_later(app: &AppHandle) {
    if app.webview_windows().keys().any(|l| is_report(l)) {
        on_main_later(app, LOWER_AFTER, lower_report_windows);
    }
}

#[cfg(target_os = "macos")]
fn lower_report_windows(app: &AppHandle) {
    let front = front_app();
    let reports: Vec<(String, WebviewWindow, i64)> = app
        .webview_windows()
        .into_iter()
        .filter(|(l, _)| is_report(l))
        // Only on the Space in view: while the Space changes the window list still has the windows of the Space being
        // left, and a window lowered then would be kept as behind another Space's window
        .filter_map(|(l, w)| {
            let n = crate::native_window::ns_window(&w).filter(|n| n.isVisible() && n.isOnActiveSpace())?.windowNumber() as i64;
            Some((l, w, n))
        })
        .collect();
    if reports.is_empty() {
        return;
    }
    let numbers: Vec<i64> = reports.iter().map(|r| r.2).collect();
    let order = on_screen_order();
    let screens = with_desktop(&screens(), &order);
    for (n, behind) in windows_to_lower(&order, &screens, &numbers, front) {
        let Some((label, w, _)) = reports.iter().find(|r| r.2 == n) else { continue };
        if let Some(ns) = crate::native_window::ns_window(w) {
            ns.setLevel(-1);
            LOWERED.lock().unwrap().get_or_insert_with(HashMap::new).insert(label.clone(), behind);
            append_log(&format!("[window] {label} lowered behind {}'s window {}", behind.pid, behind.number));
        }
    }
}

/// Lowered windows on the Space in view whose full-screen window is gone go back to the normal level, behind the
/// windows there
#[cfg(target_os = "macos")]
fn restore_after_space_changed(app: &AppHandle) {
    let lowered: Vec<(String, OnScreen)> =
        LOWERED.lock().unwrap().as_ref().map(|m| m.iter().map(|(l, b)| (l.clone(), *b)).collect()).unwrap_or_default();
    if lowered.is_empty() {
        return;
    }
    let order = on_screen_order();
    for (label, behind) in lowered {
        let Some(w) = app.get_webview_window(&label) else {
            forget_lowered(&label);
            continue;
        };
        let Some(ns) = crate::native_window::ns_window(&w) else { continue };
        if !ns.isVisible() {
            // orderBack would put a closed window on screen again
            level_normal(&w);
        } else if ns.isOnActiveSpace() && back_from_lowered(&order, behind) {
            level_normal(&w);
            ns.orderBack(None);
            append_log(&format!("[window] {label} back behind the windows of the Space in view"));
        }
    }
}

/// Whether the window was lowered. `LOWERED` is the one record of it: the level is set to -1 only with an entry there
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn forget_lowered(label: &str) -> bool {
    LOWERED.lock().unwrap().as_mut().is_some_and(|m| m.remove(label).is_some())
}

/// Back to the ordinary level, wherever the app brings a report window forward
pub(crate) fn level_normal(win: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    if forget_lowered(win.label()) {
        if let Some(ns) = crate::native_window::ns_window(win) {
            ns.setLevel(0);
            append_log(&format!("[window] {} level back to normal", win.label()));
        }
    }
    let _ = win;
}

/// The windows on screen front to back, as `tools/window-spaces.swift … order` reads them. Number, pid, layer and
/// bounds only: reading a window's name would need the screen-recording permission
#[cfg(target_os = "macos")]
fn on_screen_order() -> Vec<OnScreen> {
    use objc2::msg_send;
    use objc2::runtime::AnyObject;
    use objc2_foundation::NSString;
    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGWindowListCopyWindowInfo(option: u32, relative_to: u32) -> *mut AnyObject;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        fn CFRelease(cf: *const std::ffi::c_void);
    }
    const ON_SCREEN_ONLY: u32 = 1 << 0;
    // With the desktop's windows: whether the desktop shows tells a full-screen Space
    let list = unsafe { CGWindowListCopyWindowInfo(ON_SCREEN_ONLY, 0) };
    if list.is_null() {
        return Vec::new();
    }
    let key = NSString::from_str;
    let (number, pid, layer, bounds) = (key("kCGWindowNumber"), key("kCGWindowOwnerPID"), key("kCGWindowLayer"), key("kCGWindowBounds"));
    let (x, y, width, height) = (key("X"), key("Y"), key("Width"), key("Height"));
    let get = |d: *mut AnyObject, k: &NSString| -> *mut AnyObject { unsafe { msg_send![d, objectForKey: k] } };
    let read = |d: *mut AnyObject, k: &NSString| -> Option<i64> {
        let v = get(d, k);
        (!v.is_null()).then(|| unsafe { msg_send![v, longLongValue] })
    };
    let desktop_app = |pid: i32| {
        u32::try_from(pid)
            .ok()
            .and_then(crate::focus::sb::bundle_id_of)
            .is_some_and(|id| DESKTOP_APPS.contains(&id.as_str()))
    };
    let count: usize = unsafe { msg_send![list, count] };
    let order = (0..count)
        .filter_map(|i| {
            let d: *mut AnyObject = unsafe { msg_send![list, objectAtIndex: i] };
            let b = get(d, &bounds);
            let b = if b.is_null() { (0, 0, 0, 0) } else {
                (read(b, &x)?, read(b, &y)?, read(b, &width)?, read(b, &height)?)
            };
            let (pid, layer) = (read(d, &pid)? as i32, read(d, &layer)?);
            let desktop = layer <= DESKTOP_ICON_LAYER && desktop_app(pid);
            Some(OnScreen { number: read(d, &number)?, pid, layer, bounds: b, desktop })
        })
        .collect();
    unsafe { CFRelease(list as *const std::ffi::c_void) };
    order
}

/// The displays, in the window server's points (origin at the top left of the main display, y downward) as
/// `on_screen_order`'s bounds; AppKit's frames have their origin at the bottom left
#[cfg(target_os = "macos")]
fn screens() -> Vec<Screen> {
    use objc2::runtime::{AnyObject, Sel};
    use objc2::{class, msg_send, sel};
    use objc2_foundation::{NSEdgeInsets, NSRect};
    let screens: *mut AnyObject = unsafe { msg_send![class!(NSScreen), screens] };
    let Some(screens) = (unsafe { screens.as_ref() }) else { return Vec::new() };
    let count: usize = unsafe { msg_send![screens, count] };
    let frames: Vec<(NSRect, f64, f64)> = (0..count)
        .map(|i| {
            let screen: *mut AnyObject = unsafe { msg_send![screens, objectAtIndex: i] };
            let frame: NSRect = unsafe { msg_send![screen, frame] };
            let visible: NSRect = unsafe { msg_send![screen, visibleFrame] };
            let menu_bar = (frame.origin.y + frame.size.height) - (visible.origin.y + visible.size.height);
            // safeAreaInsets came in macOS 12
            let has_insets: bool = unsafe { msg_send![screen, respondsToSelector: sel!(safeAreaInsets) as Sel] };
            let top = if has_insets {
                let insets: NSEdgeInsets = unsafe { msg_send![screen, safeAreaInsets] };
                insets.top
            } else {
                0.0
            };
            (frame, menu_bar, top)
        })
        .collect();
    let Some(main_height) = frames.first().map(|(f, _, _)| f.size.height) else { return Vec::new() };
    frames
        .iter()
        .map(|(f, menu_bar, top)| Screen {
            frame: (
                f.origin.x.round() as i64,
                (main_height - f.origin.y - f.size.height).round() as i64,
                f.size.width.round() as i64,
                f.size.height.round() as i64,
            ),
            menu_bar: menu_bar.round() as i64,
            housing: top.round() as i64,
            desktop_shown: false,
        })
        .collect()
}

#[cfg(target_os = "macos")]
fn observe(center: &objc2_foundation::NSNotificationCenter, name: &str, on: impl Fn() + 'static) {
    use block2::RcBlock;
    use objc2_foundation::{NSNotification, NSString};
    use std::ptr::NonNull;
    let block = RcBlock::new(move |_: NonNull<NSNotification>| on());
    let name = NSString::from_str(name);
    let observer = unsafe { center.addObserverForName_object_queue_usingBlock(Some(&name), None, None, &block) };
    // Kept for the app's life
    std::mem::forget(observer);
}

#[cfg(target_os = "macos")]
fn observe_workspace(name: &str, on: impl Fn() + 'static) {
    observe(&objc2_app_kit::NSWorkspace::sharedWorkspace().notificationCenter(), name, on);
}

/// Another app coming in front ("Open this session", the bird's jump, ⌘Tab)
#[cfg(target_os = "macos")]
fn observe_other_app_active(app: &AppHandle) {
    let handle = app.clone();
    observe_workspace("NSWorkspaceDidActivateApplicationNotification", move || lower_later(&handle));
}

/// The Space in view changed: a full-screen Space closed (its app left full screen or closed the window), or the user
/// went to another Space. Lowering is done here too: an activation that takes the user to a full-screen app's Space
/// (⌘Tab) comes before the Space changes, so at `LOWER_AFTER` the report windows there aren't on the Space in view yet.
/// Put back first and lowered after, in one step, so a window whose full-screen window is gone isn't lowered again
#[cfg(target_os = "macos")]
fn observe_space_changed(app: &AppHandle) {
    let handle = app.clone();
    observe_workspace("NSWorkspaceActiveSpaceDidChangeNotification", move || {
        on_main_later(&handle, SPACE_SETTLED_AFTER, |app| {
            restore_after_space_changed(app);
            lower_report_windows(app);
        })
    });
}

/// The app becoming active doesn't put a lowered report window back: the settings window opened on the desktop would
/// bring it above the full-screen window it went behind. It goes back where the app brings it forward
/// (`level_normal`) or when that window is gone (`restore_after_space_changed`)
#[cfg(target_os = "macos")]
fn observe_active(app: &AppHandle) {
    let handle = app.clone();
    observe(&objc2_foundation::NSNotificationCenter::defaultCenter(), "NSApplicationDidBecomeActiveNotification", move || {
        for label in labels() {
            run(&handle, &label, apply(&label, Event::BecameActive));
        }
        // Read after every waiting window was shown and made key
        for label in labels() {
            let key_window = handle.get_webview_window(&label).filter(is_key);
            run(&handle, &label, apply(&label, Event::KeyRead { key: key_window.is_some() }));
            if let Some(win) = key_window {
                restore_report_input(&win, After::CameForward);
            }
        }
    });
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

/// The app that was in front when a window was opened by a click in floating mode (its pid), brought back on close
static PREVIOUS_APP: Mutex<Option<i32>> = Mutex::new(None);

pub(crate) fn remember_front_app() {
    // Opening again while the window is in front keeps the app remembered the first time
    if let Some(pid) = front_app() {
        *PREVIOUS_APP.lock().unwrap() = Some(pid);
        append_log(&format!("[settings-window] front app before opening pid={pid}"));
    }
}

/// When a window closes in floating mode, the app that was in front before comes back. In standard mode the app has
/// its own window in front, so nothing is done (and nothing was remembered)
fn give_front_back() {
    let Some(pid) = PREVIOUS_APP.lock().unwrap().take() else { return };
    give_front_to(pid);
}

/// In both modes: a report window opened by itself and then pressed gives the front back to the app in front when it
/// opened, so the app's own window isn't left in front of it (docs/design/reports.md "Opening by itself", R17)
fn give_front_to(pid: i32) {
    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::{NSApplicationActivationOptions, NSRunningApplication};
        if let Some(app) = NSRunningApplication::runningApplicationWithProcessIdentifier(pid) {
            app.activateWithOptions(NSApplicationActivationOptions::empty());
        }
    }
    let _ = pid;
}

#[cfg(test)]
mod tests {
    use super::*;
    use Action::*;

    const TERMINAL: Option<i32> = Some(100);
    const FINDER: Option<i32> = Some(200);

    fn url(s: &str) -> tauri::Url {
        s.parse().unwrap()
    }

    #[test]
    fn a_window_shown_again_is_taken_off_every_space_only_by_its_last_time() {
        let mut e = EverySpace::default();
        let first = e.begin("report-1");
        assert!(e.is_last("report-1", first));
        let second = e.begin("report-1");
        assert!(!e.is_last("report-1", first), "the first time's end comes during the second");
        assert!(e.is_last("report-1", second));
        e.begin("report-2");
        assert!(e.is_last("report-1", second), "another window's time is its own");
    }

    #[test]
    fn a_page_url_is_on_the_origin_a_built_window_gets() {
        let dev = url("http://localhost:4842");
        let page = "index.html?view=report&id=a";
        let at = |d, h| page_url(d, Some(&dev), None, h, page).map(|u| u.to_string());
        assert_eq!(at(true, false).as_deref(), Some("http://localhost:4842/index.html?view=report&id=a"));
        assert_eq!(at(false, false).as_deref(), Some("tauri://localhost/index.html?view=report&id=a"));
        assert_eq!(at(false, true).as_deref(), Some("http://tauri.localhost/index.html?view=report&id=a"));
        let dist = url("https://example.com/app/");
        assert_eq!(
            page_url(false, Some(&dev), Some(&dist), false, page).map(|u| u.to_string()).as_deref(),
            Some("https://example.com/app/index.html?view=report&id=a")
        );
        assert_eq!(page_url(true, None, None, false, page).map(|u| u.to_string()).as_deref(), at(false, false).as_deref());
        assert_eq!(page_url(true, Some(&dev), None, false, "index.html"), Some(dev.clone()));
    }

    #[test]
    fn reports_never_take_a_page_url_from_a_window() {
        let src = include_str!("reports.rs");
        assert!(!src.contains(".url()"), "reports.rs reads a window's URL: build it with app_page_url");
    }

    fn tracked(opened: Opened) -> Tracked {
        Tracked { opened: Some(opened), ..Tracked::default() }
    }

    /// Steps through `events`, the actions of each
    fn run_steps(state: Tracked, events: &[Event]) -> (Tracked, Vec<Vec<Action>>) {
        let mut state = state;
        let mut all = Vec::new();
        for e in events {
            let (next, todo) = step(state, *e);
            state = next;
            all.push(todo);
        }
        (state, all)
    }

    #[derive(Clone, Copy, PartialEq, Debug)]
    enum Pressed {
        NotTracked,
        Ordinary,
        Panel,
    }

    #[derive(Clone, Copy, PartialEq, Debug)]
    enum Released {
        Active,
        SameFront,
        OtherFront,
        NoReleaseThenPress,
    }

    #[test]
    fn only_a_key_page_that_lost_the_keyboard_needs_focus_after_a_press_or_activation() {
        let none = Repair { make_key: false, focus_page: false };
        for after in [After::Click, After::CameForward] {
            for key in [false, true] {
                for page_has_keys in [false, true] {
                    assert_eq!(input_repair(after, false, key, page_has_keys), none, "{after:?} {key} {page_has_keys}");
                    let want = match (after, key) {
                        (_, true) => Repair { make_key: false, focus_page: !page_has_keys },
                        (After::Click, false) => Repair { make_key: true, focus_page: !page_has_keys },
                        (After::CameForward, false) => none,
                    };
                    assert_eq!(input_repair(after, true, key, page_has_keys), want, "{after:?} {key} {page_has_keys}");
                }
            }
        }
    }

    #[test]
    fn a_key_is_astray_only_when_another_of_the_apps_windows_is_key() {
        for (key, to, want) in [
            (Some("report-1"), Some("main"), true),
            (Some("settings"), Some("main"), true),
            (Some("report-1"), Some("report-1"), false),
            // Typed in the floating window itself
            (Some("main"), Some("main"), false),
            // A dialog of the system has the keys, or the press is for one
            (None, Some("main"), false),
            (Some("report-1"), None, false),
            (None, None, false),
        ] {
            assert_eq!(is_astray(key, to), want, "{key:?} {to:?}");
        }
    }

    #[test]
    fn press_and_release_follow_the_table_for_every_combination() {
        let unfocused = Opened::ByItself { front_before: TERMINAL, focused: false };
        const ACT: &[Action] = &[MakeActivating, ActivateApp, Log(Note::ActivatedAtPress)];
        const FRONT: &[Action] = &[Log(Note::BroughtForward), Focus];
        // (pressed window, app active at the press, released) -> (at the press, at the release)
        let table: &[(Pressed, bool, Released, &[Action], &[Action])] = &[
            (Pressed::NotTracked, true, Released::Active, &[], &[]),
            (Pressed::NotTracked, true, Released::SameFront, &[], &[]),
            (Pressed::NotTracked, true, Released::OtherFront, &[], &[]),
            (Pressed::NotTracked, true, Released::NoReleaseThenPress, &[], &[]),
            (Pressed::NotTracked, false, Released::Active, &[], &[]),
            (Pressed::NotTracked, false, Released::SameFront, &[], &[]),
            (Pressed::NotTracked, false, Released::OtherFront, &[], &[]),
            (Pressed::NotTracked, false, Released::NoReleaseThenPress, &[], &[]),
            (Pressed::Ordinary, true, Released::Active, &[], &[]),
            (Pressed::Ordinary, true, Released::SameFront, &[], &[]),
            (Pressed::Ordinary, true, Released::OtherFront, &[], &[]),
            (Pressed::Ordinary, true, Released::NoReleaseThenPress, &[], &[]),
            // The press itself brought the app forward (the note field)
            (Pressed::Ordinary, false, Released::Active, &[], &[]),
            (Pressed::Ordinary, false, Released::SameFront, &[], FRONT),
            // A media dropped on Finder: Finder keeps the front
            (Pressed::Ordinary, false, Released::OtherFront, &[], &[]),
            (Pressed::Ordinary, false, Released::NoReleaseThenPress, &[], &[]),
            (Pressed::Panel, true, Released::Active, &[], &[]),
            (Pressed::Panel, true, Released::SameFront, &[], &[]),
            (Pressed::Panel, true, Released::OtherFront, &[], &[]),
            (Pressed::Panel, true, Released::NoReleaseThenPress, &[], &[]),
            (Pressed::Panel, false, Released::Active, ACT, &[]),
            (Pressed::Panel, false, Released::SameFront, ACT, &[]),
            (Pressed::Panel, false, Released::OtherFront, ACT, &[]),
            (Pressed::Panel, false, Released::NoReleaseThenPress, ACT, &[]),
        ];
        let mut seen = Vec::new();
        for pressed in [Pressed::NotTracked, Pressed::Ordinary, Pressed::Panel] {
            for active in [true, false] {
                for released in
                    [Released::Active, Released::SameFront, Released::OtherFront, Released::NoReleaseThenPress]
                {
                    seen.push((pressed, active, released));
                }
            }
        }
        assert_eq!(seen.len(), table.len());
        for &(pressed, active, released, at_press, at_release) in table {
            let case = (pressed, active, released);
            assert!(seen.contains(&case), "{case:?} twice");
            seen.retain(|c| *c != case);
            let (state, kind) = match pressed {
                Pressed::NotTracked => (Tracked::default(), WindowKind::Ordinary),
                Pressed::Ordinary => (tracked(Opened::ByClick), WindowKind::Ordinary),
                Pressed::Panel => (tracked(unfocused), WindowKind::NonactivatingPanel),
            };
            let front = if active { None } else { TERMINAL };
            let press = Event::Press(Some(PressedHere { kind, active, front, title_bar: false }));
            let end = match released {
                Released::Active => Event::Release { active: true, front: None },
                Released::SameFront => Event::Release { active: false, front },
                Released::OtherFront => Event::Release { active: false, front: FINDER },
                // The release ended in AppKit's dragging loop; a press elsewhere, then its release
                Released::NoReleaseThenPress => Event::Press(None),
            };
            let (state, todo) = run_steps(state, &[press, end, Event::Release { active: false, front }]);
            assert_eq!(todo[0], at_press, "{case:?} at the press");
            assert_eq!(todo[1], at_release, "{case:?} at the release");
            assert!(todo[2].is_empty(), "{case:?} a later release");
            assert_eq!(state.at_release, AtRelease::Nothing, "{case:?}");
        }
        assert!(seen.is_empty(), "missing {seen:?}");
    }

    #[test]
    fn no_other_app_in_front_at_the_press_nor_at_the_release_is_the_same_front() {
        let press = Event::Press(Some(PressedHere { kind: WindowKind::Ordinary, active: false, front: None, title_bar: false }));
        let (_, todo) = run_steps(tracked(Opened::ByClick), &[press, Event::Release { active: false, front: None }]);
        assert_eq!(todo[1], vec![Log(Note::BroughtForward), Focus]);
    }

    #[derive(Clone, Copy, PartialEq, Debug)]
    enum Win {
        ByItselfUnfocused,
        ByItselfFocused,
        ByClick,
    }

    #[test]
    fn the_first_focus_follows_the_table_for_every_combination() {
        // (window, app active, left button held) -> (actions now, tell_key, kept, actions at the release)
        let table: &[(Win, bool, bool, &[Action], bool, AtRelease, &[Action])] = &[
            (Win::ByItselfUnfocused, false, true, &[MakeActivating, Log(Note::FocusKept)], true, AtRelease::Focus, &[Focus]),
            (Win::ByItselfUnfocused, false, false, &[MakeActivating, Focus], true, AtRelease::Nothing, &[]),
            (Win::ByItselfUnfocused, true, true, &[MakeActivating, Log(Note::FocusKept)], false, AtRelease::Focus, &[Focus]),
            (Win::ByItselfUnfocused, true, false, &[MakeActivating, Focus], false, AtRelease::Nothing, &[]),
            (Win::ByItselfFocused, false, true, &[], true, AtRelease::Nothing, &[]),
            (Win::ByItselfFocused, false, false, &[], true, AtRelease::Nothing, &[]),
            (Win::ByItselfFocused, true, true, &[], false, AtRelease::Nothing, &[]),
            (Win::ByItselfFocused, true, false, &[], false, AtRelease::Nothing, &[]),
            (Win::ByClick, false, true, &[], true, AtRelease::Nothing, &[]),
            (Win::ByClick, false, false, &[], true, AtRelease::Nothing, &[]),
            (Win::ByClick, true, true, &[], false, AtRelease::Nothing, &[]),
            (Win::ByClick, true, false, &[], false, AtRelease::Nothing, &[]),
        ];
        let mut seen = Vec::new();
        for w in [Win::ByItselfUnfocused, Win::ByItselfFocused, Win::ByClick] {
            for active in [false, true] {
                for held in [true, false] {
                    seen.push((w, active, held));
                }
            }
        }
        assert_eq!(seen.len(), table.len());
        for &(w, active, held, now, tell_key, kept, at_release) in table {
            let case = (w, active, held);
            assert!(seen.contains(&case), "{case:?} twice");
            seen.retain(|c| *c != case);
            let opened = match w {
                Win::ByItselfUnfocused => Opened::ByItself { front_before: TERMINAL, focused: false },
                Win::ByItselfFocused => Opened::ByItself { front_before: TERMINAL, focused: true },
                Win::ByClick => Opened::ByClick,
            };
            let (state, todo) = step(tracked(opened), Event::Focused { active, button_held: held });
            assert_eq!(todo, now, "{case:?}");
            assert_eq!(state.at_active.tell_key, tell_key, "{case:?}");
            assert_eq!(state.at_release, kept, "{case:?}");
            if w == Win::ByItselfUnfocused {
                assert_eq!(state.opened, Some(Opened::ByItself { front_before: TERMINAL, focused: true }), "{case:?}");
            }
            // The kept focus runs at the release whatever the app and the front are then, once
            let (_, released) = run_steps(state, &[Event::Release { active: true, front: FINDER }]);
            assert_eq!(released[0], at_release, "{case:?} at the release");
            // ...and a press drops it
            let (state, _) = run_steps(state, &[Event::Press(None)]);
            assert_eq!(state.at_release, AtRelease::Nothing, "{case:?} after a press");
        }
        assert!(seen.is_empty(), "missing {seen:?}");
    }

    #[test]
    fn a_first_click_behind_another_app_gets_its_focus_once_at_the_release() {
        // The panel pressed while inactive, then its first focus while the button is held
        let opened = Opened::ByItself { front_before: TERMINAL, focused: false };
        let press = Event::Press(Some(PressedHere { kind: WindowKind::NonactivatingPanel, active: false, front: TERMINAL, title_bar: false }));
        let (_, todo) = run_steps(
            tracked(opened),
            &[press, Event::Focused { active: false, button_held: true }, Event::Release { active: false, front: TERMINAL }],
        );
        assert_eq!(todo[2], vec![Focus]);
        // An ordinary window kept for coming forward and then for its first focus: one focus
        let opened = Opened::ByItself { front_before: TERMINAL, focused: false };
        let press = Event::Press(Some(PressedHere { kind: WindowKind::Ordinary, active: false, front: TERMINAL, title_bar: false }));
        let (_, todo) = run_steps(
            tracked(opened),
            &[press, Event::Focused { active: false, button_held: true }, Event::Release { active: false, front: TERMINAL }],
        );
        assert_eq!(todo[2], vec![Focus]);
    }

    #[test]
    fn a_panel_held_by_its_title_bar_is_changed_only_at_the_release() {
        let unfocused = Opened::ByItself { front_before: TERMINAL, focused: false };
        let title = |active, front| {
            Event::Press(Some(PressedHere { kind: WindowKind::NonactivatingPanel, active, front, title_bar: true }))
        };
        let held = Event::Focused { active: false, button_held: true };
        let release = Event::Release { active: false, front: TERMINAL };
        let activate = vec![MakeActivating, ActivateApp, Log(Note::ActivatedAtRelease)];
        // From behind another app, with its first focus during the drag: nothing until the release, then all of it
        let (state, todo) = run_steps(tracked(unfocused), &[title(false, TERMINAL), held, release]);
        assert_eq!(todo[0], vec![]);
        assert_eq!(todo[1], vec![Log(Note::FocusKept)]);
        assert_eq!(todo[2], [activate.clone(), vec![Focus]].concat());
        assert!(state.took_front && !state.title_bar_held);
        // Without a focus during the press
        let (_, todo) = run_steps(tracked(unfocused), &[title(false, TERMINAL), release]);
        assert_eq!(todo[1], activate);
        // With the app active: the first focus during the drag waits too
        let (_, todo) = run_steps(tracked(unfocused), &[title(true, None), held, release]);
        assert_eq!(todo[1], vec![Log(Note::FocusKept)]);
        assert_eq!(todo[2], vec![MakeActivating, Focus]);
        // A release lost in the dragging loop: the next press drops what was kept
        let (state, todo) = run_steps(tracked(unfocused), &[title(false, TERMINAL), Event::Press(None)]);
        assert_eq!(todo[1], vec![]);
        assert_eq!(state.at_release, AtRelease::Nothing);
        assert!(!state.title_bar_held);
    }

    #[test]
    fn focus_shows_now_with_the_app_active_and_otherwise_waits_for_it() {
        let (state, todo) = step(tracked(Opened::ByClick), Event::FocusAsked { active: true });
        assert_eq!((todo, state.at_active.show), (vec![ShowAndKey], false));
        let (waiting, todo) = step(tracked(Opened::ByClick), Event::FocusAsked { active: false });
        assert_eq!((todo, waiting.at_active.show), (vec![StartActiveWait, ActivateApp], true));
        // Shown when the app becomes active, and not again at the end of the wait
        let (state, todo) = run_steps(waiting, &[Event::BecameActive, Event::ActiveWaitOver]);
        assert_eq!(todo, vec![vec![ShowAndKey], vec![]]);
        assert!(!state.at_active.show);
        // The app never came forward: shown at the end of the wait, once
        let (_, todo) = run_steps(waiting, &[Event::ActiveWaitOver, Event::ActiveWaitOver, Event::BecameActive]);
        assert_eq!(todo, vec![vec![Log(Note::ShownAnyway), ShowAndKey], vec![], vec![]]);
    }

    #[test]
    fn a_window_keyed_while_inactive_is_told_again_only_if_still_key() {
        let keyed = |opened| step(tracked(opened), Event::Focused { active: false, button_held: false }).0;
        let k = keyed(Opened::ByClick);
        // (kept, key once the app is active) -> told
        for (state, key, want) in [
            (k, true, vec![TellWebKitKey]),
            // Another window became key since
            (k, false, vec![]),
            (tracked(Opened::ByClick), true, vec![]),
            (tracked(Opened::ByClick), false, vec![]),
        ] {
            let (after, todo) = step(state, Event::KeyRead { key });
            assert_eq!(todo, want, "{state:?} key={key}");
            assert!(!after.at_active.tell_key);
        }
    }

    #[test]
    fn a_window_only_waiting_for_the_app_has_no_state_once_shown() {
        let (waiting, _) = step(Tracked::default(), Event::FocusAsked { active: false });
        assert_eq!(waiting.opened, None);
        let (after, _) = step(waiting, Event::BecameActive);
        assert!(after.is_empty());
        // A press in it is a press in no tracked window
        let press = Event::Press(Some(PressedHere { kind: WindowKind::NonactivatingPanel, active: false, front: TERMINAL, title_bar: false }));
        assert!(step(waiting, press).1.is_empty());
    }

    #[test]
    fn closing_gives_the_front_back_as_the_window_was_opened_and_drops_its_state() {
        // (opened, a press brought the app forward from behind it) -> closing gives the front to
        let cases = [
            (Opened::ByClick, false, vec![GiveFrontBack]),
            (Opened::ByClick, true, vec![GiveFrontBack]),
            (Opened::ByItself { front_before: TERMINAL, focused: true }, false, vec![GiveFrontTo(100)]),
            (Opened::ByItself { front_before: TERMINAL, focused: true }, true, vec![GiveFrontTo(100)]),
            // Never clicked into: it took nothing
            (Opened::ByItself { front_before: TERMINAL, focused: false }, false, vec![]),
            // Its close button pressed from behind: the press took the front, so it goes back
            (Opened::ByItself { front_before: TERMINAL, focused: false }, true, vec![GiveFrontTo(100)]),
            (Opened::ByItself { front_before: None, focused: true }, false, vec![]),
            (Opened::ByItself { front_before: None, focused: false }, true, vec![]),
        ];
        for (opened, took_front, want) in cases {
            let mut state = tracked(opened);
            state.at_release = AtRelease::Focus;
            state.at_active = AtActive { show: true, tell_key: true };
            state.took_front = took_front;
            let (after, todo) = step(state, Event::Closed);
            assert_eq!(todo, want, "{opened:?} took_front={took_front}");
            assert!(after.is_empty(), "{opened:?}");
        }
    }

    #[test]
    fn a_press_on_the_panel_from_behind_then_its_close_gives_the_front_back() {
        let opened = Opened::ByItself { front_before: TERMINAL, focused: false };
        let press = Event::Press(Some(PressedHere { kind: WindowKind::NonactivatingPanel, active: false, front: TERMINAL, title_bar: false }));
        let (_, todo) = run_steps(tracked(opened), &[press, Event::Closed]);
        assert_eq!(todo[1], vec![GiveFrontTo(100)]);
        // Pressed while the app was already in front: the press took nothing
        let press = Event::Press(Some(PressedHere { kind: WindowKind::NonactivatingPanel, active: true, front: None, title_bar: false }));
        let (_, todo) = run_steps(tracked(opened), &[press, Event::Closed]);
        assert!(todo[1].is_empty());
    }

    const OWN: i32 = 1;
    const TEXT_EDIT: i32 = 2;
    const OTHER: i32 = 3;
    /// A full-screen window on the M2 (1600x900, the menu bar 30 high and kept in full screen)
    const FULL: (i64, i64, i64, i64) = (0, 30, 1600, 870);
    /// A full-screen Space: no desktop shows
    const SCREEN: Screen = Screen { frame: (0, 0, 1600, 900), menu_bar: 30, housing: 0, desktop_shown: false };
    /// A second display to the right of the first
    const RIGHT: Screen = Screen { frame: (1600, 0, 1920, 1080), menu_bar: 30, housing: 0, desktop_shown: false };

    fn win(number: i64, pid: i32, layer: i64) -> OnScreen {
        OnScreen { number, pid, layer, bounds: (200, 100, 800, 600), desktop: false }
    }

    #[test]
    fn report_windows_in_front_of_the_front_apps_window_are_lowered() {
        let bird = win(10, OWN, 25);
        let report = win(11, OWN, 0);
        let report2 = win(12, OWN, 0);
        let lowered = win(13, OWN, -1);
        let text_edit = OnScreen { bounds: FULL, ..win(20, TEXT_EDIT, 0) };
        let text_edit_menu = win(21, TEXT_EDIT, 24);
        let other = win(30, OTHER, 0);
        let reports = [11, 12, 13];
        // (order front to back, app in front) -> lowered, each behind TextEdit's full-screen window
        let table: &[(&[OnScreen], Option<i32>, &[i64])] = &[
            // Above a full-screen TextEdit after it was pressed
            (&[bird, report, text_edit], Some(TEXT_EDIT), &[11]),
            (&[bird, report, report2, text_edit], Some(TEXT_EDIT), &[11, 12]),
            // Behind it already (the desktop's Space)
            (&[bird, text_edit, report], Some(TEXT_EDIT), &[]),
            // In front of another app's window, but behind the front app's
            (&[other, report, text_edit], Some(TEXT_EDIT), &[11]),
            (&[report, other], Some(TEXT_EDIT), &[]),
            // The front app's window of another layer doesn't count
            (&[text_edit_menu, report, text_edit], Some(TEXT_EDIT), &[11]),
            // Already lowered
            (&[lowered, text_edit], Some(TEXT_EDIT), &[]),
            // This app in front
            (&[report, text_edit], None, &[]),
            (&[], Some(TEXT_EDIT), &[]),
            // A window of the front app that doesn't cover the report: the next Space's window while the Space changes
            (&[report, OnScreen { bounds: (283, 488, 660, 409), ..win(22, TEXT_EDIT, 0) }], Some(TEXT_EDIT), &[]),
            // The full-screen app's title bar, a thin window of its own, in front of the report
            (&[OnScreen { bounds: (0, 30, 1600, 32), ..win(23, TEXT_EDIT, 0) }, report, text_edit], Some(TEXT_EDIT), &[11]),
            // A full-screen window of the front app in front of the report, another one behind it
            (&[text_edit, report, OnScreen { number: 24, ..text_edit }], Some(TEXT_EDIT), &[]),
            // A window that fills neither the display nor the part below the menu bar
            (&[report, OnScreen { bounds: (0, 30, 1596, 868), ..win(25, TEXT_EDIT, 0) }], Some(TEXT_EDIT), &[]),
            // A full-screen window on the other display
            (&[OnScreen { bounds: (1800, 100, 800, 600), ..report }, text_edit], Some(TEXT_EDIT), &[]),
        ];
        for (order, front, want) in table {
            let got = windows_to_lower(order, &[SCREEN, RIGHT], &reports, *front);
            assert_eq!(got.iter().map(|(n, _)| *n).collect::<Vec<_>>(), want.to_vec(), "{order:?} front={front:?}");
            assert!(got.iter().all(|(_, behind)| *behind == text_edit), "{order:?}");
        }
        assert!(is_report("report-1") && !is_report("main") && !is_report("settings"));
    }

    #[test]
    fn full_screen_is_a_window_filling_a_display_where_no_desktop_shows() {
        let report = win(11, OWN, 0);
        let at = |bounds| OnScreen { bounds, ..win(20, TEXT_EDIT, 0) };
        let desktop = Screen { desktop_shown: true, ..SCREEN };
        // The menu bar hidden in full screen, or always (then zoomed windows fill the display too)
        let no_menu_bar = Screen { menu_bar: 0, ..SCREEN };
        let notched = Screen { frame: (0, 0, 1512, 982), menu_bar: 37, housing: 32, desktop_shown: false };
        // (the front app's window behind the report, display) -> lowered
        let table: &[(OnScreen, Screen, bool)] = &[
            // Full screen, the menu bar kept above it (the M2)
            (at(FULL), SCREEN, true),
            // Zoomed to the part below the menu bar with the Dock hidden: the same bounds, but the desktop shows
            (at(FULL), desktop, false),
            // Full screen with the menu bar hidden: the whole display
            (at(SCREEN.frame), no_menu_bar, true),
            (at(SCREEN.frame), Screen { desktop_shown: true, ..no_menu_bar }, false),
            // Zoomed with the Dock showing at the bottom
            (at((0, 30, 1600, 800)), SCREEN, false),
            // A camera housing: below it, below the menu bar, or the whole display
            (at((0, 32, 1512, 950)), notched, true),
            (at((0, 37, 1512, 945)), notched, true),
            (at(notched.frame), notched, true),
            (at((0, 37, 1512, 880)), notched, false),
            (at((0, 32, 1512, 950)), Screen { desktop_shown: true, ..notched }, false),
            // Without a camera housing the part below it isn't full screen
            (at((0, 32, 1512, 950)), Screen { housing: 0, ..notched }, false),
        ];
        for &(behind, screen, want) in table {
            let got = windows_to_lower(&[report, behind], &[screen], &[11], Some(TEXT_EDIT));
            assert_eq!(!got.is_empty(), want, "{behind:?} {screen:?}");
        }
        // On the second display, behind a full-screen window there
        let right = OnScreen { bounds: RIGHT.frame, ..win(30, TEXT_EDIT, 0) };
        let on_right = OnScreen { bounds: (1800, 100, 800, 600), ..report };
        assert_eq!(windows_to_lower(&[on_right, right], &[SCREEN, RIGHT], &[11], Some(TEXT_EDIT)), vec![(11, right)]);
    }

    #[test]
    fn the_desktop_shows_where_a_desktop_window_covers_the_display() {
        let at = |layer, bounds, desktop| OnScreen { number: 1, pid: 9, layer, bounds, desktop };
        let whole = SCREEN.frame;
        // Windows at the desktop's layers: only the wallpaper's and Finder's say the desktop is shown
        let wallpaper = at(-2147483625, whole, true);
        let icons = at(DESKTOP_ICON_LAYER, whole, true);
        let window_manager = at(-2147483624, whole, false);
        let window_server = at(-2147483626, whole, false);
        // (windows on screen) -> the desktop shows on the first display, and on the second
        let table: &[(&[OnScreen], bool, bool)] = &[
            (&[icons, window_manager, wallpaper, window_server], true, false),
            (&[wallpaper], true, false),
            (&[icons], true, false),
            // A full-screen Space: WindowManager's and the window server's only
            (&[window_manager, window_server], false, false),
            // A desktop app's window above the desktop's layers (a Finder window)
            (&[at(0, whole, true)], false, false),
            (&[at(-2147483625, (0, 0, 1600, 76), true)], false, false),
            (&[at(-2147483625, RIGHT.frame, true)], false, true),
        ];
        for (order, first, second) in table {
            let got = with_desktop(&[SCREEN, RIGHT], order);
            assert_eq!((got[0].desktop_shown, got[1].desktop_shown), (*first, *second), "{order:?}");
        }
    }

    #[test]
    fn a_lowered_window_comes_back_once_its_full_screen_window_is_gone_or_changed() {
        let behind = OnScreen { bounds: FULL, ..win(20, TEXT_EDIT, 0) };
        let terminal = win(40, OTHER, 0);
        let lowered = win(11, OWN, -1);
        // (order on screen after the Space changed) -> back
        let table: &[(&[OnScreen], bool)] = &[
            // Back on the full-screen Space: stays lowered
            (&[behind, lowered], false),
            // The full-screen window closed: the desktop's windows
            (&[terminal, lowered], true),
            // Out of full screen: the same window, other bounds
            (&[OnScreen { bounds: (165, 64, 830, 512), ..behind }, terminal, lowered], true),
            (&[], true),
        ];
        for (order, want) in table {
            assert_eq!(back_from_lowered(order, behind), *want, "{order:?}");
        }
    }

    #[test]
    fn a_closed_window_leaves_no_label_in_the_map() {
        let label = "report-test-closed";
        apply(label, Event::Built(Opened::ByClick));
        apply(label, Event::Built(Opened::ByClick));
        assert_eq!(labels().iter().filter(|l| *l == label).count(), 1);
        apply(label, Event::Closed);
        assert!(!labels().iter().any(|l| l == label));
    }
}
