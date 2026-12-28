// ---- Menu bar icon ----

use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

use crate::settings_window;
use crate::updater::{check_now, install_now, UpdateStatus};
use crate::window::{switch_mode, toggle_window, WindowMode};

/// The "floating window / standard window" items in the menu bar menu. The check marks are reset on every mode change
pub(crate) struct ModeMenu {
    pub(crate) floating: CheckMenuItem<tauri::Wry>,
    pub(crate) normal: CheckMenuItem<tauri::Wry>,
}

/// The "Read aloud" item and the value the settings last reported (set_voice_menu). The setting itself stays in the
/// WebView's IndexedDB (voiceEnabled in src/lib/settings-store.ts; src/perch/voice-menu.ts)
struct VoiceMenu {
    item: CheckMenuItem<tauri::Wry>,
    state: VoiceState,
}

/// What a click on the "Read aloud" item switches to: the opposite of the value the settings last reported, rather
/// than the item's own check mark, so a click before or during a report doesn't depend on how the menu toggles it
#[derive(Default)]
struct VoiceState(std::sync::atomic::AtomicBool);

impl VoiceState {
    fn report(&self, on: bool) {
        self.0.store(on, std::sync::atomic::Ordering::SeqCst);
    }

    /// Returns the new value
    fn click(&self) -> bool {
        !self.0.fetch_xor(true, std::sync::atomic::Ordering::SeqCst)
    }
}

/// The "Read aloud" label: the settings checkbox's label (voiceEnableLabel) in the menu's language, read from the
/// same locale files so the two can't drift apart
fn voice_label(ja: bool) -> String {
    let messages = if ja {
        include_str!("../../public/_locales/ja/messages.json")
    } else {
        include_str!("../../public/_locales/en/messages.json")
    };
    serde_json::from_str::<serde_json::Value>(messages)
        .ok()
        .and_then(|v| v["voiceEnableLabel"]["message"].as_str().map(str::to_owned))
        .unwrap_or_else(|| (if ja { "声で読み上げる" } else { "Read aloud with voice" }).into())
}

/// Called by the settings on launch and whenever readout is switched (src/perch/voice-menu.ts). available is false
/// where the WebView has no speech engine; the item is then disabled, as the settings checkbox is
#[tauri::command]
pub(crate) fn set_voice_menu(app: AppHandle, checked: bool, available: bool) {
    let Some(menu) = app.try_state::<VoiceMenu>() else { return };
    menu.state.report(checked);
    menu.item.set_checked(checked).ok();
    menu.item.set_enabled(available).ok();
}

/// A click on "Read aloud": the settings save the new value and report it back (the "voice-enabled" event in
/// src/perch/voice-menu.ts). The WebView runs while the window is hidden, so this works then too
fn on_voice_item(app: &AppHandle) {
    let Some(menu) = app.try_state::<VoiceMenu>() else { return };
    let on = menu.state.click();
    menu.item.set_checked(on).ok();
    // Only the floating window saves from it; the settings window follows the saved value (settings-changed)
    app.emit_to("main", "voice-enabled", on).ok();
}

/// The "Check for updates" / "Update to v<version>" item. Its label follows the update status (show_update_status)
struct UpdateMenu {
    item: MenuItem<tauri::Wry>,
    /// After "Check for Updates" in this app's menu
    ending: &'static str,
}

/// The system locale: `defaults read -g AppleLocale` on macOS, the OS locale elsewhere (sys-locale)
fn system_locale() -> String {
    #[cfg(target_os = "macos")]
    return std::process::Command::new("defaults")
        .args(["read", "-g", "AppleLocale"])
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
        .unwrap_or_default();
    #[cfg(not(target_os = "macos"))]
    sys_locale::get_locale().unwrap_or_default()
}

/// Menu labels. Japanese if the system language is Japanese, English otherwise
struct MenuLabels {
    toggle: &'static str,
    settings: &'static str,
    floating: &'static str,
    normal: &'static str,
    quit: &'static str,
}

fn menu_labels() -> MenuLabels {
    if is_japanese() {
        MenuLabels {
            toggle: "表示 / 非表示",
            settings: "設定…",
            floating: "浮遊窓（常に最前面）",
            normal: "通常の窓（最大化できる）",
            quit: "tomarigi を終了",
        }
    } else {
        MenuLabels {
            toggle: "Show / Hide",
            settings: "Settings…",
            floating: "Floating (always on top)",
            normal: "Standard window (can maximize)",
            quit: "Quit tomarigi",
        }
    }
}

/// Read once: the update item's label changes on every percent of a download
pub(crate) fn is_japanese() -> bool {
    static JA: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *JA.get_or_init(|| system_locale().starts_with("ja"))
}

