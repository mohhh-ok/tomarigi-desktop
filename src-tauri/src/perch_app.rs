// Tomarigi at launch: its window with the birds, the menu bar icon, and the self-tests of both
use tauri::{AppHandle, Manager, WindowEvent};

use crate::focus::{focus_pid, focus_session, focus_tty_sync};
use crate::keys::{self, import_key_from_stdin, init_key_store};
use crate::window::{
    self, current_mode, restore_window_state, schedule_save, set_dock_policy, show_window, switch_mode, WindowMode,
    WINDOW_MODE,
};
use crate::{
    append_log, concierge_image, fade, garden_grow, go_probe, navigate_to_launch_query, report_host, reports, settings_file,
    settings_tomarigi, settings_window, tokio_sleep, tray, updater, window_front, window_move,
};

/// A second launch. On the main thread
pub(crate) fn opened_again(app: &AppHandle) {
    show_window(app);
}

pub(crate) fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    report_host::set(report_host::ReportHost {
        sessions_page: "main",
        in_background: || current_mode() == WindowMode::Floating,
        keeps_window: || false,
        window_permission: None,
    });
    // Decide the BYOK key store from the identifier (docs/design/byok-api-keys.md "BYOK API keys")
    init_key_store(&app.config().identifier);
    import_key_from_stdin(app.handle());
    #[cfg(debug_assertions)]
    crate::system_voice::check_from_env();
    let win = app.get_webview_window("main").expect("main window");
    navigate_to_launch_query(&win);
    keys::delete_mcp_token();
    let launch = settings_file::init(app.handle(), &settings_tomarigi::SETTINGS);
    let mode = settings_tomarigi::window_mode(app.handle(), &launch);
    *WINDOW_MODE.lock().unwrap() = mode;
    set_dock_policy(app.handle(), mode);
    // For the standard window, add the title bar before restoring the position (same order as switch_mode_step)
    match mode {
        WindowMode::Floating => {
            restore_window_state(&win, mode);
            window::make_floating_panel(&win);
        }
        WindowMode::Normal => {
            window::make_normal(&win);
            restore_window_state(&win, mode);
        }
    }
    tray::setup_tray(app, mode)?;
    updater::start_update_checks(app.handle());
    // The window is created with visible:false and shown after it becomes a panel (showing it first pins it
    // to the original space)
    show_window(app.handle());
    fade::start_fade_watch(app.handle());
    window_move::install(app.handle());
    window_front::install(app.handle());
    append_log(&format!("[window] startup mode={mode:?}"));
    let w = win.clone();
    win.on_window_event(move |event| match event {
        // Moved / Resized caused by growing for the Garden aren't saved (garden_grow.rs)
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            if garden_grow::on_frame_changed(&w) {
                schedule_save(w.app_handle());
            }
        }
        // The standard window's red traffic-light button hides the window without destroying it (same as the ×
        // in the header; bring it back from the menu bar icon)
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            w.hide().ok();
        }
        _ => {}
    });
    // Self-test: with TOMARIGI_FOCUS_TEST="<config_dir>|<session_id>|<return tty>" (or "pid=<pid>|<return tty>"
    // for any agent), moves to that session's pane 3 seconds after launch, then moves back to the return tty
    // 1.5 seconds later (for checking in environments where synthetic clicks can't be used)
    if let Ok(spec) = std::env::var("TOMARIGI_FOCUS_TEST") {
        let parts: Vec<String> = spec.split('|').map(str::to_string).collect();
        let target = match parts.as_slice() {
            [config_dir, session_id, back] => Some((Err((config_dir.clone(), session_id.clone())), back.clone())),
            [pid, back] => pid.strip_prefix("pid=").and_then(|p| p.parse::<u32>().ok()).map(|p| (Ok(p), back.clone())),
            _ => None,
        };
        if let Some((target, back)) = target {
            tauri::async_runtime::spawn(async move {
                tokio_sleep(3000).await;
                let r = match target {
                    Ok(pid) => focus_pid(pid, false).await,
                    Err((config_dir, session_id)) => focus_session(config_dir, session_id, false).await,
                };
                append_log(&format!("[focus-test] -> {:?} {}", r.level, r.detail));
                tokio_sleep(1500).await;
                let b = tauri::async_runtime::spawn_blocking(move || {
                    let r = focus_tty_sync(&back);
                    format!("{back} -> {:?} {}", r.level, r.detail)
                });
                append_log(&format!("[focus-test] back {}", b.await.unwrap_or_default()));
            });
        }
    }
    // Self-test: with TOMARIGI_MODE_TEST=1, after launch goes standard window → floating window → standard
    // window → maximize → full screen → floating window, one step every 5 seconds,
    // and logs the state at each step (for checking in environments where synthetic clicks can't be used;
    // calls the same window operations instead of the traffic-light buttons).
    // TOMARIGI_MODE_TEST=normal only switches to the standard window (to check that the mode is kept after
    // a restart)
    let mode_test = std::env::var("TOMARIGI_MODE_TEST").unwrap_or_default();
    if mode_test == "1" || mode_test == "normal" {
        let only_normal = mode_test == "normal";
        let handle = app.handle().clone();
        std::thread::spawn(move || {
            let step = |name: &'static str, f: fn(&AppHandle)| {
                std::thread::sleep(std::time::Duration::from_millis(5000));
                let h = handle.clone();
                handle
                    .run_on_main_thread(move || {
                        f(&h);
                        let Some(w) = h.get_webview_window("main") else { return };
                        append_log(&format!(
                            "[mode-test] {name} mode={:?} maximized={} fullscreen={} decorated={} always_on_top={}",
                            current_mode(),
                            w.is_maximized().unwrap_or(false),
                            w.is_fullscreen().unwrap_or(false),
                            w.is_decorated().unwrap_or(false),
                            w.is_always_on_top().unwrap_or(false)
                        ));
                    })
                    .ok();
            };
            step("normal", |h| switch_mode(h, WindowMode::Normal));
            if only_normal {
                return;
            }
            step("plain-floating", |h| switch_mode(h, WindowMode::Floating));
            step("normal-again", |h| switch_mode(h, WindowMode::Normal));
            step("maximize", |h| {
                h.get_webview_window("main").map(|w| w.maximize());
            });
            step("fullscreen", |h| {
                h.get_webview_window("main").map(|w| w.set_fullscreen(true));
            });
            step("floating", |h| switch_mode(h, WindowMode::Floating));
            step("after-floating", |_| {});
        });
    }
    settings_window::start_self_test(app.handle());
    reports::start(app.handle());
    go_probe::start(app.handle());
    #[cfg(debug_assertions)]
    reports::open_mock_from_env(app.handle());
    #[cfg(debug_assertions)]
    reports::open_on_file_from_env(app.handle());
    #[cfg(all(debug_assertions, target_os = "macos"))]
    window_front::shot_on_file_from_env(app.handle(), settings_window::LABEL, |_, _| {});
    concierge_image::discard_in(&concierge_image::dir());
    Ok(())
}
