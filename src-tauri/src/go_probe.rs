use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

use crate::append_log;
use crate::window::{current_mode, show_window, switch_mode, WindowMode};

/// TOMARIGI_GO_PROBE=1 (debug builds only, the shot build): whether the main window's page answers `report-go` while
/// the floating window is shown, hidden, and in the standard window mode shown and hidden (R22's check). Sends an id
/// no report has, so nothing is focused: the page answers `none` and `reports_went` logs it
pub(crate) fn start(app: &AppHandle) {
    if !(cfg!(debug_assertions) && std::env::var("TOMARIGI_GO_PROBE").is_ok_and(|v| v == "1")) {
        return;
    }
    let handle = app.clone();
    std::thread::spawn(move || {
        let on_main = |f: fn(&AppHandle)| {
            let h = handle.clone();
            handle.run_on_main_thread(move || f(&h)).ok();
        };
        let ask = |step: &str| {
            let visible = handle.get_webview_window("main").and_then(|w| w.is_visible().ok()).unwrap_or(false);
            append_log(&format!("[go-probe] {step}: asked (mode={:?} main_visible={visible})", current_mode()));
            handle.emit_to(crate::report_host::get().sessions_page, "report-go", format!("probe-{step}")).ok();
        };
        let hide = |h: &AppHandle| {
            h.get_webview_window("main").map(|w| w.hide());
        };
        let wait = |ms| std::thread::sleep(Duration::from_millis(ms));
        wait(8000);
        ask("floating-shown");
        wait(2000);
        on_main(hide);
        wait(2000);
        ask("floating-hidden");
        wait(2000);
        on_main(|h| switch_mode(h, WindowMode::Normal));
        on_main(show_window);
        wait(3000);
        ask("standard-shown");
        wait(2000);
        on_main(hide);
        wait(2000);
        ask("standard-hidden");
        wait(2000);
        on_main(|h| switch_mode(h, WindowMode::Floating));
        on_main(show_window);
        wait(2000);
        append_log("[go-probe] done");
    });
}
