// Reports (docs/design/reports.md "Detailed design", "In every build"): every build handles the reports in its own
// folder (`<build folder>/reports/`, report_core::dir_for), and talks to the waiting command (src-tauri/report-send)
// by files there
use crate::settings_window;
use crate::window::{current_mode, WindowMode};
use crate::{append_log, home, now_ms, private_fs};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

pub(crate) const SKILL_NAME: &str = "tomarigi-report";
const DEV_IDENTIFIER: &str = "net.mohtech.tomarigi-desktop.dev";
// The app's identifier, set when reports start (setup); the reports folder is this build's
static IDENTIFIER: OnceLock<String> = OnceLock::new();
// The command takes the dev run as up while handler.json is younger than this (HANDLER_FRESH_MS in report-send)
const HANDLER_FRESH_MS: u64 = 10_000;
const HANDLER_EVERY_MS: u64 = 2_000;
const WAITER_EVERY_MS: u64 = 3_000;
// A chick's Bash call reaches its transcript once the background command has returned; looked for this long
const CHICK_LOOK_MS: u64 = 30_000;
const WINDOW_PREFIX: &str = "report-";

static QUITTING: AtomicBool = AtomicBool::new(false);
static STATE: Mutex<Option<State>> = Mutex::new(None);

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ReportEntry {
    id: String,
    agent: String,
    session_id: String,
    cwd: String,
    source: String,
    title: String,
    sent_at: u64,
    withdrawn: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    chick_file: Option<String>,
}

struct Waiter {
    pid: u32,
    started_at: String,
}

struct Known {
    entry: ReportEntry,
    waiter: Waiter,
}

#[derive(Default)]
struct State {
    handling: bool,
    logged_other: bool,
    reports: BTreeMap<String, Known>,
    open_windows: HashSet<String>,
    // None until the page has said which Claude Code roots it watches
    claude_roots: Option<Vec<PathBuf>>,
    last_handler_ms: u64,
    last_waiter_ms: u64,
}

pub(crate) fn reports_dir() -> PathBuf {
    // Tests point a debug build elsewhere; a released build always uses its own folder
    #[cfg(debug_assertions)]
    if let Some(dir) = std::env::var_os("TOMARIGI_REPORTS_DIR") {
        return PathBuf::from(dir);
    }
    let fallback = if cfg!(debug_assertions) { DEV_IDENTIFIER } else { report_core::APP_IDENTIFIER };
    let identifier = IDENTIFIER.get().map(String::as_str).unwrap_or(fallback);
    report_core::dir_for(&home(), identifier).join("reports")
}

fn is_dev_run() -> bool {
    IDENTIFIER.get().is_some_and(|i| i == DEV_IDENTIFIER)
}

/// A report id as the command makes it (`YYYYMMDD-HHMMSS-<8 hex>`): anything else the page sends is refused before
/// it names a folder (RB6)
pub(crate) fn is_report_id(id: &str) -> bool {
    let b = id.as_bytes();
    b.len() == 24
        && b[..8].iter().all(u8::is_ascii_digit)
        && b[8] == b'-'
        && b[9..15].iter().all(u8::is_ascii_digit)
        && b[15] == b'-'
        && b[16..].iter().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(c))
}

fn checkout() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).parent().map(Path::to_path_buf).unwrap_or_default()
}

/// The process's start time, the same value the command writes (report-core), None when it isn't running
fn process_start(pid: u32) -> Option<String> {
    report_core::process::start_time(pid)
}

/// A command that couldn't see processes itself (in Codex's sandbox) wrote no start time: then the pid alone tells
fn alive(pid: u32, started_at: &str) -> bool {
    report_core::process::alive(pid, started_at)
}

fn write_private(path: &Path, text: &str) -> std::io::Result<()> {
    private_fs::write_atomic(&path.with_extension("tmp"), path, text, private_fs::IfModeFails::Fail)
}

fn read_json(path: &Path) -> Option<Value> {
    serde_json::from_str(&fs::read_to_string(path).ok()?).ok()
}

// ---- Who handles reports (R11, R12) ----

#[derive(Debug, PartialEq)]
pub(crate) enum HandlerChoice {
    Handle,
    Other { pid: u32, checkout: String },
}

/// Whether this run handles reports, from handler.json as it is now. `live` tells whether a pid with that start time runs
pub(crate) fn choose_handler(handler: Option<&Value>, own_pid: u32, now: u64, live: impl Fn(u32, &str) -> bool) -> HandlerChoice {
    let Some(h) = handler else { return HandlerChoice::Handle };
    let pid = h["pid"].as_u64().unwrap_or(0) as u32;
    let at = h["at"].as_u64().unwrap_or(0);
    let started = h["startedAt"].as_str().unwrap_or("");
    if pid == own_pid || now.saturating_sub(at) > HANDLER_FRESH_MS || !live(pid, started) {
        return HandlerChoice::Handle;
    }
    HandlerChoice::Other { pid, checkout: h["checkout"].as_str().unwrap_or("").to_string() }
}

