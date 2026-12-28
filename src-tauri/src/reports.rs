// Reports (docs/design/reports.md "Detailed design", "In every build"): every build handles the reports in its own
// folder (`<build folder>/reports/`, report_core::dir_for), and talks to the waiting command (src-tauri/report-send)
// by files there
use crate::focus::FocusLevel;
use crate::report_closable::{self, Closable, Flagged, Told};
use crate::report_host;
use crate::report_windows::{Closing, Opening, ReportWindows};
use crate::window_front::{self, Opened};
use crate::report_secrets::{self, Taken};
use crate::report_window_size::{self, ReportSize};
use crate::{append_log, now_ms, private_fs};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, WindowEvent};

use report_core::SKILL_NAME;
const HANDLER_EVERY_MS: u64 = 2_000;
const WAITER_EVERY_MS: u64 = 3_000;
// A chick's Bash call reaches its transcript once the background command has returned; looked for this long
const CHICK_LOOK_MS: u64 = 30_000;
const OPENED_FILE: &str = "opened";

/// The label of the report window while it is open and the report is on its list, asked each time something is sent to
/// it: nothing reaches the window after the report has gone, and a kept panel is used again for other reports
/// (report_windows.rs, docs/design/reports.md "Step 2: one window")
pub(crate) fn window_of(id: &str) -> Option<String> {
    STATE.lock().unwrap().as_ref().and_then(|s| s.window_of(id))
}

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
    /// Its window was built once (R17): a report never opened opens by itself at launch when the setting is on
    opened: bool,
    /// The session's name as the concierge names it (R3), given by the main window (`reports_set_owners`)
    #[serde(skip_serializing_if = "Option::is_none")]
    name: Option<String>,
    /// Something is written in its draft (`draft_has_writing`), for its row in the window's list (R21)
    writing: bool,
    /// Whether its session can be gone to from the window (R22): `open`, `ended` or `unknown`, given by the main window
    #[serde(skip_serializing_if = "Option::is_none")]
    reach: Option<String>,
    /// A process up the waiting command's chain has a terminal, so the pane can be found with no bird (R22). Read once
    /// when the report is taken up: a running process's chain doesn't change
    waiter_terminal: bool,
    /// A secret was saved from it: the question on closing says that it stays in the file
    secrets_saved: bool,
    /// Its session said that it can already be closed (report_closable.rs); left out for an ordinary report
    #[serde(skip_serializing_if = "Option::is_none")]
    closable: Option<Closable>,
    /// It came with the flag, so the main window tells what its birds say of the session (`reports_closable_seen`)
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    flagged: bool,
    /// Withdrawn because that session was closed or ended, with nothing lost by it
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    session_closed: bool,
}

struct Known {
    entry: ReportEntry,
    /// Its secret fields as they were when it was taken in (report_secrets.rs)
    secrets: Option<Arc<Taken>>,
    /// None when meta.json names none: taken as gone
    waiter: Option<Waiter>,
    /// The report came with the flag that its session can be closed
    flagged: Option<Flagged>,
    /// A window has shown it. `entry.opened` is also set for one only put on the list of a window already open, and not
    /// for one read from that list
    read: bool,
}

impl Known {
    /// Withdrawn, the state of a session that can be closed says nothing any more
    fn withdraw(&mut self, session_closed: bool) {
        self.entry.withdrawn = true;
        self.entry.closable = None;
        self.entry.session_closed = session_closed;
    }

    fn waited_for(&self) -> bool {
        self.waiter.as_ref().is_some_and(Waiter::alive)
    }
}

#[derive(Default)]
struct State {
    handling: bool,
    logged_other: bool,
    reports: BTreeMap<String, Known>,
    windows: ReportWindows,
    last_handler_ms: u64,
    last_waiter_ms: u64,
}

impl State {
    fn window_of(&self, id: &str) -> Option<String> {
        self.windows.label().filter(|_| self.reports.contains_key(id)).map(str::to_string)
    }

    fn list(&self) -> Vec<ReportEntry> {
        self.reports.values().map(|k| k.entry.clone()).collect()
    }
}

/// The same rule as the page's `hasWriting` (src/lib/reports.ts), checked on one table of drafts by both tests: a comment
/// or the note with text, or any attachment
pub(crate) fn draft_has_writing(draft: &Value) -> bool {
    // JavaScript's trim: Unicode white space and the BOM
    let text = |v: &Value| v.as_str().is_some_and(|s| !s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}').is_empty());
    let any = |v: &Value| v.as_array().is_some_and(|a| !a.is_empty());
    let comments = draft["comments"].as_array().map(Vec::as_slice).unwrap_or_default();
    comments.iter().any(|c| text(&c["comment"]) || any(&c["attachments"])) || text(&draft["note"]) || any(&draft["noteAttachments"])
}

fn draft_writing(folder: &Path) -> bool {
    read_json(&folder.join("draft.json")).is_some_and(|d| draft_has_writing(&d))
}

pub(crate) use crate::this_app::reports_dir;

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

use private_fs::{read_json, write_private};
use report_core::waiter::Waiter;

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
    if pid == own_pid || !report_core::handler_fresh(at, now) || !live(pid, started) {
        return HandlerChoice::Handle;
    }
    HandlerChoice::Other { pid, checkout: h["checkout"].as_str().unwrap_or("").to_string() }
}

// ---- The loop ----

/// A session id from `meta.json`, which the command wrote from the agent's environment: it is joined into paths under
/// the agent's folders (`find_chick`), so anything but a plain id (letters, digits, `-`, `_`) is dropped (the
/// feature's security review)
fn session_id(raw: &str) -> String {
    if report_core::plain_session_id(raw) { raw.to_string() } else { String::new() }
}

/// What every report window may call: the core's defaults and closing and titling itself, and only its own report's
/// commands (app-commands.rs), not the files, keys or settings the other windows use
/// `more`: what the app's own report window may call besides
pub(crate) fn window_capability(more: Option<&str>) -> tauri::ipc::CapabilityBuilder {
    let all = tauri::ipc::CapabilityBuilder::new("reports")
        .window(format!("{}*", crate::report_windows::PREFIX))
        .permission("core:default")
        .permission("core:window:allow-close")
        .permission("core:window:allow-set-title")
        .permission("report-window");
    more.into_iter().fold(all, |all, set| all.permission(set))
}

