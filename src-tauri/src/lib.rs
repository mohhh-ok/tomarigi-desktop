// Rust side of tomarigi-desktop. Design is in docs/design.md.
// - fs: reading watched folders for src/lib/native-fs.ts (fs_list / fs_stat / fs_read), saving downloads, and the
//   initial registration and adding of watched folders (default_roots / pick_folder)
// - keys: BYOK API keys and the API calls that use them
// - liveness: which sessions are alive (ps / lsof on macOS, /proc on Linux, a sysinfo snapshot and the Restart Manager on Windows)
//   and the peer names of watching links
// - focus: jump to the terminal pane where an agent runs: focus_pid (pid → tty → owning terminal app → its adapter),
//   and focus_session / focus_codex that find the pid and go through focus_pid
// - opencode: OpenCode's sessions, read from its SQLite database (read-only)
// - sakana: Sakana Code's session index, read from its SQLite database (read-only)
// - session_db: the read-only open and the present / reliable scan shared by opencode and sakana
// - window: switches on the fly between the floating window (NSPanel on macOS; transparent, borderless, always on top,
//   also shown above full-screen spaces) and the standard window (with title bar; can maximize and go full
//   screen). Saves and restores the mode, and the position and size per mode
// - garden_grow: grows the floating window when the Garden's birds don't fit, without saving the grown frame
// - fade: the floating window's Garden fades until a bird is hovered
// - settings_file: the settings file, its README and schema, and noticing edits (docs/design/settings-file.md "Settings file")
// - settings_window: the settings window (docs/design/settings-window.md "Settings window")
// - tray: menu bar icon (show/hide, settings, window mode, updates, quit). Shown in the Dock and Cmd+Tab only in standard window mode
// - updater: checks for, downloads, and installs app updates (docs/design/updates.md "Updates")
// This file keeps the shared log / path helpers, startup (run), and the command registration
mod blocked_calls;
mod close_requests;
mod concierge_image;
mod env_file;
mod fade;
mod fs;
mod focus;
mod garden_grow;
mod git_ignored;
mod go_probe;
mod hatobumi;
mod keys;
mod liveness;
mod mime;
mod mouse;
mod native_window;
mod opencode;
mod perch_app;
mod private_fs;
mod report_attach;
mod report_drag_out;
mod report_fetch;
mod report_handover;
mod report_host;
mod report_secrets;
mod report_skill;
mod report_text_size;
mod report_closable;
mod report_window_size;
mod report_windows;
mod reports;
mod sakana;
mod secret_write;
mod session_db;
mod settings_file;
mod settings_hatobumi;
mod settings_tomarigi;
mod settings_window;
mod tray;
mod system_voice;
mod this_app;
mod tts;
mod updater;
mod window;
mod window_front;
mod window_store;
mod window_move;
#[cfg(target_os = "linux")]
mod xconn;

use std::io::Write;
use std::path::{Path, PathBuf};