// ---- Linking the skill (R2) ----

#[derive(Debug, PartialEq)]
pub(crate) enum LinkAction {
    Link,
    Keep,
    Leave,
}

/// What to do with `<skills dir>/tomarigi-report`: link it when missing, a link to nothing, or a link into a checkout of
/// this repo (another worktree); keep a link already to `target`; leave anything else as the user has it
pub(crate) fn link_action(path: &Path, target: &Path) -> LinkAction {
    let Ok(meta) = fs::symlink_metadata(path) else { return LinkAction::Link };
    if !meta.file_type().is_symlink() {
        return LinkAction::Leave;
    }
    let Ok(to) = fs::read_link(path) else { return LinkAction::Leave };
    if to == target {
        return LinkAction::Keep;
    }
    if !path.exists() || is_this_repo_skill(&to) {
        return LinkAction::Link;
    }
    LinkAction::Leave
}

fn is_this_repo_skill(skill: &Path) -> bool {
    let Some(repo) = skill.parent().and_then(Path::parent) else { return false };
    skill.file_name().is_some_and(|n| n == SKILL_NAME)
        && fs::read_to_string(repo.join("src-tauri").join("tauri.conf.json"))
            .is_ok_and(|t| t.contains("\"net.mohtech.tomarigi-desktop\""))
}

fn link_into(dir: &Path, target: &Path) {
    let path = dir.join(SKILL_NAME);
    match link_action(&path, target) {
        LinkAction::Keep => {}
        LinkAction::Leave => append_log(&format!(
            "[reports] left {}: not a link into this app's repo",
            crate::settings_file::display_path(&home(), &path)
        )),
        LinkAction::Link => {
            fs::create_dir_all(dir).ok();
            if fs::symlink_metadata(&path).is_ok() {
                fs::remove_file(&path).ok();
            }
            #[cfg(unix)]
            let made = std::os::unix::fs::symlink(target, &path);
            #[cfg(windows)]
            let made = std::os::windows::fs::symlink_dir(target, &path);
            match made {
                Ok(()) => append_log(&format!("[reports] linked {} -> {}", path.display(), target.display())),
                Err(e) => append_log(&format!("[reports] couldn't link {}: {e}", path.display())),
            }
        }
    }
}

/// The page passes the Claude Code roots it watches; Codex reads `~/.agents/skills`. Only the run handling reports links.
/// The page can call this before setup has started reports (Tauri makes the config's window before setup) or before
/// this run takes the reports, so the roots are kept and linked when it does
#[tauri::command]
pub(crate) fn reports_link_skill(claude_roots: Vec<String>) {
    let roots: Vec<PathBuf> = claude_roots.iter().map(|r| crate::expand(r)).collect();
    let handling = {
        let mut guard = STATE.lock().unwrap();
        let state = guard.get_or_insert_with(State::default);
        state.claude_roots = Some(roots.clone());
        state.handling
    };
    append_log(&format!("[reports] Claude Code roots from the page: {} (linking now: {handling})", roots.len()));
    if handling && is_dev_run() {
        link_all(&roots);
    }
}

fn link_all(claude_roots: &[PathBuf]) {
    let target = checkout().join("skills").join(SKILL_NAME);
    for root in claude_roots {
        link_into(&root.join("skills"), &target);
    }
    link_into(&home().join(".agents").join("skills"), &target);
}

// ---- The loop ----

pub(crate) fn start(app: &AppHandle) {
    IDENTIFIER.set(app.config().identifier.clone()).ok();
    STATE.lock().unwrap().get_or_insert_with(State::default);
    let capability = tauri::ipc::CapabilityBuilder::new("reports")
        .window(format!("{WINDOW_PREFIX}*"))
        .permission("core:default")
        .permission("core:window:allow-close")
        .permission("core:window:allow-set-title");
    if let Err(e) = app.add_capability(capability) {
        append_log(&format!("[reports] couldn't add the window's capability: {e}"));
    }
    let handle = app.clone();
    std::thread::spawn(move || loop {
        tick(&handle);
        std::thread::sleep(Duration::from_millis(1000));
    });
}

pub(crate) fn mark_quitting() {
    QUITTING.store(true, Ordering::SeqCst);
}