/// The update item's label and whether it can be clicked. Japanese / English like the other items
fn update_label(status: &UpdateStatus, ending: &str) -> (String, bool) {
    let ja = is_japanese();
    match status {
        UpdateStatus::Available { version } | UpdateStatus::InstallFailed { version } => {
            (if ja { format!("v{version} に更新") } else { format!("Update to v{version}") }, true)
        }
        UpdateStatus::Checking => ((if ja { "アップデートを確認中…" } else { "Checking for Updates…" }).into(), false),
        UpdateStatus::Downloading { .. } | UpdateStatus::Installing { .. } => {
            ((if ja { "アップデート中…" } else { "Updating…" }).into(), false)
        }
        UpdateStatus::Idle | UpdateStatus::UpToDate | UpdateStatus::CheckFailed => {
            (format!("{}{ending}", if ja { "アップデートを確認" } else { "Check for Updates" }), true)
        }
    }
}

/// The update item of either app's menu, whose label follows the status from here on
pub(crate) fn update_item(app: &tauri::App, ending: &'static str) -> tauri::Result<MenuItem<tauri::Wry>> {
    let (text, _) = update_label(&UpdateStatus::Idle, ending);
    let item = MenuItem::with_id(app, "update", text, true, None::<&str>)?;
    app.manage(UpdateMenu { item: item.clone(), ending });
    Ok(item)
}

pub(crate) fn show_update_status(app: &AppHandle, status: &UpdateStatus) {
    let Some(menu) = app.try_state::<UpdateMenu>() else { return };
    let (label, enabled) = update_label(status, menu.ending);
    menu.item.set_text(label).ok();
    menu.item.set_enabled(enabled).ok();
}

/// The update item: checks, or installs the found version. Either way the settings window opens on its Updates section,
/// where the result and the progress are shown (docs/design/updates.md "Updates", "Settings window")
pub(crate) fn on_update_item(app: &AppHandle) {
    settings_window::open(app, Some("updates"));
    match crate::updater::update_status(app.clone()) {
        UpdateStatus::Available { .. } | UpdateStatus::InstallFailed { .. } => install_now(app),
        _ => check_now(app),
    }
}

pub(crate) fn setup_tray(app: &tauri::App, mode: WindowMode) -> tauri::Result<()> {
    let labels = menu_labels();
    let toggle = MenuItem::with_id(app, "toggle", labels.toggle, true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "settings", labels.settings, true, None::<&str>)?;
    let floating =
        CheckMenuItem::with_id(app, "mode-floating", labels.floating, true, mode == WindowMode::Floating, None::<&str>)?;
    let normal = CheckMenuItem::with_id(app, "mode-normal", labels.normal, true, mode == WindowMode::Normal, None::<&str>)?;
    // Unchecked and disabled until the settings report the saved value and whether the system can speak
    let voice = CheckMenuItem::with_id(app, "voice", voice_label(is_japanese()), false, false, None::<&str>)?;
    let update = update_item(app, "")?;
    let quit = MenuItem::with_id(app, "quit", labels.quit, true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &toggle,
            &settings,
            &PredefinedMenuItem::separator(app)?,
            &floating,
            &normal,
            &PredefinedMenuItem::separator(app)?,
            &voice,
            &PredefinedMenuItem::separator(app)?,
            &update,
            &quit,
        ],
    )?;
    app.manage(ModeMenu { floating, normal });
    app.manage(VoiceMenu { item: voice, state: VoiceState::default() });
    // macOS: a black template image the menu bar tints. Windows / Linux taskbars are often dark, so the app icon in
    // color is used there
    #[cfg(target_os = "macos")]
    let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray.png"))?;
    #[cfg(not(target_os = "macos"))]
    let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/32x32.png"))?;
    TrayIconBuilder::with_id("main")
        .icon(icon)
        .icon_as_template(true)
        .tooltip("tomarigi")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "toggle" => toggle_window(app),
            "settings" => settings_window::open(app, None),
            "mode-floating" => switch_mode(app, WindowMode::Floating),
            "mode-normal" => switch_mode(app, WindowMode::Normal),
            "voice" => on_voice_item(app),
            "update" => on_update_item(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            // Left click toggles show/hide, right click opens the menu. Linux doesn't deliver the click, so the menu's
            // "Show / Hide" is the way there
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                toggle_window(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn voice_label_is_the_settings_checkbox_label() {
        assert_eq!(voice_label(false), "Read aloud with voice");
        assert_eq!(voice_label(true), "声で読み上げる");
    }

    #[test]
    fn a_click_flips_the_value_the_settings_last_reported() {
        let state = VoiceState::default();
        assert!(state.click());
        assert!(!state.click());
        state.report(true);
        assert!(!state.click());
        state.report(false);
        assert!(state.click());
    }
}
