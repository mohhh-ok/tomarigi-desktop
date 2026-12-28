// Hatobumi, the app with the reports alone, at launch (docs/design/reports-app.md "Detailed design of the reports app").
// It has no window of its own but the reports' and the settings': its page is never shown
pub(crate) mod answers;
mod arrivals;
pub(crate) mod login;
pub(crate) mod menu;
pub(crate) mod sessions_page;

use tauri::AppHandle;

use crate::{append_log, report_host, reports, settings_file, settings_hatobumi, settings_window, updater, window_front};

/// Opened while it runs: a second launch, or on macOS its icon in Finder, which starts no second one
pub(crate) fn opened_again(app: &AppHandle) {
    append_log("[app] opened again");
    open(app);
}

/// The newest waiting report; else the window as it is, or with nothing waiting
fn open(app: &AppHandle) {
    match reports::waiting().first() {
        Some(newest) => reports::open_waiting(app, &newest.id, false),
        None => reports::open_any(app, false),
    }
}

pub(crate) fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    report_host::set(report_host::ReportHost {
        sessions_page: sessions_page::LABEL,
        in_background: || true,
        keeps_window: answers::any,
        window_permission: Some("hatobumi-report-window"),
    });
    #[cfg(target_os = "macos")]
    {
        app.set_activation_policy(tauri::ActivationPolicy::Accessory);
        keep_awake();
    }
    let launch = settings_file::init(app.handle(), &settings_hatobumi::SETTINGS);
    updater::start_update_checks(app.handle());
    window_front::install(app.handle());
    menu::setup(app)?;
    sessions_page::start(app.handle());
    reports::start(app.handle());
    arrivals::start(app.handle());
    login::refresh(app.handle());
    if launch.first {
        settings_window::open(app.handle(), Some("reports"));
    } else if !login::started_at_login() {
        open(app.handle());
    }
    #[cfg(debug_assertions)]
    reports::open_mock_from_env(app.handle());
    #[cfg(debug_assertions)]
    reports::open_on_file_from_env(app.handle());
    #[cfg(all(debug_assertions, target_os = "macos"))]
    window_front::shot_on_file_from_env(app.handle(), settings_window::LABEL, menu::shot_icon);
    Ok(())
}

/// "Quit Hatobumi" in the settings, for when no icon shows
#[tauri::command]
pub(crate) fn quit(app: AppHandle) {
    app.exit(0);
}

/// macOS replaces its own reload of a page whose process ended by this one, for every window
#[cfg(target_os = "macos")]
pub(crate) fn page_process_ended(webview: &tauri::Webview) {
    use tauri::Manager;
    if webview.label() == sessions_page::LABEL {
        sessions_page::process_ended(webview.app_handle());
    } else if let Err(e) = webview.reload() {
        append_log(&format!("[window] {} couldn't be loaded again: {e}", webview.label()));
    }
}

/// Without a window on screen macOS slows an app down (App Nap), and a command whose app doesn't answer in time takes it
/// as not running. The Mac itself still sleeps when idle
#[cfg(target_os = "macos")]
fn keep_awake() {
    use objc2_foundation::{ns_string, NSActivityOptions, NSProcessInfo};
    let activity = NSProcessInfo::processInfo().beginActivityWithOptions_reason(
        NSActivityOptions::UserInitiatedAllowingIdleSystemSleep,
        ns_string!("Taking the reports agents send"),
    );
    // It ends when it is let go: held for as long as the app runs
    std::mem::forget(activity);
}