fn tick(app: &AppHandle) {
    let dir = reports_dir();
    let now = now_ms();
    let mut guard = STATE.lock().unwrap();
    let Some(state) = guard.as_mut() else { return };
    if now.saturating_sub(state.last_handler_ms) >= HANDLER_EVERY_MS {
        state.last_handler_ms = now;
        let own = std::process::id();
        match choose_handler(read_json(&dir.join("handler.json")).as_ref(), own, now, alive) {
            HandlerChoice::Handle => {
                let first = !state.handling;
                let own_start = process_start(own).unwrap_or_default();
                let body = json!({ "pid": own, "startedAt": own_start, "checkout": checkout(), "at": now });
                let written = private_fs::make_dir(&dir).and_then(|()| write_private(&dir.join("handler.json"), &body.to_string()));
                if written.is_ok() && first {
                    state.handling = true;
                    append_log("[reports] this run shows the reports");
                    remove_gone(&dir, &HashSet::new());
                    crate::report_attach::clean_now_and_then(true);
                    // Until the settings register the skill (docs/design/reports.md "In every build"), only a
                    // dev run links it, to its checkout
                    if let Some(roots) = state.claude_roots.as_ref().filter(|_| is_dev_run()) {
                        link_all(roots);
                    }
                }
            }
            HandlerChoice::Other { pid, checkout } => {
                if !state.logged_other {
                    state.logged_other = true;
                    append_log(&format!("[reports] another run (pid {pid}, {checkout}) shows the reports"));
                }
                if state.handling {
                    state.handling = false;
                    state.reports.clear();
                    app.emit("reports-changed", Vec::<ReportEntry>::new()).ok();
                }
                return;
            }
        }
    }
    if !state.handling {
        return;
    }
    let check_waiters = now.saturating_sub(state.last_waiter_ms) >= WAITER_EVERY_MS;
    if check_waiters {
        state.last_waiter_ms = now;
        remove_unsent(&dir);
        crate::report_attach::clean_now_and_then(false);
    }
    let before: Vec<ReportEntry> = state.reports.values().map(|k| k.entry.clone()).collect();
    scan(&dir, state, now, check_waiters);
    let after: Vec<ReportEntry> = state.reports.values().map(|k| k.entry.clone()).collect();
    if before != after {
        app.emit("reports-changed", after).ok();
    }
}

/// Deletes the folders whose waiting command is gone, except those with a window open
fn remove_gone(dir: &Path, open: &HashSet<String>) {
    let Ok(names) = fs::read_dir(dir) else { return };
    for e in names.flatten() {
        let id = e.file_name().to_string_lossy().to_string();
        if !e.path().is_dir() || open.contains(&id) {
            continue;
        }
        let Some(meta) = read_json(&e.path().join("meta.json")) else { continue };
        let pid = meta["waiter"]["pid"].as_u64().unwrap_or(0) as u32;
        if !alive(pid, meta["waiter"]["startedAt"].as_str().unwrap_or("")) {
            fs::remove_dir_all(e.path()).ok();
            crate::report_attach::remove(&id);
            append_log(&format!("[reports] removed {id}: its command is gone"));
        }
    }
}

fn scan(dir: &Path, state: &mut State, now: u64, check_waiters: bool) {
    let mut seen = HashSet::new();
    let mut answered = HashSet::new();
    if let Ok(names) = fs::read_dir(dir) {
        for e in names.flatten() {
            let path = e.path();
            if !path.is_dir() {
                continue;
            }
            let id = e.file_name().to_string_lossy().to_string();
            // Answered (sent, closed or replaced): the command is about to print it and delete the folder
            if path.join("result.json").exists() {
                answered.insert(id);
                continue;
            }
            seen.insert(id.clone());
            if state.reports.contains_key(&id) {
                continue;
            }
            let Some(meta) = read_json(&path.join("meta.json")) else { continue };
            let s = |k: &str| meta[k].as_str().unwrap_or("").to_string();
            state.reports.insert(
                id.clone(),
                Known {
                    entry: ReportEntry {
                        id: id.clone(),
                        agent: s("agent"),
                        session_id: s("sessionId"),
                        cwd: s("cwd"),
                        source: s("source"),
                        title: s("title"),
                        sent_at: meta["sentAt"].as_u64().unwrap_or(now),
                        withdrawn: false,
                        chick_file: None,
                    },
                    waiter: Waiter {
                        pid: meta["waiter"]["pid"].as_u64().unwrap_or(0) as u32,
                        started_at: meta["waiter"]["startedAt"].as_str().unwrap_or("").to_string(),
                    },
                },
            );
        }
    }
    let roots = state.claude_roots.clone().unwrap_or_default();
    let open = state.open_windows.clone();
    state.reports.retain(|id, known| {
        let gone = !seen.contains(id) || (check_waiters && !alive(known.waiter.pid, &known.waiter.started_at));
        if gone && !known.entry.withdrawn {
            known.entry.withdrawn = true;
            append_log(&format!("[reports] {id} withdrawn: the agent no longer waits"));
        }
        if known.entry.withdrawn && !open.contains(id) {
            // A command still polling for its result.json (one replaced by a newer send) would wait for ever if its
            // folder went first: it deletes the folder itself once it has read the file
            if !answered.contains(id) || !alive(known.waiter.pid, &known.waiter.started_at) {
                fs::remove_dir_all(dir.join(id)).ok();
            }
            crate::report_attach::remove(id);
            return false;
        }
        if known.entry.agent == "claude"
            && known.entry.chick_file.is_none()
            && now.saturating_sub(known.entry.sent_at) < CHICK_LOOK_MS
        {
            known.entry.chick_file = find_chick(&roots, &known.entry);
        }
        true
    });
}