/// A folder of this user on every OS, since another user could plant a folder or a link in a shared /tmp:
/// `~/Library/Logs/<app>` on macOS, `$XDG_STATE_HOME` (or ~/.local/state)`/<app>` on Linux, in the user's temp folder on
/// Windows
pub(crate) fn log_dir() -> PathBuf {
    let name = this_app::get().app.log_folder;
    #[cfg(windows)]
    return std::env::temp_dir().join(name);
    #[cfg(target_os = "linux")]
    return std::env::var_os("XDG_STATE_HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .unwrap_or_else(|| home().join(".local/state"))
        .join(name);
    #[cfg(target_os = "macos")]
    home().join("Library/Logs").join(name)
}

/// The app log's size limit: past it the file becomes app-log.1.txt, so about twice this is kept (docs/design/other.md)
const LOG_LIMIT: u64 = 10 * 1024 * 1024;

pub(crate) use report_core::now_ms;

pub(crate) fn append_log(line: &str) {
    // Unit tests run the code that logs; their lines would land in the user's own log, shared with every build
    if cfg!(test) {
        return;
    }
    let ts = now_ms();
    let dir = log_dir();
    // Once per run, before the first line: logs written by older builds were readable by others
    static TIGHTEN: std::sync::Once = std::sync::Once::new();
    TIGHTEN.call_once(|| tighten_log_permissions(&dir));
    append_log_in(&dir, &log_entry(ts, line), LOG_LIMIT);
}

/// One entry of the log. Its lines after the first are indented and a carriage return is written as `\r`, so a value
/// with a line break in it (a session id from an answer, a report id) can't make a line that reads as an entry of its
/// own. The page's scan writes several lines on purpose, so the breaks are kept rather than escaped
fn log_entry(ts: u64, line: &str) -> String {
    let body = line.replace('\r', "\\r").replace('\n', "\n  ");
    format!("{ts} {body}\n")
}

/// Appends text to app-log.txt in dir. When the text would take the file past limit, the file is first renamed to
/// app-log.1.txt (replacing an older one). The size is checked on each write, so every build sharing the file rolls it
/// over; a rename that loses a race to another build is ignored. The folder and files are the user's only (0700 and
/// 0600; docs/design/other.md), since the log holds advice text. Windows: %TEMP% is already the user's own folder
fn append_log_in(dir: &Path, text: &str, limit: u64) {
    let _ = private_fs::dir_builder().create(dir);
    let path = dir.join("app-log.txt");
    if std::fs::metadata(&path).is_ok_and(|m| m.len() > 0 && m.len() + text.len() as u64 > limit) {
        let _ = std::fs::rename(&path, dir.join("app-log.1.txt"));
    }
    if let Ok(mut f) = private_fs::create_options().append(true).open(&path) {
        let _ = f.write_all(text.as_bytes());
    }
}

/// Makes a log folder and files that others can read the user's only. A link in their place is left alone, so a link
/// planted in a shared folder can't point this at another file
fn tighten_log_permissions(dir: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        for (path, mode) in [
            (dir.to_path_buf(), private_fs::DIR_MODE),
            (dir.join("app-log.txt"), private_fs::FILE_MODE),
            (dir.join("app-log.1.txt"), private_fs::FILE_MODE),
        ] {
            let Ok(meta) = std::fs::symlink_metadata(&path) else { continue };
            if !meta.file_type().is_symlink() && meta.permissions().mode() & 0o077 != 0 {
                let _ = private_fs::set_mode(&path, mode);
            }
        }
    }
    #[cfg(not(unix))]
    let _ = dir;
}

#[tauri::command]
fn log(line: &str) {
    append_log(line);
}

/// The home directory (agent folders are under it on every OS), the same as the report command's; `/` without one
pub(crate) fn home() -> PathBuf {
    report_core::home().unwrap_or_else(|| PathBuf::from("/"))
}

/// The Claude desktop app's session id, `local_` and then hex digits and `-` (its sessions are addressed by it;
/// docs/design/watching.md "Watching"). Same rule as HOST_SESSION_ID in src/lib/transcript.ts
pub(crate) fn is_host_session_id(id: &str) -> bool {
    id.strip_prefix("local_")
        .is_some_and(|rest| !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-'))
}

/// Debug builds, for checks over ssh: each time a file is put at the path in the environment variable `var` and what it
/// holds is `ready`, it is taken away and `act` gets what it held. Nothing without the variable
#[cfg(debug_assertions)]
pub(crate) fn on_file_from_env(var: &str, ready: fn(&str) -> bool, act: impl Fn(&str) + Send + 'static) {
    let Some(path) = std::env::var_os(var).map(PathBuf::from) else { return };
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(300));
        if let Some(held) = std::fs::read_to_string(&path).ok().filter(|held| ready(held)) {
            if std::fs::remove_file(&path).is_ok() {
                act(&held);
            }
        }
    });
}

/// Expands a leading "~/" to the home directory
pub(crate) fn expand(path: &str) -> PathBuf {
    match report_core::after_home(path) {
        Some(rest) => home().join(rest),
        None => PathBuf::from(path),
    }
}

