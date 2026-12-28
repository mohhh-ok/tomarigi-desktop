// Starting at login (docs/design/reports-app.md "Starting at login (A8)"). The system holds whether it is on: nothing of
// it is kept in the settings
use std::path::{Path, PathBuf};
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

/// An entry that is on but whose program is gone, as the app was moved, is written again for this one
pub(super) fn refresh(app: &AppHandle) {
    if !offered() || !app.autolaunch().is_enabled().unwrap_or(false) {
        return;
    }
    let Ok(here) = std::env::current_exe().and_then(|p| p.canonicalize()) else { return };
    if takes_over(entry_program().as_deref(), &here, Path::exists) {
        append_log(&format!("[login] the entry is written again: {:?}", app.autolaunch().enable()));
    }
}

/// Not while the program it names is there: another copy opened once would take the entry, and may be gone by the next
/// login. Nor for a copy in a place that goes away itself (a disk image, macOS's quarantine)
fn takes_over(named: Option<&Path>, here: &Path, there: impl Fn(&Path) -> bool) -> bool {
    let passing = here.starts_with("/Volumes") || here.components().any(|c| c.as_os_str() == "AppTranslocation");
    !passing && !named.is_some_and(there)
}

// The program the entry starts, read from what the auto-launch crate writes

#[cfg(target_os = "macos")]
fn entry_program() -> Option<PathBuf> {
    let entry = crate::home().join("Library/LaunchAgents").join(format!("{}.plist", this_app::get().app.name));
    in_plist(&std::fs::read_to_string(entry).ok()?)
}

#[cfg(target_os = "linux")]
fn entry_program() -> Option<PathBuf> {
    let entry = crate::home().join(".config/autostart").join(format!("{}.desktop", this_app::get().app.name));
    in_desktop_entry(&std::fs::read_to_string(entry).ok()?)
}

#[cfg(target_os = "windows")]
fn entry_program() -> Option<PathBuf> {
    // Turned on while run as administrator, it is the machine's
    [windows_registry::CURRENT_USER, windows_registry::LOCAL_MACHINE].into_iter().find_map(|root| {
        let run = root.open(r"SOFTWARE\Microsoft\Windows\CurrentVersion\Run").ok()?;
        in_command_line(&run.get_string(this_app::get().app.name).ok()?)
    })
}

#[cfg(any(target_os = "macos", test))]
fn in_plist(text: &str) -> Option<PathBuf> {
    let arguments = text.split_once("<key>ProgramArguments</key>")?.1;
    let program = arguments.split_once("<string>")?.1.split_once("</string>")?.0;
    Some(program.replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&").into())
}

#[cfg(any(target_os = "linux", test))]
fn in_desktop_entry(text: &str) -> Option<PathBuf> {
    let exec = text.lines().find_map(|l| l.strip_prefix("Exec="))?;
    let Some(quoted) = exec.strip_prefix('"') else {
        return exec.split(' ').next().map(|p| p.replace("%%", "%").into());
    };
    // Escaped twice: as a value of the file, then inside the quotes
    let value = quoted.replace(r"\\", r"\");
    let mut program = String::new();
    let mut chars = value.chars();
    loop {
        match chars.next()? {
            '"' => return Some(program.replace("%%", "%").into()),
            '\\' => program.push(chars.next()?),
            c => program.push(c),
        }
    }
}

#[cfg(any(target_os = "windows", test))]
fn in_command_line(text: &str) -> Option<PathBuf> {
    Some(text.strip_prefix('"')?.split_once('"')?.0.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    const INSTALLED: &str = "/Applications/Hatobumi.app/Contents/MacOS/hatobumi";
    const ON_THE_IMAGE: &str = "/Volumes/Hatobumi/Hatobumi.app/Contents/MacOS/hatobumi";

    #[test]
    fn the_entry_stays_while_the_program_it_names_is_there() {
        let there = |p: &Path| p == Path::new(INSTALLED);
        // The first is also the app after an update, which is put in the same place
        for here in [INSTALLED, ON_THE_IMAGE, "/Users/a/Downloads/Hatobumi.app/Contents/MacOS/hatobumi"] {
            assert!(!takes_over(Some(Path::new(INSTALLED)), Path::new(here), there), "{here}");
        }
    }

    #[test]
    fn a_moved_app_takes_the_entry_over_unless_its_place_goes_away() {
        let gone = |_: &Path| false;
        let old = Some(Path::new(INSTALLED));
        assert!(takes_over(old, Path::new("/Users/a/Applications/Hatobumi.app/Contents/MacOS/hatobumi"), gone));
        assert!(takes_over(None, Path::new(INSTALLED), gone), "an entry that names no program");
        assert!(!takes_over(old, Path::new(ON_THE_IMAGE), gone));
        let quarantined = "/private/var/folders/x/T/AppTranslocation/1-2/d/Hatobumi.app/Contents/MacOS/hatobumi";
        assert!(!takes_over(old, Path::new(quarantined), gone));
    }

    #[test]
    fn the_program_is_read_from_what_each_system_keeps() {
        let plist = "<key>Label</key>\n<string>Hatobumi</string>\n<key>ProgramArguments</key>\n<array><string>/Applications/A &amp; B/hatobumi</string><string>--at-login</string></array>";
        assert_eq!(in_plist(plist), Some("/Applications/A & B/hatobumi".into()));
        let desktop = |exec: &str| in_desktop_entry(&format!("[Desktop Entry]\nName=Hatobumi\nExec={exec}\nTerminal=false"));
        assert_eq!(desktop("/opt/100%%/hatobumi --at-login"), Some("/opt/100%/hatobumi".into()));
        assert_eq!(desktop(r#""/home/a/My \\$ Apps/a\\\\b" --at-login"#), Some(r"/home/a/My $ Apps/a\b".into()));
        assert_eq!(in_command_line(r#""C:\Program Files\Hatobumi\hatobumi.exe" --at-login"#), Some(r"C:\Program Files\Hatobumi\hatobumi.exe".into()));
    }
}