/// The chick (subagent) that sent it: the newest `subagents/agent-*.jsonl` of the session written since the send whose
/// Bash call ran the skill's command on the same file. A chick has its parent's CLAUDE_CODE_SESSION_ID
fn find_chick(roots: &[PathBuf], entry: &ReportEntry) -> Option<String> {
    let since = UNIX_EPOCH + Duration::from_millis(entry.sent_at.saturating_sub(5_000));
    let mut best: Option<(SystemTime, String)> = None;
    for root in roots {
        let Ok(projects) = fs::read_dir(root.join("projects")) else { continue };
        for project in projects.flatten() {
            let Ok(files) = fs::read_dir(project.path().join(&entry.session_id).join("subagents")) else { continue };
            for f in files.flatten() {
                let name = f.file_name().to_string_lossy().to_string();
                if !name.starts_with("agent-") || !name.ends_with(".jsonl") {
                    continue;
                }
                let Ok(modified) = f.metadata().and_then(|m| m.modified()) else { continue };
                if modified < since || best.as_ref().is_some_and(|(t, _)| *t >= modified) {
                    continue;
                }
                let Ok(text) = fs::read_to_string(f.path()) else { continue };
                if text.lines().any(|l| l.contains(SKILL_NAME) && l.contains(&entry.source) && l.contains("\"Bash\"")) {
                    best = Some((modified, name));
                }
            }
        }
    }
    best.map(|(_, n)| n)
}

// ---- Commands for the page ----