async fn tokio_sleep(ms: u64) {
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(std::time::Duration::from_millis(ms))).await;
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = context();
    if let Err(e) = this_app::set(&context.config().identifier) {
        eprintln!("{e}");
        std::process::exit(1);
    }
    // Linux: on a Wayland session the app runs through Xwayland. Pure Wayland has no always-on-top, no global cursor
    // position, no window position restore, and no way to focus another app's window (docs/design/platforms.md "Platforms").
    // Set before GTK starts; a GDK_BACKEND the user set is kept
    #[cfg(target_os = "linux")]
    if std::env::var_os("GDK_BACKEND").is_none() {
        std::env::set_var("GDK_BACKEND", "x11");
    }
    let builder = tauri::Builder::default()
        // Single instance. A second launch shows the existing window and exits (prevents two menu bar icons side by side)
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            // This callback is called off the main thread. AppKit window operations only work on the main thread
            // (calling them elsewhere crashes)
            let handle = app.clone();
            app.run_on_main_thread(move || match this_app::is_hatobumi() {
                true => hatobumi::opened_again(&handle),
                false => perch_app::opened_again(&handle),
            })
            .ok();
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(target_os = "macos")]
    let builder = builder.plugin(tauri_nspanel::init());
    let builder = match this_app::is_hatobumi() {
        true => builder.plugin(hatobumi::login::plugin()),
        false => builder,
    };
    // The report window reads the report's own copies through this scheme (docs/design/reports.md "Audio and video")
    let builder = builder.register_asynchronous_uri_scheme_protocol(reports::SCHEME, reports::serve);
    let builder = builder.register_asynchronous_uri_scheme_protocol(concierge_image::SCHEME, concierge_image::serve);
    // Setting this takes away Tauri's own reload, so only the app that needs a pause in it does
    #[cfg(target_os = "macos")]
    let builder = match this_app::is_hatobumi() {
        true => builder.on_web_content_process_terminate(hatobumi::page_process_ended),
        false => builder,
    };
    builder
        .setup(|app| {
            match this_app::is_hatobumi() {
                true => hatobumi::setup(app)?,
                false => perch_app::setup(app)?,
            }
            append_log("[app] started");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            log,
            fs::fs_list,
            fs::fs_stat,
            fs::fs_read,
            fs::default_roots,
            fs::pick_folder,
            focus::focus_pid,
            focus::focus_app,
            focus::app_processes,
            focus::focus_session,
            focus::focus_codex,
            focus::desktop::open_desktop_session,
            focus::desktop::desktop_started_cards,
            focus::desktop::desktop_side_chats,
            liveness::live_codex_threads,
            window::hide_window,
            window::get_window_mode,
            window::set_window_mode,
            window_move::window_move_start,
            settings_window::open_settings,
            tray::set_voice_menu,
            fade::set_garden_fade,
            fade::reveal_garden,
            garden_grow::garden_fit,
            garden_grow::garden_drag_grow,
            garden_grow::garden_drag_end,
            garden_grow::garden_grow_anchor,
            garden_grow::garden_bubble_grow,
            garden_grow::window_user_size,
            garden_grow::concierge_only_fit,
            garden_grow::concierge_only_end,
            fs::save_download,
            keys::anthropic_messages,
            keys::openai_responses,
            keys::local_chat,
            keys::local_models,
            keys::local_ai_import,
            tts::tts_speech,
            tts::tts_list,
            tts::local_tts_import,
            system_voice::system_voice_audio,
            system_voice::system_voice_boost_available,
            keys::key_backend,
            keys::key_webview_storage_own,
            keys::key_status,
            keys::key_set,
            keys::key_delete,
            liveness::live_sessions,
            liveness::scan_peer_names,
            liveness::held_files,
            liveness::program_open_files,
            liveness::read_first_prompt,
            liveness::tty_processes,
            liveness::process_cwds,
            liveness::alive_pids,
            opencode::opencode_sessions,
            opencode::opencode_tail,
            sakana::sakana_sessions,
            updater::update_status,
            updater::update_check,
            updater::update_install,
            settings_file::settings_file_open,
            settings_file::settings_file_fill,
            settings_file::settings_get,
            settings_file::settings_set,
            settings_file::settings_accept,
            settings_file::settings_file_paths,
            hatobumi::sessions_page::sessions_polled,
            hatobumi::answers::reports_answers_set,
            hatobumi::answers::reports_answers,
            hatobumi::answers::reports_answers_seen,
            hatobumi::answers::reports_answer_press,
            hatobumi::answers::reports_open_settings,
            hatobumi::login::login_start,
            hatobumi::login::login_start_set,
            hatobumi::menu::icon_shows,
            hatobumi::quit,
            reports::reports_list,
            close_requests::close_requests_list,
            close_requests::close_requests_pane,
            close_requests::close_requests_set_decider,
            close_requests::close_requests_no_answer,
            close_requests::close_requests_mark_idle,
            close_requests::close_requests_remove,
            close_requests::close_requests_prune,
            reports::reports_get,
            reports::reports_open,
            reports::reports_open_link,
            reports::reports_set_owners,
            reports::reports_closable_seen,
            reports::reports_close_session,
            reports::reports_ask_automation,
            reports::reports_go_to_session,
            reports::reports_open_automation_settings,
            reports::reports_went,
            reports::reports_focus_waiter,
            reports::reports_save_draft,
            report_secrets::reports_secrets_look,
            report_secrets::reports_secret_save,
            reports::reports_send,
            reports::reports_discard,
            reports::reports_discard_all,
            reports::reports_page_ready,
            report_fetch::reports_remote,
            report_fetch::reports_fetch,
            report_fetch::reports_fetch_stop,
            report_skill::reports_skill_state,
            report_skill::reports_not_ready,
            report_skill::reports_skill_set,
            report_attach::reports_attachments_clear,
            report_attach::reports_attach,
            report_attach::reports_attach_bytes,
            report_attach::reports_attach_cancel,
            report_attach::reports_attach_status,
            report_attach::reports_attachment,
            report_drag_out::reports_drag_out_prepare,
            report_drag_out::reports_drag_out_start,
            report_drag_out::reports_drag_out_forget,
            report_text_size::reports_text_size,
            concierge_image::concierge_image_info,
            concierge_image::concierge_image_pick,
            concierge_image::concierge_image_drop,
            concierge_image::concierge_image_commit,
            concierge_image::concierge_image_discard
        ])
        .build(context)
        .expect("error while running tauri application")
        .run(|_app, event| match event {
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen { .. } if this_app::is_hatobumi() => hatobumi::opened_again(_app),
            tauri::RunEvent::Exit => settings_file::flush(),
            // Before the windows close, so a report window closed by quitting isn't taken as closed by the user
            tauri::RunEvent::ExitRequested { .. } => reports::mark_quitting(),
            _ => {}
        });
}