pub(crate) fn start(app: &AppHandle) {
    STATE.lock().unwrap().get_or_insert_with(State::default);
    if let Err(e) = app.add_capability(window_capability(report_host::get().window_permission)) {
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

/// A report to clean up once the state's lock is let go: its fetch is stopped and waited for (up to 3 s), which must
/// not hold up the report list, the window's reads or the UI
#[derive(Debug, PartialEq)]
struct Gone {
    id: String,
    delete_folder: bool,
    /// Its command outlived the session's pane: it is told, and deletes the folder itself
    tell_closed: bool,
    why: Option<&'static str>,
}

fn clean_up(dir: &Path, gone: Vec<Gone>) {
    for g in gone {
        crate::report_fetch::stop_and_wait(&g.id);
        if g.tell_closed {
            tell_closed(&dir.join(&g.id), false);
        } else if g.delete_folder {
            fs::remove_dir_all(dir.join(&g.id)).ok();
        }
        crate::report_attach::remove(&g.id);
        if let Some(why) = g.why {
            append_log(&format!("[reports] removed {}: {why}", g.id));
        }
    }
}

fn tell_closed(folder: &Path, pressed: bool) {
    write_private(&folder.join("result.json"), &report_closable::closed_reply(pressed).to_string()).ok();
}

fn tick(app: &AppHandle) {
    let dir = reports_dir();
    let now = now_ms();
    let Some((check_waiters, gone)) = handle(app, &dir, now) else { return };
    // The folders of gone commands go before the scan, so it doesn't take them up again
    clean_up(&dir, gone);
    after_handler(&dir, now, check_waiters, |list| emit_list(app, list));
    if check_waiters {
        look_at_flagged(app, dir.clone());
    }
    crate::close_requests::tick(app, &dir);
}

/// Whether this run handles the reports (handler.json); None when it doesn't. Else whether the waiting commands are
/// checked this time, and on the first time, the reports whose command is gone
fn handle(app: &AppHandle, dir: &Path, now: u64) -> Option<(bool, Vec<Gone>)> {
    let mut gone = Vec::new();
    let mut guard = STATE.lock().unwrap();
    let state = guard.as_mut()?;
    if now.saturating_sub(state.last_handler_ms) >= HANDLER_EVERY_MS {
        state.last_handler_ms = now;
        let own = std::process::id();
        match choose_handler(read_json(&dir.join("handler.json")).as_ref(), own, now, report_core::process::alive) {
            HandlerChoice::Handle => {
                let first = !state.handling;
                let own_start = process_start(own).unwrap_or_default();
                let body = json!({ "pid": own, "startedAt": own_start, "checkout": checkout(), "at": now });
                let written = private_fs::make_dir(&dir).and_then(|()| write_private(&dir.join("handler.json"), &body.to_string()));
                if written.is_ok() && first {
                    state.handling = true;
                    append_log("[reports] this run shows the reports");
                    gone = gone_commands(dir, now, &Waiter::alive);
                    crate::secret_write::clear_left(dir);
                    crate::report_attach::clean_now_and_then(true);
                    let handle = app.clone();
                    std::thread::spawn(move || crate::report_skill::at_launch(&handle));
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
                    emit_list(app, Vec::new());
                    drop(guard);
                    // The other run shows them now: the window has nothing left (R12)
                    close_window_if_empty(app, "the reports went to another run");
                }
                return None;
            }
        }
    }
    if !state.handling {
        return None;
    }
    let check_waiters = now.saturating_sub(state.last_waiter_ms) >= WAITER_EVERY_MS;
    if check_waiters {
        state.last_waiter_ms = now;
    }
    Some((check_waiters, gone))
}

/// The scan of a tick, once this run handles the reports: the list is changed under the lock, and the reports that
/// went are cleaned up after it is let go
fn after_handler(dir: &Path, now: u64, check_waiters: bool, emit: impl Fn(Vec<ReportEntry>)) {
    take_in_handovers(dir, now);
    if check_waiters {
        remove_unsent(dir);
        crate::report_attach::clean_now_and_then(false);
    }
    let gone = {
        let mut guard = STATE.lock().unwrap();
        let Some(state) = guard.as_mut() else { return };
        let before = state.list();
        let gone = scan(dir, state, now, check_waiters);
        let after = state.list();
        if before != after {
            for r in after.iter().filter(|r| !before.iter().any(|b| b.id == r.id)) {
                append_log(&format!("[reports] came {} withdrawn={} opened={}", r.id, r.withdrawn, r.opened));
            }
            emit(after);
        }
        gone
    };
    clean_up(dir, gone);
}

// The handover folders already logged as not the user's own
static HANDOVER_LOGGED: Mutex<Option<HashSet<PathBuf>>> = Mutex::new(None);

/// Takes in the reports the command handed over from Codex's sandbox, at once, before the reports folder's scan
/// (docs/design/reports.md "Sending from inside Codex's sandbox (the handover folder)")
fn take_in_handovers(dir: &Path, now: u64) {
    let identifier = &crate::this_app::get().identifier;
    let folders = {
        let mut logged = HANDOVER_LOGGED.lock().unwrap_or_else(|e| e.into_inner());
        crate::report_handover::folders(identifier, logged.get_or_insert_with(HashSet::new))
    };
    for h in folders {
        for o in crate::report_handover::take_in(&h, dir, now, &Waiter::alive, &process_start) {
            use crate::report_handover::Outcome;
            match o {
                Outcome::Taken(id) => append_log(&format!("[reports] took in {id} from the handover folder")),
                Outcome::Dropped { id, why, refused } => {
                    let answered = if refused { ", its command told" } else { "" };
                    append_log(&format!("[reports] dropped handover {id}: {why}{answered}"));
                }
                Outcome::Removed { id, why } => append_log(&format!("[reports] removed handover {id}: {why}")),
                Outcome::Answer { id, answer } => crate::close_requests::take(answer, &id, true),
            }
        }
    }
}

/// The folders whose waiting command is gone, to delete (at the first tick, before any window is open). A refused one
/// is kept a while all the same, as the scan keeps it: a command the app can't see may still read its answer
fn gone_commands(dir: &Path, now: u64, alive: &dyn Fn(&Waiter) -> bool) -> Vec<Gone> {
    let Ok(names) = fs::read_dir(dir) else { return Vec::new() };
    let mut gone = Vec::new();
    for e in names.flatten() {
        let id = e.file_name().to_string_lossy().to_string();
        if !e.path().is_dir() {
            continue;
        }
        let Some(meta) = read_json(&e.path().join("meta.json")) else { continue };
        if crate::report_handover::refused_lately(&meta, now) {
            continue;
        }
        if !Waiter::of(&meta).is_some_and(|w| alive(&w)) {
            gone.push(Gone { id, delete_folder: true, tell_closed: false, why: Some("its command is gone") });
        }
    }
    gone
}

/// Takes up new reports and lets go of those that went; what went is returned, to clean up outside the lock
fn scan(dir: &Path, state: &mut State, now: u64, check_waiters: bool) -> Vec<Gone> {
    let mut gone = Vec::new();
    let mut seen = HashSet::new();
    let mut answered = HashSet::new();
    if let Ok(names) = fs::read_dir(dir) {
        for e in names.flatten() {
            let path = e.path();
            if !path.is_dir() {
                continue;
            }
            let id = e.file_name().to_string_lossy().to_string();
            // Not a folder report-send makes: left alone, so no command meets a report it would refuse (`is_known`)
            if !is_report_id(&id) {
                continue;
            }
            // Answered (sent, closed or replaced): the command is about to print it and delete the folder. One that came
            // through a handover folder can't delete it, so the app does once its command has gone
            if path.join("result.json").exists() {
                if check_waiters
                    && read_json(&path.join("meta.json"))
                        .is_some_and(|m| crate::report_handover::answered_and_done(&m, now, &Waiter::alive))
                    && state.window_of(&id).is_none()
                {
                    fs::remove_dir_all(&path).ok();
                }
                answered.insert(id);
                continue;
            }
            seen.insert(id.clone());
            if state.reports.contains_key(&id) {
                continue;
            }
            let Some(meta) = read_json(&path.join("meta.json")) else { continue };
            let s = |k: &str| meta[k].as_str().unwrap_or("").to_string();
            let waiter = Waiter::of(&meta);
            let waiter_terminal = waiter.as_ref().is_some_and(|w| w.pid > 1 && crate::focus::terminal_up_from(w.pid).is_some());
            let secrets = report_secrets::take_in(&path);
            let secrets_saved = secrets.as_ref().is_some_and(|s| s.any_saved());
            let flagged = Flagged::of(&meta, &path);
            let opened = path.join(OPENED_FILE).exists();
            state.reports.insert(
                id.clone(),
                Known {
                    entry: ReportEntry {
                        id: id.clone(),
                        agent: s("agent"),
                        session_id: session_id(&s("sessionId")),
                        cwd: s("cwd"),
                        source: s("source"),
                        title: s("title"),
                        sent_at: meta["sentAt"].as_u64().unwrap_or(now),
                        withdrawn: false,
                        chick_file: None,
                        opened,
                        name: None,
                        writing: draft_writing(&path),
                        reach: None,
                        waiter_terminal,
                        secrets_saved,
                        closable: None,
                        flagged: flagged.is_some(),
                        session_closed: false,
                    },
                    secrets,
                    waiter,
                    flagged,
                    read: opened,
                },
            );
        }
    }
    let roots = crate::report_skill::claude_roots();
    // While the window is open it holds every report on the list, withdrawn ones too: they go when closed from their row
    let window_open = state.windows.is_open();
    state.reports.retain(|id, known| {
        if !known.entry.withdrawn {
            let writing = known.entry.writing;
            let waited_for = !check_waiters || known.waited_for();
            // Answered or deleted, it is over whatever its session does
            let here = seen.contains(id);
            let flagged = known.flagged.as_mut().filter(|_| here && check_waiters);
            let (closed, held) = match flagged {
                Some(f) if f.session_ended(writing, report_core::process::alive) => (true, false),
                Some(f) if !waited_for => (false, f.hold_withdrawal(writing, now)),
                _ => (false, false),
            };
            if closed {
                known.withdraw(true);
                append_log(&format!("[reports] {id} withdrawn: its session, which could be closed, has ended"));
            } else if !held && (!here || !waited_for) {
                known.withdraw(false);
                append_log(&format!("[reports] {id} withdrawn: the agent no longer waits"));
            }
        }
        if known.entry.withdrawn && !window_open {
            // A command still polling for its result.json (one replaced by a newer send) would wait for ever if its
            // folder went first: it deletes the folder itself once it has read the file
            let delete_folder = !answered.contains(id) || !known.waited_for();
            let tell_closed = known.entry.session_closed && !answered.contains(id) && known.waited_for();
            gone.push(Gone { id: id.clone(), delete_folder, tell_closed, why: None });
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
    gone
}

/// The chick (subagent) that sent it: the newest `subagents/agent-*.jsonl` of the session written since the send whose
/// Bash call ran the skill's command on the same file. A chick has its parent's CLAUDE_CODE_SESSION_ID
fn find_chick(roots: &[PathBuf], entry: &ReportEntry) -> Option<String> {
    if entry.session_id.is_empty() {
        return None;
    }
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

// ---- For the app's own menu and noticing (hatobumi/) ----

/// A report an agent waits on
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Waiting {
    pub id: String,
    pub title: String,
    /// The session's, or its folder's until the page has named it (`reportOwner` in src/lib/reports.ts)
    pub name: String,
    pub sent_at: u64,
    pub opened: bool,
    pub read: bool,
}

/// Newest first
pub(crate) fn waiting() -> Vec<Waiting> {
    let guard = STATE.lock().unwrap();
    let Some(state) = guard.as_ref() else { return Vec::new() };
    let mut list: Vec<Waiting> = state.reports.values().filter(|k| !k.entry.withdrawn).map(waiting_of).collect();
    list.sort_by_key(|r| std::cmp::Reverse(r.sent_at));
    list
}

/// `basename` in src/lib/paths.ts: a working folder as the user knows it. "/" is itself
pub(crate) fn folder_name(path: &str) -> &str {
    let separators = ['/', '\\'];
    path.trim_end_matches(separators).rsplit(separators).next().filter(|n| !n.is_empty()).unwrap_or(path)
}

fn waiting_of(known: &Known) -> Waiting {
    let r = &known.entry;
    Waiting {
        id: r.id.clone(),
        title: r.title.clone(),
        name: r.name.clone().unwrap_or_else(|| folder_name(&r.cwd).to_string()),
        sent_at: r.sent_at,
        opened: r.opened,
        read: known.read,
    }
}

/// Opens a waiting report's window as the page does (`reports_open`)
pub(crate) fn open_waiting(app: &AppHandle, id: &str, auto: bool) {
    if let Some(r) = waiting().into_iter().find(|r| r.id == id) {
        reports_open(app.clone(), r.id.clone(), window_title(&r), Some(auto));
    }
}

/// The report window as it is, or opened with the newest report on the list, or with none. `auto` as in `reports_open`
pub(crate) fn open_any(app: &AppHandle, auto: bool) {
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let (label, newest) = {
            let guard = STATE.lock().unwrap();
            let Some(state) = guard.as_ref() else { return };
            let newest = state.reports.values().max_by_key(|k| k.entry.sent_at).map(waiting_of);
            (state.windows.label().map(str::to_string), newest)
        };
        match (label, newest) {
            (Some(_), _) if auto => {}
            (Some(label), _) => {
                if let Some(w) = handle.get_webview_window(&label) {
                    bring_forward(&w);
                }
            }
            (None, Some(r)) => open_window(&handle, &r.id, &window_title(&r), auto),
            (None, None) => open_window(&handle, NO_REPORT, crate::this_app::get().app.name, auto),
        }
    })
    .ok();
}

/// As the page names it (`reportWindowTitle`)
fn window_title(r: &Waiting) -> String {
    format!("{} — {}", r.name, r.title)
}

fn bring_forward(w: &tauri::WebviewWindow) {
    if (report_host::get().in_background)() {
        window_front::remember_front_app();
    }
    w.unminimize().ok();
    window_front::focus(w);
}

// ---- Commands for the page ----

#[tauri::command]
pub(crate) fn reports_list() -> Vec<ReportEntry> {
    let guard = STATE.lock().unwrap();
    guard.as_ref().map(State::list).unwrap_or_default()
}

fn emit_list(app: &AppHandle, list: Vec<ReportEntry>) {
    app.emit("reports-changed", list).ok();
}

/// The longest name kept for a report
const NAME_MAX: usize = 200;

/// What the main window says of a report's session: its name (R3) and whether it can be gone to (R22)
#[derive(Debug, Deserialize)]
pub(crate) struct Owner {
    name: String,
    reach: String,
}

/// The sessions' names as the concierge names them (R3), for the rows of the window's list, and whether each can be
/// gone to from the window (R22): the main window sends them whenever one changes (`changedOwners`)
#[tauri::command]
pub(crate) fn reports_set_owners(app: AppHandle, owners: std::collections::HashMap<String, Owner>) {
    let list = {
        let mut guard = STATE.lock().unwrap();
        let Some(state) = guard.as_mut() else { return };
        if !set_owners(state, owners) {
            return;
        }
        state.list()
    };
    emit_list(&app, list);
}

const REACHES: [&str; 3] = ["open", "ended", "unknown"];

/// Whether a name or a reach changed. A reach that isn't one of the three is dropped
fn set_owners(state: &mut State, owners: std::collections::HashMap<String, Owner>) -> bool {
    let mut changed = false;
    for (id, owner) in owners {
        let Some(known) = state.reports.get_mut(&id).filter(|_| is_report_id(&id)) else { continue };
        let name: String = owner.name.chars().take(NAME_MAX).collect();
        if known.entry.name.as_deref() != Some(name.as_str()) {
            known.entry.name = Some(name);
            changed = true;
        }
        let reach = REACHES.iter().find(|r| **r == owner.reach).map(|r| r.to_string());
        if reach.is_some() && known.entry.reach != reach {
            known.entry.reach = reach;
            changed = true;
        }
    }
    changed
}

/// The report window's 「このセッションを開く」 (R22): the main window, which has the birds, goes and answers with
/// `reports_went`. Whether it was sent to the main window
#[tauri::command]
pub(crate) fn reports_go_to_session<R: tauri::Runtime>(app: AppHandle<R>, id: String) -> bool {
    if !is_known(&id) {
        return false;
    }
    let sent = app.emit_to(report_host::get().sessions_page, "report-go", &id).is_ok();
    append_log(&format!("[reports] {id} go to its session: asked the main window ({sent})"));
    sent
}

// ---- Reports whose session can already be closed (report_closable.rs) ----

/// One look at a time, on a thread of its own: a terminal that doesn't answer must not hold up the loop
static LOOKING: AtomicBool = AtomicBool::new(false);

fn look_at_flagged(app: &AppHandle, dir: PathBuf) {
    let jobs = flagged_jobs(&dir);
    if jobs.is_empty() || LOOKING.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        struct Done;
        impl Drop for Done {
            fn drop(&mut self) {
                LOOKING.store(false, Ordering::SeqCst);
            }
        }
        let _done = Done;
        for job in jobs {
            let found = report_closable::look(&job);
            if let Some(list) = settle(&job, found, now_ms()) {
                emit_list(&app, list);
            }
        }
    });
}

/// The waiting reports with the flag. One that came while another report of its session waited is an ordinary one from
/// then on, and one that another report followed has moved on (F8)
fn flagged_jobs(dir: &Path) -> Vec<report_closable::Job> {
    let mut guard = STATE.lock().unwrap();
    let Some(state) = guard.as_mut() else { return Vec::new() };
    let waiting: Vec<(String, String, u64, String)> = state
        .reports
        .values()
        .filter(|k| !k.entry.withdrawn)
        .map(|k| (k.entry.agent.clone(), k.entry.session_id.clone(), k.entry.sent_at, k.entry.id.clone()))
        .collect();
    let mut jobs = Vec::new();
    for known in state.reports.values_mut().filter(|k| !k.entry.withdrawn) {
        let e = &known.entry;
        let Some(flagged) = known.flagged.as_mut() else { continue };
        let others = || waiting.iter().filter(|(a, s, _, id)| *a == e.agent && *s == e.session_id && *id != e.id);
        let own = (e.sent_at, e.id.clone());
        if e.session_id.is_empty() || others().any(|(_, _, at, id)| (*at, id.clone()) < own) {
            known.flagged = None;
            known.entry.flagged = false;
            known.entry.closable = None;
            continue;
        }
        let folder = dir.join(&e.id);
        if others().next().is_some() {
            flagged.another_came(&folder);
        }
        let Some(waiter) = &known.waiter else { continue };
        jobs.push(report_closable::Job {
            id: e.id.clone(),
            folder,
            agent: e.agent.clone(),
            session: e.session_id.clone(),
            source: e.source.clone(),
            sent_at: e.sent_at,
            waiter: waiter.pid,
            from_chick: e.chick_file.is_some(),
            flagged: flagged.clone(),
        });
    }
    jobs
}

/// The list when what was found changed the report's state
fn settle(job: &report_closable::Job, found: report_closable::Found, now: u64) -> Option<Vec<ReportEntry>> {
    let mut guard = STATE.lock().unwrap();
    let state = guard.as_mut()?;
    let known = state.reports.get_mut(&job.id).filter(|k| !k.entry.withdrawn)?;
    let closable = known.flagged.as_mut()?.settle(Some(found), &job.agent, job.sent_at, now, &job.folder);
    if known.entry.closable == closable {
        return None;
    }
    append_log(&format!("[reports] {} its session can be closed: {closable:?}", job.id));
    known.entry.closable = closable;
    Some(state.list())
}

/// What the main window's birds say of the sessions of the reports with the flag; null for one with no bird
#[tauri::command]
pub(crate) fn reports_closable_seen(app: AppHandle, seen: std::collections::HashMap<String, Option<report_closable::Seen>>) {
    if let Some(list) = take_seen(&reports_dir(), seen) {
        emit_list(&app, list);
    }
}

fn take_seen(dir: &Path, seen: std::collections::HashMap<String, Option<report_closable::Seen>>) -> Option<Vec<ReportEntry>> {
    let mut guard = STATE.lock().unwrap();
    let state = guard.as_mut()?;
    let mut changed = false;
    for (id, seen) in seen {
        let Some(known) = state.reports.get_mut(&id).filter(|k| is_report_id(&id) && !k.entry.withdrawn) else { continue };
        let Some(flagged) = known.flagged.as_mut() else { continue };
        flagged.told = seen.map_or(Told::NoBird, Told::Bird);
        if flagged.told_of_new_work(&known.entry.agent, known.entry.sent_at, &dir.join(&id)) {
            append_log(&format!("[reports] {id} its session has started on something new"));
            known.entry.closable = Some(Closable::MovedOn);
            changed = true;
        }
    }
    changed.then(|| state.list())
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum CloseSession {
    Closed,
    /// The pane is still there, or something no longer held right before closing: the report stays as it was
    NotClosed,
    /// A send or a close beside it ended the report first
    Ended,
}

/// 「報告とセッションを閉じる」 (`reportCloseSession`): ends the report once its session's pane is seen to be gone
#[tauri::command]
pub(crate) async fn reports_close_session(app: AppHandle, id: String) -> CloseSession {
    if !is_known(&id) {
        return CloseSession::NotClosed;
    }
    tauri::async_runtime::spawn_blocking(move || {
        close_session(&Folders::of_this_build(), &id, report_closable::close, |ended| after_end(&app, &id, ended))
    })
    .await
    .unwrap_or(CloseSession::NotClosed)
}

fn close_session(
    folders: &Folders,
    id: &str,
    close: impl FnOnce(&report_closable::Job, &dyn Fn() -> bool) -> bool,
    done: impl FnOnce(Ending),
) -> CloseSession {
    let mut ran = false;
    let work = || {
        ran = true;
        let folder = folders.reports.join(id);
        let ready = || {
            flagged_jobs(&folders.reports).into_iter().find(|j| j.id == id).filter(|_| can_close(&folders.reports, id))
        };
        let Some(job) = ready() else {
            append_log(&format!("[reports] {id} its session wasn't closed: no longer ready"));
            return Ending::Failed;
        };
        if !close(&job, &|| ready().is_some()) {
            append_log(&format!("[reports] {id} its session wasn't closed"));
            return Ending::Failed;
        }
        append_log(&format!("[reports] {id} read, and its session's pane closed"));
        crate::report_fetch::stop_and_wait(id);
        // A look at the waiting commands may have found the session's process gone while the pane was closing
        if waiter_alive(id) || outlived_its_session(id) {
            tell_closed(&folder, true);
        } else {
            fs::remove_dir_all(&folder).ok();
        }
        fs::remove_dir_all(folders.attachments.join(id)).ok();
        Ending::Sent
    };
    match end_once(id, work, done) {
        Ending::Sent if ran => CloseSession::Closed,
        Ending::Sent | Ending::Closed => CloseSession::Ended,
        _ => CloseSession::NotClosed,
    }
}

/// Whether the report itself can be ended by closing its session: its state is ready, it has no answer yet, nothing is
/// written, and no other report of the session waits, one not taken up yet too
fn can_close(dir: &Path, id: &str) -> bool {
    let ready = STATE.lock().unwrap().as_ref().and_then(|s| s.reports.get(id)).is_some_and(|k| {
        !k.entry.withdrawn && !k.entry.writing && k.entry.closable == Some(Closable::Ready)
    });
    let folder = dir.join(id);
    let Some(meta) = read_json(&folder.join("meta.json")).filter(|_| ready) else { return false };
    let sender = report_core::replace::Sender {
        agent: meta["agent"].as_str().unwrap_or_default(),
        session: meta["sessionId"].as_str().unwrap_or_default(),
        real_source: meta["realSource"].as_str().unwrap_or_default(),
    };
    !folder.join("result.json").exists()
        && !draft_writing(&folder)
        && !report_core::replace::another_waits(dir, &sender, |m| Waiter::of(m).is_none_or(|w| w.alive()))
}

/// `reportAllowTerminal` on a report whose session can be closed: macOS asks whether this app may control the terminal. Blocks until
/// the user answers; the next look has the new state
#[tauri::command]
pub(crate) async fn reports_ask_automation(id: String) {
    let terminal = {
        let guard = STATE.lock().unwrap();
        guard.as_ref().and_then(|s| s.reports.get(&id)).and_then(|k| k.flagged.as_ref()?.terminal())
    };
    let Some(pid) = terminal else { return };
    let answer = tauri::async_runtime::spawn_blocking(move || crate::focus::ask_automation(pid)).await.unwrap_or_default();
    append_log(&format!("[reports] {id} asked for the permission to control the terminal: {answer}"));
}

#[derive(Serialize, Clone)]
struct Went {
    id: String,
    level: FocusLevel,
}

/// 「システム設定を開く」 by R22's line when macOS refused the control of the terminal app: System Settings at Automation, or
/// at Privacy & Security when that doesn't open (docs/design/jumping-to-terminal.md "Asking for that permission")
#[tauri::command]
pub(crate) fn reports_open_automation_settings() {
    #[cfg(target_os = "macos")]
    {
        const AUTOMATION: &str = "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation";
        const SECURITY: &str = "x-apple.systempreferences:com.apple.preference.security";
        use crate::focus::desktop::{open_command, Os};
        let open = |url: &str| {
            let (program, args) = open_command(Os::MacOs, url);
            std::process::Command::new(program).args(&args).status().is_ok_and(|s| s.success())
        };
        let opened = open(AUTOMATION) || open(SECURITY);
        append_log(&format!("[reports] open the automation settings ({opened})"));
    }
}

/// The main window's answer to `report-go`, to the report window while the report is on its list
#[tauri::command]
pub(crate) fn reports_went<R: tauri::Runtime>(app: AppHandle<R>, id: String, level: String) {
    append_log(&format!("[reports] {id} go to its session: the main window answered {level}"));
    let Some(label) = window_of(&id) else { return };
    // An answer that isn't a FocusLevel isn't passed on
    let Ok(level) = serde_json::from_value::<FocusLevel>(Value::String(level)) else { return };
    app.emit_to(label.as_str(), "report-went", Went { id, level }).ok();
}

/// TOMARIGI_OPEN_ON_FILE=<path> (debug builds only, the shot build): each time a file is put at that path it is taken
/// away and the newest report opens as a click on its line opens it, so a check from `ssh` can press the line without
/// knowing where it is drawn (docs/design/reports.md "Going behind a full-screen app's window")
#[cfg(debug_assertions)]
pub(crate) fn open_on_file_from_env(app: &AppHandle) {
    let app = app.clone();
    crate::on_file_from_env("TOMARIGI_OPEN_ON_FILE", |_| true, move |_| {
        let newest = STATE.lock().unwrap().as_ref().and_then(|s| {
            s.reports.values().max_by_key(|k| k.entry.sent_at).map(|k| (k.entry.id.clone(), k.entry.title.clone()))
        });
        match newest {
            Some((id, title)) => {
                append_log(&format!("[reports] {id} opened as a click on its line (TOMARIGI_OPEN_ON_FILE)"));
                reports_open(app.clone(), id, title, Some(false));
            }
            None => append_log("[reports] TOMARIGI_OPEN_ON_FILE: no report"),
        }
    });
}

/// With no bird (R22): the pane of the terminal the waiting command runs under, while it waits
#[tauri::command]
pub(crate) async fn reports_focus_waiter(id: String) -> crate::focus::FocusResult {
    let pid = {
        let guard = STATE.lock().unwrap();
        guard
            .as_ref()
            .filter(|_| is_report_id(&id))
            .and_then(|s| s.reports.get(&id))
            .filter(|k| !k.entry.withdrawn && k.waited_for())
            .and_then(|k| k.waiter.as_ref().map(|w| w.pid))
    };
    let result = match pid {
        None => crate::focus::FocusResult::nothing("no waiting command"),
        Some(pid) => tauri::async_runtime::spawn_blocking(move || match crate::focus::terminal_up_from(pid) {
            Some(terminal) => crate::focus::focus_pid_sync(terminal, true),
            None => crate::focus::FocusResult::nothing(format!("pid={pid} no terminal up its chain")),
        })
        .await
        .unwrap_or_else(|e| crate::focus::FocusResult::nothing(e.to_string())),
    };
    // The page logs only the level; why a press got only as far as the app is here, as for a bird's press
    append_log(&format!("[focus] report {id} waiter -> {:?} {}", result.level, result.detail));
    result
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
    // Whether the media can be dragged out of the window to another app on this platform (issue #47)
    drag_out: bool,
}

#[tauri::command]
pub(crate) fn reports_get(id: String) -> Option<ReportContent> {
    if !is_known(&id) {
        return None;
    }
    let (entry, secrets) = {
        let mut guard = STATE.lock().unwrap();
        let known = guard.as_mut()?.reports.get_mut(&id)?;
        known.read = true;
        (known.entry.clone(), known.secrets.clone())
    };
    let folder = reports_dir().join(&id);
    Some(ReportContent {
        entry,
        // With secret fields, the text they were read from, whatever became of the copy
        markdown: match secrets {
            Some(s) => s.markdown.clone(),
            None => fs::read_to_string(folder.join("report.md")).unwrap_or_default(),
        },
        draft: read_json(&folder.join("draft.json")),
        media: crate::report_attach::read_media_entries(&folder).map(|mut list| {
            list.iter_mut().for_each(crate::report_attach::with_name);
            Value::Array(list)
        }),
        drag_out: crate::report_drag_out::SUPPORTED,
    })
}

// ---- The tomarigi-report scheme: the window reads the report's own copies, and nothing else (R13) ----

pub(crate) const SCHEME: &str = "tomarigi-report";
// At most this much a response, so a 200 MB video is read a piece at a time as the player asks
const PART_BYTES: u64 = 4 * 1024 * 1024;
// A request without a range for audio or video gets the whole file up to this size; past it, the first part
const WHOLE_BYTES: u64 = 10 * 1024 * 1024;
// An `<img>` asks with no range and shows a part as a broken image, so an image is sent whole up to the media limit.
// The body is in memory until the engine takes it (the responder takes it whole), so a large one waits for the one
// before it ("A large image (R13)")
static LARGE_IMAGE: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// How large a file a request without a range gets whole, by its MIME type
pub(crate) fn whole_up_to(mime: &str) -> u64 {
    if mime.starts_with("image/") {
        report_core::media::LIMITS.media_bytes
    } else {
        WHOLE_BYTES
    }
}

#[derive(Debug, PartialEq)]
pub(crate) enum Part {
    Whole,
    Range { start: u64, end: u64 },
    Unsatisfiable,
}

/// Which bytes to answer a request with: the first range asked (at most PART_BYTES), the whole file when no range is
/// asked and it is within `whole`, otherwise its first part. A malformed range is ignored, as RFC 9110 lets a server do
pub(crate) fn part_of(range: Option<&str>, len: u64, whole: u64) -> Part {
    let first_part = |start: u64| Part::Range { start, end: (start + PART_BYTES).min(len) - 1 };
    let unasked = if len <= whole { Part::Whole } else { first_part(0) };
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

/// `<id>/<file>` from the request's path (`convertFileSrc` encodes the slash between them)
pub(crate) fn id_and_file(path: &str) -> Option<(String, String)> {
    let decoded = report_core::classify::decode(path.trim_start_matches('/'));
    let (id, file) = decoded.split_once('/')?;
    if id.is_empty() || id.contains(['/', '\\', '.']) || crate::mime::of_report_media(file).is_none() {
        return None;
    }
    Some((id.to_string(), file.to_string()))
}

/// The response, with the large image's turn held when it is one, to be let go once the response is handed over
fn scheme_response(
    request: &tauri::http::Request<Vec<u8>>,
) -> (tauri::http::Response<Vec<u8>>, Option<std::sync::MutexGuard<'static, ()>>) {
    use std::io::{Read, Seek, SeekFrom};
    use tauri::http::{header, Response, StatusCode};
    let empty = |status: StatusCode| (Response::builder().status(status).body(Vec::new()).unwrap(), None);
    let Some((id, file)) = id_and_file(request.uri().path()) else { return empty(StatusCode::NOT_FOUND) };
    let known = STATE.lock().unwrap().as_ref().is_some_and(|s| s.reports.contains_key(&id));
    if !known {
        return empty(StatusCode::NOT_FOUND);
    }
    let Some(path) = crate::report_attach::report_media_path(&reports_dir().join(&id), &file) else {
        return empty(StatusCode::NOT_FOUND);
    };
    let Ok(mut f) = fs::File::open(&path) else { return empty(StatusCode::NOT_FOUND) };
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    let mime = crate::mime::of_report_media(&file).unwrap_or("application/octet-stream");
    let range = request.headers().get(header::RANGE).and_then(|v| v.to_str().ok());
    let part = part_of(range, len, whole_up_to(mime));
    let builder = Response::builder().header(header::CONTENT_TYPE, mime).header(header::ACCEPT_RANGES, "bytes");
    let (builder, start, count) = match part {
        Part::Unsatisfiable => {
            return (
                Response::builder()
                    .status(StatusCode::RANGE_NOT_SATISFIABLE)
                    .header(header::CONTENT_RANGE, format!("bytes */{len}"))
                    .body(Vec::new())
                    .unwrap(),
                None,
            )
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
        return (builder.body(Vec::new()).unwrap(), None);
    }
    let turn = (part == Part::Whole && count > WHOLE_BYTES).then(|| LARGE_IMAGE.lock().unwrap_or_else(|e| e.into_inner()));
    let mut body = vec![0; count as usize];
    if f.seek(SeekFrom::Start(start)).and_then(|_| f.read_exact(&mut body)).is_err() {
        return empty(StatusCode::INTERNAL_SERVER_ERROR);
    }
    (builder.body(body).unwrap(), turn)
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
        let (response, turn) = scheme_response(&request);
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
        drop(turn);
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

/// Whether the draft is saved: false when it is too long or couldn't be written, and the window says so. True for a
/// report that has gone, which has nothing left to save
#[tauri::command]
pub(crate) fn reports_save_draft(app: AppHandle, id: String, draft: Value) -> bool {
    if !is_known(&id) {
        return true;
    }
    let body = json!({
        "comments": draft["comments"],
        "note": draft["note"],
        "noteAttachments": draft["noteAttachments"],
        "savedAt": now_ms()
    })
    .to_string();
    if !draft_fits(&body) {
        append_log(&format!("[reports] {id} draft of {} bytes not saved: over {DRAFT_MAX} bytes", body.len()));
        return false;
    }
    let folder = reports_dir().join(&id);
    if !folder.is_dir() {
        return true;
    }
    if let Err(e) = write_private(&folder.join("draft.json"), &body) {
        append_log(&format!("[reports] {id} draft not saved: {e}"));
        return false;
    }
    if let Some(list) = set_writing(&id, draft_has_writing(&draft)) {
        emit_list(&app, list);
    }
    true
}

/// The report's row in the window's list says whether its saved draft has something written (R21): the list when that
/// changed
fn set_writing(id: &str, writing: bool) -> Option<Vec<ReportEntry>> {
    let mut guard = STATE.lock().unwrap();
    let state = guard.as_mut()?;
    state.reports.get_mut(id).filter(|k| k.entry.writing != writing)?.entry.writing = writing;
    Some(state.list())
}

/// The report's secret fields and the folder it was sent from
pub(crate) fn secrets_of(id: &str) -> Option<(Arc<Taken>, String)> {
    let guard = STATE.lock().unwrap();
    let known = guard.as_ref().filter(|_| is_report_id(id))?.reports.get(id)?;
    Some((known.secrets.clone()?, known.entry.cwd.clone()))
}

/// A secret was saved from the report: the list says so from now on
pub(crate) fn secret_was_saved(app: &AppHandle, id: &str) {
    let list = {
        let mut guard = STATE.lock().unwrap();
        let Some(state) = guard.as_mut() else { return };
        let Some(known) = state.reports.get_mut(id).filter(|k| !k.entry.secrets_saved) else { return };
        known.entry.secrets_saved = true;
        state.list()
    };
    emit_list(app, list);
}

/// The marks of the saved secrets into the report's folder, for the command, which reads them with the answer
fn write_marks(folder: &Path, id: &str) -> std::io::Result<()> {
    match secrets_of(id) {
        Some((secrets, _)) => secrets.write_marks(folder),
        None => Ok(()),
    }
}

/// The most a saved draft may be (its JSON, bytes). Attachments are kept as files and only named in it, so the text
/// written is what fills it: 2 MiB is far above a long review and keeps a page gone wrong from filling the disk
const DRAFT_MAX: usize = 2 * 1024 * 1024;

fn draft_fits(body: &str) -> bool {
    body.len() <= DRAFT_MAX
}

pub(crate) fn is_known(id: &str) -> bool {
    is_report_id(id) && STATE.lock().unwrap().as_ref().is_some_and(|s| s.reports.contains_key(id))
}

/// A report the agent still waits for, as this run last saw it, and not being sent or closed: files can be attached to
/// it (one attached during a send would never reach the agent)
pub(crate) fn is_waiting(id: &str) -> bool {
    is_report_id(id)
        && !is_ending(id)
        && STATE.lock().unwrap().as_ref().and_then(|s| s.reports.get(id)).is_some_and(|k| !k.entry.withdrawn)
}

fn waiter_alive(id: &str) -> bool {
    let guard = STATE.lock().unwrap();
    guard
        .as_ref()
        .and_then(|s| s.reports.get(id))
        .is_some_and(|k| !k.entry.withdrawn && k.waited_for())
}

/// Whether the report's command still waits although its session was closed (Codex's does)
fn outlived_its_session(id: &str) -> bool {
    let guard = STATE.lock().unwrap();
    guard.as_ref().and_then(|s| s.reports.get(id)).is_some_and(|k| k.entry.session_closed && k.waited_for())
}

/// Closes the report window once no report is left on its list (R21: the window holds every report), unless the app
/// shows something else in it
fn close_window_if_empty(app: &AppHandle, why: &str) {
    close_window_unless(app, why, report_host::get().keeps_window);
}

/// Looked at and closed in one turn of the main thread, where windows open too: a window opened between the map's close
/// and the hiding would find no kept panel, and the two panels would then take each other's place as the kept one
fn close_window_unless(app: &AppHandle, why: &str, kept: fn() -> bool) {
    let handle = app.clone();
    let why = why.to_string();
    app.run_on_main_thread(move || {
        if kept() {
            return;
        }
        let closing = STATE.lock().unwrap().as_mut().filter(|s| s.reports.is_empty()).and_then(|s| s.windows.close());
        if let Some(closing) = closing {
            close_now(&handle, closing, &why);
        }
    })
    .ok();
}

/// Main thread only, in the same turn as the map's `close`
fn close_now(app: &AppHandle, closing: Closing, why: &str) {
    // Reports may be left waiting with no window to show what is fetched for them
    crate::report_fetch::stop_all();
    match closing {
        Closing::Destroy(label) => {
            if let Some(w) = app.get_webview_window(&label) {
                w.destroy().ok();
            }
            append_log(&format!("[reports] {label} closed: {why}"));
        }
        Closing::Hide(label) => hide_to_keep(app, &label, why),
    }
}

/// A report panel isn't destroyed while the app runs (docs/design/reports.md "Opening by itself", Closing it): hidden
/// with nothing of its reports left, then kept for the next time the window opens by itself
fn hide_to_keep(app: &AppHandle, label: &str, why: &str) {
    let Some(win) = app.get_webview_window(label) else {
        if let Some(state) = STATE.lock().unwrap().as_mut() {
            state.windows.destroyed(label);
        }
        return;
    };
    crate::report_drag_out::forget_window(label);
    win.hide().ok();
    if let Ok(blank) = "about:blank".parse() {
        win.navigate(blank).ok();
    }
    window_front::closed(&win);
    if let Some(state) = STATE.lock().unwrap().as_mut() {
        state.windows.kept(label);
    }
    append_log(&format!("[reports] {label} hidden to be used again: {why}"));
}

/// Writes the user's comments for the waiting command. Withdrawn when the agent no longer waits and failed when the
/// result couldn't be written: the window shows that instead, never "sent" (R9)
// Send and close wait for the report's fetch to stop (up to 3 s): async commands doing their work off the main thread,
// so the UI doesn't stop meanwhile (a command that isn't async runs on the main thread)
#[tauri::command]
pub(crate) async fn reports_send(app: AppHandle, id: String, mut result: Value) -> SendOutcome {
    tauri::async_runtime::spawn_blocking(move || {
        let asks_to_close = keep_flag(&mut result, "closeRequest");
        keep_flag(&mut result, "read");
        // Only the app says that the session was closed
        if let Some(o) = result.as_object_mut() {
            o.remove("sessionClosed");
        }
        let sender = asks_to_close.then(|| sender_of(&id)).flatten();
        let folders = Folders::of_this_build();
        let outcome = send(&folders, &id, result, |ended| after_end(&app, &id, ended));
        if let (SendOutcome::Sent, Some((agent, session, cwd))) = (&outcome, sender) {
            crate::close_requests::requested(&app, &agent, &session, &id, &cwd);
        }
        outcome
    })
    .await
    .unwrap_or(SendOutcome::Failed)
}

/// `closeRequest` (docs/design/close-requests.md "The button") and `read` (docs/design/reports.md R26) are kept only as
/// `true` on a sent result; anything else the page put there is dropped
fn keep_flag(result: &mut Value, key: &str) -> bool {
    let kept = result["status"].as_str() == Some("sent") && result[key].as_bool() == Some(true);
    if let Some(o) = result.as_object_mut() {
        o.remove(key);
        if kept {
            o.insert(key.into(), json!(true));
        }
    }
    kept
}

fn sender_of(id: &str) -> Option<(String, String, String)> {
    let guard = STATE.lock().unwrap();
    let k = guard.as_ref()?.reports.get(id)?;
    let e = &k.entry;
    (!e.session_id.is_empty()).then(|| (e.agent.clone(), e.session_id.clone(), e.cwd.clone()))
}

/// The user closed the report without sending: the agent is told it was closed, or, when it no longer waits, the
/// folder is deleted. The window closes in any case
#[tauri::command]
pub(crate) async fn reports_discard(app: AppHandle, id: String) {
    let after = app.clone();
    let closed = id.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let folders = Folders::of_this_build();
        discard(&folders, &id, |ended| after_end(&app, &id, ended));
    })
    .await
    .ok();
    // Also when the work panicked: the report the user closed leaves the window, which moves on or closes
    forget(&after, &closed);
    close_window_if_empty(&after, "its last report was closed");
}

/// The window's close button, after its dialog (R24): ends the reports the dialog counted as `reports_discard` ends one,
/// takes them off the list in one change, and closes the window only when none is left, so a report that came while
/// the dialog was open keeps it open (docs/design/reports.md "Closing one report from its row, and every report from
/// the window (R24)")
#[tauri::command]
pub(crate) async fn reports_discard_all(app: AppHandle, ids: Vec<String>) {
    let counted: Vec<String> = ids.into_iter().filter(|id| is_known(id)).collect();
    let all = counted.clone();
    let gone = tauri::async_runtime::spawn_blocking(move || discard_all(&Folders::of_this_build(), &counted))
        .await
        // Also when the work panicked: the reports the user closed leave the window, as reports_discard does
        .unwrap_or(all);
    if let Some(list) = forget_many_in_state(&gone) {
        emit_list(&app, list);
    }
    // What else the app shows in it doesn't keep a window the user closes
    close_window_unless(&app, "every report was closed", || false);
}

/// Ends each report as a close does; the ones this ended (not one a send beside it had already ended)
fn discard_all(folders: &Folders, ids: &[String]) -> Vec<String> {
    let mut gone = Vec::new();
    for id in ids {
        discard(folders, id, |ended| {
            if ended.ends_report() {
                gone.push(id.clone());
            }
        });
    }
    gone
}

/// The list after taking these off, or None when none of them was on it
fn forget_many_in_state(ids: &[String]) -> Option<Vec<ReportEntry>> {
    let mut guard = STATE.lock().unwrap();
    let state = guard.as_mut()?;
    let before = state.reports.len();
    for id in ids {
        state.reports.remove(id);
    }
    (state.reports.len() != before).then(|| state.list())
}

struct Folders {
    reports: PathBuf,
    attachments: PathBuf,
}

impl Folders {
    fn of_this_build() -> Self {
        Folders { reports: reports_dir(), attachments: crate::report_attach::attachments_dir() }
    }
}

/// How a send or a close of a report came out
#[derive(Debug, Clone, Copy, PartialEq)]
enum Ending {
    Sent,
    Closed,
    /// The agent no longer waits: nothing was written, the report stays as withdrawn
    NotSent,
    /// result.json couldn't be written (or the work panicked): the agent still waits, nothing changes, and the user
    /// can send again
    Failed,
}

impl Ending {
    /// Whether the report is over after it: a send or close that waited on it then does nothing and gives this outcome.
    /// After the others it runs its own (docs/design/reports.md, "One ending at a time")
    fn ends_report(self) -> bool {
        matches!(self, Ending::Sent | Ending::Closed)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum SendOutcome {
    Sent,
    Withdrawn,
    Failed,
}

fn after_end(app: &AppHandle, id: &str, ended: Ending) {
    after_end_with(ended, || forget(app, id), || mark_withdrawn(app, id));
}

fn after_end_with(ended: Ending, forget: impl FnOnce(), withdraw: impl FnOnce()) {
    if ended.ends_report() {
        forget();
    } else if ended == Ending::NotSent {
        withdraw();
    }
}

// A send or a close waits for the report's fetch to stop (up to 3 s) and the window can be used meanwhile: one ending at
// a time per report, so a second press of Send or a close beside it never writes result.json over the first, nor
// deletes the attachments a sent result names
type Slot = std::sync::Arc<(Mutex<Option<Ending>>, std::sync::Condvar)>;
static ENDING: Mutex<Option<std::collections::HashMap<String, Slot>>> = Mutex::new(None);

/// Runs `work` as the report's ending, unless another one runs: then waits for it, and gives its outcome without running
/// when it `ends_report`. `done` (forgetting the report, closing its window) runs inside, so the
/// report is gone from the list before a waiting call returns
fn end_once(id: &str, work: impl FnOnce() -> Ending, done: impl FnOnce(Ending)) -> Ending {
    let mine = loop {
        let other = {
            let mut guard = ENDING.lock().unwrap();
            let slots = guard.get_or_insert_with(Default::default);
            match slots.get(id) {
                Some(slot) => slot.clone(),
                None => {
                    let slot = Slot::default();
                    slots.insert(id.to_string(), slot.clone());
                    break slot;
                }
            }
        };
        let (lock, cv) = &*other;
        let ended = *cv.wait_while(lock.lock().unwrap_or_else(|e| e.into_inner()), |e| e.is_none()).unwrap_or_else(|e| e.into_inner());
        if let Some(e) = ended.filter(|e| e.ends_report()) {
            return e;
        }
    };
    // Whatever happens in work or done, a panic too, the report leaves the table and the calls waiting on it wake
    let mut finish = Finish { id, slot: mine, ended: Ending::Failed };
    let ended = work();
    // Recorded before done: when done panics, a call waiting on this one still sees what work did (a sent result.json
    // it must not write over)
    finish.ended = ended;
    done(ended);
    ended
}

struct Finish<'a> {
    id: &'a str,
    slot: Slot,
    ended: Ending,
}

impl Drop for Finish<'_> {
    fn drop(&mut self) {
        let mut guard = ENDING.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(slots) = guard.as_mut() {
            slots.remove(self.id);
        }
        drop(guard);
        let (lock, cv) = &*self.slot;
        *lock.lock().unwrap_or_else(|e| e.into_inner()) = Some(self.ended);
        cv.notify_all();
    }
}

/// Whether a send or a close of the report is running: a fetch isn't started then, as the folder is about to be
/// answered or deleted
pub(crate) fn is_ending(id: &str) -> bool {
    ENDING.lock().unwrap().as_ref().is_some_and(|s| s.contains_key(id))
}

fn send(folders: &Folders, id: &str, mut result: Value, done: impl FnOnce(Ending)) -> SendOutcome {
    let work = || {
        if !waiter_alive(id) {
            return Ending::NotSent;
        }
        // The command deletes the folder once it reads result.json
        crate::report_fetch::stop_and_wait(id);
        let attachments = folders.attachments.join(id);
        let named = crate::report_attach::resolve_sent(&attachments, &mut result);
        let folder = folders.reports.join(id);
        if let Err(e) = write_marks(&folder, id).and_then(|()| write_private(&folder.join("result.json"), &result.to_string())) {
            // Nothing is deleted, so the same comments and attachments can be sent again
            append_log(&format!("[reports] {id} couldn't be sent: {e}"));
            return Ending::Failed;
        }
        crate::report_attach::prune_sent(&attachments, &named, now_ms());
        append_log(&format!("[reports] {id} sent"));
        Ending::Sent
    };
    match end_once(id, work, done) {
        Ending::Sent => SendOutcome::Sent,
        Ending::NotSent => SendOutcome::Withdrawn,
        // A close that ran first ended the report: the window is closing
        Ending::Closed => SendOutcome::Withdrawn,
        Ending::Failed => SendOutcome::Failed,
    }
}

fn discard(folders: &Folders, id: &str, done: impl FnOnce(Ending)) {
    if !is_known(id) {
        // Nothing to answer, but the window that asked still closes
        done(Ending::Closed);
        return;
    }
    let work = || {
        crate::report_fetch::stop_and_wait(id);
        if waiter_alive(id) {
            write_marks(&folders.reports.join(id), id).ok();
            write_private(&folders.reports.join(id).join("result.json"), &json!({ "status": "closed" }).to_string()).ok();
            append_log(&format!("[reports] {id} closed without sending"));
        } else if outlived_its_session(id) {
            tell_closed(&folders.reports.join(id), false);
        } else {
            fs::remove_dir_all(folders.reports.join(id)).ok();
        }
        fs::remove_dir_all(folders.attachments.join(id)).ok();
        Ending::Closed
    };
    end_once(id, work, done);
}

fn mark_withdrawn(app: &AppHandle, id: &str) {
    let Some(list) = mark_withdrawn_in_state(id) else { return };
    emit_list(app, list);
}

/// The list after the change, or None when there is no state yet
fn mark_withdrawn_in_state(id: &str) -> Option<Vec<ReportEntry>> {
    let mut guard = STATE.lock().unwrap();
    let state = guard.as_mut()?;
    if let Some(k) = state.reports.get_mut(id) {
        k.withdraw(false);
    }
    Some(state.list())
}

/// The report leaves the list; the window shows the next one, or closes when none is left (R21)
fn forget(app: &AppHandle, id: &str) {
    let Some(list) = forget_in_state(id) else { return };
    emit_list(app, list);
    close_window_if_empty(app, "its last report ended");
}

/// The list after the change, or None when there is no state yet or the report wasn't on it
fn forget_in_state(id: &str) -> Option<Vec<ReportEntry>> {
    forget_many_in_state(&[id.to_string()])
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

/// Opens the report's window, or brings it to the front (R5). `auto`: opened by itself when it came (R17), so it takes
/// neither the front nor the keyboard, and does nothing to a window already open
#[tauri::command]
pub(crate) fn reports_open(app: AppHandle, id: String, title: String, auto: Option<bool>) {
    let auto = auto.unwrap_or(false);
    if auto {
        append_log(&format!("[reports] open {id} by itself asked"));
    }
    if !is_known(&id) {
        append_log(&format!("[reports] open {id}: not a known report"));
        return;
    }
    let handle = app.clone();
    app.run_on_main_thread(move || open_window(&handle, &id, &title, auto)).ok();
}

/// The report's 960 and the list's 240 beside it (report-list.css), which shows whatever the count of reports (R21)
const REPORT_SIZE: (f64, f64) = (1200.0, 720.0);
const REPORT_MIN_SIZE: (f64, f64) = (420.0, 360.0);
/// What the title bar adds to a window's height: nothing on macOS, where the page's height given covers it (a window given
/// 720 was 720 tall with its bar, seen on macOS 27)
const TITLE_BAR: f64 = if cfg!(target_os = "macos") { 0.0 } else { 32.0 };

/// The size a window opens at (logical): `wanted` (the one the user left, else `REPORT_SIZE`), shrunk to the work area
/// (`area`: x, y, width, height) when it is known, the title bar included
pub(crate) fn opening_size(area: Option<(f64, f64, f64, f64)>, wanted: (f64, f64)) -> (f64, f64) {
    let (aw, ah) = area.map_or((f64::INFINITY, f64::INFINITY), |a| (a.2, a.3 - TITLE_BAR));
    (wanted.0.min(aw).max(REPORT_MIN_SIZE.0), wanted.1.min(ah).max(REPORT_MIN_SIZE.1))
}

/// Where a window opened by itself goes (logical x, y, width, height): centred in the work area
pub(crate) fn centre_place(area: (f64, f64, f64, f64), size: (f64, f64)) -> (f64, f64, f64, f64) {
    let (ax, ay, aw, ah) = area;
    (ax + ((aw - size.0) / 2.0).max(0.0), ay + ((ah - size.1 - TITLE_BAR) / 2.0).max(0.0), size.0, size.1)
}

/// The work area (logical) of the monitor under the mouse pointer, else the primary monitor's
fn pointer_work_area(app: &AppHandle) -> Option<(f64, f64, f64, f64)> {
    let monitor = app
        .cursor_position()
        .ok()
        .and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten())?;
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let pos = area.position.to_logical::<f64>(scale);
    let size = area.size.to_logical::<f64>(scale);
    Some((pos.x, pos.y, size.width, size.height))
}

#[cfg(target_os = "macos")]
mod panel {
    tauri_nspanel::tauri_panel! {
        panel!(ReportPanel {
            config: {
                can_become_key_window: true,
                can_become_main_window: true
            }
        })
    }
}

/// A window opened by itself is a non-activating panel on macOS: an ordinary window of an inactive app (standard mode)
/// showed on the Space of the app's main window or, with `MoveToActiveSpace`, on the display of the app in front, but
/// never on the Space in view on the pointer's display; a non-activating panel did, however it was shown (a probe
/// app, docs/design/reports.md "Opening by itself", Where). Converted right after it is built, before it is shown, as
/// tauri-nspanel's own builder does
fn make_report_panel(win: &tauri::WebviewWindow) {
    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::NSWindowStyleMask;
        use tauri_nspanel::WebviewWindowExt;
        match win.to_panel::<panel::ReportPanel>() {
            Ok(p) => {
                // A panel hides when its app is deactivated unless told not to
                p.set_hides_on_deactivate(false);
                if let Err(e) = p.add_style_mask(NSWindowStyleMask::NonactivatingPanel) {
                    append_log(&format!("[reports] {} not made non-activating: {e:?}", win.label()));
                }
            }
            Err(e) => append_log(&format!("[reports] {} not made a panel: {e}", win.label())),
        }
    }
    let _ = win;
}

/// Puts `NonactivatingPanel` back on a kept report panel the user had pressed (`window_front::make_activating` took it
/// off). Only that flag: changing the title bar of a window made a panel crashed the app
fn make_nonactivating_again(win: &tauri::WebviewWindow) {
    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::NSWindowStyleMask;
        use tauri_nspanel::ManagerExt;
        if let Ok(p) = win.app_handle().get_webview_panel(win.label()) {
            let mask = p.as_panel().styleMask();
            if !mask.contains(NSWindowStyleMask::NonactivatingPanel) {
                if let Err(e) = p.set_style_mask(mask | NSWindowStyleMask::NonactivatingPanel) {
                    append_log(&format!("[reports] {} not made non-activating again: {e:?}", win.label()));
                }
            }
        }
    }
    let _ = win;
}

/// A kept report panel shown with another report (docs/design/reports.md "Opening by itself", Closing it). Its page
/// is loaded anew, so nothing of the report it showed before is left
fn show_kept(
    app: &AppHandle,
    label: &str,
    id: &str,
    title: &str,
    place: Option<(f64, f64, f64, f64)>,
    maximized: bool,
    opened: Opened,
) {
    let give_up = |why: &str| {
        append_log(&format!("[reports] open {id} in {label}: {why}"));
        if let Some(state) = STATE.lock().unwrap().as_mut() {
            state.windows.failed();
            state.windows.kept(label);
        }
    };
    let Some(win) = app.get_webview_window(label) else {
        give_up("the window is gone");
        if let Some(state) = STATE.lock().unwrap().as_mut() {
            state.windows.destroyed(label);
        }
        return;
    };
    let Some(page) = window_front::app_page_url(app, &report_page(id)) else {
        give_up("its page's URL couldn't be made");
        return;
    };
    if let Err(e) = win.navigate(page) {
        give_up(&format!("navigate failed: {e}"));
        return;
    }
    win.set_title(title).ok();
    if let Some((x, y, w, h)) = place {
        // tao sets the size and maximizes in later turns, but asks at once whether the window is maximized already: a
        // window kept maximized said yes and was then only given its size, so the size is also set here and now
        #[cfg(target_os = "macos")]
        if let Some(ns) = crate::native_window::ns_window(&win) {
            ns.setContentSize(objc2_foundation::NSSize::new(w, h));
        }
        win.set_size(tauri::LogicalSize::new(w, h)).ok();
        win.set_position(tauri::LogicalPosition::new(x, y)).ok();
    }
    if maximized {
        win.maximize().ok();
    }
    make_nonactivating_again(&win);
    window_front::reopened(&win, opened);
    mark_opened(id);
    show_on_space_in_view(&win);
    append_log(&format!("[reports] opened {label} by itself again, for {id}"));
}

/// A kept panel ordered front goes back to the Space it was last shown on, so one last shown on the desktop stayed off
/// a full-screen app's Space in view, where a panel just built shows (docs/design/reports.md "Opening by itself", How)
fn show_on_space_in_view(win: &tauri::WebviewWindow) {
    window_front::on_every_space_briefly(win);
    show_without_keys(win);
}

/// In place of a report's id: the window with none in it
const NO_REPORT: &str = "";

fn report_page(id: &str) -> String {
    format!("index.html?view=report&id={id}")
}

/// Floating mode's app is an Accessory app, where macOS makes the green button a full-screen one only for a window that
/// asks for it (docs/design/reports.md "Full screen"). Not for a panel opened by itself, which shows above
/// full-screen apps as `FullScreenAuxiliary`
fn allow_full_screen(win: &tauri::WebviewWindow) {
    #[cfg(target_os = "macos")]
    if let Some(ns) = crate::native_window::ns_window(win) {
        use objc2_app_kit::NSWindowCollectionBehavior;
        ns.setCollectionBehavior(ns.collectionBehavior() | NSWindowCollectionBehavior::FullScreenPrimary);
    }
    let _ = win;
}

/// Shows a window opened by itself above the other apps' windows without taking the keyboard (R17)
fn show_without_keys(win: &tauri::WebviewWindow) {
    #[cfg(target_os = "macos")]
    if let Some(ns) = crate::native_window::ns_window(win) {
        use objc2_app_kit::NSWindowCollectionBehavior;
        // Above a full-screen app's window too
        ns.setCollectionBehavior(ns.collectionBehavior() | NSWindowCollectionBehavior::FullScreenAuxiliary);
        window_front::level_normal(win);
        ns.orderFrontRegardless();
    }
    // Built visible without activating (SW_SHOWNOACTIVATE); a background app's window is put above the foreground's
    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = win.hwnd() {
        use windows::Win32::UI::WindowsAndMessaging::{
            SetWindowPos, HWND_NOTOPMOST, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
        };
        let flags = SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE;
        unsafe {
            SetWindowPos(hwnd, Some(HWND_TOPMOST), 0, 0, 0, 0, flags).ok();
            SetWindowPos(hwnd, Some(HWND_NOTOPMOST), 0, 0, 0, 0, flags).ok();
        }
    }
    let _ = win;
}

fn mark_opened(id: &str) {
    if id == NO_REPORT {
        return;
    }
    write_private(&reports_dir().join(id).join(OPENED_FILE), "").ok();
    if let Some(state) = STATE.lock().unwrap().as_mut() {
        if let Some(known) = state.reports.get_mut(id) {
            known.entry.opened = true;
        }
    }
}

/// In floating mode the app is an Accessory app whose panel never takes focus, and the report window is opened from
/// that panel: set_focus alone made it key with the app inactive, so typing reached the fields but WebKit drew no caret
/// in them (R6). So it is built hidden and shown by `window_front::focus`, which activates the app and makes the
/// window key once the app is active, and closing gives the front back (docs/design/settings-window.md "Settings window").
/// Opened by itself (R17) it does none of that until the user clicks into it
/// `id` is `NO_REPORT` only when no window is open
fn open_window(app: &AppHandle, id: &str, title: &str, auto: bool) {
    // One window holds every report (R21): with it open, a click shows the report there; one that came is on its list
    if let Some(label) = window_of(id) {
        if auto {
            // In the open window's list, so it doesn't open by itself again at the next launch
            mark_opened(id);
            append_log(&format!("[reports] {id} came while the window is open: added to its list"));
            return;
        }
        // Not built yet (two opens in one moment): the first one's window shows its own report
        let Some(w) = app.get_webview_window(&label) else { return };
        w.emit_to(w.label(), "report-show", id).ok();
        bring_forward(&w);
        return;
    }
    let area = pointer_work_area(app);
    let left = report_window_size::left(app);
    let maximized = left.is_some_and(|l| l.maximized);
    // Windows gives a window it maximizes the keyboard, which one opened by itself never takes (R17): that one is given
    // the work area's size instead
    let stands_in = maximized && auto && !cfg!(target_os = "macos");
    let wanted = match left {
        _ if stands_in => (f64::MAX, f64::MAX),
        Some(l) => (l.width, l.height),
        None => REPORT_SIZE,
    };
    let size = opening_size(area.or(stands_in.then_some((0.0, 0.0, REPORT_SIZE.0, REPORT_SIZE.1))), wanted);
    let maximized = maximized && !stands_in;
    let taken = {
        let mut guard = STATE.lock().unwrap();
        guard
            .as_mut()
            .filter(|s| (id == NO_REPORT || s.reports.contains_key(id)) && !s.windows.is_open())
            .map(|s| s.windows.open(auto))
    };
    let Some(opening) = taken else {
        append_log(&format!("[reports] open {id}: gone, or the window is being built"));
        return;
    };
    if !auto && (report_host::get().in_background)() {
        window_front::remember_front_app();
    }
    let opened =
        if auto { Opened::ByItself { front_before: window_front::front_app(), focused: false } } else { Opened::ByClick };
    let place = if auto { area.map(|area| centre_place(area, size)) } else { None };
    report_window_size::given(ReportSize { width: size.0, height: size.1, maximized: stands_in });
    let label = match opening {
        Opening::Reuse(label) => {
            show_kept(app, &label, id, title, place, maximized, opened);
            return;
        }
        Opening::Build(label) => label,
    };
    let built = window_front::build(app, &label, report_page(id), opened, |b| {
        let b = report_builder(b, title);
        let b = match place {
            Some((x, y, w, h)) => b.position(x, y).inner_size(w, h),
            None => b.inner_size(size.0, size.1),
        };
        // macOS: hidden until it is made a panel and ordered front by show_without_keys. Elsewhere tao skips the
        // activation only for a window built visible
        if auto {
            b.focused(false).visible(!cfg!(target_os = "macos"))
        } else {
            b.visible(false)
        }
    });
    let win = match built {
        Ok(w) => w,
        Err(e) => {
            append_log(&format!("[reports] window failed: {e}"));
            if let Some(state) = STATE.lock().unwrap().as_mut() {
                state.windows.failed();
            }
            return;
        }
    };
    // The text size (R20) before the window is shown, so its page is drawn at that size from the first paint
    if let Err(e) = win.set_zoom(crate::report_text_size::zoom()) {
        append_log(&format!("[reports] {label} zoom failed: {e}"));
    }
    if auto {
        make_report_panel(&win);
    } else {
        allow_full_screen(&win);
    }
    if maximized {
        win.maximize().ok();
    }
    mark_opened(id);
    let w = win.clone();
    // The focus, and giving the front back on close, are window_front's (docs/design/reports.md "One state per window")
    win.on_window_event(move |event| match event {
        // Closed by the user: the page decides (R8). Closed by quitting: nothing is written, so the report waits on and
        // its draft comes back with the next dev run (R9)
        WindowEvent::CloseRequested { api, .. } if !QUITTING.load(Ordering::SeqCst) => {
            api.prevent_close();
            close_requested(&w);
        }
        WindowEvent::Resized(_) => report_window_size::resized(&w),
        WindowEvent::DragDrop(event) => crate::report_attach::on_drag(&w, event),
        WindowEvent::Destroyed => {
            #[cfg(target_os = "macos")]
            {
                use tauri_nspanel::ManagerExt;
                w.app_handle().remove_webview_panel(w.label());
            }
            // Only when quitting for a report panel, as closing one hides it
            let was_shown = STATE.lock().unwrap().as_mut().is_some_and(|s| s.windows.destroyed(w.label()));
            if was_shown {
                crate::report_fetch::stop_all();
            }
        }
        _ => {}
    });
    if auto {
        show_without_keys(&win);
        append_log(&format!("[reports] opened {} by itself", label));
        return;
    }
    window_front::focus(&win);
    window_front::focus_later(app, &label);
    append_log(&format!("[reports] opened {}", label));
}

/// The user closes the window: its page decides (R8) once it listens. One that never loaded or is loading again closes
/// with every report left waiting (docs/design/reports.md "The report window", Closing by the user)
fn close_requested(w: &tauri::WebviewWindow) {
    let label = w.label();
    let closing = {
        let mut guard = STATE.lock().unwrap();
        let Some(state) = guard.as_mut() else { return };
        // With no report there is nothing for the page to ask about
        if state.windows.page_answers_close(label) && !state.reports.is_empty() {
            None
        } else if state.windows.label() == Some(label) {
            state.windows.close()
        } else {
            return;
        }
    };
    match closing {
        None => {
            w.emit_to(label, "report-close-requested", ()).ok();
        }
        Some(closing) => close_now(w.app_handle(), closing, "closed by the user, with no report or before its page listened"),
    }
}

/// The page of a report window has set up its listener for `report-close-requested`
#[tauri::command]
pub(crate) fn reports_page_ready(window: tauri::WebviewWindow) {
    if let Some(state) = STATE.lock().unwrap().as_mut() {
        state.windows.page_listens(window.label());
    }
}

/// What every report window's builder has, the mock's window (`open_mock`) included
fn report_builder<'a>(
    b: tauri::WebviewWindowBuilder<'a, tauri::Wry, AppHandle>,
    title: &str,
) -> tauri::WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    b.title(title)
        .inner_size(REPORT_SIZE.0, REPORT_SIZE.1)
        .min_inner_size(REPORT_MIN_SIZE.0, REPORT_MIN_SIZE.1)
        .resizable(true)
        // A report's links open only through reports_open_link on a click; the web view never opens a window of its own
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .on_page_load(|win, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Started {
                if let Some(state) = STATE.lock().unwrap().as_mut() {
                    state.windows.page_loading(win.label());
                }
            }
        })
}