#[tauri::command]
pub(crate) fn reports_list() -> Vec<ReportEntry> {
    let guard = STATE.lock().unwrap();
    guard.as_ref().map(|s| s.reports.values().map(|k| k.entry.clone()).collect()).unwrap_or_default()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ReportContent {
    entry: ReportEntry,
    markdown: String,
    draft: Option<Value>,
    // media.json's list as the command wrote it (images.json from a command before audio and video); None for a report
    // sent before anything was taken
    media: Option<Value>,
}

#[tauri::command]
pub(crate) fn reports_get(id: String) -> Option<ReportContent> {
    let entry = {
        let guard = STATE.lock().unwrap();
        guard.as_ref()?.reports.get(&id)?.entry.clone()
    };
    let folder = reports_dir().join(&id);
    Some(ReportContent {
        entry,
        markdown: fs::read_to_string(folder.join("report.md")).unwrap_or_default(),
        draft: read_json(&folder.join("draft.json")),
        media: read_json(&folder.join("media.json"))
            .map(|v| v["media"].clone())
            .or_else(|| read_json(&folder.join("images.json")).map(|v| v["images"].clone())),
    })
}

// ---- The tomarigi-report scheme: the window reads the report's own copies, and nothing else (R13) ----

pub(crate) const SCHEME: &str = "tomarigi-report";
// At most this much a response, so a 200 MB video is read a piece at a time as the player asks
const PART_BYTES: u64 = 4 * 1024 * 1024;
// A request without a range gets the whole file up to this size (an image); past it, the first part
const WHOLE_BYTES: u64 = 10 * 1024 * 1024;

#[derive(Debug, PartialEq)]
pub(crate) enum Part {
    Whole,
    Range { start: u64, end: u64 },
    Unsatisfiable,
}

/// Which bytes to answer a request with: the first range asked (at most PART_BYTES), the whole file when no range is
/// asked and it is small, otherwise its first part. A malformed range is ignored, as RFC 9110 lets a server do
pub(crate) fn part_of(range: Option<&str>, len: u64) -> Part {
    let first_part = |start: u64| Part::Range { start, end: (start + PART_BYTES).min(len) - 1 };
    let unasked = if len <= WHOLE_BYTES { Part::Whole } else { first_part(0) };
    let Some(spec) = range.and_then(|r| r.trim().strip_prefix("bytes=")) else { return unasked };
    let Some((a, b)) = spec.split(',').next().unwrap_or("").trim().split_once('-') else { return unasked };
    let (a, b) = (a.trim(), b.trim());
    if len == 0 {
        return Part::Unsatisfiable;
    }
    let (start, end) = match (a.parse::<u64>().ok(), b.parse::<u64>().ok()) {
        (Some(s), Some(e)) if s <= e => (s, e.min(len - 1)),
        (Some(s), None) if b.is_empty() => (s, len - 1),
        (None, Some(n)) if a.is_empty() && n > 0 => (len - n.min(len), len - 1),
        _ => return unasked,
    };
    if start >= len {
        return Part::Unsatisfiable;
    }
    Part::Range { start, end: end.min(start + PART_BYTES - 1) }
}

pub(crate) fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    let hex = |b: u8| (b as char).to_digit(16).map(|d| d as u8);
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                out.push(h * 16 + l);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// `<id>/<file>` from the request's path (`convertFileSrc` encodes the slash between them)
pub(crate) fn id_and_file(path: &str) -> Option<(String, String)> {
    let decoded = percent_decode(path.trim_start_matches('/'));
    let (id, file) = decoded.split_once('/')?;
    if id.is_empty() || id.contains(['/', '\\', '.']) || crate::mime::of_report_media(file).is_none() {
        return None;
    }
    Some((id.to_string(), file.to_string()))
}

fn scheme_response(request: &tauri::http::Request<Vec<u8>>) -> tauri::http::Response<Vec<u8>> {
    use std::io::{Read, Seek, SeekFrom};
    use tauri::http::{header, Response, StatusCode};
    let empty = |status: StatusCode| Response::builder().status(status).body(Vec::new()).unwrap();
    let Some((id, file)) = id_and_file(request.uri().path()) else { return empty(StatusCode::NOT_FOUND) };
    let known = STATE.lock().unwrap().as_ref().is_some_and(|s| s.reports.contains_key(&id));
    if !known {
        return empty(StatusCode::NOT_FOUND);
    }
    let folder = reports_dir().join(&id);
    // images/ is where a command before audio and video put them
    let path = [folder.join("media").join(&file), folder.join("images").join(&file)]
        .into_iter()
        .find(|p| fs::symlink_metadata(p).is_ok_and(|m| m.file_type().is_file()));
    let Some(path) = path else { return empty(StatusCode::NOT_FOUND) };
    let Ok(mut f) = fs::File::open(&path) else { return empty(StatusCode::NOT_FOUND) };
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    let mime = crate::mime::of_report_media(&file).unwrap_or("application/octet-stream");
    let range = request.headers().get(header::RANGE).and_then(|v| v.to_str().ok());
    let part = part_of(range, len);
    let builder = Response::builder().header(header::CONTENT_TYPE, mime).header(header::ACCEPT_RANGES, "bytes");
    let (builder, start, count) = match part {
        Part::Unsatisfiable => {
            return Response::builder()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(header::CONTENT_RANGE, format!("bytes */{len}"))
                .body(Vec::new())
                .unwrap()
        }
        Part::Whole => (builder.status(StatusCode::OK), 0, len),
        Part::Range { start, end } => (
            builder.status(StatusCode::PARTIAL_CONTENT).header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{len}")),
            start,
            end - start + 1,
        ),
    };
    let builder = builder.header(header::CONTENT_LENGTH, count);
    if request.method() == tauri::http::Method::HEAD {
        return builder.body(Vec::new()).unwrap();
    }
    let mut body = vec![0; count as usize];
    if f.seek(SeekFrom::Start(start)).and_then(|_| f.read_exact(&mut body)).is_err() {
        return empty(StatusCode::INTERNAL_SERVER_ERROR);
    }
    builder.body(body).unwrap()
}

/// The scheme's handler (lib.rs). Answers on a thread of its own, as
/// a read can take a moment
pub(crate) fn serve<R: tauri::Runtime>(
    _ctx: tauri::UriSchemeContext<'_, R>,
    request: tauri::http::Request<Vec<u8>>,
    responder: tauri::UriSchemeResponder,
) {
    std::thread::spawn(move || {
        let started = std::time::Instant::now();
        let response = scheme_response(&request);
        // What each player asked for and got, for checking how the engines read a big video
        let asked = request.headers().get(tauri::http::header::RANGE).and_then(|v| v.to_str().ok()).unwrap_or("-");
        append_log(&format!(
            "[reports] {} {} range {asked} -> {} {} bytes in {} ms",
            request.method(),
            request.uri().path(),
            response.status().as_u16(),
            response.body().len(),
            started.elapsed().as_millis()
        ));
        responder.respond(response);
    });
}

// A folder the command was still taking files into when it was killed: no meta.json, left over an hour
const UNSENT_KEEP: Duration = Duration::from_secs(60 * 60);

fn remove_unsent(dir: &Path) {
    let Ok(names) = fs::read_dir(dir) else { return };
    for e in names.flatten() {
        let path = e.path();
        if !path.is_dir() || path.join("meta.json").exists() {
            continue;
        }
        let old = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|age| age > UNSENT_KEEP);
        if old {
            fs::remove_dir_all(&path).ok();
            append_log(&format!("[reports] removed {}: never sent", e.file_name().to_string_lossy()));
        }
    }
}

#[tauri::command]
pub(crate) fn reports_save_draft(id: String, draft: Value) {
    if !is_known(&id) {
        return;
    }
    let folder = reports_dir().join(&id);
    if folder.is_dir() {
        let body = json!({
            "comments": draft["comments"],
            "note": draft["note"],
            "noteAttachments": draft["noteAttachments"],
            "savedAt": now_ms()
        });
        write_private(&folder.join("draft.json"), &body.to_string()).ok();
    }
}

pub(crate) fn is_known(id: &str) -> bool {
    is_report_id(id) && STATE.lock().unwrap().as_ref().is_some_and(|s| s.reports.contains_key(id))
}

/// A report the agent still waits for, as this run last saw it: files can be attached to it
pub(crate) fn is_waiting(id: &str) -> bool {
    is_report_id(id) && STATE.lock().unwrap().as_ref().and_then(|s| s.reports.get(id)).is_some_and(|k| !k.entry.withdrawn)
}