/// Before the page matters: the query of TOMARIGI_MOCK / TOMARIGI_QUERY added to what the window is loading
pub(crate) fn navigate_to_launch_query(win: &tauri::WebviewWindow) {
    // TOMARIGI_MOCK=1 enables mock mode (adds ?mock=1 to the page URL, read in src/perch/boot.tsx).
    // TOMARIGI_QUERY="tab=perch&settings=1" etc. sets the screen at launch (for screenshot checks; see the
    // initial state in App.tsx)
    // The query is added to the URL the window is loading now: the bundled assets in a release build, the dev
    // server (devUrl) under `bun run dev`
    let mock = std::env::var("TOMARIGI_MOCK").is_ok_and(|v| v == "1");
    let launch_query = std::env::var("TOMARIGI_QUERY").ok();
    // win.url() is read only when there is something to add: on macOS it panics when the webview has no URL
    // yet (wry unwraps WKWebView.URL), so a plain launch doesn't call it at all
    if mock || launch_query.is_some() {
        match win.url() {
            Ok(current) => {
                if let Some(url) = url_with_launch_query(&current, mock, launch_query.as_deref()) {
                    append_log(&format!("[launch-query] {current} -> {url}"));
                    win.navigate(url).ok();
                }
            }
            Err(e) => append_log(&format!("[launch-query] couldn't read the window URL: {e}")),
        }
    }
}