/// `TOMARIGI_REPORT_MOCK_SIZE`'s `<w>x<h>`, kept at least the least report window
#[cfg(debug_assertions)]
fn mock_size(text: &str) -> Option<(f64, f64)> {
    let (w, h) = text.split_once('x')?;
    let (w, h): (f64, f64) = (w.trim().parse().ok()?, h.trim().parse().ok()?);
    Some((w.max(REPORT_MIN_SIZE.0), h.max(REPORT_MIN_SIZE.1)))
}

/// A debug build started with `TOMARIGI_REPORT_MOCK=<query>` opens one report window on the mock's page with that
/// query, built as a click builds one, so the mock is shot in a report window of the app and not in a browser
/// (docs/design/reports.md "Shooting it in a report window")
#[cfg(debug_assertions)]
pub(crate) fn open_mock_from_env(app: &AppHandle) {
    let Ok(query) = std::env::var("TOMARIGI_REPORT_MOCK") else { return };
    let size = std::env::var("TOMARIGI_REPORT_MOCK_SIZE").ok().and_then(|s| mock_size(&s)).unwrap_or(REPORT_SIZE);
    // Matches the report windows' capability (`report-*`) and never a label `ReportWindows` makes (`report-<n>`)
    let label = "report-mock";
    let page = format!("index.html?view=report&mock=1&{}", query.trim_start_matches(['?', '&']));
    let built = window_front::build(app, label, page, Opened::ByClick, |b| {
        report_builder(b, "Report").inner_size(size.0, size.1).visible(false)
    });
    match built {
        Ok(win) => {
            win.set_zoom(crate::report_text_size::zoom()).ok();
            window_front::focus(&win);
            append_log(&format!("[reports] opened the mock in {label}"));
        }
        Err(e) => append_log(&format!("[reports] the mock's window failed: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Tests that put reports in the global state take this, so they don't see each other's
    static STATE_TESTS: Mutex<()> = Mutex::new(());

    #[test]
    fn the_mock_windows_size_is_read_and_kept_at_least_the_least() {
        assert_eq!(mock_size("1200x720"), Some((1200.0, 720.0)));
        assert_eq!(mock_size("100x100"), Some(REPORT_MIN_SIZE));
        for bad in ["", "1200", "x720", "ax b"] {
            assert_eq!(mock_size(bad), None, "{bad}");
        }
    }

    #[test]
    fn only_a_plain_session_id_is_kept() {
        assert_eq!(session_id("0b6a1c2e-1f2d-4c3b-9a8e-7d6c5b4a3f21"), "0b6a1c2e-1f2d-4c3b-9a8e-7d6c5b4a3f21");
        for bad in ["", "..", "../x", "a/b", "a\\b", "C:x", "a b"] {
            assert_eq!(session_id(bad), "", "{bad}");
        }
    }

    fn handler(pid: u32, at: u64) -> Value {
        json!({ "pid": pid, "startedAt": "Mon", "checkout": "/a", "at": at })
    }

    #[test]
    fn a_report_whose_window_was_opened_once_is_listed_as_opened() {
        const NEVER: &str = "20991231-000026-00000001";
        const ONCE: &str = "20991231-000026-00000002";
        let dir = test_dir::TestDir::new("reports-opened");
        for id in [NEVER, ONCE] {
            fs::create_dir_all(dir.join(id)).unwrap();
            let meta = json!({ "agent": "codex", "title": id, "sentAt": 1, "waiter": { "pid": std::process::id(), "startedAt": "" } });
            fs::write(dir.join(id).join("meta.json"), meta.to_string()).unwrap();
        }
        fs::write(dir.join(ONCE).join(OPENED_FILE), "").unwrap();
        let mut state = State::default();
        scan(&dir, &mut state, 2, false);
        assert!(!state.reports[NEVER].entry.opened);
        assert!(state.reports[ONCE].entry.opened);
    }

    #[test]
    fn a_folder_not_named_as_a_report_is_left_out() {
        let dir = test_dir::TestDir::new("reports-odd-name");
        let id = "20991231-000032-0badf00d";
        for name in [id, "odd", "20991231-000032-0BADF00D"] {
            fs::create_dir_all(dir.join(name)).unwrap();
            fs::write(dir.join(name).join("meta.json"), json!({ "agent": "codex", "sentAt": 1 }).to_string()).unwrap();
        }
        let mut state = State::default();
        scan(&dir, &mut state, 2, false);
        assert_eq!(state.reports.keys().collect::<Vec<_>>(), [id]);
    }

    #[test]
    fn a_draft_over_the_limit_is_not_saved() {
        assert!(draft_fits(&"a".repeat(DRAFT_MAX)));
        assert!(!draft_fits(&"a".repeat(DRAFT_MAX + 1)));
    }

    #[test]
    fn the_window_opens_with_room_for_the_list_and_centred_when_by_itself() {
        let wide = (0.0, 25.0, 1920.0, 1055.0);
        let cases: [(Option<(f64, f64, f64, f64)>, (f64, f64), (f64, f64)); 6] = [
            (Some(wide), REPORT_SIZE, (1200.0, 720.0)),
            (None, REPORT_SIZE, (1200.0, 720.0)),
            // A work area narrower than the window: shrunk to it
            (Some((0.0, 0.0, 1100.0, 600.0)), REPORT_SIZE, (1100.0, 600.0 - TITLE_BAR)),
            // Never below the minimum size
            (Some((0.0, 0.0, 300.0, 200.0)), REPORT_SIZE, (420.0, 360.0)),
            // The size the user left, and the same on a smaller display
            (Some(wide), (1500.0, 900.0), (1500.0, 900.0)),
            (Some((0.0, 0.0, 1100.0, 600.0)), (1500.0, 900.0), (1100.0, 600.0 - TITLE_BAR)),
        ];
        for (area, wanted, want) in cases {
            assert_eq!(opening_size(area, wanted), want, "{area:?} {wanted:?}");
        }
        assert_eq!(centre_place(wide, (1200.0, 720.0)), (360.0, 192.5 - TITLE_BAR / 2.0, 1200.0, 720.0));
        assert_eq!(centre_place((0.0, 0.0, 300.0, 200.0), (420.0, 360.0)), (0.0, 0.0, 420.0, 360.0));
    }

    // The same table as tests/report-list.test.ts's for the page's hasWriting, so the two rules can't drift
    #[test]
    fn writing_is_read_from_a_draft_as_the_page_reads_it() {
        let table: Value = serde_json::from_str(include_str!("../../tests/fixtures/report-draft-writing.json")).unwrap();
        let cases = table.as_array().unwrap();
        assert!(cases.len() >= 8);
        for c in cases {
            assert_eq!(draft_has_writing(&c["draft"]), c["writing"].as_bool().unwrap(), "{}", c["name"]);
        }
    }

    #[test]
    fn names_are_kept_for_known_reports_only_and_cut() {
        let id = "20991231-000021-0badf00d";
        let mut state = State::default();
        state.reports.insert(id.into(), waiting_entry(id));
        let long = "あ".repeat(NAME_MAX + 10);
        let names = |pairs: &[(&str, &str)]| {
            pairs.iter().map(|(a, b)| (a.to_string(), Owner { name: b.to_string(), reach: "open".into() })).collect()
        };
        assert!(set_owners(&mut state, names(&[(id, "codex-a"), ("20991231-000022-0badf00d", "x"), ("../x", "y")])));
        assert_eq!(state.reports[id].entry.name.as_deref(), Some("codex-a"));
        assert_eq!(state.reports.len(), 1);
        assert!(!set_owners(&mut state, names(&[(id, "codex-a")])), "the same name changes nothing");
        assert!(set_owners(&mut state, names(&[(id, &long)])));
        assert_eq!(state.reports[id].entry.name.as_ref().unwrap().chars().count(), NAME_MAX);
    }

    #[test]
    fn the_reach_is_kept_and_one_of_three() {
        let id = "20991231-000024-0badf00d";
        let mut state = State::default();
        state.reports.insert(id.into(), waiting_entry(id));
        let owner = |reach: &str| [(id.to_string(), Owner { name: "a".into(), reach: reach.into() })].into_iter().collect();
        assert!(set_owners(&mut state, owner("open")));
        assert_eq!(state.reports[id].entry.reach.as_deref(), Some("open"));
        assert!(!set_owners(&mut state, owner("open")), "the same reach changes nothing");
        assert!(set_owners(&mut state, owner("ended")));
        assert!(!set_owners(&mut state, owner("pane")), "not a reach: dropped");
        assert_eq!(state.reports[id].entry.reach.as_deref(), Some("ended"));
    }

    #[test]
    fn go_to_session_and_went_take_only_a_known_report() {
        let _only = STATE_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        let before = STATE.lock().unwrap().take();
        let app = tauri::test::mock_app();
        let known = "20991231-000025-0badf00d";
        STATE.lock().unwrap().get_or_insert_with(State::default).reports.insert(known.into(), waiting_entry(known));
        for id in ["20991231-000026-0badf00d", "../x", ""] {
            assert!(!reports_go_to_session(app.handle().clone(), id.into()), "{id}");
        }
        // No window open: the answer reaches nothing, and nothing fails
        reports_went(app.handle().clone(), known.into(), "pane".into());
        *STATE.lock().unwrap() = before;
    }

    /// Every level a jump can answer is passed on to the report window
    #[test]
    fn went_passes_every_focus_level() {
        for level in [FocusLevel::Pane, FocusLevel::App, FocusLevel::None, FocusLevel::Permission] {
            // A level added to FocusLevel stops this match compiling until it is in the list above
            match level {
                FocusLevel::Pane | FocusLevel::App | FocusLevel::None | FocusLevel::Permission => {}
            }
            let name = serde_json::to_value(level).unwrap();
            assert_eq!(serde_json::from_value::<FocusLevel>(name.clone()).unwrap(), level, "{name}");
        }
        assert!(serde_json::from_value::<FocusLevel>(json!("elsewhere")).is_err());
    }

    #[test]
    fn the_window_is_reached_for_a_listed_report_only_while_it_is_open() {
        let id = "20991231-000023-0badf00d";
        let mut state = State::default();
        state.reports.insert(id.into(), waiting_entry(id));
        assert_eq!(state.window_of(id), None, "no window");
        state.windows.open(false);
        assert!(state.window_of(id).is_some());
        assert_eq!(state.window_of("20991231-000024-0badf00d"), None, "not on the list");
        state.windows.close();
        assert_eq!(state.window_of(id), None, "closed");
    }

    // While the window is open a withdrawn report stays on its list; without it, it goes as before
    #[test]
    fn a_withdrawn_report_stays_on_the_list_while_the_window_is_open() {
        let dir = test_dir::TestDir::new("reports-withdrawn-in-window");
        let mut state = State::default();
        let id = "20991231-000025-0badf00d";
        state.reports.insert(id.into(), known_entry(id, 99_999_999, false));
        state.windows.open(false);
        fs::create_dir_all(dir.join(id)).unwrap();
        fs::write(dir.join(id).join("meta.json"), json!({ "agent": "codex", "sentAt": 1 }).to_string()).unwrap();
        let gone = scan(&dir, &mut state, 2, true);
        assert!(gone.is_empty() && state.reports[id].entry.withdrawn);
        state.windows.close();
        let gone = scan(&dir, &mut state, 3, true);
        assert_eq!(gone.len(), 1);
        assert!(state.reports.is_empty());
    }

    /// A report with the flag, in `dir` as the command leaves it, from session `s`
    fn put_closable(dir: &Path, id: &str, waiter: u32, sent_at: u64) {
        fs::create_dir_all(dir.join(id)).unwrap();
        let meta = json!({ "agent": "codex", "sessionId": "s", "realSource": format!("/{id}.md"), "title": id, "sentAt": sent_at,
            "closable": true, "waiter": { "pid": waiter, "startedAt": "" } });
        fs::write(dir.join(id).join("meta.json"), meta.to_string()).unwrap();
    }

    const DEAD: u32 = 99_999_999;

    // Its command lives on after the pane (Codex): told only as the report leaves the list, as it deletes the folder the
    // open report still reads from
    #[cfg(unix)]
    #[test]
    fn a_closed_sessions_report_stays_readable_and_its_command_is_told_at_the_end() {
        let dir = test_dir::TestDir::new("reports-session-closed");
        let id = "20991231-000040-0badf00d";
        put_closable(&dir, id, std::process::id(), 1);
        let mut state = State::default();
        scan(&dir, &mut state, 2, true);
        assert!(!state.reports[id].entry.withdrawn);
        state.reports.get_mut(id).unwrap().flagged.as_mut().unwrap().set_process(DEAD);
        state.windows.open(false);
        assert!(scan(&dir, &mut state, 3, true).is_empty());
        let e = &state.reports[id].entry;
        assert!(e.withdrawn && e.session_closed && e.closable.is_none());
        assert!(!dir.join(id).join("result.json").exists());
        state.windows.close();
        let gone = scan(&dir, &mut state, 4, true);
        clean_up(&dir, gone);
        assert!(state.reports.is_empty());
        assert_eq!(read_json(&dir.join(id).join("result.json")), Some(report_closable::closed_reply(false)));
    }

    #[cfg(unix)]
    #[test]
    fn a_closed_sessions_report_is_withdrawn_as_any_other_with_something_written() {
        let dir = test_dir::TestDir::new("reports-session-closed-written");
        let id = "20991231-000041-0badf00d";
        put_closable(&dir, id, DEAD, 1);
        let mut state = State::default();
        scan(&dir, &mut state, 2, false);
        let known = state.reports.get_mut(id).unwrap();
        known.entry.writing = true;
        known.flagged.as_mut().unwrap().set_process(DEAD);
        state.windows.open(false);
        scan(&dir, &mut state, 3, true);
        let e = &state.reports[id].entry;
        assert!(e.withdrawn && !e.session_closed);
    }

    // The waiting command goes with the pane, before the session's process does
    #[cfg(unix)]
    #[test]
    fn a_report_whose_command_went_first_isnt_withdrawn_while_its_session_goes() {
        let dir = test_dir::TestDir::new("reports-session-going");
        let id = "20991231-000042-0badf00d";
        put_closable(&dir, id, DEAD, 1);
        let mut state = State::default();
        state.windows.open(false);
        scan(&dir, &mut state, 2, false);
        state.reports.get_mut(id).unwrap().flagged.as_mut().unwrap().set_process(std::process::id());
        scan(&dir, &mut state, 1_000, true);
        assert!(!state.reports[id].entry.withdrawn);
        scan(&dir, &mut state, 1_000 + 20_000, true);
        let e = &state.reports[id].entry;
        assert!(e.withdrawn && !e.session_closed, "it lives on without waiting");
    }

    /// Reports in the global state, for the commands; put back when it goes
    struct InState(Option<State>);
    impl InState {
        fn of(dir: &Path, now: u64) -> InState {
            let before = STATE.lock().unwrap().take();
            let mut state = State::default();
            scan(dir, &mut state, now, false);
            *STATE.lock().unwrap() = Some(state);
            InState(before)
        }
        fn set(id: &str, f: impl FnOnce(&mut Known)) {
            f(STATE.lock().unwrap().as_mut().unwrap().reports.get_mut(id).unwrap());
        }
        fn closable(id: &str) -> Option<Closable> {
            STATE.lock().unwrap().as_ref().unwrap().reports[id].entry.closable
        }
    }
    impl Drop for InState {
        fn drop(&mut self) {
            *STATE.lock().unwrap_or_else(|e| e.into_inner()) = self.0.take();
        }
    }

    #[test]
    fn only_the_newest_report_of_a_session_can_close_it() {
        let _only = STATE_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        let dir = test_dir::TestDir::new("reports-flagged-jobs");
        let (first, second) = ("20991231-000043-0badf00d", "20991231-000044-0badf00d");
        put_closable(&dir, first, std::process::id(), 10);
        let _state = InState::of(&dir, 11);
        assert_eq!(flagged_jobs(&dir).len(), 1);
        assert!(!dir.join(first).join("moved-on").exists());
        put_closable(&dir, second, std::process::id(), 20);
        scan(&dir, STATE.lock().unwrap().as_mut().unwrap(), 21, false);
        // The first has moved on; the second came while the first waited, so it is an ordinary one
        assert_eq!(flagged_jobs(&dir).into_iter().map(|j| j.id).collect::<Vec<_>>(), [first]);
        assert!(dir.join(first).join("moved-on").exists());
        InState::set(second, |k| assert!(k.flagged.is_none()));
    }

    #[cfg(unix)]
    #[test]
    fn a_press_ends_the_report_only_when_the_pane_is_gone() {
        let _only = STATE_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        let dir = test_dir::TestDir::new("reports-close-session");
        let folders = Folders { reports: dir.join("reports"), attachments: dir.join("attachments") };
        let id = "20991231-000045-0badf00d";
        put_closable(&folders.reports, id, std::process::id(), 10);
        let _state = InState::of(&folders.reports, 11);
        let press = |closes: bool| {
            let asked = Mutex::new(false);
            let ends = Mutex::new(Vec::new());
            let got = close_session(
                &folders,
                id,
                |job, current| {
                    *asked.lock().unwrap() = true;
                    job.id == id && current() && closes
                },
                |e| ends.lock().unwrap().push(e),
            );
            let asked = *asked.lock().unwrap();
            (got, asked, ends.into_inner().unwrap())
        };
        let refused = (CloseSession::NotClosed, false, vec![Ending::Failed]);
        assert_eq!(press(true), refused, "not ready");
        InState::set(id, |k| k.entry.closable = Some(Closable::Ready));
        assert_eq!(press(false), (CloseSession::NotClosed, true, vec![Ending::Failed]), "the pane didn't close");
        assert!(is_waiting(id) && !folders.reports.join(id).join("result.json").exists());

        let draft = folders.reports.join(id).join("draft.json");
        fs::write(&draft, r#"{"comments":[],"note":"wait"}"#).unwrap();
        assert_eq!(press(true), refused, "something is written");
        fs::write(&draft, r#"{"comments":[],"note":" "}"#).unwrap();

        // Another report the app hasn't taken up yet
        let other = "20991231-000046-0badf00d";
        put_closable(&folders.reports, other, std::process::id(), 20);
        assert_eq!(press(true), refused, "another report waits");
        fs::remove_dir_all(folders.reports.join(other)).unwrap();

        assert_eq!(press(true), (CloseSession::Closed, true, vec![Ending::Sent]));
        assert_eq!(read_json(&folders.reports.join(id).join("result.json")), Some(report_closable::closed_reply(true)));
    }

    #[cfg(unix)]
    #[test]
    fn a_command_is_told_though_its_session_was_seen_to_end_during_the_press() {
        let _only = STATE_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        let dir = test_dir::TestDir::new("reports-close-session-seen");
        let folders = Folders { reports: dir.join("reports"), attachments: dir.join("attachments") };
        let id = "20991231-000049-0badf00d";
        put_closable(&folders.reports, id, std::process::id(), 10);
        let _state = InState::of(&folders.reports, 11);
        InState::set(id, |k| k.entry.closable = Some(Closable::Ready));
        let close = |_: &report_closable::Job, _: &dyn Fn() -> bool| {
            InState::set(id, |k| k.withdraw(true));
            true
        };
        assert_eq!(close_session(&folders, id, close, |_| {}), CloseSession::Closed);
        assert_eq!(read_json(&folders.reports.join(id).join("result.json")), Some(report_closable::closed_reply(true)));
    }

    #[test]
    fn a_press_whose_command_went_with_the_pane_deletes_the_folder() {
        let _only = STATE_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        let dir = test_dir::TestDir::new("reports-close-session-gone");
        let folders = Folders { reports: dir.join("reports"), attachments: dir.join("attachments") };
        let id = "20991231-000047-0badf00d";
        put_closable(&folders.reports, id, DEAD, 10);
        let _state = InState::of(&folders.reports, 11);
        InState::set(id, |k| k.entry.closable = Some(Closable::Ready));
        assert_eq!(close_session(&folders, id, |_, _| true, |_| {}), CloseSession::Closed);
        assert!(!folders.reports.join(id).exists());
    }

    #[test]
    fn the_press_goes_as_soon_as_the_page_sees_new_work() {
        let _only = STATE_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        let dir = test_dir::TestDir::new("reports-seen");
        let id = "20991231-000048-0badf00d";
        put_closable(&dir, id, std::process::id(), 10);
        let _state = InState::of(&dir, 11);
        let seen = |started: u64| {
            let v = json!({ "root": "/r", "path": "/t", "size": 1, "modified": 1, "jumpPid": null, "startedAgainAt": started,
                "saidAt": 1, "wakePending": false, "codexChild": false });
            std::collections::HashMap::from([(id.to_string(), Some(serde_json::from_value(v).unwrap()))])
        };
        assert!(take_seen(&dir, seen(20)).is_none(), "who sent it isn't known yet");
        InState::set(id, |k| {
            k.flagged.as_mut().unwrap().set_sent_by_the_session();
            k.entry.closable = Some(Closable::Ready);
        });
        assert!(take_seen(&dir, seen(10)).is_none());
        assert_eq!(InState::closable(id), Some(Closable::Ready));
        assert!(take_seen(&dir, seen(11)).is_some());
        assert_eq!(InState::closable(id), Some(Closable::MovedOn));
        assert!(take_seen(&dir, std::collections::HashMap::from([("../x".to_string(), None)])).is_none());
    }

    #[cfg(unix)]
    #[test]
    fn an_answered_folder_is_left_to_its_waiting_command() {
        let dir = test_dir::TestDir::new("reports-answered");
        let own = std::process::id();
        let waiting = format!("20991231-000027-{own:08x}");
        let gone = format!("20991231-000028-{own:08x}");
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
        let went = scan(&dir, &mut state, 3, false);
        assert!(state.reports.is_empty(), "both leave the list");
        clean_up(&dir, went);
        assert!(dir.join(&waiting).join("result.json").exists(), "the waiting command still reads its result");
        assert!(!dir.join(&gone).exists(), "nobody reads the result of a command that is gone");
    }

    // A report that came through a handover folder: its command can't delete the answered folder in its sandbox, so
    // the app does once the command has gone
    #[cfg(unix)]
    #[test]
    fn an_answered_handover_folder_is_deleted_once_its_command_is_gone() {
        let dir = test_dir::TestDir::new("reports-handover-answered");
        let own = std::process::id();
        let (waiting, gone, usual) =
            (format!("20991231-000029-{own:08x}"), format!("20991231-000030-{own:08x}"), format!("20991231-000031-{own:08x}"));
        for (id, pid, handover) in [(&waiting, own, true), (&gone, 99_999_999, true), (&usual, 99_999_999, false)] {
            fs::create_dir_all(dir.join(id)).unwrap();
            let meta = json!({ "agent": "codex", "sentAt": 1, "handover": handover, "waiter": { "pid": pid, "startedAt": "" } });
            fs::write(dir.join(id).join("meta.json"), meta.to_string()).unwrap();
            fs::write(dir.join(id).join("result.json"), r#"{"status":"closed"}"#).unwrap();
        }
        let mut state = State::default();
        scan(&dir, &mut state, 2, false);
        assert!(dir.join(&gone).exists(), "only when the waiters are checked");
        scan(&dir, &mut state, 3, true);
        assert!(dir.join(&waiting).exists(), "its command still reads it");
        assert!(!dir.join(&gone).exists());
        assert!(dir.join(&usual).exists(), "a usual one is left to its command, as before");
    }

    // At launch a folder whose command is gone is deleted at once, but a refused one is kept as long as the scan keeps
    // it: a command the app can't see may still be waiting to read its answer
    #[test]
    fn at_launch_a_refused_folder_is_kept_a_while_and_the_others_go_with_their_command() {
        use crate::report_handover::REFUSED_KEEP_MS;
        let dir = test_dir::TestDir::new("reports-gone-at-launch");
        let now = 10 * REFUSED_KEEP_MS;
        let live = |w: &Waiter| w.pid == 1;
        let folders = [
            ("refused-lately", json!({ "handover": true, "refusedAt": now - REFUSED_KEEP_MS })),
            ("refused-lately-dead", json!({ "handover": true, "refusedAt": now - 1, "waiter": { "pid": 2 } })),
            ("refused-long-ago", json!({ "handover": true, "refusedAt": now - REFUSED_KEEP_MS - 1 })),
            ("refused-long-ago-dead", json!({ "handover": true, "refusedAt": 0, "waiter": { "pid": 2 } })),
            ("refused-long-ago-live", json!({ "handover": true, "refusedAt": 0, "waiter": { "pid": 1 } })),
            ("usual-live", json!({ "agent": "codex", "sentAt": 1, "waiter": { "pid": 1, "startedAt": "s" } })),
            ("usual-dead", json!({ "agent": "codex", "sentAt": 1, "waiter": { "pid": 2, "startedAt": "s" } })),
            ("usual-pid-0", json!({ "agent": "codex", "sentAt": 1, "waiter": { "pid": 0 } })),
            ("usual-no-waiter", json!({ "agent": "codex", "sentAt": 1 })),
        ];
        for (id, meta) in &folders {
            fs::create_dir_all(dir.join(id)).unwrap();
            fs::write(dir.join(id).join("meta.json"), meta.to_string()).unwrap();
        }
        let mut gone: Vec<String> = gone_commands(&dir, now, &live).into_iter().map(|g| g.id).collect();
        gone.sort();
        assert_eq!(gone, ["refused-long-ago", "refused-long-ago-dead", "usual-dead", "usual-no-waiter", "usual-pid-0"]);
    }

    // A report that went while its images were being fetched: the scan lets go of it at once, and the wait for the
    // fetch to stop (up to 3 s) is outside the state's lock, so the report list and the window's reads still answer
    #[test]
    fn the_list_answers_while_a_gone_reports_fetch_is_waited_for() {
        let _only = STATE_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        let id = "20991231-000000-0badf00d";
        let dir = test_dir::TestDir::new("reports-wait");
        fs::create_dir_all(dir.join(id)).unwrap();
        let meta = json!({ "agent": "codex", "title": "t", "sentAt": 1, "waiter": { "pid": 99_999_999, "startedAt": "" } });
        fs::write(dir.join(id).join("meta.json"), meta.to_string()).unwrap();
        let before = STATE.lock().unwrap().take();
        let known = known_entry(id, 99_999_999, true);
        STATE.lock().unwrap().get_or_insert_with(State::default).reports.insert(id.into(), known);
        assert!(crate::report_fetch::begin(id).is_some(), "a fetch runs for the report");

        let scanning = dir.to_path_buf();
        let started = std::time::Instant::now();
        let tick = std::thread::spawn(move || after_handler(&scanning, 2, false, |_| {}));
        while reports_list().iter().any(|e| e.id == id) {
            assert!(started.elapsed() < Duration::from_secs(1), "the scan lets go of the report at once");
            std::thread::sleep(Duration::from_millis(10));
        }
        std::thread::sleep(Duration::from_millis(100));
        assert!(crate::report_fetch::is_running(id) && !tick.is_finished(), "the tick still waits for the fetch");
        let asked = std::time::Instant::now();
        assert!(reports_list().is_empty() && reports_get(id.into()).is_none());
        assert!(asked.elapsed() < Duration::from_millis(100), "the list answers while the tick waits");

        crate::report_fetch::end(id);
        tick.join().unwrap();
        assert!(started.elapsed() < Duration::from_secs(2));
        assert!(!dir.join(id).exists(), "the folder is deleted once the fetch has stopped");
        *STATE.lock().unwrap() = before;
    }

    // Send and close wait for the fetch to stop while the window can still be used: whichever starts second does
    // nothing, so it writes no result over the first and deletes no attachment the first sent
    fn race(name: &str, id: &'static str, send_first: bool) -> (Option<Value>, bool, Vec<Ending>, bool) {
        let _only = STATE_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        let dir = test_dir::TestDir::new(&format!("reports-{name}"));
        let folders = Folders { reports: dir.join("reports"), attachments: dir.join("attachments") };
        fs::create_dir_all(folders.reports.join(id)).unwrap();
        fs::create_dir_all(folders.attachments.join(id)).unwrap();
        fs::write(folders.attachments.join(id).join("a.png"), "png").unwrap();
        let before = STATE.lock().unwrap().take();
        STATE.lock().unwrap().get_or_insert_with(State::default).reports.insert(id.into(), waiting_entry(id));
        assert!(crate::report_fetch::begin(id).is_some(), "a fetch runs for the report");

        let folders = std::sync::Arc::new(folders);
        let ends = std::sync::Arc::new(Mutex::new(Vec::new()));
        let done = |ends: std::sync::Arc<Mutex<Vec<Ending>>>| {
            move |e: Ending| {
                ends.lock().unwrap().push(e);
                after_end_with(
                    e,
                    || {
                        forget_in_state(id).unwrap();
                    },
                    || {
                        mark_withdrawn_in_state(id).unwrap();
                    },
                );
            }
        };
        let result = json!({ "status": "sent", "note": "", "noteAttachments": [{ "id": "a.png", "name": "a.png", "bytes": 3 }] });
        let sending = {
            let (f, d, r) = (folders.clone(), done(ends.clone()), result.clone());
            move || send(&f, id, r, d) == SendOutcome::Sent
        };
        let closing = {
            let (f, d) = (folders.clone(), done(ends.clone()));
            move || {
                discard(&f, id, d);
                false
            }
        };
        let (first, second): (Box<dyn FnOnce() -> bool + Send>, Box<dyn FnOnce() -> bool + Send>) =
            if send_first { (Box::new(sending), Box::new(closing)) } else { (Box::new(closing), Box::new(sending)) };
        // Both wait for the fetch to stop
        let (a, b) = overlap(id, first, second, || crate::report_fetch::end(id));
        let sent = if send_first { a.unwrap() } else { b.unwrap() };
        let written = fs::read_to_string(folders.reports.join(id).join("result.json")).ok().map(|t| serde_json::from_str(&t).unwrap());
        let kept = folders.attachments.join(id).join("a.png").is_file();
        let ends = ends.lock().unwrap().clone();
        *STATE.lock().unwrap() = before;
        (written, kept, ends, sent)
    }

    #[test]
    fn a_close_while_sending_leaves_the_sent_result() {
        let (written, kept, ends, sent) = race("send-then-close", "20991231-000001-0badf00d", true);
        let written = written.expect("result.json");
        assert_eq!(written["status"], "sent");
        assert!(written["noteAttachments"][0]["path"].as_str().is_some_and(|p| p.ends_with("a.png")));
        assert!(kept, "the attachment the agent is given stays");
        assert_eq!(ends, [Ending::Sent], "the close did nothing");
        assert!(sent);
    }

    #[test]
    fn a_send_while_closing_is_not_sent() {
        let (written, kept, ends, sent) = race("close-then-send", "20991231-000002-0badf00d", false);
        assert_eq!(written.expect("result.json"), json!({ "status": "closed" }));
        assert!(!kept);
        assert_eq!(ends, [Ending::Closed], "the send did nothing; the close's own end closes the window");
        assert!(!sent);
    }

    // Two reports in the window, the user closes one: the other report is untouched, its agent waits on, and the window
    // stays for it (R21)
    #[test]
    fn closing_one_of_two_reports_leaves_the_other_waiting() {
        let _only = STATE_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        let (a, b) = ("20991231-000011-0badf00d", "20991231-000012-0badf00d");
        let dir = test_dir::TestDir::new("reports-close-one-of-two");
        let folders = Folders { reports: dir.join("reports"), attachments: dir.join("attachments") };
        for id in [a, b] {
            fs::create_dir_all(folders.reports.join(id)).unwrap();
            fs::create_dir_all(folders.attachments.join(id)).unwrap();
            fs::write(folders.attachments.join(id).join("a.png"), "png").unwrap();
        }
        let before = STATE.lock().unwrap().take();
        {
            let mut guard = STATE.lock().unwrap();
            let state = guard.get_or_insert_with(State::default);
            for id in [a, b] {
                state.reports.insert(id.into(), waiting_entry(id));
            }
            state.windows.open(true);
        }

        let mut ends = Vec::new();
        discard(&folders, b, |e| {
            ends.push(e);
            after_end_with(e, || drop(forget_in_state(b)), || drop(mark_withdrawn_in_state(b)));
        });

        assert_eq!(ends, [Ending::Closed]);
        let read = |id: &str| fs::read_to_string(folders.reports.join(id).join("result.json")).ok();
        assert_eq!(read(b).map(|t| serde_json::from_str::<Value>(&t).unwrap()), Some(json!({ "status": "closed" })));
        assert_eq!(read(a), None, "nothing is written for the other report");
        assert!(folders.attachments.join(a).join("a.png").is_file(), "its attachments stay");
        assert!(is_known(a) && is_waiting(a) && waiter_alive(a), "its agent waits on");
        assert!(window_of(a).is_some(), "the window stays open with it");
        assert!(window_of(b).is_none(), "nothing reaches the window for the report that went");
        assert!(!is_known(b));
        *STATE.lock().unwrap() = before;
    }

    // The window's close button ends the reports its dialog counted, waiting and withdrawn alike; one that came while
    // the dialog was open stays on the list, so the window stays for it (R24)
    #[test]
    fn closing_all_ends_only_the_reports_counted() {
        let _only = STATE_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        let (a, b, came) = ("20991231-000021-0badf00d", "20991231-000022-0badf00d", "20991231-000023-0badf00d");
        let dir = test_dir::TestDir::new("reports-close-all");
        let folders = Folders { reports: dir.join("reports"), attachments: dir.join("attachments") };
        for id in [a, b, came] {
            fs::create_dir_all(folders.reports.join(id)).unwrap();
            fs::create_dir_all(folders.attachments.join(id)).unwrap();
            fs::write(folders.attachments.join(id).join("a.png"), "png").unwrap();
        }
        let before = STATE.lock().unwrap().take();
        {
            let mut guard = STATE.lock().unwrap();
            let state = guard.get_or_insert_with(State::default);
            for id in [a, b, came] {
                state.reports.insert(id.into(), waiting_entry(id));
            }
            state.reports.get_mut(b).unwrap().entry.withdrawn = true;
            state.windows.open(false);
        }

        let gone = discard_all(&folders, &[a.to_string(), b.to_string()]);
        assert_eq!(gone, [a, b]);
        let list = forget_many_in_state(&gone).expect("the list changed");
        assert_eq!(list.iter().map(|e| e.id.as_str()).collect::<Vec<_>>(), [came]);

        let read = |id: &str| fs::read_to_string(folders.reports.join(id).join("result.json")).ok();
        assert_eq!(read(a).map(|t| serde_json::from_str::<Value>(&t).unwrap()), Some(json!({ "status": "closed" })));
        assert!(!folders.reports.join(b).exists(), "a withdrawn report's folder goes, as R9's close");
        assert!(!folders.attachments.join(a).exists() && !folders.attachments.join(b).exists());
        assert_eq!(read(came), None, "nothing is written for the report that came meanwhile");
        assert!(folders.attachments.join(came).join("a.png").is_file());
        assert!(is_waiting(came) && window_of(came).is_some(), "it waits on, in the window");
        assert!(forget_many_in_state(&gone).is_none(), "taking them off again changes nothing");
        *STATE.lock().unwrap() = before;
    }

    fn known_entry(id: &str, pid: u32, withdrawn: bool) -> Known {
        let entry = ReportEntry {
            id: id.into(),
            agent: "codex".into(),
            session_id: String::new(),
            cwd: String::new(),
            source: String::new(),
            title: "t".into(),
            sent_at: 1,
            withdrawn,
            chick_file: None,
            opened: false,
            name: None,
            writing: false,
            reach: None,
            waiter_terminal: false,
            secrets_saved: false,
            closable: None,
            flagged: false,
            session_closed: false,
        };
        Known { entry, secrets: None, waiter: Some(Waiter { pid, started_at: String::new() }), flagged: None, read: false }
    }

    /// This test's own process is the waiting command, so the agent still waits
    fn waiting_entry(id: &str) -> Known {
        known_entry(id, std::process::id(), false)
    }

    // A result that can't be written leaves everything as it was: the agent still waits, and the attachments, those the
    // result doesn't name too, stay for the next send
    #[test]
    fn a_send_that_cant_be_written_changes_nothing() {
        let _only = STATE_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        let id = "20991231-000003-0badf00d";
        let dir = test_dir::TestDir::new("reports-unwritten");
        let folders = Folders { reports: dir.join("reports"), attachments: dir.join("attachments") };
        fs::create_dir_all(folders.attachments.join(id)).unwrap();
        for n in ["a.png", "b.png"] {
            fs::write(folders.attachments.join(id).join(n), "png").unwrap();
        }
        let before = STATE.lock().unwrap().take();
        STATE.lock().unwrap().get_or_insert_with(State::default).reports.insert(id.into(), waiting_entry(id));
        let result = json!({ "status": "sent", "note": "", "noteAttachments": [{ "id": "a.png", "name": "a.png", "bytes": 3 }] });
        let ends = Mutex::new(Vec::new());

        // The report's folder isn't there, so result.json can't be written
        assert_eq!(send(&folders, id, result.clone(), |e| ends.lock().unwrap().push(e)), SendOutcome::Failed);
        assert!(is_waiting(id), "not withdrawn");
        assert!(!is_ending(id));
        let att = folders.attachments.join(id);
        assert!(att.join("a.png").is_file() && att.join("b.png").is_file() && !att.join("sent.json").exists());

        fs::create_dir_all(folders.reports.join(id)).unwrap();
        assert_eq!(send(&folders, id, result, |e| ends.lock().unwrap().push(e)), SendOutcome::Sent);
        assert!(att.join("a.png").is_file() && !att.join("b.png").exists() && att.join("sent.json").is_file());
        assert_eq!(*ends.lock().unwrap(), [Ending::Failed, Ending::Sent]);
        *STATE.lock().unwrap() = before;
    }

    // A panic in an ending still lets the report go from the table: the call waiting on it runs its own, and later ones
    // don't wait at all
    #[test]
    fn an_ending_that_panics_holds_nobody_up() {
        let id = "20991231-000004-0badf00d";
        let (go, wait) = std::sync::mpsc::channel::<()>();
        let panicking = move || {
            end_once(
                id,
                || {
                    wait.recv().ok();
                    panic!("the work broke");
                },
                |_| {},
            )
        };
        let (panicked, waited) = overlap(id, panicking, move || end_once(id, || Ending::Sent, |_| {}), move || go.send(()).unwrap());
        assert!(panicked.is_err());
        assert_eq!(waited.unwrap(), Ending::Sent, "it ran its own work");
        let started = std::time::Instant::now();
        assert_eq!(end_once(id, || Ending::Closed, |_| {}), Ending::Closed);
        assert!(started.elapsed() < Duration::from_secs(1));
    }

    /// Runs `first` as an ending of `id` and, while it runs, a second one whose work would give `second`. Gives what the
    /// second returned and whether its work ran
    fn second_after(
        id: &'static str,
        first: impl FnOnce() -> Ending + Send + 'static,
        first_done: impl FnOnce(Ending) + Send + 'static,
        second: Ending,
    ) -> (Ending, bool) {
        let (go, wait) = std::sync::mpsc::channel::<()>();
        let running = move || {
            end_once(
                id,
                || {
                    wait.recv().ok();
                    first()
                },
                first_done,
            )
        };
        let ran = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let waiting = {
            let ran = ran.clone();
            move || {
                end_once(
                    id,
                    || {
                        ran.store(true, std::sync::atomic::Ordering::SeqCst);
                        second
                    },
                    |_| {},
                )
            }
        };
        let (_, got) = overlap(id, running, waiting, move || go.send(()).unwrap());
        (got.unwrap(), ran.load(std::sync::atomic::Ordering::SeqCst))
    }

    /// Runs `first`, an ending of `id` that holds on until `release`, and `second` once it runs; checks that neither
    /// ends before the release, then gives both threads' results
    fn overlap<A: Send + 'static, B: Send + 'static>(
        id: &str,
        first: impl FnOnce() -> A + Send + 'static,
        second: impl FnOnce() -> B + Send + 'static,
        release: impl FnOnce(),
    ) -> (std::thread::Result<A>, std::thread::Result<B>) {
        let first = std::thread::spawn(first);
        while !is_ending(id) {
            std::thread::sleep(Duration::from_millis(5));
        }
        let second = std::thread::spawn(second);
        std::thread::sleep(Duration::from_millis(100));
        assert!(!first.is_finished() && !second.is_finished(), "the second waits for the running one");
        release();
        let got = (first.join(), second.join());
        assert!(!is_ending(id));
        got
    }

    // The table in docs/design/reports.md: after a send or close that ended the report, the one that waited does
    // nothing; after one that didn't, it runs its own (a send after a failed one can send)
    #[test]
    fn a_waiting_ending_runs_only_when_the_first_left_the_report() {
        let firsts = [(Ending::Sent, false), (Ending::Closed, false), (Ending::NotSent, true), (Ending::Failed, true)];
        // A later send (its own work sends) and a later close
        for (n, (first, runs)) in firsts.into_iter().enumerate() {
            for (m, second) in [Ending::Sent, Ending::Closed].into_iter().enumerate() {
                let id: &'static str = Box::leak(format!("20991231-0001{n}{m}-0badf00d").into_boxed_str());
                let (got, ran) = second_after(id, move || first, |_| {}, second);
                assert_eq!(ran, runs, "{first:?} then {second:?}");
                assert_eq!(got, if runs { second } else { first }, "{first:?} then {second:?}");
            }
        }
    }

    // A send whose result is written but whose done (forgetting the report, telling the list) panics: a close that
    // waited on it still sees it sent, so it writes no "closed" over the result and deletes no attachment
    #[test]
    fn a_close_after_a_send_whose_done_panics_does_nothing() {
        let (got, ran) = second_after("20991231-000014-0badf00d", || Ending::Sent, |_| panic!("done broke"), Ending::Closed);
        assert!(!ran, "the close's work didn't run");
        assert_eq!(got, Ending::Sent);
    }

    // A close from a window whose report this run doesn't know (gone meanwhile) still ends with closing the window
    #[test]
    fn a_close_of_an_unknown_report_still_closes_the_window() {
        let _only = STATE_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        let before = STATE.lock().unwrap().take();
        let dir = test_dir::TestDir::new("reports-unknown");
        let folders = Folders { reports: dir.join("reports"), attachments: dir.join("attachments") };
        let ends = Mutex::new(Vec::new());
        discard(&folders, "20991231-000005-0badf00d", |e| ends.lock().unwrap().push(e));
        assert_eq!(*ends.lock().unwrap(), [Ending::Closed]);
        *STATE.lock().unwrap() = before;
    }

    #[test]
    fn read_and_close_request_are_kept_only_as_true_on_a_sent_result() {
        for key in ["read", "closeRequest"] {
            for (status, value, kept) in [
                ("sent", json!(true), true),
                ("sent", json!(false), false),
                ("sent", json!("yes"), false),
                ("sent", json!(1), false),
                ("closed", json!(true), false),
            ] {
                let mut result = json!({ "status": status, key: value });
                assert_eq!(keep_flag(&mut result, key), kept, "{key} {status} {value}");
                assert_eq!(result.get(key), kept.then_some(&json!(true)), "{key} {status} {value}");
            }
            let mut none = json!({ "status": "sent" });
            assert!(!keep_flag(&mut none, key));
            assert_eq!(none, json!({ "status": "sent" }));
        }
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
        let _only = STATE_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        let before = STATE.lock().unwrap().take();
        assert!(!is_known(known));
        STATE.lock().unwrap().get_or_insert_with(State::default).reports.insert(known.into(), known_entry(known, 1, false));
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
        // A broken escape or bytes that aren't UTF-8 leave the whole path undecoded, so the file is never a copy's name
        for bad in ["/..%2F1.png", "/a%2F..%2F1.png", "/a%2Fb%2F1.png", "/%2F1.png", "/a", "/a%2F1.part", "/a%2F1.png%", "/a%2F1.png%zz", "/a%ff%2F1.png"] {
            assert_eq!(id_and_file(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_player_reads_a_part_at_a_time() {
        const M: u64 = 1024 * 1024;
        let r = |start, end| Part::Range { start, end };
        // No range: a small file whole, a big video its first part, an image whole up to its limit
        assert_eq!(part_of(None, 3 * M, WHOLE_BYTES), Part::Whole);
        assert_eq!(part_of(None, 200 * M, WHOLE_BYTES), r(0, 4 * M - 1));
        let image = whole_up_to("image/png");
        assert_eq!(part_of(None, 200 * M, image), Part::Whole);
        assert_eq!(part_of(None, 200 * M + 1, image), r(0, 4 * M - 1));
        assert_eq!(part_of(Some("bytes=0-"), 120 * M, image), r(0, 4 * M - 1), "a range is answered as for any kind");
        assert_eq!(whole_up_to("video/mp4"), WHOLE_BYTES);
        assert_eq!(whole_up_to("audio/mpeg"), WHOLE_BYTES);
        // An open range, from the start and from the middle (a seek), and near the end
        assert_eq!(part_of(Some("bytes=0-"), 200 * M, WHOLE_BYTES), r(0, 4 * M - 1));
        assert_eq!(part_of(Some("bytes=104857600-"), 200 * M, WHOLE_BYTES), r(100 * M, 104 * M - 1));
        assert_eq!(part_of(Some("bytes=0-"), 100, WHOLE_BYTES), r(0, 99));
        // A closed range, kept within the file and the part
        assert_eq!(part_of(Some("bytes=0-1"), 100, WHOLE_BYTES), r(0, 1));
        assert_eq!(part_of(Some("bytes=10-1000"), 100, WHOLE_BYTES), r(10, 99));
        assert_eq!(part_of(Some("bytes=0-209715199"), 200 * M, WHOLE_BYTES), r(0, 4 * M - 1));
        // The last bytes
        assert_eq!(part_of(Some("bytes=-10"), 100, WHOLE_BYTES), r(90, 99));
        assert_eq!(part_of(Some("bytes=-1000"), 100, WHOLE_BYTES), r(0, 99));
        // Past the end
        assert_eq!(part_of(Some("bytes=100-"), 100, WHOLE_BYTES), Part::Unsatisfiable);
        // Several ranges: the first; malformed: as if none
        assert_eq!(part_of(Some("bytes=0-9, 20-29"), 100, WHOLE_BYTES), r(0, 9));
        assert_eq!(part_of(Some("bytes=9-0"), 100, WHOLE_BYTES), Part::Whole);
        assert_eq!(part_of(Some("items=0-9"), 100, WHOLE_BYTES), Part::Whole);
        assert_eq!(part_of(Some("bytes=x-"), 100, WHOLE_BYTES), Part::Whole);
    }
}