fn waiter_alive(id: &str) -> bool {
    let guard = STATE.lock().unwrap();
    guard
        .as_ref()
        .and_then(|s| s.reports.get(id))
        .is_some_and(|k| !k.entry.withdrawn && alive(k.waiter.pid, &k.waiter.started_at))
}

fn close_window(app: &AppHandle, id: &str) {
    if let Some(w) = app.get_webview_window(&format!("{WINDOW_PREFIX}{id}")) {
        w.destroy().ok();
    }
}

/// Writes the user's comments for the waiting command. false when the agent no longer waits: the window shows that
/// instead, never "sent" (R9)
#[tauri::command]
pub(crate) fn reports_send(app: AppHandle, id: String, mut result: Value) -> bool {
    if !waiter_alive(&id) {
        mark_withdrawn(&app, &id);
        return false;
    }
    crate::report_attach::finish_send(&crate::report_attach::attachments_dir().join(&id), &mut result, now_ms());
    let ok = write_private(&reports_dir().join(&id).join("result.json"), &result.to_string()).is_ok();
    if ok {
        append_log(&format!("[reports] {id} sent"));
        forget(&app, &id);
    }
    ok
}

/// The user closed the report without sending: the agent is told it was closed, or, when it no longer waits, the
/// folder is deleted
#[tauri::command]
pub(crate) fn reports_discard(app: AppHandle, id: String) {
    if !is_known(&id) {
        return;
    }
    if waiter_alive(&id) {
        write_private(&reports_dir().join(&id).join("result.json"), &json!({ "status": "closed" }).to_string()).ok();
        append_log(&format!("[reports] {id} closed without sending"));
    } else {
        fs::remove_dir_all(reports_dir().join(&id)).ok();
    }
    crate::report_attach::remove(&id);
    forget(&app, &id);
}

fn mark_withdrawn(app: &AppHandle, id: &str) {
    let list = {
        let mut guard = STATE.lock().unwrap();
        let Some(state) = guard.as_mut() else { return };
        if let Some(k) = state.reports.get_mut(id) {
            k.entry.withdrawn = true;
        }
        state.reports.values().map(|k| k.entry.clone()).collect::<Vec<_>>()
    };
    app.emit("reports-changed", list).ok();
}

fn forget(app: &AppHandle, id: &str) {
    let list = {
        let mut guard = STATE.lock().unwrap();
        let Some(state) = guard.as_mut() else { return };
        state.reports.remove(id);
        state.open_windows.remove(id);
        state.reports.values().map(|k| k.entry.clone()).collect::<Vec<_>>()
    };
    app.emit("reports-changed", list).ok();
    close_window(app, id);
}

/// Opens a link from a report in the default browser, only on the user's click (R13)
#[tauri::command]
pub(crate) fn reports_open_link(app: AppHandle, url: String) {
    use tauri_plugin_opener::OpenerExt;
    let lower = url.to_ascii_lowercase();
    if lower.starts_with("https://") || lower.starts_with("http://") || lower.starts_with("mailto:") {
        app.opener().open_url(url, None::<&str>).ok();
    }
}

/// Opens the report's window, or brings it to the front (R5)
#[tauri::command]
pub(crate) fn reports_open(app: AppHandle, id: String, title: String) {
    if !is_known(&id) {
        return;
    }
    let handle = app.clone();
    app.run_on_main_thread(move || open_window(&handle, &id, &title)).ok();
}

