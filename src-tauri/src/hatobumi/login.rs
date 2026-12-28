// Starting at login (docs/design/reports-app.md "Starting at login (A8)"). The system holds whether it is on: nothing of
// it is kept in the settings
use tauri::plugin::TauriPlugin;
use tauri::{AppHandle, Wry};
use tauri_plugin_autostart::ManagerExt;

use crate::{append_log, this_app};

/// What the login entry starts the app with: no window opens then
const AT_LOGIN: &str = "--at-login";

pub(crate) fn plugin() -> TauriPlugin<Wry> {
    tauri_plugin_autostart::Builder::new().app_name(this_app::get().app.name).arg(AT_LOGIN).build()
}

pub(super) fn started_at_login() -> bool {
    std::env::args().any(|a| a == AT_LOGIN)
}

/// A dev or verify build would leave an entry for a file that goes away
fn offered() -> bool {
    !cfg!(debug_assertions) && this_app::get().build.is_empty()
}

/// null where this build doesn't offer it
#[tauri::command]
pub(crate) fn login_start(app: AppHandle) -> Option<bool> {
    offered().then(|| app.autolaunch().is_enabled().unwrap_or(false))
}

/// What the system has after it
#[tauri::command]
pub(crate) fn login_start_set(app: AppHandle, on: bool) -> Result<bool, String> {
    if !offered() {
        return Err("not offered in this build".into());
    }
    let entry = app.autolaunch();
    let done = if on { entry.enable() } else { entry.disable() };
    append_log(&format!("[login] set on={on}: {done:?}"));
    done.and_then(|()| entry.is_enabled()).map_err(|e| e.to_string())
}

/// An entry that is on but names another path, as the app was moved, is written again
pub(super) fn refresh(app: &AppHandle) {
    if !offered() || !app.autolaunch().is_enabled().unwrap_or(false) || names_this_app() {
        return;
    }
    append_log(&format!("[login] the entry is written again: {:?}", app.autolaunch().enable()));
}

/// macOS tells the user of an entry each time its file is written, so there it is looked at first
#[cfg(target_os = "macos")]
fn names_this_app() -> bool {
    let entry = crate::home().join("Library/LaunchAgents").join(format!("{}.plist", this_app::get().app.name));
    let (Ok(text), Ok(exe)) = (std::fs::read_to_string(entry), std::env::current_exe().and_then(|p| p.canonicalize())) else {
        return false;
    };
    names(&text, &exe.to_string_lossy())
}

#[cfg(not(target_os = "macos"))]
fn names_this_app() -> bool {
    false
}

#[cfg(target_os = "macos")]
fn names(plist: &str, exe: &str) -> bool {
    let escaped = exe.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    plist.contains(&format!("<string>{escaped}</string>"))
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::names;

    #[test]
    fn an_entry_names_the_app_only_by_its_whole_path() {
        let plist = "<array><string>/Applications/A &amp; B/Hatobumi.app/Contents/MacOS/hatobumi</string><string>--at-login</string></array>";
        assert!(names(plist, "/Applications/A & B/Hatobumi.app/Contents/MacOS/hatobumi"));
        assert!(!names(plist, "/Hatobumi.app/Contents/MacOS/hatobumi"));
    }
}