/// The URL to open at launch for TOMARIGI_MOCK / TOMARIGI_QUERY: `current` (the URL the window is loading) with
/// `mock=1` and the launch query added after any query it already has. None when there is nothing to add.
fn url_with_launch_query(current: &tauri::Url, mock: bool, launch_query: Option<&str>) -> Option<tauri::Url> {
    let mut parts: Vec<&str> = Vec::new();
    if let Some(q) = current.query().filter(|q| !q.is_empty()) {
        parts.push(q);
    }
    let before = parts.len();
    if mock {
        parts.push("mock=1");
    }
    if let Some(q) = launch_query.map(|q| q.trim_start_matches(['?', '&'])).filter(|q| !q.is_empty()) {
        parts.push(q);
    }
    if parts.len() == before {
        return None;
    }
    let mut url = current.clone();
    // tauri:// isn't a special scheme, so `tauri://localhost` has an empty path; open the root page explicitly
    if url.path().is_empty() {
        url.set_path("/");
    }
    url.set_query(Some(&parts.join("&")));
    Some(url)
}

/// The app's configuration, assets and access control, made once (`generate_context!` embeds the Info.plist, which can
/// be done only once in a binary) for the app and for the access control's test
fn context<R: tauri::Runtime>() -> tauri::Context<R> {
    tauri::generate_context!()
}

#[cfg(test)]
mod app_commands {
    include!("../app-commands.rs");

    /// The commands of `generate_handler!` in this file, by their function names
    fn registered() -> Vec<String> {
        let src = include_str!("lib.rs");
        let start = src.find("generate_handler![").expect("generate_handler!") + "generate_handler![".len();
        let end = start + src[start..].find(']').expect("end of generate_handler!");
        src[start..end]
            .split(',')
            .map(|c| c.trim().rsplit("::").next().unwrap_or("").to_string())
            .filter(|c| !c.is_empty())
            .collect()
    }

    #[test]
    fn every_registered_command_has_a_permission() {
        let mut registered = registered();
        let mut listed: Vec<String> = APP_COMMANDS.iter().map(|c| c.to_string()).collect();
        registered.sort();
        listed.sort();
        assert_eq!(registered, listed, "app-commands.rs must list exactly the commands of generate_handler!");
    }

    #[test]
    fn a_report_window_reaches_only_its_report_and_the_log() {
        for c in REPORT_WINDOW_COMMANDS.iter().chain(HATOBUMI_REPORT_WINDOW_COMMANDS) {
            assert!(APP_COMMANDS.contains(c), "{c} isn't an app command");
            assert!(*c == "log" || c.starts_with("reports_"), "{c} isn't a report command");
        }
        for c in [
            "reports_skill_set",
            "reports_skill_state",
            "reports_attachments_clear",
            "reports_open",
            "reports_set_owners",
            "reports_answers_set",
            "reports_went",
            "reports_focus_waiter",
        ] {
            assert!(!REPORT_WINDOW_COMMANDS.contains(&c) && !HATOBUMI_REPORT_WINDOW_COMMANDS.contains(&c), "a report window must not call {c}");
        }
    }

    #[test]
    fn hatobumi_reaches_no_command_of_the_birds_or_the_ai() {
        for c in HATOBUMI_COMMANDS {
            assert!(APP_COMMANDS.contains(c), "{c} isn't an app command");
            assert!(
                !["key_", "garden_", "concierge_", "window_", "local_ai", "local_chat", "opencode_", "sakana_"].iter().any(|p| c.starts_with(p)),
                "{c} is Tomarigi's own"
            );
        }
        for c in ["anthropic_messages", "openai_responses", "local_models", "set_window_mode", "hide_window"] {
            assert!(!HATOBUMI_COMMANDS.contains(&c), "Hatobumi must not call {c}");
        }
    }

    // Each app's configuration names its own capability, so neither gets the other's
    #[test]
    fn each_app_has_its_own_capability() {
        let read = |text: &str| serde_json::from_str::<serde_json::Value>(text).unwrap();
        for (config, capability, set) in [
            (include_str!("../tauri.conf.json"), include_str!("../capabilities/default.json"), "app-windows"),
            (include_str!("../tauri.hatobumi.conf.json"), include_str!("../capabilities/hatobumi.json"), "hatobumi-windows"),
        ] {
            let (config, capability) = (read(config), read(capability));
            assert_eq!(config["app"]["security"]["capabilities"], serde_json::json!([capability["identifier"]]));
            let sets: Vec<_> = capability["permissions"].as_array().unwrap().iter().filter_map(|p| p.as_str()).filter(|p| p.ends_with("-windows")).collect();
            assert_eq!(sets, [set]);
        }
    }