/// In floating mode the app is an Accessory app whose panel never takes focus, and the report window is opened from
/// that panel: set_focus alone made it key with the app inactive, so typing reached the fields but WebKit drew no caret
/// in them (R6). So it is built hidden and shown by `settings_window::focus`, which activates the app and makes the
/// window key once the app is active, and closing gives the front back (docs/design/settings-window.md "Settings window")
fn open_window(app: &AppHandle, id: &str, title: &str) {
    let label = format!("{WINDOW_PREFIX}{id}");
    if current_mode() == WindowMode::Floating {
        settings_window::remember_front_app();
    }
    if let Some(w) = app.get_webview_window(&label) {
        w.unminimize().ok();
        settings_window::focus(&w);
        return;
    }
    let known = STATE.lock().unwrap().as_ref().is_some_and(|s| s.reports.contains_key(id));
    if !known {
        return;
    }
    let url = format!("index.html?view=report&id={id}");
    let built = WebviewWindowBuilder::new(app, &label, WebviewUrl::App(url.into()))
        .title(title)
        .inner_size(760.0, 680.0)
        .min_inner_size(420.0, 360.0)
        .resizable(true)
        .theme(Some(tauri::Theme::Dark))
        .background_color(tauri::window::Color(24, 24, 30, 255))
        .visible(false)
        .build();
    let win = match built {
        Ok(w) => w,
        Err(e) => {
            append_log(&format!("[reports] window failed: {e}"));
            return;
        }
    };
    if let Some(state) = STATE.lock().unwrap().as_mut() {
        state.open_windows.insert(id.to_string());
    }
    let w = win.clone();
    let id = id.to_string();
    win.on_window_event(move |event| match event {
        // Closed by the user: the page decides (R8). Closed by quitting: nothing is written, so the report waits on and
        // its draft comes back with the next dev run (R9)
        WindowEvent::CloseRequested { api, .. } if !QUITTING.load(Ordering::SeqCst) => {
            api.prevent_close();
            w.emit_to(w.label(), "report-close-requested", ()).ok();
        }
        WindowEvent::DragDrop(event) => crate::report_attach::on_drag(&w, event),
        WindowEvent::Destroyed => {
            if let Some(state) = STATE.lock().unwrap().as_mut() {
                state.open_windows.remove(&id);
            }
            settings_window::give_front_back();
        }
        _ => {}
    });
    settings_window::focus(&win);
    settings_window::focus_later(app, &label);
    append_log(&format!("[reports] opened {}", label));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn handler(pid: u32, at: u64) -> Value {
        json!({ "pid": pid, "startedAt": "Mon", "checkout": "/a", "at": at })
    }

    #[cfg(unix)]
    #[test]
    fn an_answered_folder_is_left_to_its_waiting_command() {
        let dir = std::env::temp_dir().join(format!("reports-answered-{}", std::process::id()));
        fs::remove_dir_all(&dir).ok();
        let own = std::process::id();
        let waiting = format!("answered-waiting-{own}");
        let gone = format!("answered-gone-{own}");
        // No running process has this pid, so its command is gone
        for (id, pid) in [(&waiting, own), (&gone, 99_999_999)] {
            fs::create_dir_all(dir.join(id)).unwrap();
            let meta = json!({ "agent": "codex", "title": id, "sentAt": 1, "waiter": { "pid": pid, "startedAt": "" } });
            fs::write(dir.join(id).join("meta.json"), meta.to_string()).unwrap();
        }
        let mut state = State::default();
        scan(&dir, &mut state, 2, false);
        assert!(state.reports.contains_key(&waiting) && state.reports.contains_key(&gone));

        // A newer send of the same file answers the older ones with "replaced" (report-send)
        for id in [&waiting, &gone] {
            fs::write(dir.join(id).join("result.json"), r#"{"status":"replaced"}"#).unwrap();
        }
        scan(&dir, &mut state, 3, false);
        assert!(state.reports.is_empty(), "both leave the list");
        assert!(dir.join(&waiting).join("result.json").exists(), "the waiting command still reads its result");
        assert!(!dir.join(&gone).exists(), "nobody reads the result of a command that is gone");
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn the_commands_take_only_a_report_id_this_run_knows() {
        let known = "20261203-101500-0a1b2c3d";
        for (id, want) in [
            (known, true),
            ("20261203-101500-0A1B2C3D", false),
            ("20261203-101500-0a1b2c3", false),
            ("20261203-101500-0a1b2c3d0", false),
            ("2026120x-101500-0a1b2c3d", false),
            ("20261203_101500-0a1b2c3d", false),
            ("../../../../etc/passwd", false),
            ("20261203-101500-0a1b/../", false),
            ("", false),
        ] {
            assert_eq!(is_report_id(id), want, "{id}");
        }
        // A well-formed id this run hasn't seen names nothing, and nothing is known before reports start
        let unknown = "20261203-101500-ffffffff";
        let waiter = Waiter { pid: 1, started_at: String::new() };
        let entry = ReportEntry {
            id: known.into(),
            agent: "codex".into(),
            session_id: String::new(),
            cwd: String::new(),
            source: String::new(),
            title: String::new(),
            sent_at: 0,
            withdrawn: false,
            chick_file: None,
        };
        let before = STATE.lock().unwrap().take();
        assert!(!is_known(known));
        STATE.lock().unwrap().get_or_insert_with(State::default).reports.insert(known.into(), Known { entry, waiter });
        assert!(is_known(known));
        assert!(!is_known(unknown));
        assert!(!is_known("../x"));
        *STATE.lock().unwrap() = before;
    }

    #[test]
    fn the_first_live_dev_run_keeps_the_reports() {
        let live = |_: u32, _: &str| true;
        let dead = |_: u32, _: &str| false;
        assert_eq!(choose_handler(None, 1, 100_000, live), HandlerChoice::Handle);
        assert_eq!(choose_handler(Some(&handler(1, 99_000)), 1, 100_000, live), HandlerChoice::Handle);
        assert_eq!(choose_handler(Some(&handler(2, 80_000)), 1, 100_000, live), HandlerChoice::Handle);
        assert_eq!(choose_handler(Some(&handler(2, 99_000)), 1, 100_000, dead), HandlerChoice::Handle);
        assert_eq!(
            choose_handler(Some(&handler(2, 99_000)), 1, 100_000, live),
            HandlerChoice::Other { pid: 2, checkout: "/a".into() }
        );
    }

    #[test]
    fn the_window_reads_only_the_names_the_command_writes() {
        for ok in ["1.png", "12.jpg", "3.gif", "4.webp", "5.svg", "6.mp4", "7.mov", "8.webm", "9.weba", "10.m4a", "11.mp3", "12.aac", "13.wav", "14.flac", "15.ogg"] {
            assert!(crate::mime::of_report_media(ok).is_some(), "{ok}");
        }
        for bad in ["", "../1.png", "a/1.png", "1.exe", "1.png.tmp", "1.part", ".png", "x.png", "1", "/1.png"] {
            assert!(crate::mime::of_report_media(bad).is_none(), "{bad}");
        }
        assert_eq!(id_and_file("/20261203-154137-1bd8118e%2F2.mp4"), Some(("20261203-154137-1bd8118e".into(), "2.mp4".into())));
        assert_eq!(id_and_file("/20261203-154137-1bd8118e/2.mp4"), Some(("20261203-154137-1bd8118e".into(), "2.mp4".into())));
        for bad in ["/..%2F1.png", "/a%2F..%2F1.png", "/a%2Fb%2F1.png", "/%2F1.png", "/a", "/a%2F1.part"] {
            assert_eq!(id_and_file(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_player_reads_a_part_at_a_time() {
        const M: u64 = 1024 * 1024;
        let r = |start, end| Part::Range { start, end };
        // No range: an image whole, a big video its first part
        assert_eq!(part_of(None, 3 * M), Part::Whole);
        assert_eq!(part_of(None, 200 * M), r(0, 4 * M - 1));
        // An open range, from the start and from the middle (a seek), and near the end
        assert_eq!(part_of(Some("bytes=0-"), 200 * M), r(0, 4 * M - 1));
        assert_eq!(part_of(Some("bytes=104857600-"), 200 * M), r(100 * M, 104 * M - 1));
        assert_eq!(part_of(Some("bytes=0-"), 100), r(0, 99));
        // A closed range, kept within the file and the part
        assert_eq!(part_of(Some("bytes=0-1"), 100), r(0, 1));
        assert_eq!(part_of(Some("bytes=10-1000"), 100), r(10, 99));
        assert_eq!(part_of(Some("bytes=0-209715199"), 200 * M), r(0, 4 * M - 1));
        // The last bytes
        assert_eq!(part_of(Some("bytes=-10"), 100), r(90, 99));
        assert_eq!(part_of(Some("bytes=-1000"), 100), r(0, 99));
        // Past the end
        assert_eq!(part_of(Some("bytes=100-"), 100), Part::Unsatisfiable);
        // Several ranges: the first; malformed: as if none
        assert_eq!(part_of(Some("bytes=0-9, 20-29"), 100), r(0, 9));
        assert_eq!(part_of(Some("bytes=9-0"), 100), Part::Whole);
        assert_eq!(part_of(Some("items=0-9"), 100), Part::Whole);
        assert_eq!(part_of(Some("bytes=x-"), 100), Part::Whole);
    }

    #[cfg(unix)]
    #[test]
    fn the_skill_is_linked_only_where_it_is_ours() {
        let tmp = std::env::temp_dir().join(format!("reports-link-{}", std::process::id()));
        fs::remove_dir_all(&tmp).ok();
        let other_repo = tmp.join("other");
        fs::create_dir_all(other_repo.join("src-tauri")).unwrap();
        fs::write(other_repo.join("src-tauri/tauri.conf.json"), r#"{"identifier": "net.mohtech.tomarigi-desktop"}"#).unwrap();
        fs::create_dir_all(other_repo.join("skills").join(SKILL_NAME)).unwrap();
        let target = tmp.join("this").join("skills").join(SKILL_NAME);
        fs::create_dir_all(&target).unwrap();
        let elsewhere = tmp.join("elsewhere");
        fs::create_dir_all(&elsewhere).unwrap();
        let skills = tmp.join("skills");
        fs::create_dir_all(&skills).unwrap();
        let at = |name: &str| skills.join(name);
        use std::os::unix::fs::symlink;

        assert_eq!(link_action(&at("missing"), &target), LinkAction::Link);
        symlink(&target, at("ours")).unwrap();
        assert_eq!(link_action(&at("ours"), &target), LinkAction::Keep);
        symlink(other_repo.join("skills").join(SKILL_NAME), at("worktree")).unwrap();
        assert_eq!(link_action(&at("worktree"), &target), LinkAction::Link);
        symlink(tmp.join("nothing"), at("dangling")).unwrap();
        assert_eq!(link_action(&at("dangling"), &target), LinkAction::Link);
        fs::create_dir_all(at("folder")).unwrap();
        assert_eq!(link_action(&at("folder"), &target), LinkAction::Leave);
        symlink(&elsewhere, at("elsewhere")).unwrap();
        assert_eq!(link_action(&at("elsewhere"), &target), LinkAction::Leave);
        fs::remove_dir_all(&tmp).ok();
    }
}