    #[test]
    fn the_sets_are_granted() {
        let default: serde_json::Value = serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        assert!(default["permissions"].as_array().unwrap().iter().any(|p| p == "app-windows"));
        assert!(include_str!("reports.rs").contains(".permission(\"report-window\")"));
    }

    fn ask(w: &tauri::WebviewWindow<tauri::test::MockRuntime>, cmd: &str) -> Result<(), serde_json::Value> {
        let request = tauri::webview::InvokeRequest {
            cmd: cmd.into(),
            callback: tauri::ipc::CallbackFn(0),
            error: tauri::ipc::CallbackFn(1),
            url: "tauri://localhost".parse().unwrap(),
            body: tauri::ipc::InvokeBody::Json(serde_json::json!({ "line": "", "answers": [] })),
            headers: Default::default(),
            invoke_key: tauri::test::INVOKE_KEY.into(),
        };
        tauri::test::get_ipc_response(w, request).map(drop)
    }

    // The real configuration and capabilities (default.json, the report window's added at run time), through Tauri's
    // own access check: a report window is refused a command the other windows use, and both may call the log
    #[test]
    fn a_report_window_is_refused_what_the_other_windows_may_call() {
        use tauri::Manager;
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![crate::log, crate::window::get_window_mode, crate::hatobumi::answers::reports_answers_seen])
            .build(crate::context())
            .unwrap();
        app.add_capability(crate::reports::window_capability(None)).unwrap();
        let main = tauri::WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
        let settings = tauri::WebviewWindowBuilder::new(&app, "settings", Default::default()).build().unwrap();
        let report = tauri::WebviewWindowBuilder::new(&app, "report-20261203-120000-0123abcd", Default::default()).build().unwrap();
        assert_eq!(ask(&main, "get_window_mode"), Ok(()));
        assert_eq!(ask(&settings, "get_window_mode"), Ok(()));
        assert_eq!(ask(&main, "log"), Ok(()));
        assert_eq!(ask(&report, "log"), Ok(()));
        assert!(ask(&report, "get_window_mode").is_err(), "a report window must be refused the other windows' commands");
        assert!(ask(&report, "reports_answers_seen").is_err(), "Tomarigi's report window must be refused Hatobumi's commands");
        app.add_capability(crate::reports::window_capability(Some("hatobumi-report-window"))).unwrap();
        assert_eq!(ask(&report, "reports_answers_seen"), Ok(()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn launch_query_is_added_to_the_url_being_loaded() {
        // (current URL, TOMARIGI_MOCK=1, TOMARIGI_QUERY, expected URL)
        let cases: &[(&str, bool, Option<&str>, Option<&str>)] = &[
            // Release build on macOS / Linux: the bundled assets
            ("tauri://localhost", false, Some("tab=concierge"), Some("tauri://localhost/?tab=concierge")),
            // Release build on Windows
            ("http://tauri.localhost/", false, Some("tab=concierge"), Some("http://tauri.localhost/?tab=concierge")),
            // `bun run dev`: the dev server (devUrl)
            ("http://localhost:4842/", false, Some("tab=concierge"), Some("http://localhost:4842/?tab=concierge")),
            // A URL that already has a query keeps it
            ("http://localhost:4842/?a=1", false, Some("tab=perch"), Some("http://localhost:4842/?a=1&tab=perch")),
            // MOCK and QUERY together
            (
                "http://localhost:4842/",
                true,
                Some("tab=concierge&concierge="),
                Some("http://localhost:4842/?mock=1&tab=concierge&concierge="),
            ),
            ("tauri://localhost", true, None, Some("tauri://localhost/?mock=1")),
            // A leading ? or & in TOMARIGI_QUERY isn't doubled
            ("http://localhost:4842/", false, Some("?tab=events"), Some("http://localhost:4842/?tab=events")),
            // Nothing to add: no navigation
            ("http://localhost:4842/", false, None, None),
            ("http://localhost:4842/", false, Some(""), None),
            ("http://localhost:4842/?a=1", false, None, None),
        ];
        for &(current, mock, query, expected) in cases {
            let got = url_with_launch_query(&current.parse().unwrap(), mock, query);
            assert_eq!(got.as_ref().map(|u| u.as_str()), expected, "{current} mock={mock} query={query:?}");
        }
    }

    // A value with a line break (a session id from an answer folder) can't write a line that reads as an entry
    #[test]
    fn a_log_entry_starts_only_one_line_at_the_margin() {
        let e = log_entry(5, "[close-requests] answer x from claude s\n9 [reports] forged\r");
        assert_eq!(e, "5 [close-requests] answer x from claude s\n  9 [reports] forged\\r\n");
        assert_eq!(e.lines().filter(|l| !l.starts_with(' ')).count(), 1);
    }

    #[test]
    fn app_log_rolls_over_past_its_limit() {
        let tmp = test_dir::TestDir::new("tomarigi-app-log");
        let dir = tmp.join("logs");
        let read = |name: &str| std::fs::read_to_string(dir.join(name)).unwrap_or_default();
        append_log_in(&dir, "aaaa\n", 10);
        append_log_in(&dir, "bbbb\n", 10);
        // Within the limit the lines stay in one file
        assert_eq!(read("app-log.txt"), "aaaa\nbbbb\n");
        assert!(!dir.join("app-log.1.txt").exists());
        // A line that would go past it starts a new file; the old one is kept as app-log.1.txt
        append_log_in(&dir, "cccc\n", 10);
        assert_eq!(read("app-log.txt"), "cccc\n");
        assert_eq!(read("app-log.1.txt"), "aaaa\nbbbb\n");
        // The next roll replaces the older app-log.1.txt
        append_log_in(&dir, "dddd\n", 10);
        append_log_in(&dir, "eeee\n", 10);
        assert_eq!(read("app-log.txt"), "eeee\n");
        assert_eq!(read("app-log.1.txt"), "cccc\ndddd\n");
        // A single line longer than the limit is still written, to a file of its own
        append_log_in(&dir, "0123456789abc\n", 10);
        assert_eq!(read("app-log.txt"), "0123456789abc\n");
    }

    #[cfg(unix)]
    #[test]
    fn app_log_is_the_users_only() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = test_dir::TestDir::new("tomarigi-app-log-perm");
        // append_log_in makes the folder itself
        let dir = tmp.join("logs");
        let mode = |name: &str| std::fs::metadata(dir.join(name)).unwrap().permissions().mode() & 0o777;
        // New folder and file
        append_log_in(&dir, "aaaa\n", 10);
        assert_eq!(std::fs::metadata(&dir).unwrap().permissions().mode() & 0o777, 0o700);
        assert_eq!(mode("app-log.txt"), 0o600);
        // The file started after a roll-over too
        append_log_in(&dir, "bbbbbbbb\n", 10);
        assert_eq!(mode("app-log.txt"), 0o600);
        assert_eq!(mode("app-log.1.txt"), 0o600);
        // Files and a folder left readable by an older build are tightened
        let loose = std::fs::Permissions::from_mode;
        std::fs::set_permissions(&dir, loose(0o755)).unwrap();
        std::fs::set_permissions(dir.join("app-log.txt"), loose(0o644)).unwrap();
        std::fs::set_permissions(dir.join("app-log.1.txt"), loose(0o644)).unwrap();
        tighten_log_permissions(&dir);
        assert_eq!(std::fs::metadata(&dir).unwrap().permissions().mode() & 0o777, 0o700);
        assert_eq!(mode("app-log.txt"), 0o600);
        assert_eq!(mode("app-log.1.txt"), 0o600);
        // A link in a file's place is left alone
        let other = tmp.join("other");
        std::fs::write(&other, "x").unwrap();
        std::fs::set_permissions(&other, loose(0o644)).unwrap();
        std::fs::remove_file(dir.join("app-log.1.txt")).unwrap();
        std::os::unix::fs::symlink(&other, dir.join("app-log.1.txt")).unwrap();
        tighten_log_permissions(&dir);
        assert_eq!(std::fs::metadata(&other).unwrap().permissions().mode() & 0o777, 0o644);
    }
}
