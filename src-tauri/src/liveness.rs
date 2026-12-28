// ---- Liveness of sessions and watching links ----
// The process lookups behind liveness are one implementation per OS (docs/design/platforms.md "Platforms"): `ps -p` and
// lsof on macOS; /proc on Linux (ps only for the list of processes with a terminal); a sysinfo snapshot and the Restart
// Manager on Windows, which has neither ps nor lsof. A process's start time is read from sysinfo on every OS, apart from
// the liveness lookup: a start that cannot be read never changes whether a process is alive

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::process::Command;

use crate::blocked_calls::{BlockedCalls, FirstBlockedTurn};
use crate::{expand, is_host_session_id};
use crate::fs::io_err;

/// A running Claude Code session, used to look up names for watching links (docs/design/watching.md "Watching").
/// Part of `<config>/sessions/<pid>.json`
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LiveSession {
    pid: u32,
    session_id: String,
    #[serde(default)]
    name: Option<String>,
    /// Who gave the name: "user" (/rename, --name) or "derived" (made up from the project's name)
    /// (docs/design/display-names.md "Display names")
    #[serde(default)]
    name_source: Option<String>,
    #[serde(default)]
    cwd: Option<String>,
    #[serde(default)]
    status: Option<String>,
    /// What a waiting session waits on, e.g. "input needed" (a question tool) or "permission prompt"
    /// (docs/design/concierge.md "Concierge")
    #[serde(default)]
    waiting_for: Option<String>,
    #[serde(default)]
    started_at: Option<f64>,
    /// The Claude desktop app's `local_…` id of this session (watching links; docs/design/watching.md "Watching")
    #[serde(default)]
    host_session_id: Option<String>,
    /// When the process started (ms). Not in the file: read with the liveness check, kept only when it fits
    /// started_at (`process_start_of`; docs/design/watching.md "Watching", a session's start)
    #[serde(default, skip_deserializing)]
    proc_started_at: Option<f64>,
}

/// sysinfo's start is in whole seconds, and on Linux it is worked out from the boot time and clock ticks, which can
/// come out a second after the true start
const PROC_START_SLACK_MS: f64 = 1_000.0;

/// The process start to use for a session: Claude Code writes started_at once the session is past the folder trust
/// dialog, so its process started at or before it. A later start is another process that got the pid of a session
/// that ended without removing its file
fn process_start_of(started_at: Option<f64>, proc_start: Option<f64>) -> Option<f64> {
    let (started_at, proc_start) = (started_at?, proc_start?);
    (proc_start <= started_at + PROC_START_SLACK_MS).then_some(proc_start)
}

/// Result of live_sessions. present is whether `<config_dir>/sessions` exists (older versions without it are not
/// supported: there is no pid to check, so their sessions get no birds. docs/design/removing-ended-birds.md "Removing birds of ended
/// sessions").
/// reliable is whether this run's result can be used to say "not alive". It is false on runs where the process lookup (ps on macOS) didn't
/// work or timed out and on runs where reading or parsing some sessions/*.json file failed (Claude Code rewrites this file on
/// every state change, so a half-written file may be read). Birds are not removed on runs where it is false
#[derive(Serialize)]
pub(crate) struct LiveScan {
    present: bool,
    sessions: Vec<LiveSession>,
    reliable: bool,
}

/// How long ps / lsof may take for a liveness check (lsof on thread-writer-locks measured 0.16–0.18s). A run that
/// takes longer is killed and treated as unreliable, so a hung command neither blocks the poll nor removes birds
#[cfg_attr(windows, allow(dead_code))]
const LIVENESS_CMD_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(2);

/// Runs cmd and collects its output, or None if it couldn't be launched or didn't finish within timeout (it is
/// killed then)
pub(crate) fn output_with_timeout(cmd: &mut Command, timeout: std::time::Duration) -> Option<std::process::Output> {
    let mut child = cmd
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .ok()?;
    // Read the pipes on their own threads so a large output can't fill the pipe and stall the child
    let mut stdout = child.stdout.take()?;
    let mut stderr = child.stderr.take()?;
    let out_reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stdout.read_to_end(&mut buf);
        buf
    });
    let err_reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stderr.read_to_end(&mut buf);
        buf
    });
    let deadline = std::time::Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if std::time::Instant::now() < deadline => {
                std::thread::sleep(std::time::Duration::from_millis(10))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    };
    Some(std::process::Output { status, stdout: out_reader.join().ok()?, stderr: err_reader.join().ok()? })
}

/// The `<config_dir>/sessions/*.json` entries whose process is alive. Looks up the pids once and narrows to live ones, so
/// that files left behind by crashed processes are not counted as watching peers and their birds can be removed.
/// Runs off the main thread (it is polled every few seconds)
#[tauri::command]
pub(crate) async fn live_sessions(config_dir: String) -> LiveScan {
    tauri::async_runtime::spawn_blocking(move || live_sessions_blocking(&config_dir))
        .await
        .unwrap_or(LiveScan { present: true, sessions: Vec::new(), reliable: false })
}

#[derive(Debug, PartialEq)]
pub(crate) struct PaneProcess {
    pub pid: u32,
    pub conversation: Option<(u32, String)>,
}

fn stopped(status: Option<&str>, waiting: bool) -> bool {
    status == Some("idle") || (waiting && status == Some("shell"))
}

fn thread_title(db: &rusqlite::Connection, session: &str, cwd: &str, path: &str) -> Option<String> {
    let name: String = db.query_row(
        "SELECT name FROM threads t WHERE id=?1 AND archived=0 AND cwd=?2 AND rollout_path=?3
         AND NOT EXISTS (SELECT 1 FROM threads other WHERE other.archived=0 AND other.id<>t.id
                         AND other.cwd=t.cwd AND other.name=t.name)",
        (session, cwd, path), |row| row.get(0),
    ).ok()?;
    if name.trim().is_empty() || name.chars().any(char::is_control) {
        return None;
    }
    Some(format!("{name} | {}", std::path::Path::new(cwd).file_name()?.to_str()?))
}

fn codex_target(scan: &CodexLiveScan, session: &str, hint: Option<u32>, title: impl FnOnce(u32) -> Option<String>) -> Option<PaneProcess> {
    if !scan.reliable {
        return None;
    }
    let thread = scan.threads.iter().find(|t| t.thread_id == session)?;
    let holder = thread.pid;
    if !thread.shared && scan.threads.iter().filter(|t| t.pid == holder).count() == 1 {
        return Some(PaneProcess { pid: holder, conversation: None });
    }
    let pid = if thread.shared { hint.filter(|&p| p != holder && p > 0)? } else { holder };
    Some(PaneProcess { pid, conversation: Some((holder, title(pid)?)) })
}

/// The process whose pane is a stopped session's. `waiting` also takes a Claude Code session that waits on a background
/// command (docs/design/close-requests.md "Which state a report has"); which command it is, is the caller's to check
pub(crate) fn pane_process(
    agent: &str, root: &str, session: &str, hint: Option<u32>, path: &str, waiting: bool,
) -> Option<PaneProcess> {
    match agent {
        "claude" => {
            let scan = live_sessions_blocking(root);
            let mut matches = scan.sessions.iter().filter(|s| s.session_id == session);
            let s = matches.next()?;
            if !scan.reliable || matches.next().is_some() || s.proc_started_at.is_none()
                || !stopped(s.status.as_deref(), waiting) {
                return None;
            }
            Some(PaneProcess { pid: s.pid, conversation: None })
        }
        "codex" => codex_target(&live_codex_threads_blocking(root), session, hint, |pid| {
            let scan = process_cwds_blocking(&[pid]);
            let (_, cwd) = scan.cwds.iter().find(|(p, _)| *p == pid && scan.reliable)?;
            let db = crate::session_db::open_codex_state(root)?;
            thread_title(&db, session, cwd, expand(path).to_str()?)
        }),
        _ => None,
    }
}

/// Whether a transcript is still as the page read it (its size, and its time in ms)
pub(crate) fn as_read(path: &std::path::Path, size: u64, modified: u64) -> bool {
    let Ok(meta) = std::fs::metadata(path) else { return false };
    let time = meta.modified().ok().and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok());
    meta.is_file() && meta.len() == size && time.is_some_and(|t| t.as_millis() as u64 == modified)
}

fn live_sessions_blocking(config_dir: &str) -> LiveScan {
    let dir = expand(config_dir).join("sessions");
    let items = match std::fs::read_dir(&dir) {
        Ok(items) => items,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return LiveScan { present: false, sessions: Vec::new(), reliable: true };
        }
        // Exists but couldn't be read: don't conclude anything (birds stay)
        Err(_) => return LiveScan { present: true, sessions: Vec::new(), reliable: false },
    };
    let mut unreadable = 0;
    let mut sessions: Vec<LiveSession> = Vec::new();
    for path in items.flatten().map(|item| item.path()) {
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        match std::fs::read_to_string(&path).ok().and_then(|text| serde_json::from_str::<LiveSession>(&text).ok()) {
            Some(session) => sessions.push(session),
            None => unreadable += 1,
        }
    }
    if sessions.is_empty() {
        return LiveScan { present: true, sessions, reliable: unreadable == 0 };
    }
    alive_sessions(sessions, unreadable, running_pids, process_starts)
}

/// Keeps the sessions whose process is running. Whether they are alive and whether that can be trusted come from
/// `running` alone; `starts` only fills in proc_started_at, so a start it can't read leaves the session alive with
/// no start
fn alive_sessions(
    mut sessions: Vec<LiveSession>,
    unreadable: usize,
    running: impl FnOnce(&[u32]) -> Option<Running>,
    starts: impl FnOnce(&[u32]) -> HashMap<u32, f64>,
) -> LiveScan {
    let pids: Vec<u32> = sessions.iter().map(|s| s.pid).collect();
    let Some((alive, running_ok)) = running(&pids) else {
        return LiveScan { present: true, sessions: Vec::new(), reliable: false };
    };
    sessions.retain(|s| alive.contains(&s.pid));
    let alive_pids: Vec<u32> = sessions.iter().map(|s| s.pid).collect();
    let starts = starts(&alive_pids);
    for s in &mut sessions {
        s.proc_started_at = process_start_of(s.started_at, starts.get(&s.pid).copied());
    }
    LiveScan { present: true, sessions, reliable: running_ok && unreadable == 0 }
}

/// The pids that are running, and whether the answer can be trusted
type Running = (std::collections::HashSet<u32>, bool);

/// macOS: `ps -p`. It exits with 1 when some of the given pids don't exist (the output is still correct). Failing to
/// launch, timing out, or dying from a signal (no exit code) is a failure, so nothing is concluded from it
#[cfg(target_os = "macos")]
fn running_pids(pids: &[u32]) -> Option<Running> {
    let list = pids.iter().map(|p| p.to_string()).collect::<Vec<_>>().join(",");
    let out = output_with_timeout(Command::new("ps").args(["-o", "pid=", "-p", &list]), LIVENESS_CMD_TIMEOUT)?;
    let alive = String::from_utf8_lossy(&out.stdout).lines().filter_map(|l| l.trim().parse().ok()).collect();
    Some((alive, out.status.code().is_some_and(|c| c == 0 || c == 1)))
}

/// Linux: a running process has /proc/<pid>
#[cfg(target_os = "linux")]
fn running_pids(pids: &[u32]) -> Option<Running> {
    if !std::path::Path::new("/proc/self").exists() {
        return None;
    }
    let alive = pids.iter().copied().filter(|p| std::path::Path::new(&format!("/proc/{p}")).exists()).collect();
    Some((alive, true))
}

/// Windows: a snapshot of every process
#[cfg(windows)]
fn running_pids(pids: &[u32]) -> Option<Running> {
    let sys = procs::snapshot(procs::Detail::Bare)?;
    let alive = pids.iter().copied().filter(|p| sys.process(sysinfo::Pid::from_u32(*p)).is_some()).collect();
    Some((alive, true))
}

/// When each of pids started (ms), from one sysinfo snapshot of just those pids. A start that can't be read (0, a
/// process that ended since, no snapshot) is missing from the result, which doesn't change whether the pid is alive
pub(crate) fn process_starts(pids: &[u32]) -> HashMap<u32, f64> {
    report_core::process::start_times(pids).into_iter().map(|(pid, secs)| (pid, secs as f64 * 1000.0)).collect()
}

/// sysinfo: a snapshot of the processes, with only the details a caller needs
pub(crate) mod procs {
    #[cfg(windows)]
    use sysinfo::UpdateKind;
    use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System};

    pub(crate) enum Detail {
        /// pid, parent and start time only
        Bare,
        /// with command lines (tty_processes on Windows)
        #[cfg(windows)]
        Command,
        /// with working directories (process_cwds on Windows)
        #[cfg(windows)]
        Cwd,
    }

    /// Every process. None when sysinfo cannot make a System (sysinfo 0.40 made System::new fallible)
    pub(crate) fn snapshot(detail: Detail) -> Option<System> {
        let kind = ProcessRefreshKind::nothing();
        let kind = match detail {
            Detail::Bare => kind,
            #[cfg(windows)]
            Detail::Command => kind.with_cmd(UpdateKind::Always).with_exe(UpdateKind::Always),
            #[cfg(windows)]
            Detail::Cwd => kind.with_cwd(UpdateKind::Always),
        };
        let mut sys = System::new().ok()?;
        sys.refresh_processes_specifics(ProcessesToUpdate::All, true, kind);
        Some(sys)
    }

    /// The pids of the processes whose program name is one of names (".exe" left off on Windows). None when sysinfo
    /// can't make a System
    pub(crate) fn pids_named(names: &[String]) -> Option<Vec<u32>> {
        if names.is_empty() {
            return Some(Vec::new());
        }
        let sys = snapshot(Detail::Bare)?;
        let mut pids: Vec<u32> = sys
            .processes()
            .iter()
            .filter(|(_, p)| {
                let name = p.name().to_string_lossy();
                let name = name.strip_suffix(".exe").unwrap_or(&name);
                names.iter().any(|n| n == name)
            })
            .map(|(pid, _)| pid.as_u32())
            .collect();
        pids.sort_unstable();
        Some(pids)
    }
}


/// The transcript's first prompt, for telling a session started by another session (docs/design/watching.md "Watching").
/// Read only when the scan starts at the top of the file
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FirstPrompt {
    /// turnOrigin of the first prompt ("human", "sdk", "host_synthetic", ...), when written
    turn_origin: Option<String>,
    /// An agent-name line came before it (the session was given a name when it was launched)
    named_at_launch: bool,
    /// Timestamp of the SessionStart hook's line before it, when there is one
    session_start_at: Option<String>,
    /// Timestamp of the first prompt
    at: String,
    /// The lines of its text that name where to send messages (SEND_LINE_MARKERS), for linking a session started in a
    /// terminal to the session that started it (promptRecipients in lib/launch-links.ts)
    #[serde(skip_serializing_if = "Vec::is_empty")]
    send_lines: Vec<String>,
}

/// What a first prompt's line has to contain to be one of its send_lines
const SEND_LINE_MARKERS: [&str; 2] = ["SendMessage", "send_message"];
const SEND_LINE_MAX_CHARS: usize = 400;
const SEND_LINES_MAX: usize = 20;

fn send_lines_of(text: &str) -> Vec<String> {
    text.lines()
        .filter(|l| SEND_LINE_MARKERS.iter().any(|m| l.contains(m)))
        .take(SEND_LINES_MAX)
        .map(|l| l.chars().take(SEND_LINE_MAX_CHARS).collect())
        .collect()
}

/// A Bash tool call that may start a Claude Code session with a name (launchedNames in lib/launch-links.ts decides)
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LaunchCall {
    id: String,
    command: String,
    at: String,
}

/// The tool result of a LaunchCall: failed is the rule of tool_results_of
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LaunchResult {
    id: String,
    failed: bool,
}

const LAUNCH_COMMAND_MAX_CHARS: usize = 4_000;

/// The Bash calls of an assistant line whose command contains `claude` and `--name` or `-n`
fn launch_calls_of(entry: &serde_json::Value, at: &str) -> Vec<LaunchCall> {
    let blocks = entry.pointer("/message/content").and_then(|c| c.as_array());
    blocks
        .into_iter()
        .flatten()
        .filter(|b| b.get("type").and_then(|t| t.as_str()) == Some("tool_use") && b.get("name").and_then(|n| n.as_str()) == Some("Bash"))
        .filter_map(|b| {
            let command = b.pointer("/input/command").and_then(|c| c.as_str())?;
            let id = b.get("id").and_then(|i| i.as_str())?;
            (command.contains("claude") && (command.contains("--name") || command.contains("-n"))).then(|| LaunchCall {
                id: id.to_string(),
                command: command.chars().take(LAUNCH_COMMAND_MAX_CHARS).collect(),
                at: at.to_string(),
            })
        })
        .collect()
}

/// The top-level fields a tool mark needs, read without building the whole line
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MarkFields {
    timestamp: Option<String>,
    is_sidechain: Option<bool>,
    session_id: Option<String>,
}

/// The timestamp of a line with a tool_use or a tool_result block, when it is one of the session's own main-chain lines.
/// The markers are looked for raw: inside a JSON string their quotes would be escaped, so they match only the line's
/// own blocks
fn tool_mark_of(line: &[u8], own: &str) -> Option<String> {
    if !contains_bytes(line, br#""type":"tool_use""#) && !contains_bytes(line, br#""type":"tool_result""#) {
        return None;
    }
    let fields: MarkFields = serde_json::from_slice(line).ok()?;
    if fields.is_sidechain == Some(true) || is_foreign_id(fields.session_id.as_deref(), own) {
        return None;
    }
    fields.timestamp
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PeerScan {
    /// (peer name, timestamp string of that trace)
    names: Vec<(String, String)>,
    /// Set when this scan read the first prompt
    first_prompt: Option<FirstPrompt>,
    /// Set while the first prompt hasn't come: passed to the next read, which goes on looking for it, so what was read
    /// isn't read again
    #[serde(skip_serializing_if = "Option::is_none")]
    before_first_prompt: Option<BeforeFirstPrompt>,
    /// Who started the last turn after the first prompt in the part read (turn_starter), leaving out turns the session's
    /// own background work starts (continues_own_work): they go on with the turn before. None when the part read has
    /// none, so the previous one stands. A session started by another session whose latest turn the user started isn't
    /// taken over by its parent, and between two sessions neither started, one watches the other only while the other
    /// works on what it sent (docs/design/watching.md "Watching")
    last_turn_starter: Option<TurnStarter>,
    /// The other sessions whose messages arrived while the last turn ran (queued_command), in the part read after the
    /// last turn's start (or from the start of the read when it has no new turn: they add to the previous ones)
    turn_peers: Vec<PeerRef>,
    /// The part read has a prompt that starts a turn (turn_starter, not continues_own_work), so turn_peers are all of the last turn's. A prompt
    /// the user typed into it while it worked sets last_turn_starter without this: it is handled in the running turn,
    /// whose senders stay
    turn_started: bool,
    /// Position the read started at: the one asked for, or 0 when the file had shrunk below it and was read again from
    /// the top. A read from the top replaces what earlier reads left (rememberLatestTurn in lib/watching-turns.ts)
    start: u64,
    /// Position read up to (the next read starts here). Does not include a last line cut off midway
    end: u64,
    /// Each prompt that starts a turn in the part read (the first prompt too), with the sessions messaged after it in
    /// that part (SendMessage's to, the desktop app's send_message's session_id). The question a reply asks reaches the
    /// parent only when the reply's own turn sent it a message (turnSentToAt in lib/turn-sends.ts)
    turn_sends: Vec<TurnSends>,
    /// The sessions messaged in the part read before its first turn start: they belong to the turn that ran then
    sent_before_turn: Vec<String>,
    /// Of those, the names a send to which failed / went through, by its tool result in the part read (TurnSends)
    unsent_before_turn: Vec<String>,
    delivered_before_turn: Vec<String>,
    /// The lines in the part read that may start or end something that can wake the session (wake_line_of), cut down
    /// to the fields the TS readers look at. The TS side reads them with the same functions as the tail window
    /// (readWakeLines in lib/transcript-wakes.ts), so the rules stay in one place (docs/design/turn-verdicts.md "Turn verdicts")
    wake_lines: Vec<serde_json::Value>,
    /// Bash calls in the part read that may start a named session, and the results read of those and of the pending
    /// ones the caller passed (docs/design/watching.md "Watching", a session started in a terminal by another)
    launch_calls: Vec<LaunchCall>,
    launch_results: Vec<LaunchResult>,
    /// Timestamps of the session's own lines with a tool call or a tool result: whether it was at work when a session
    /// that names it started
    tool_marks: Vec<String>,
    /// The calls auto mode blocked that Claude Code asks the user about, up to the end of the part read
    pub(crate) blocked_calls: BlockedCalls,
}

/// In the line that ends a turn (is_turn_end)
pub(crate) const TURN_END: &[u8] = b"\"turn_duration\"";

pub(crate) fn is_turn_end(entry: &serde_json::Value) -> bool {
    let text = |k: &str| entry.get(k).and_then(|v| v.as_str());
    text("type") == Some("system") && text("subtype") == Some("turn_duration")
}

/// What a line has to contain for wake_line_of to keep it, so the scan skips JSON parsing for the rest
const WAKE_MARKERS: [&[u8]; 8] = [
    b"<task-notification>",
    b"\"backgroundTaskId\"",
    b"\"scheduledFor\"",
    b"\"nextFireAt\"",
    b"\"timeoutMs\"",
    b"\"CronDelete\"",
    b"\"TaskStop\"",
    TURN_END,
];

fn may_carry_wake(line: &[u8]) -> bool {
    WAKE_MARKERS.iter().any(|m| contains_bytes(line, m))
}

fn contains_bytes(line: &[u8], needle: &[u8]) -> bool {
    memchr::memmem::find(line, needle).is_some()
}

/// The fields of a tool result that tell a wake's start or end (collectWakes and the background task starts in TS)
const WAKE_RESULT_KEYS: [&str; 10] = [
    "backgroundTaskId",
    "backgroundOutputPath",
    "scheduledFor",
    "stopped",
    "id",
    "nextFireAt",
    "recurring",
    "taskId",
    "timeoutMs",
    "persistent",
];

/// A task notification cut down to its task id and whether it has a status, the two things taskNotificationOf reads.
/// Its summary and events are left out: a monitor's events can be long
fn short_notification(text: &str) -> Option<String> {
    let i = text.find("<task-notification>")?;
    let rest = &text[i..];
    let id_start = rest.find("<task-id>")? + "<task-id>".len();
    let id_len = rest[id_start..].find("</task-id>")?;
    let status = if rest.contains("<status>") { "<status></status>\n" } else { "" };
    Some(format!("<task-notification>\n<task-id>{}</task-id>\n{status}</task-notification>", &rest[id_start..id_start + id_len]))
}

/// The line cut down to what the TS wake readers look at, when it may start or end a wake: a task notification (a
/// queue-operation's content, or a user line's text), a tool result with any of WAKE_RESULT_KEYS, a CronDelete /
/// TaskStop call, or a turn end (it retires a ScheduleWakeup set in an earlier turn). None for the rest
fn wake_line_of(entry: &serde_json::Value) -> Option<serde_json::Value> {
    use serde_json::{json, Map, Value};
    let kind = entry.get("type").and_then(|t| t.as_str())?;
    let timestamp = entry.get("timestamp").cloned().unwrap_or(Value::Null);
    match kind {
        "system" => is_turn_end(entry)
            .then(|| json!({ "type": kind, "subtype": "turn_duration", "timestamp": timestamp })),
        "queue-operation" => {
            let content = short_notification(entry.get("content")?.as_str()?)?;
            Some(json!({ "type": kind, "timestamp": timestamp, "content": content }))
        }
        "user" => {
            if let Some(text) = entry.pointer("/message/content").and_then(|c| c.as_str()) {
                let content = short_notification(text)?;
                return Some(json!({ "type": kind, "timestamp": timestamp, "message": { "content": content } }));
            }
            let result = entry.get("toolUseResult")?.as_object()?;
            let kept: Map<String, Value> =
                WAKE_RESULT_KEYS.iter().filter_map(|k| result.get(*k).map(|v| (k.to_string(), v.clone()))).collect();
            if kept.is_empty() {
                return None;
            }
            Some(json!({ "type": kind, "timestamp": timestamp, "toolUseResult": kept }))
        }
        "assistant" => {
            let blocks: Vec<Value> = entry
                .pointer("/message/content")?
                .as_array()?
                .iter()
                .filter(|b| {
                    b.get("type").and_then(|t| t.as_str()) == Some("tool_use")
                        && matches!(b.get("name").and_then(|n| n.as_str()), Some("CronDelete" | "TaskStop"))
                })
                .map(|b| json!({ "type": "tool_use", "name": b.get("name"), "input": b.get("input") }))
                .collect();
            (!blocks.is_empty()).then(|| json!({ "type": kind, "timestamp": timestamp, "message": { "content": blocks } }))
        }
        _ => None,
    }
}

#[derive(Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TurnSends {
    /// Timestamp of the prompt that started the turn
    start_at: String,
    sent_to: Vec<String>,
    /// Who started it (turn_starter); None for the first prompt's turn. A turn started by a watched session's message
    /// isn't a result read while watching (turnAfterWatch in lib/watching.ts)
    #[serde(skip_serializing_if = "Option::is_none")]
    starter: Option<TurnStarter>,
    /// Names a send to which failed (its tool result an error, or success false) / went through, by the tool result read
    /// in the same part; a send whose result isn't read stays a send (sentToOf in lib/turn-sends.ts)
    #[serde(skip_serializing_if = "Vec::is_empty")]
    unsent_to: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    delivered_to: Vec<String>,
}

/// The tool results a user line gives, by the tool_use id they answer, and whether each failed: an error result, or the
/// tool saying it didn't succeed (SendMessage's `success: false`). toolResultsOf in lib/transcript-peers.ts is the same rule
pub(crate) fn tool_results_of(entry: &serde_json::Value) -> Vec<(String, bool)> {
    let unsuccessful = entry.pointer("/toolUseResult/success").and_then(|s| s.as_bool()) == Some(false);
    let blocks = entry.pointer("/message/content").and_then(|c| c.as_array());
    blocks
        .into_iter()
        .flatten()
        .filter(|b| b.get("type").and_then(|t| t.as_str()) == Some("tool_result"))
        .filter_map(|b| {
            let id = b.get("tool_use_id").and_then(|i| i.as_str())?;
            let error = b.get("is_error").and_then(|e| e.as_bool()) == Some(true);
            Some((id.to_string(), error || unsuccessful))
        })
        .collect()
}

/// Drops the display " [ref]" from a SendMessage recipient. "main" (the parent conversation) is not a link between
/// sessions
fn peer_name_of(to: &str) -> Option<String> {
    let name = match to.rfind(" [") {
        Some(i) if to.ends_with(']') => &to[..i],
        _ => to,
    }
    .trim();
    (!name.is_empty() && name != "main").then(|| name.to_string())
}

/// The session a message from another session came from, as its line names it: `origin.name` (its name when it sent),
/// `origin.verifiedPeerPid`, and `origin.from` (`uds:/tmp/cc-socks/<pid>.sock` or a desktop app `local_…` id)
#[derive(Serialize, Debug, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PeerRef {
    #[serde(skip_serializing_if = "Option::is_none")]
    name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pid: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    from: Option<String>,
}

/// Who started a turn (turn_starter)
#[derive(Serialize, Debug, PartialEq, Clone)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum TurnStarter {
    /// A prompt the user typed
    Typed,
    /// A message from another session
    Peer(PeerRef),
    /// Anything else: the desktop app's own turns ("sdk", "host_synthetic"; its send_message leaves no sender), task
    /// notifications, a report of the session's own subagent, ...
    Other,
}

/// Claude Code writes a report of the session's own subagent as a message from another session ("peer") whose origin
/// has senderTaskId, the subagent's id, and no pid or session name. It isn't another session's message
fn from_own_subagent(origin: Option<&serde_json::Value>) -> bool {
    origin.and_then(|o| o.get("senderTaskId")).and_then(|v| v.as_str()).is_some_and(|id| !id.is_empty())
}

/// Whether a prompt that starts a turn (turn_starter) comes from the session's own background work: a task notification
/// or a report of its own subagent. Such a turn goes on with the turn before it, so it doesn't change who started the
/// latest turn (docs/design/watching.md "Watching")
fn continues_own_work(entry: &serde_json::Value) -> bool {
    let turn_origin = entry.get("turnOrigin").and_then(|t| t.as_str());
    let origin_kind = entry.pointer("/origin/kind").and_then(|k| k.as_str());
    matches!(turn_origin.or(origin_kind), Some("task_notification" | "task-notification")) || from_own_subagent(entry.get("origin"))
}

fn peer_ref(origin: Option<&serde_json::Value>) -> PeerRef {
    let get = |k: &str| origin.and_then(|o| o.get(k));
    PeerRef {
        name: get("name").and_then(|v| v.as_str()).filter(|n| !n.is_empty()).map(str::to_string),
        pid: get("verifiedPeerPid").and_then(|v| v.as_u64()),
        from: get("from").and_then(|v| v.as_str()).filter(|n| !n.is_empty()).map(str::to_string),
    }
}

fn is_sidechain(entry: &serde_json::Value) -> bool {
    entry.get("isSidechain").and_then(|v| v.as_bool()) == Some(true)
}

/// The origin of what arrived while the session worked (a queued_command attachment, not a subagent's)
fn queued_origin(entry: &serde_json::Value) -> Option<&serde_json::Value> {
    if is_sidechain(entry)
        || entry.get("type").and_then(|t| t.as_str()) != Some("attachment")
        || entry.pointer("/attachment/type").and_then(|t| t.as_str()) != Some("queued_command")
    {
        return None;
    }
    entry.pointer("/attachment/origin")
}

/// A message from another session that arrived while the session worked (a queued_command attachment with origin.kind
/// "peer", not a report of its own subagent); it is handled in the running turn
fn queued_peer(entry: &serde_json::Value) -> Option<PeerRef> {
    let origin = queued_origin(entry)?;
    (origin.get("kind").and_then(|k| k.as_str()) == Some("peer") && !from_own_subagent(Some(origin))).then(|| peer_ref(Some(origin)))
}

/// A prompt the user typed into the session while it worked (a queued_command attachment with origin.kind "human"):
/// the user now talks to it, but it is handled in the running turn
fn typed_midwork(entry: &serde_json::Value) -> bool {
    queued_origin(entry).and_then(|o| o.get("kind")).and_then(|k| k.as_str()) == Some("human")
}

/// Whether a line is a prompt that starts a turn, and if so who started it (TurnStarter). A prompt is a user line, not a
/// subagent's or a tool result, and not meta unless it is a message from another session (written as a meta line with
/// turnOrigin "peer"). It is typed when its turnOrigin is "human" (or, in transcripts without turnOrigin, its
/// origin.kind). Messages from other sessions are "peer" (Peer, with the sender its origin names), task notifications
/// "task_notification", and the desktop app's own turns "sdk" / "host_synthetic" (Other). What arrives while it works is
/// an attachment (queued_command) and doesn't start a turn: a prompt the user typed then is typed_midwork, messages from
/// other sessions are queued_peer. A queued line Claude Code writes to the transcript only (queueTranscriptOnly, e.g. a
/// background agent's task-notification after the turn ended) starts no turn (isOutsideTurnLine in lib/transcript-entry.ts)
fn turn_starter(entry: &serde_json::Value) -> Option<TurnStarter> {
    if is_sidechain(entry)
        || entry.get("type").and_then(|t| t.as_str()) != Some("user")
        || entry.get("queueTranscriptOnly").and_then(|v| v.as_bool()) == Some(true)
    {
        return None;
    }
    let turn_origin = entry.get("turnOrigin").and_then(|t| t.as_str());
    let origin_kind = entry.pointer("/origin/kind").and_then(|k| k.as_str());
    if entry.get("isMeta").and_then(|v| v.as_bool()) == Some(true) && turn_origin != Some("peer") && origin_kind != Some("peer") {
        return None;
    }
    let blocks = entry.pointer("/message/content").and_then(|c| c.as_array());
    if blocks.into_iter().flatten().any(|b| b.get("type").and_then(|t| t.as_str()) == Some("tool_result")) {
        return None;
    }
    let starter = |kind: &str| match kind {
        "human" => TurnStarter::Typed,
        "peer" if !from_own_subagent(entry.get("origin")) => TurnStarter::Peer(peer_ref(entry.get("origin"))),
        _ => TurnStarter::Other,
    };
    match (turn_origin, origin_kind) {
        (Some(origin), _) => Some(starter(origin)),
        (None, Some(kind)) => Some(starter(kind)),
        // A line that says nothing of where it came from isn't counted (as before turnOrigin was read)
        (None, None) => None,
    }
}

/// The id in the text of the desktop app's start_session result: `Started session "…" (session_id: local_…, …)`
fn started_session_id(text: &str) -> Option<String> {
    if !text.starts_with("Started session ") {
        return None;
    }
    let i = text.find("(session_id: ")?;
    let rest = &text[i + 13..];
    let end = rest.find(|c: char| c == ',' || c == ')').unwrap_or(rest.len());
    let id = rest[..end].trim();
    is_host_session_id(id).then(|| id.to_string())
}

/// The id in the shared notes folder the desktop app names in the first prompt of a session another session started:
/// `…/side-session-notes/local_…`, the starter's id (docs/design/watching.md "Watching"). The id is `local_` and the hex digits
/// and `-` after it, as NOTES_FOLDER_ID in lib/transcript.ts
fn notes_folder_host_id(text: &str) -> Option<String> {
    // The first place the folder is named with an id, as the regex does (not only the first place it is named)
    text.match_indices("side-session-notes/").find_map(|(i, mark)| {
        let rest = text[i + mark.len()..].strip_prefix("local_")?;
        let end = rest.find(|c: char| !(c.is_ascii_hexdigit() || c == '-')).unwrap_or(rest.len());
        let id = format!("local_{}", &rest[..end]);
        is_host_session_id(&id).then_some(id)
    })
}

/// Whether a prompt's turnOrigin says the app wrote it, not the user: anything but "human" (the desktop app's "sdk" /
/// "host_synthetic", another session's "peer", ...). Same rule as writtenByApp in lib/watching.ts
fn written_by_app(turn_origin: Option<&str>) -> bool {
    turn_origin.is_some_and(|o| o != "human")
}

/// The text of a message's content: a string, or its text blocks joined by newlines (messageText in lib/transcript.ts)
fn message_text(content: Option<&serde_json::Value>) -> String {
    match content {
        Some(serde_json::Value::String(t)) => t.clone(),
        Some(serde_json::Value::Array(items)) => {
            items.iter().filter_map(|i| i.get("text").and_then(|t| t.as_str())).collect::<Vec<_>>().join("\n")
        }
        _ => String::new(),
    }
}

/// Whether a transcript line is another session's: its `sessionId` is a string other than own. A transcript started as a
/// fork (a side chat, or a fork another session started) begins with a copy of its parent's lines, which keep the
/// parent's `sessionId`; they aren't the session's own (docs/design/side-chats-and-forks.md "Side chats and forked sessions of the Claude
/// desktop app"). A line without `sessionId` counts as own. isForeignLine in lib/transcript.ts is the same rule
fn is_foreign_line(entry: &serde_json::Value, own: &str) -> bool {
    is_foreign_id(entry.get("sessionId").and_then(|v| v.as_str()), own)
}

/// The rule of is_foreign_line for a `sessionId` already read: a string other than own
fn is_foreign_id(session_id: Option<&str>, own: &str) -> bool {
    session_id.is_some_and(|id| id != own)
}

/// Reads the next line into line, without its newline. Gives how many bytes it took, or None at the end or at a last line
/// cut off midway. Bytes, not text: a line can hold a character cut in two
pub(crate) fn next_line(from: &mut impl BufRead, line: &mut Vec<u8>) -> std::io::Result<Option<usize>> {
    line.clear();
    let read = from.read_until(b'\n', line)?;
    Ok((line.pop() == Some(b'\n')).then_some(read))
}

/// What came before the first prompt, read line by line from the top of a transcript (the session's own lines only)
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BeforeFirstPrompt {
    named_at_launch: bool,
    session_start_at: Option<String>,
}

impl BeforeFirstPrompt {
    /// The first prompt when this line is it: a user line, not meta, not a subagent's, with a timestamp
    fn step(&mut self, entry: &serde_json::Value) -> Option<FirstPrompt> {
        match entry.get("type").and_then(|t| t.as_str()) {
            Some("agent-name") => self.named_at_launch = true,
            Some("attachment")
                if self.session_start_at.is_none()
                    && entry.pointer("/attachment/hookEvent").and_then(|h| h.as_str()) == Some("SessionStart") =>
            {
                self.session_start_at = entry.get("timestamp").and_then(|t| t.as_str()).map(str::to_string);
            }
            Some("user") if entry.get("isMeta").and_then(|v| v.as_bool()) != Some(true) && !is_sidechain(entry) => {
                let at = entry.get("timestamp").and_then(|t| t.as_str())?;
                return Some(FirstPrompt {
                    turn_origin: entry.get("turnOrigin").and_then(|t| t.as_str()).map(str::to_string),
                    named_at_launch: self.named_at_launch,
                    session_start_at: self.session_start_at.clone(),
                    at: at.to_string(),
                    send_lines: send_lines_of(&message_text(entry.pointer("/message/content"))),
                });
            }
            _ => {}
        }
        None
    }
}

/// The transcript's first prompt, as scan_peer_names reads it, for a session that may have ended (the Requests tab drops
/// rows kept from a child's first prompt, docs/design/requests.md "Kept"). Reads from the top and stops at the first
/// prompt, so a long transcript isn't read whole
#[tauri::command(async)]
pub(crate) fn read_first_prompt(path: &str) -> Result<Option<FirstPrompt>, String> {
    let p = expand(path);
    let f = std::fs::File::open(&p).map_err(|e| io_err(&p, e))?;
    let own = p.file_stem().and_then(|s| s.to_str()).unwrap_or_default().to_string();
    let mut first_read = BeforeFirstPrompt::default();
    for line in BufReader::new(f).split(b'\n') {
        let line = line.map_err(|e| io_err(&p, e))?;
        let Ok(entry) = serde_json::from_slice::<serde_json::Value>(&line) else { continue };
        if is_foreign_line(&entry, &own) {
            continue;
        }
        if let Some(first) = first_read.step(&entry) {
            return Ok(Some(first));
        }
    }
    Ok(None)
}

/// Picks up, from [start, end of file) of the transcript, the names of peers exchanged with via cross-session
/// messages (watching links; same rules as collectPeerNames in lib/transcript.ts). To also catch traces outside
/// the tail window, the caller remembers end and reads only what was added. Does not read message bodies; returns
/// only names and times
/// pending_launch_ids: the ids of launch calls read earlier whose result wasn't read yet (launch_results)
/// blocked_calls, before_first_prompt: what the read before returned as such
#[tauri::command]
pub(crate) async fn scan_peer_names(
    path: String,
    start: u64,
    pending_launch_ids: Option<Vec<String>>,
    blocked_calls: Option<BlockedCalls>,
    before_first_prompt: Option<BeforeFirstPrompt>,
) -> Result<PeerScan, String> {
    // The page asks for every session at once, and each read keeps a disk and a core busy: one at a time
    static ONE_AT_A_TIME: std::sync::Mutex<()> = std::sync::Mutex::new(());
    tauri::async_runtime::spawn_blocking(move || {
        let _turn = ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner());
        scan_transcript_peers(
            &path,
            start,
            pending_launch_ids.as_deref().unwrap_or_default(),
            blocked_calls.unwrap_or_default(),
            before_first_prompt,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

const SCAN_BUFFER_BYTES: usize = 1024 * 1024;

pub(crate) fn scan_transcript_peers(
    path: &str,
    start: u64,
    pending_launch_ids: &[String],
    blocked_calls: BlockedCalls,
    before_first_prompt: Option<BeforeFirstPrompt>,
) -> Result<PeerScan, String> {
    let p = expand(path);
    let mut f = std::fs::File::open(&p).map_err(|e| io_err(&p, e))?;
    let len = f.metadata().map_err(|e| io_err(&p, e))?.len();
    let start = if start > len { 0 } else { start };
    f.seek(SeekFrom::Start(start)).map_err(|e| io_err(&p, e))?;
    // The session's own id is the transcript's file name; only its own lines are read
    let own = p.file_stem().and_then(|s| s.to_str()).unwrap_or_default().to_string();
    let mut blocked_calls = if start == 0 { BlockedCalls::default() } else { blocked_calls };
    let mut blocked_turn = FirstBlockedTurn::new(start, &blocked_calls);
    let mut names = Vec::new();
    // Until the first prompt is found, every line is looked at, from the top on
    let before_first_prompt = if start == 0 { Some(BeforeFirstPrompt::default()) } else { before_first_prompt };
    let mut looking_for_first = before_first_prompt.is_some();
    let mut first_prompt = None;
    let mut first_read = before_first_prompt.unwrap_or_default();
    let mut last_turn_starter: Option<TurnStarter> = None;
    let mut turn_peers: Vec<PeerRef> = Vec::new();
    let mut turn_started = false;
    let mut turn_sends: Vec<TurnSends> = Vec::new();
    let mut sent_before_turn: Vec<String> = Vec::new();
    let mut unsent_before_turn: Vec<String> = Vec::new();
    let mut delivered_before_turn: Vec<String> = Vec::new();
    // Sends whose tool result hasn't been read yet, by tool_use id: the turn they belong to (None: before the first turn
    // start read) and the name
    let mut pending_sends: HashMap<String, (Option<usize>, String)> = HashMap::new();
    let mut wake_lines: Vec<serde_json::Value> = Vec::new();
    let mut launch_calls: Vec<LaunchCall> = Vec::new();
    let mut launch_results: Vec<LaunchResult> = Vec::new();
    let mut pending_launches: std::collections::HashSet<String> = pending_launch_ids.iter().cloned().collect();
    let mut tool_marks: Vec<String> = Vec::new();
    // Line by line: a transcript can be gigabytes long
    let mut lines = BufReader::with_capacity(SCAN_BUFFER_BYTES, &mut f);
    let mut line = Vec::new();
    let mut end = start;
    while let Some(read) = next_line(&mut lines, &mut line).map_err(|e| io_err(&p, e))? {
        end += read as u64;
        let line = line.as_slice();
        blocked_turn.look(line, end);
        if let Some(at) = tool_mark_of(line, &own) {
            tool_marks.push(at);
        }
        let may_launch = contains_bytes(line, br#""Bash""#) && contains_bytes(line, b"claude");
        let may_end_launch = !pending_launches.is_empty() && contains_bytes(line, b"\"tool_use_id\"");
        if may_launch || may_end_launch {
            if let Ok(entry) = serde_json::from_slice::<serde_json::Value>(line) {
                if !is_foreign_line(&entry, &own) && !is_sidechain(&entry) {
                    match entry.get("type").and_then(|t| t.as_str()) {
                        Some("assistant") if may_launch => {
                            let at = entry.get("timestamp").and_then(|t| t.as_str()).unwrap_or_default();
                            for call in launch_calls_of(&entry, at) {
                                pending_launches.insert(call.id.clone());
                                launch_calls.push(call);
                            }
                        }
                        Some("user") => {
                            for (id, failed) in tool_results_of(&entry) {
                                if pending_launches.remove(&id) {
                                    launch_results.push(LaunchResult { id, failed });
                                }
                            }
                        }
                        _ => {}
                    }
                }
            }
        }
        if may_carry_wake(line) {
            if let Ok(entry) = serde_json::from_slice::<serde_json::Value>(line) {
                if !is_foreign_line(&entry, &own) && !is_sidechain(&entry) {
                    if let Some(kept) = wake_line_of(&entry) {
                        wake_lines.push(kept);
                    }
                }
            }
        }
        // After the first prompt (read in an earlier scan when start isn't 0), the prompts that start a turn; the last
        // one read decides
        if !looking_for_first
            && (contains_bytes(line, b"\"turnOrigin\"") || contains_bytes(line, b"\"origin\""))
        {
            if let Ok(entry) = serde_json::from_slice::<serde_json::Value>(line) {
                if is_foreign_line(&entry, &own) {
                    continue;
                }
                if let Some(starter) = turn_starter(&entry) {
                    if !continues_own_work(&entry) {
                        last_turn_starter = Some(starter.clone());
                        turn_peers.clear();
                        turn_started = true;
                    }
                    if let Some(at) = entry.get("timestamp").and_then(|t| t.as_str()) {
                        turn_sends.push(TurnSends { start_at: at.to_string(), sent_to: Vec::new(), starter: Some(starter.clone()), ..Default::default() });
                    }
                } else if typed_midwork(&entry) {
                    last_turn_starter = Some(TurnStarter::Typed);
                } else if let Some(peer) = queued_peer(&entry) {
                    turn_peers.push(peer);
                }
            }
        }
        if looking_for_first {
            if let Ok(entry) = serde_json::from_slice::<serde_json::Value>(line) {
                if is_foreign_line(&entry, &own) {
                    continue;
                }
                if let Some(first) = first_read.step(&entry) {
                    // The first prompt of a session another session started (written by the app) names the
                    // starter's shared notes folder: a link from the start. Only the first prompt: a later
                    // notice may quote another session's folder
                    if written_by_app(first.turn_origin.as_deref()) {
                        if let Some(id) = notes_folder_host_id(&message_text(entry.pointer("/message/content"))) {
                            names.push((id, first.at.clone()));
                        }
                    }
                    turn_sends.push(TurnSends { start_at: first.at.clone(), sent_to: Vec::new(), starter: None, ..Default::default() });
                    first_prompt = Some(first);
                    looking_for_first = false;
                }
            }
        }
        let is_send = contains_bytes(line, b"\"SendMessage\"");
        let is_peer = contains_bytes(line, b"\"origin\"")
            || contains_bytes(line, b"cross-session-message");
        // The desktop app's traces all carry a local_… id (start_session's result, send_message's input)
        let is_host = contains_bytes(line, b"local_");
        let is_send_result = !pending_sends.is_empty() && contains_bytes(line, b"\"tool_use_id\"");
        if !is_send && !is_peer && !is_host && !is_send_result {
            continue;
        }
        let Ok(entry) = serde_json::from_slice::<serde_json::Value>(line) else { continue };
        if is_foreign_line(&entry, &own) {
            continue;
        }
        let Some(at) = entry.get("timestamp").and_then(|t| t.as_str()) else { continue };
        if is_sidechain(&entry) {
            continue;
        }
        match entry.get("type").and_then(|t| t.as_str()) {
            Some("assistant") => {
                let blocks = entry.pointer("/message/content").and_then(|c| c.as_array());
                for block in blocks.into_iter().flatten() {
                    if block.get("type").and_then(|t| t.as_str()) != Some("tool_use") {
                        continue;
                    }
                    let tool = block.get("name").and_then(|n| n.as_str()).unwrap_or_default();
                    let name = if tool == "SendMessage" {
                        block.pointer("/input/to").and_then(|t| t.as_str()).and_then(peer_name_of)
                    } else if tool.ends_with("__send_message") {
                        // The desktop app's send_message to one of its sessions
                        block
                            .pointer("/input/session_id")
                            .and_then(|t| t.as_str())
                            .filter(|id| is_host_session_id(id))
                            .map(str::to_string)
                    } else {
                        None
                    };
                    if let Some(name) = name {
                        match turn_sends.last_mut() {
                            Some(turn) => turn.sent_to.push(name.clone()),
                            None => sent_before_turn.push(name.clone()),
                        }
                        if let Some(id) = block.get("id").and_then(|i| i.as_str()) {
                            pending_sends.insert(id.to_string(), (turn_sends.len().checked_sub(1), name.clone()));
                        }
                        names.push((name, at.to_string()));
                    }
                }
            }
            // Messages that arrive while working are recorded in an attachment (queued_command) with the same origin
            Some("attachment") => {
                if entry.pointer("/attachment/origin/kind").and_then(|k| k.as_str()) == Some("peer") {
                    if let Some(name) = entry.pointer("/attachment/origin/name").and_then(|n| n.as_str()).filter(|n| !n.is_empty()) {
                        names.push((name.to_string(), at.to_string()));
                    }
                    if let Some(from) = entry.pointer("/attachment/origin/from").and_then(|n| n.as_str()).filter(|n| is_host_session_id(n)) {
                        names.push((from.to_string(), at.to_string()));
                    }
                }
            }
            Some("user") if entry.get("isMeta").and_then(|v| v.as_bool()) == Some(true) => {
                let origin_name = (entry.pointer("/origin/kind").and_then(|k| k.as_str()) == Some("peer"))
                    .then(|| entry.pointer("/origin/name").and_then(|n| n.as_str()))
                    .flatten()
                    .filter(|n| !n.is_empty());
                if let Some(name) = origin_name {
                    names.push((name.to_string(), at.to_string()));
                    if let Some(from) = entry.pointer("/origin/from").and_then(|n| n.as_str()).filter(|n| is_host_session_id(n)) {
                        names.push((from.to_string(), at.to_string()));
                    }
                    continue;
                }
                let text = message_text(entry.pointer("/message/content"));
                let mut rest = text.as_str();
                while let Some(i) = rest.find("<cross-session-message") {
                    rest = &rest[i..];
                    let tag_end = rest.find('>').unwrap_or(rest.len());
                    let tag = &rest[..tag_end];
                    if let Some(j) = tag.find("from-name=\"") {
                        let value = &tag[j + 11..];
                        if let Some(k) = value.find('"') {
                            names.push((value[..k].to_string(), at.to_string()));
                        }
                    }
                    rest = &rest[tag_end..];
                }
            }
            // The tool result that started a desktop app session carries its id in the text
            Some("user") => {
                for (id, failed) in tool_results_of(&entry) {
                    let Some((turn, name)) = pending_sends.remove(&id) else { continue };
                    let target = match (turn.and_then(|i| turn_sends.get_mut(i)), failed) {
                        (Some(t), true) => &mut t.unsent_to,
                        (Some(t), false) => &mut t.delivered_to,
                        (None, true) => &mut unsent_before_turn,
                        (None, false) => &mut delivered_before_turn,
                    };
                    target.push(name);
                }
                let blocks = entry.pointer("/message/content").and_then(|c| c.as_array());
                for block in blocks.into_iter().flatten() {
                    if block.get("type").and_then(|t| t.as_str()) != Some("tool_result") {
                        continue;
                    }
                    if let Some(id) = started_session_id(&message_text(block.get("content"))) {
                        names.push((id, at.to_string()));
                    }
                }
            }
            _ => {}
        }
    }
    f.seek(SeekFrom::Start(blocked_turn.from)).map_err(|e| io_err(&p, e))?;
    blocked_calls
        .read(
            BufReader::with_capacity(SCAN_BUFFER_BYTES, f.take(end - blocked_turn.from)),
            &blocked_turn,
            |entry| !is_foreign_line(entry, &own) && !is_sidechain(entry),
            |entry| matches!(turn_starter(entry), Some(TurnStarter::Typed)) || typed_midwork(entry),
        )
        .map_err(|e| io_err(&p, e))?;
    Ok(PeerScan {
        names,
        first_prompt,
        before_first_prompt: looking_for_first.then_some(first_read),
        last_turn_starter,
        turn_peers,
        turn_started,
        start,
        end,
        turn_sends,
        sent_before_turn,
        unsent_before_turn,
        delivered_before_turn,
        wake_lines,
        launch_calls,
        launch_results,
        tool_marks,
        blocked_calls,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CodexThread {
    pub(crate) thread_id: String,
    pub(crate) pid: u32,
    /// The lock is held by the `codex app-server` that codex TUIs share (from codex-cli 0.162.1 or earlier, measured
    /// with 0.163.0): pid is that server's, not the TUI's, and the lock stays held after the TUI exits
    pub(crate) shared: bool,
}

/// Result of live_codex_threads. reliable is false when lsof couldn't be run or reported an error; birds are
/// not removed on such runs (docs/design/removing-ended-birds.md "Removing birds of ended sessions")
#[derive(Serialize)]
pub(crate) struct CodexLiveScan {
    pub(crate) threads: Vec<CodexThread>,
    reliable: bool,
}

/// Codex threads whose process is alive. A running codex keeps `<codex_dir>/thread-writer-locks/<threadId>.lock`
/// open; the lock file stays after codex exits, so only files some process has open count (measured with
/// codex-cli 0.156.1; not a public Codex spec). When TUIs share a `codex app-server` (measured with 0.163.0), that
/// server holds the locks, also of threads whose TUI has exited; those are marked shared and the JS side matches
/// them to TUI processes instead
/// Runs off the main thread (it is polled every few seconds)
#[tauri::command]
pub(crate) async fn live_codex_threads(codex_dir: String) -> CodexLiveScan {
    tauri::async_runtime::spawn_blocking(move || live_codex_threads_blocking(&codex_dir))
        .await
        .unwrap_or(CodexLiveScan { threads: Vec::new(), reliable: false })
}

fn live_codex_threads_blocking(codex_dir: &str) -> CodexLiveScan {
    let dir = expand(codex_dir).join("thread-writer-locks");
    match std::fs::metadata(&dir) {
        Ok(_) => {}
        // No codex has created a thread yet
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return CodexLiveScan { threads: Vec::new(), reliable: true };
        }
        Err(_) => return CodexLiveScan { threads: Vec::new(), reliable: false },
    }
    match lock_holders(&dir) {
        Some(held) => {
            let mut pids: Vec<u32> = held.iter().map(|(_, pid)| *pid).collect();
            pids.sort_unstable();
            pids.dedup();
            let servers = app_server_pids(&pids);
            let mut threads: Vec<CodexThread> = Vec::new();
            for (file, pid) in held {
                if let Some(thread_id) = thread_of_lock(&file) {
                    if !threads.iter().any(|t| t.thread_id == thread_id) {
                        threads.push(CodexThread { thread_id: thread_id.to_string(), pid, shared: servers.contains(&pid) });
                    }
                }
            }
            CodexLiveScan { threads, reliable: true }
        }
        None => CodexLiveScan { threads: Vec::new(), reliable: false },
    }
}

/// Whether a command line runs `codex app-server` (an `app-server` argument; argv[0] may hold spaces when renamed)
fn is_app_server(command: &str) -> bool {
    command.split_whitespace().take_while(|arg| *arg != "--").any(|arg| arg == "app-server")
}

/// The pids among pids whose command line is a `codex app-server`. A pid whose command line can't be read counts as
/// not one (the lock is then read as before: its holder is the codex that has the thread open)
#[cfg(target_os = "macos")]
fn app_server_pids(pids: &[u32]) -> Vec<u32> {
    if pids.is_empty() {
        return Vec::new();
    }
    let list = pids.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
    let Some(out) = output_with_timeout(Command::new("ps").args(["-ww", "-o", "pid=,command=", "-p", &list]), LIVENESS_CMD_TIMEOUT) else {
        return Vec::new();
    };
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|line| {
            let (pid, command) = line.trim_start().split_once(char::is_whitespace)?;
            is_app_server(command).then(|| pid.parse().ok()).flatten()
        })
        .collect()
}

#[cfg(target_os = "linux")]
fn app_server_pids(pids: &[u32]) -> Vec<u32> {
    pids.iter()
        .copied()
        .filter(|pid| {
            std::fs::read(format!("/proc/{pid}/cmdline"))
                .map(|raw| is_app_server(&String::from_utf8_lossy(&raw).replace('\0', " ")))
                .unwrap_or(false)
        })
        .collect()
}

/// Windows: the holder's command line isn't read; locks are read as before
#[cfg(windows)]
fn app_server_pids(_pids: &[u32]) -> Vec<u32> {
    Vec::new()
}

/// Which of the files some process has open, in the order given; a missing file is not. None when the lookup failed.
/// A background command Claude Code runs keeps its output file open until it exits, so a file no one holds is a
/// command that has stopped (docs/design/turn-verdicts.md "Turn verdicts"). Runs off the main thread
#[tauri::command]
pub(crate) async fn held_files(paths: Vec<String>) -> Option<Vec<bool>> {
    tauri::async_runtime::spawn_blocking(move || held_files_blocking(&paths)).await.ok().flatten()
}

pub(crate) fn held_files_blocking(paths: &[String]) -> Option<Vec<bool>> {
    let files: Vec<std::path::PathBuf> = paths.iter().map(|p| expand(p)).collect();
    let present: Vec<&std::path::PathBuf> = files.iter().filter(|f| f.is_file()).collect();
    let held = if present.is_empty() { Vec::new() } else { open_files_among(&present)? };
    Some(files.iter().map(|f| f.is_file() && held.iter().any(|h| h == f)).collect())
}

#[derive(Serialize, Debug, PartialEq)]
pub(crate) struct ProgramFiles {
    /// Some process of the agent runs (one of the pids given, or one named)
    running: bool,
    /// The files with the suffix those processes have open, as the OS names them (resolved). None where open files
    /// can't be listed per process (Windows: the Restart Manager answers per file), so the caller asks per file
    files: Option<Vec<String>>,
    reliable: bool,
}

/// The files an agent's processes have open: pids (its terminal processes, already found) plus every process named
/// one of names (an app with no terminal). With no such process nothing more is run. Runs off the main thread
#[tauri::command]
pub(crate) async fn program_open_files(pids: Vec<u32>, names: Vec<String>, suffix: String) -> ProgramFiles {
    tauri::async_runtime::spawn_blocking(move || program_open_files_blocking(&pids, &names, &suffix))
        .await
        .unwrap_or(ProgramFiles { running: true, files: None, reliable: false })
}

pub(crate) fn program_open_files_blocking(pids: &[u32], names: &[String], suffix: &str) -> ProgramFiles {
    let Some(named) = procs::pids_named(names) else {
        return ProgramFiles { running: true, files: None, reliable: false };
    };
    let mut all: Vec<u32> = pids.iter().copied().chain(named).collect();
    all.sort_unstable();
    all.dedup();
    if all.is_empty() {
        return ProgramFiles { running: false, files: Some(Vec::new()), reliable: true };
    }
    if cfg!(windows) {
        return ProgramFiles { running: true, files: None, reliable: true };
    }
    match open_files_of(&all) {
        Some(files) => ProgramFiles {
            running: true,
            files: Some(files.into_iter().filter(|f| f.ends_with(suffix)).collect()),
            reliable: true,
        },
        None => ProgramFiles { running: true, files: Some(Vec::new()), reliable: false },
    }
}

/// The files the processes have open. None when the lookup failed
#[cfg(target_os = "macos")]
fn open_files_of(pids: &[u32]) -> Option<Vec<String>> {
    let list = pids.iter().map(|p| p.to_string()).collect::<Vec<_>>().join(",");
    // Every fd of the processes is listed, sockets included: -n -P keep lsof from looking up host and port names,
    // which can outlast LIVENESS_CMD_TIMEOUT
    let out = lsof_fields(|cmd| {
        cmd.args(["-n", "-P", "-F", "n", "-p", &list]);
    })?;
    Some(out.lines().filter_map(|l| l.strip_prefix('n')).map(str::to_string).collect())
}

#[cfg(target_os = "linux")]
fn open_files_of(pids: &[u32]) -> Option<Vec<String>> {
    let mut files = Vec::new();
    for_each_open_file(Some(pids), |_, target| files.push(target.to_string_lossy().into_owned()))?;
    Some(files)
}

#[cfg(windows)]
fn open_files_of(_pids: &[u32]) -> Option<Vec<String>> {
    None
}

/// The file a process writes its standard output to
#[cfg(target_os = "macos")]
pub(crate) fn stdout_file(pid: u32) -> Option<String> {
    let out = lsof_fields(|cmd| {
        cmd.args(["-F", "n", "-a", "-d", "1", "-p", &pid.to_string()]);
    })?;
    out.lines().find_map(|l| l.strip_prefix('n')).map(str::to_string)
}

#[cfg(target_os = "linux")]
pub(crate) fn stdout_file(pid: u32) -> Option<String> {
    std::fs::read_link(format!("/proc/{pid}/fd/1")).ok()?.to_str().map(str::to_string)
}

#[cfg(windows)]
pub(crate) fn stdout_file(_pid: u32) -> Option<String> {
    None
}

/// The ones of files (all existing) that some process has open
#[cfg(target_os = "macos")]
fn open_files_among(files: &[&std::path::PathBuf]) -> Option<Vec<std::path::PathBuf>> {
    let out = lsof_fields(|cmd| {
        cmd.args(["-F", "n"]).args(files);
    })?;
    let names: Vec<std::path::PathBuf> = out.lines().filter_map(|l| l.strip_prefix('n')).map(std::path::PathBuf::from).collect();
    // lsof writes the resolved path (/private/tmp/… for /tmp/…), so both sides are compared resolved
    Some(
        files
            .iter()
            .filter(|f| {
                let real = f.canonicalize().ok();
                names.iter().any(|n| n == **f || real.as_ref() == Some(n) || n.canonicalize().ok() == real)
            })
            .map(|f| (*f).clone())
            .collect(),
    )
}

#[cfg(target_os = "linux")]
fn open_files_among(files: &[&std::path::PathBuf]) -> Option<Vec<std::path::PathBuf>> {
    let wanted: Vec<(std::path::PathBuf, std::path::PathBuf)> =
        files.iter().filter_map(|f| f.canonicalize().ok().map(|c| ((*f).clone(), c))).collect();
    let mut held = Vec::new();
    for_each_open_file(None, |_, target| {
        if let Some((f, _)) = wanted.iter().find(|(_, c)| *c == target) {
            if !held.contains(f) {
                held.push(f.clone());
            }
        }
    })?;
    Some(held)
}

#[cfg(windows)]
fn open_files_among(files: &[&std::path::PathBuf]) -> Option<Vec<std::path::PathBuf>> {
    let mut held = Vec::new();
    for f in files {
        if !win_rm::holders(f)?.is_empty() {
            held.push((*f).clone());
        }
    }
    Some(held)
}

/// The thread id of a lock file name: only `<threadId>.lock` (not .coordination.lock etc.)
fn thread_of_lock(file: &str) -> Option<&str> {
    let thread_id = file.strip_suffix(".lock")?;
    (!thread_id.is_empty() && !thread_id.starts_with('.')).then_some(thread_id)
}

/// (file name, pid) for each file in dir that a process has open. None when the lookup failed
#[cfg(target_os = "macos")]
fn lock_holders(dir: &std::path::Path) -> Option<Vec<(String, u32)>> {
    let out = lsof_fields(|cmd| {
        cmd.args(["-F", "pn", "+d"]).arg(dir);
    })?;
    let mut held = Vec::new();
    let mut pid: Option<u32> = None;
    for line in out.lines() {
        if let Some(p) = line.strip_prefix('p') {
            pid = p.parse().ok();
        } else if let (Some(name), Some(pid)) = (line.strip_prefix('n'), pid) {
            held.push((name.rsplit('/').next().unwrap_or("").to_string(), pid));
        }
    }
    Some(held)
}

/// Linux: the open files of every process this user can read, from the /proc/<pid>/fd links
#[cfg(target_os = "linux")]
fn lock_holders(dir: &std::path::Path) -> Option<Vec<(String, u32)>> {
    let dir = dir.canonicalize().ok()?;
    let mut held = Vec::new();
    for_each_open_file(None, |pid, target| {
        if target.parent() == Some(dir.as_path()) {
            if let Some(name) = target.file_name().and_then(|n| n.to_str()) {
                held.push((name.to_string(), pid));
            }
        }
    })?;
    Some(held)
}

/// lsof's -F output (with -w), or None when it failed. lsof exits with 1 both when nothing is open and when something is
/// found (measured on macOS), so the exit code value isn't used. -w silences warnings, so anything on stderr is a
/// failure. Failing to launch, timing out, or dying from a signal (no exit code) is a failure too
#[cfg(target_os = "macos")]
fn lsof_fields(args: impl FnOnce(&mut Command)) -> Option<String> {
    let mut cmd = Command::new("lsof");
    cmd.arg("-w");
    args(&mut cmd);
    let out = output_with_timeout(&mut cmd, LIVENESS_CMD_TIMEOUT)?;
    if !out.stderr.is_empty() || out.status.code().is_none() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// Linux: calls visit with (pid, the file it points to) for each open file of every process this user can read (or of
/// pids only), from the /proc/<pid>/fd links. Other users' processes can't be read; codex and Claude Code run as this
/// user. A process that ended since it was found holds nothing. None when /proc can't be read
#[cfg(target_os = "linux")]
fn for_each_open_file(pids: Option<&[u32]>, mut visit: impl FnMut(u32, std::path::PathBuf)) -> Option<()> {
    for item in std::fs::read_dir("/proc").ok()?.flatten() {
        let Some(pid) = item.file_name().to_str().and_then(|n| n.parse::<u32>().ok()) else { continue };
        if pids.is_some_and(|only| !only.contains(&pid)) {
            continue;
        }
        let Ok(fds) = std::fs::read_dir(item.path().join("fd")) else { continue };
        for fd in fds.flatten() {
            let Ok(target) = std::fs::read_link(fd.path()) else { continue };
            visit(pid, target);
        }
    }
    Some(())
}

/// Windows: a file some process has open can't be opened without sharing (ERROR_SHARING_VIOLATION); the Restart
/// Manager then names the process for those files only (one session per file, since its list isn't per file)
#[cfg(windows)]
fn lock_holders(dir: &std::path::Path) -> Option<Vec<(String, u32)>> {
    use std::os::windows::fs::OpenOptionsExt;
    const ERROR_SHARING_VIOLATION: i32 = 32;
    let mut held = Vec::new();
    for item in std::fs::read_dir(dir).ok()?.flatten() {
        let name = item.file_name().to_string_lossy().into_owned();
        if thread_of_lock(&name).is_none() {
            continue;
        }
        let path = item.path();
        match std::fs::OpenOptions::new().read(true).share_mode(0).open(&path) {
            Ok(_) => continue,
            Err(e) if e.raw_os_error() == Some(ERROR_SHARING_VIOLATION) => {}
            Err(_) => continue,
        }
        if let Some(pid) = win_rm::holders(&path)?.first() {
            held.push((name, *pid));
        }
    }
    Some(held)
}

/// The Restart Manager (RmGetList): which processes have a file open
#[cfg(windows)]
mod win_rm {
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::{ERROR_MORE_DATA, WIN32_ERROR};
    use windows::Win32::System::RestartManager::{
        RmEndSession, RmGetList, RmRegisterResources, RmStartSession, CCH_RM_SESSION_KEY, RM_PROCESS_INFO,
    };

    /// pids that have path open. None when the Restart Manager failed
    pub(super) fn holders(path: &std::path::Path) -> Option<Vec<u32>> {
        use std::os::windows::ffi::OsStrExt;
        let wide: Vec<u16> = path.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
        let mut session = 0u32;
        let mut key = [0u16; CCH_RM_SESSION_KEY as usize + 1];
        unsafe {
            if RmStartSession(&mut session, None, PWSTR(key.as_mut_ptr())) != WIN32_ERROR(0) {
                return None;
            }
            let result = (|| {
                let files = [PCWSTR(wide.as_ptr())];
                if RmRegisterResources(session, Some(&files), None, None) != WIN32_ERROR(0) {
                    return None;
                }
                let mut infos: Vec<RM_PROCESS_INFO> = vec![RM_PROCESS_INFO::default(); 4];
                loop {
                    let mut needed = 0u32;
                    let mut count = infos.len() as u32;
                    let mut reasons = 0u32;
                    let r = RmGetList(session, &mut needed, &mut count, Some(infos.as_mut_ptr()), &mut reasons);
                    if r == ERROR_MORE_DATA {
                        infos.resize(needed as usize + 1, RM_PROCESS_INFO::default());
                        continue;
                    }
                    if r != WIN32_ERROR(0) {
                        return None;
                    }
                    return Some(infos[..count as usize].iter().map(|i| i.Process.dwProcessId).collect());
                }
            })();
            let _ = RmEndSession(session);
            result
        }
    }
}

// ---- Agents without a pid file (docs/design/agents.md "Agents") ----

/// A process with a terminal. started_at_ms is sysinfo's start time, in whole seconds; None when it can't be read
/// (the process stays listed: leaving it out would make a running agent count as ended)
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TtyProcess {
    pid: u32,
    tty: String,
    started_at_ms: Option<f64>,
    command: String,
}

#[derive(Serialize)]
pub(crate) struct ProcessScan {
    processes: Vec<TtyProcess>,
    reliable: bool,
}

/// Every process that has a tty (`ps axww -o pid=,tty=,command=`, the start times from sysinfo). The JS side (src/lib/agent-processes.ts)
/// picks each agent's processes out of the command lines; processes without a tty (`??`) are left out here
#[tauri::command]
pub(crate) async fn tty_processes() -> ProcessScan {
    tauri::async_runtime::spawn_blocking(tty_processes_blocking)
        .await
        .unwrap_or(ProcessScan { processes: Vec::new(), reliable: false })
}

#[cfg(windows)]
fn tty_processes_blocking() -> ProcessScan {
    // Windows has no ttys, so every process with a command line is listed (tty is left empty)
    let Some(sys) = procs::snapshot(procs::Detail::Command) else {
        return ProcessScan { processes: Vec::new(), reliable: false };
    };
    let listed: Vec<_> = sys.processes().iter().filter(|(_, p)| !p.cmd().is_empty()).collect();
    let processes = listed
        .into_iter()
        .map(|(pid, p)| {
            // Arguments with spaces (C:\Program Files\..., a user name with a space) are quoted, so argvOf in
            // src/lib/agent-processes.ts reads them as one
            let command = p
                .cmd()
                .iter()
                .map(|a| {
                    let a = a.to_string_lossy();
                    if a.contains(char::is_whitespace) { format!("\"{a}\"") } else { a.into_owned() }
                })
                .collect::<Vec<_>>()
                .join(" ");
            TtyProcess {
                pid: pid.as_u32(),
                tty: String::new(),
                started_at_ms: report_core::process::start_secs(p).map(|secs| secs as f64 * 1000.0),
                command: command.chars().take(400).collect(),
            }
        })
        .collect();
    ProcessScan { processes, reliable: true }
}

/// `ps` on macOS and Linux (procps prints the same columns; a process without a tty shows "?" there). The starts come
/// from one sysinfo snapshot of the listed pids; a process it can't read a start of (0, or gone) stays listed without one
#[cfg(not(windows))]
fn tty_processes_blocking() -> ProcessScan {
    let Some(out) = output_with_timeout(Command::new("ps").args(["axww", "-o", "pid=,tty=,command="]), LIVENESS_CMD_TIMEOUT)
    else {
        return ProcessScan { processes: Vec::new(), reliable: false };
    };
    if !out.status.success() {
        return ProcessScan { processes: Vec::new(), reliable: false };
    }
    let listed: Vec<(u32, String, String)> =
        String::from_utf8_lossy(&out.stdout).lines().filter_map(parse_ps_line).collect();
    let pids: Vec<u32> = listed.iter().map(|(pid, _, _)| *pid).collect();
    let starts = process_starts(&pids);
    let processes = listed
        .into_iter()
        .map(|(pid, tty, command)| TtyProcess { pid, tty, started_at_ms: starts.get(&pid).copied(), command })
        .collect();
    ProcessScan { processes, reliable: true }
}

/// One line of `ps -o pid=,tty=,command=`: (pid, tty, command). None for processes without a tty and for lines that
/// don't parse
#[cfg(not(windows))]
fn parse_ps_line(line: &str) -> Option<(u32, String, String)> {
    let mut rest = line.trim_start();
    let mut field = || {
        let end = rest.find(char::is_whitespace).unwrap_or(rest.len());
        let value = &rest[..end];
        rest = rest[end..].trim_start();
        value
    };
    let pid = field().parse().ok()?;
    let tty = field().to_string();
    if tty == "??" || tty == "?" || tty == "-" || rest.is_empty() {
        return None;
    }
    // Long command lines (a prompt passed as an argument) are cut; only the program and its first arguments are used
    let command: String = rest.chars().take(400).collect();
    Some((pid, tty, command))
}

#[derive(Serialize)]
pub(crate) struct CwdScan {
    /// (pid, cwd)
    cwds: Vec<(u32, String)>,
    reliable: bool,
}

/// The working directory of each pid (`lsof -a -d cwd -p <pids> -Fn`). A pid that ended in the meantime is just
/// missing from the result
#[tauri::command]
pub(crate) async fn process_cwds(pids: Vec<u32>) -> CwdScan {
    tauri::async_runtime::spawn_blocking(move || process_cwds_blocking(&pids))
        .await
        .unwrap_or(CwdScan { cwds: Vec::new(), reliable: false })
}

/// Linux: the /proc/<pid>/cwd link
#[cfg(target_os = "linux")]
fn process_cwds_blocking(pids: &[u32]) -> CwdScan {
    let cwds = pids
        .iter()
        .filter_map(|p| std::fs::read_link(format!("/proc/{p}/cwd")).ok().map(|d| (*p, d.to_string_lossy().into_owned())))
        .collect();
    CwdScan { cwds, reliable: true }
}

#[cfg(windows)]
fn process_cwds_blocking(pids: &[u32]) -> CwdScan {
    if pids.is_empty() {
        return CwdScan { cwds: Vec::new(), reliable: true };
    }
    let Some(sys) = procs::snapshot(procs::Detail::Cwd) else {
        return CwdScan { cwds: Vec::new(), reliable: false };
    };
    let cwds = pids
        .iter()
        .filter_map(|p| {
            let cwd = sys.process(sysinfo::Pid::from_u32(*p))?.cwd()?;
            Some((*p, cwd.to_string_lossy().into_owned()))
        })
        .collect();
    CwdScan { cwds, reliable: true }
}

#[cfg(target_os = "macos")]
fn process_cwds_blocking(pids: &[u32]) -> CwdScan {
    if pids.is_empty() {
        return CwdScan { cwds: Vec::new(), reliable: true };
    }
    let list = pids.iter().map(|p| p.to_string()).collect::<Vec<_>>().join(",");
    // lsof exits with 1 when one of the pids is gone, with the rest still listed, so the exit code isn't used.
    // -w silences warnings; a run that couldn't launch, timed out, or died from a signal is a failure
    let Some(out) = output_with_timeout(
        Command::new("lsof").args(["-w", "-a", "-d", "cwd", "-p", &list, "-Fn"]),
        LIVENESS_CMD_TIMEOUT,
    ) else {
        return CwdScan { cwds: Vec::new(), reliable: false };
    };
    if out.status.code().is_none() {
        return CwdScan { cwds: Vec::new(), reliable: false };
    }
    let mut cwds = Vec::new();
    let mut pid: Option<u32> = None;
    for line in String::from_utf8_lossy(&out.stdout).lines() {
        if let Some(p) = line.strip_prefix('p') {
            pid = p.parse().ok();
        } else if let (Some(name), Some(p)) = (line.strip_prefix('n'), pid) {
            cwds.push((p, name.to_string()));
        }
    }
    CwdScan { cwds, reliable: true }
}

#[derive(Serialize)]
pub(crate) struct PidScan {
    alive: Vec<u32>,
    reliable: bool,
}

/// Which of the pids are running (Qwen Code's `<sessionId>.runtime.json` stays after the process ends)
#[tauri::command]
pub(crate) async fn alive_pids(pids: Vec<u32>) -> PidScan {
    tauri::async_runtime::spawn_blocking(move || alive_pids_blocking(&pids))
        .await
        .unwrap_or(PidScan { alive: Vec::new(), reliable: false })
}

fn alive_pids_blocking(pids: &[u32]) -> PidScan {
    if pids.is_empty() {
        return PidScan { alive: Vec::new(), reliable: true };
    }
    // Same lookup and reliability as live_sessions
    let Some((alive, ok)) = running_pids(pids) else {
        return PidScan { alive: Vec::new(), reliable: false };
    };
    // In the order asked for
    PidScan { alive: pids.iter().copied().filter(|p| alive.contains(p)).collect(), reliable: ok }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scan_peer_names(path: &str, start: u64) -> Result<PeerScan, String> {
        scan_transcript_peers(path, start, &[], BlockedCalls::default(), None)
    }

    /// The traces of a session started in a terminal by another (docs/design/watching.md "Watching"): the Bash calls that
    /// may start one with their results, read again when the result comes in a later part, the tool marks of the
    /// session's own main-chain lines, and the first prompt's lines that name where to send messages
    #[test]
    fn scan_peer_names_reads_the_traces_of_a_start() {
        let dir = test_dir::TestDir::new("tomarigi-launch");
        let path = dir.join("own.jsonl");
        let lines = [
            r#"{"type":"user","sessionId":"own","timestamp":"2026-12-05T14:00:00.000Z","turnOrigin":"human","message":{"content":"go\n- report with SendMessage to `p-1`\nother line"}}"#,
            r#"{"type":"assistant","sessionId":"own","timestamp":"2026-12-05T14:00:01.000Z","message":{"content":[{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"ghostty split down \"claude --name kid \\\"go\\\"\""}}]}}"#,
            r#"{"type":"assistant","sessionId":"own","timestamp":"2026-12-05T14:00:02.000Z","message":{"content":[{"type":"tool_use","id":"t2","name":"Bash","input":{"command":"claude --name kid2 \"x\""}},{"type":"tool_use","id":"t3","name":"Bash","input":{"command":"ls"}}]}}"#,
            r#"{"type":"user","sessionId":"own","timestamp":"2026-12-05T14:00:03.000Z","message":{"content":[{"type":"tool_result","tool_use_id":"t2","is_error":true,"content":"no"}]}}"#,
            r#"{"type":"assistant","sessionId":"own","isSidechain":true,"timestamp":"2026-12-05T14:00:04.000Z","message":{"content":[{"type":"tool_use","id":"t4","name":"Bash","input":{"command":"claude --name side"}}]}}"#,
            r#"{"type":"assistant","sessionId":"other","timestamp":"2026-12-05T14:00:05.000Z","message":{"content":[{"type":"tool_use","id":"t5","name":"Bash","input":{"command":"claude --name copied"}}]}}"#,
            r#"{"type":"user","sessionId":"own","timestamp":"2026-12-05T14:00:06.000Z","message":{"content":[{"type":"text","text":"quoted \"type\":\"tool_use\" in text"}]}}"#,
        ];
        let later = r#"{"type":"user","sessionId":"own","timestamp":"2026-12-05T14:00:09.000Z","message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":"ok"}]}}"#;
        std::fs::write(&path, lines.join("\n") + "\n").unwrap();
        let p = path.to_str().unwrap();
        let scan = scan_peer_names(p, 0).unwrap();
        let first = scan.first_prompt.as_ref().unwrap();
        assert_eq!(first.send_lines, vec!["- report with SendMessage to `p-1`".to_string()]);
        assert_eq!(scan.launch_calls.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(), vec!["t1", "t2"]);
        assert_eq!(scan.launch_calls[0].at, "2026-12-05T14:00:01.000Z");
        assert_eq!(scan.launch_results, vec![LaunchResult { id: "t2".into(), failed: true }]);
        assert_eq!(
            scan.tool_marks,
            vec!["2026-12-05T14:00:01.000Z", "2026-12-05T14:00:02.000Z", "2026-12-05T14:00:03.000Z"]
        );
        // The result of t1 comes in a later part: read when its id is passed as pending
        std::fs::write(&path, lines.join("\n") + "\n" + later + "\n").unwrap();
        let offset = (lines.join("\n").len() + 1) as u64;
        assert_eq!(
            scan_transcript_peers(p, offset, &["t1".to_string()], BlockedCalls::default(), None).unwrap().launch_results,
            vec![LaunchResult { id: "t1".into(), failed: false }]
        );
        assert!(scan_transcript_peers(p, offset, &[], BlockedCalls::default(), None).unwrap().launch_results.is_empty());
    }

    /// Wherever the file ends at one read (inside a line, inside a character, at a line's end), the next read goes on
    /// from end, and nothing is lost or read twice: a line half written is left for the next read, and the first prompt
    /// and what came before it are found across reads without going back to the top
    #[test]
    fn scan_peer_names_goes_on_wherever_the_file_ended() {
        let lines = [
            r#"{"type":"agent-name","agentName":"巣箱"}"#,
            r#"{"type":"attachment","timestamp":"T1","attachment":{"hookEvent":"SessionStart"}}"#,
            r#"{"type":"user","timestamp":"T2","turnOrigin":"human","message":{"content":"どうぞ 🐦"}}"#,
            r#"{"type":"assistant","timestamp":"T3","message":{"content":[{"type":"tool_use","id":"s","name":"SendMessage","input":{"to":"ひな"}}]}}"#,
        ];
        let whole = lines.join("\n") + "\n";
        let dir = test_dir::TestDir::new("tomarigi-cut");
        let path = dir.join("own.jsonl");
        let p = path.to_str().unwrap();
        std::fs::write(&path, &whole).unwrap();
        let at_once = scan_peer_names(p, 0).unwrap();
        assert_eq!(at_once.names, [("ひな".to_string(), "T3".to_string())]);
        assert_eq!((at_once.end, &at_once.before_first_prompt), (whole.len() as u64, &None));
        for cut in 0..=whole.len() {
            std::fs::write(&path, &whole.as_bytes()[..cut]).unwrap();
            let first = scan_peer_names(p, 0).unwrap();
            assert_eq!(first.end as usize, whole.as_bytes()[..cut].iter().rposition(|&b| b == b'\n').map_or(0, |i| i + 1), "cut at {cut}");
            assert_eq!(first.before_first_prompt.is_some(), first.first_prompt.is_none(), "cut at {cut}");
            std::fs::write(&path, &whole).unwrap();
            let rest = scan_transcript_peers(p, first.end, &[], first.blocked_calls, first.before_first_prompt).unwrap();
            assert_eq!(rest.end, at_once.end, "cut at {cut}");
            assert_eq!(first.first_prompt.or(rest.first_prompt), at_once.first_prompt, "cut at {cut}");
            assert_eq!([first.names, rest.names].concat(), at_once.names, "cut at {cut}");
        }
    }

    /// A file that shrank is read from the top, with nothing kept of what came before the first prompt
    #[test]
    fn scan_peer_names_starts_over_when_the_file_shrank() {
        let dir = test_dir::TestDir::new("tomarigi-shrank");
        let path = dir.join("own.jsonl");
        std::fs::write(&path, "{\"type\":\"user\",\"timestamp\":\"T\",\"message\":{\"content\":\"go\"}}\n").unwrap();
        let before = BeforeFirstPrompt { named_at_launch: true, session_start_at: Some("T0".into()) };
        let scan = scan_transcript_peers(path.to_str().unwrap(), 9_999, &[], BlockedCalls::default(), Some(before)).unwrap();
        assert_eq!(scan.start, 0);
        assert!(!scan.first_prompt.unwrap().named_at_launch);
    }

    /// Lines longer than the buffer and than 4 MB, and bytes that aren't UTF-8, don't stop the lines after them
    #[test]
    fn scan_peer_names_reads_past_a_long_line_and_a_broken_one() {
        let dir = test_dir::TestDir::new("tomarigi-long");
        let path = dir.join("own.jsonl");
        let send = |to: &str, text: &str| {
            format!(r#"{{"type":"assistant","timestamp":"T","message":{{"content":[{{"type":"tool_use","name":"SendMessage","input":{{"to":"{to}","message":"{text}"}}}}]}}}}"#)
        };
        let mut file = send("long", &"あ".repeat(5 * 1024 * 1024 / 3)).into_bytes();
        file.extend(b"\n{\"SendMessage\":\"\xe3\x81\"}\n");
        file.extend(send("after", "x").into_bytes());
        file.push(b'\n');
        std::fs::write(&path, &file).unwrap();
        let scan = scan_peer_names(path.to_str().unwrap(), 0).unwrap();
        assert_eq!(scan.names.iter().map(|(n, _)| n.as_str()).collect::<Vec<_>>(), ["long", "after"]);
        assert_eq!(scan.end, file.len() as u64);
    }

    /// Not a check: prints scan_peer_names from the top of each path in TOMARIGI_PEER_SCAN_FILES (one per line) as
    /// `PEER_SCAN\t<path>\t<json>`, without the wake lines, for tools/launch-link-measure.ts
    #[test]
    #[ignore]
    fn print_peer_scans() {
        let paths = std::env::var("TOMARIGI_PEER_SCAN_FILES").unwrap_or_default();
        for path in paths.lines().filter(|l| !l.is_empty()) {
            let Ok(mut scan) = scan_peer_names(path, 0) else { continue };
            scan.wake_lines.clear();
            println!("PEER_SCAN\t{path}\t{}", serde_json::to_string(&scan).unwrap());
        }
    }

    /// Not a check: prints live_sessions of the config folder in TOMARIGI_LIVE_CONFIG as `LIVE\t<json>` per session,
    /// to see on a real machine when a session started and when it got past the folder trust dialog
    /// (docs/design/watching.md "Watching", a session's start)
    #[test]
    #[ignore]
    fn print_live_sessions() {
        let config = std::env::var("TOMARIGI_LIVE_CONFIG").unwrap_or_default();
        for s in live_sessions_blocking(&config).sessions {
            println!("LIVE\t{}", serde_json::to_string(&s).unwrap());
        }
    }

    /// The wake lines of the shared fixture are the ones the TS test reads as scan_peer_names' answer
    /// (tests/wake-ledger.test.ts reads the same two files): each start or end of something that can wake the session,
    /// cut down, and nothing from a subagent's line, a copied line or a tool result that only mentions the words
    #[test]
    fn scan_peer_names_picks_the_wake_lines_of_the_shared_fixture() {
        let fixtures = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures");
        let path = fixtures.join("wake-lines.jsonl");
        let want: Vec<serde_json::Value> =
            serde_json::from_str(&std::fs::read_to_string(fixtures.join("wake-lines.expected.json")).unwrap()).unwrap();
        let dir = test_dir::TestDir::new("tomarigi-wake");
        // scan_peer_names reads only the lines of the session named by the file
        let own = dir.join("5e5e5e5e-0000-4000-8000-0000000000aa.jsonl");
        std::fs::copy(&path, &own).unwrap();
        let scan = scan_peer_names(own.to_str().unwrap(), 0).unwrap();
        assert_eq!(scan.wake_lines, want);
        // Read again from where the first read ended: nothing new
        assert!(scan_peer_names(own.to_str().unwrap(), scan.end).unwrap().wake_lines.is_empty());
    }

    /// A background command's output file counts as running while some process holds it open
    #[cfg(unix)]
    #[test]
    fn held_files_tells_a_file_a_process_holds_open() {
        let dir = test_dir::TestDir::new("tomarigi-held");
        let out = dir.join("task.output");
        let idle = dir.join("done.output");
        std::fs::write(&idle, "").unwrap();
        let file = std::fs::File::create(&out).unwrap();
        let mut child = Command::new("sleep").arg("30").stdout(file).spawn().unwrap();
        let missing = dir.join("gone.output");
        let paths: Vec<String> = [&out, &idle, &missing].iter().map(|p| p.to_str().unwrap().to_string()).collect();
        assert_eq!(held_files_blocking(&paths), Some(vec![true, false, false]));
        child.kill().unwrap();
        child.wait().unwrap();
        assert_eq!(held_files_blocking(&paths), Some(vec![false, false, false]));
    }

    #[test]
    fn pids_named_finds_processes_by_program_name() {
        let own = std::process::id();
        let (_, name) = report_core::process::parent_and_name(own).unwrap();
        let name = name.strip_suffix(".exe").unwrap_or(&name).to_string();
        assert!(procs::pids_named(&[name]).unwrap().contains(&own));
        assert!(procs::pids_named(&["tomarigi-no-such-program".into()]).unwrap().is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn program_open_files_lists_what_the_agent_processes_hold() {
        let dir = test_dir::TestDir::new("tomarigi-program-files");
        let held = dir.join("held.jsonl");
        let other = dir.join("other.log");
        let mut child = Command::new("sleep")
            .arg("30")
            .stdout(std::fs::File::create(&held).unwrap())
            .stderr(std::fs::File::create(&other).unwrap())
            .spawn()
            .unwrap();
        let real = held.canonicalize().unwrap().to_string_lossy().into_owned();

        let scan = program_open_files_blocking(&[child.id()], &[], ".jsonl");
        assert!(scan.running && scan.reliable);
        assert_eq!(scan.files, Some(vec![real]));

        // No process of the agent: nothing is held and lsof isn't run
        let none = program_open_files_blocking(&[], &["tomarigi-no-such-program".into()], ".jsonl");
        assert_eq!(none, ProgramFiles { running: false, files: Some(Vec::new()), reliable: true });

        child.kill().unwrap();
        child.wait().unwrap();
        let ended = program_open_files_blocking(&[child.id()], &[], ".jsonl");
        assert_eq!(ended.files, Some(Vec::new()));
    }

    /// Watching links (docs/design/watching.md "Watching"): each kind of trace, one line each, and the names it gives
    #[test]
    fn scan_peer_names_reads_each_kind_of_trace() {
        const ID: &str = "local_3f97c278-cf60-45f9-b227-66ded583d16f";
        let cases: Vec<(&str, String, Vec<&str>)> = vec![
            (
                "SendMessage to a name",
                r#"{"type":"assistant","timestamp":"T","message":{"content":[{"type":"tool_use","name":"SendMessage","input":{"to":"web-build [3fa9c1]"}}]}}"#.into(),
                vec!["web-build"],
            ),
            (
                "SendMessage to the desktop app's id",
                format!(r#"{{"type":"assistant","timestamp":"T","message":{{"content":[{{"type":"tool_use","name":"SendMessage","input":{{"to":"{ID}"}}}}]}}}}"#),
                vec![ID],
            ),
            (
                "the desktop app's send_message",
                format!(r#"{{"type":"assistant","timestamp":"T","message":{{"content":[{{"type":"tool_use","name":"mcp__ccd_session_mgmt__send_message","input":{{"session_id":"{ID}","message":"x"}}}}]}}}}"#),
                vec![ID],
            ),
            (
                "start_session's result",
                format!(r#"{{"type":"user","timestamp":"T","message":{{"content":[{{"type":"tool_result","tool_use_id":"t","content":[{{"type":"text","text":"Started session \"Fix it\" (session_id: {ID}, name: fix-it). It runs on its own"}}]}}]}}}}"#),
                vec![ID],
            ),
            (
                "a tool result that only mentions an id is not a start",
                format!(r#"{{"type":"user","timestamp":"T","message":{{"content":[{{"type":"tool_result","tool_use_id":"t","content":"see {ID}"}}]}}}}"#),
                vec![],
            ),
            (
                "a received message: name and the desktop app's id",
                format!(r#"{{"type":"user","isMeta":true,"timestamp":"T","origin":{{"kind":"peer","from":"{ID}","name":"Fix it"}},"message":{{"content":"x"}}}}"#),
                vec!["Fix it", ID],
            ),
            (
                "a received message from a terminal session: name only",
                r#"{"type":"user","isMeta":true,"timestamp":"T","origin":{"kind":"peer","from":"uds:/tmp/cc-socks/1.sock","name":"web-build"},"message":{"content":"x"}}"#.into(),
                vec!["web-build"],
            ),
            (
                "a message that arrived mid-work",
                format!(r#"{{"type":"attachment","timestamp":"T","attachment":{{"origin":{{"kind":"peer","from":"{ID}","name":"Fix it"}}}}}}"#),
                vec!["Fix it", ID],
            ),
            (
                "the starter's notes folder in a prompt the desktop app wrote (a session started from a proposal card)",
                format!(r#"{{"type":"user","timestamp":"T","turnOrigin":"host_synthetic","message":{{"content":"Shared notes folder for this group of sessions: /Users/x/Library/Application Support/Claude/side-session-notes/{ID}\n"}}}}"#),
                vec![ID],
            ),
            (
                "the notes folder in text blocks of a prompt started by start_session",
                format!(r#"{{"type":"user","timestamp":"T","turnOrigin":"sdk","message":{{"content":[{{"type":"text","text":"notes: /a/side-session-notes/{ID}"}}]}}}}"#),
                vec![ID],
            ),
            (
                "a grandchild names only its direct starter (the child), not the session that started the child",
                r#"{"type":"user","timestamp":"T","turnOrigin":"sdk","message":{"content":"notes: /a/side-session-notes/local_0a1b2c3d-0000-4000-8000-0000000000bb\nThe top session is local_0a1b2c3d-0000-4000-8000-0000000000aa"}}"#.into(),
                vec!["local_0a1b2c3d-0000-4000-8000-0000000000bb"],
            ),
            (
                "the notes folder in a prompt the user typed is not a link",
                format!(r#"{{"type":"user","timestamp":"T","turnOrigin":"human","message":{{"content":"look at /a/side-session-notes/{ID}"}}}}"#),
                vec![],
            ),
            (
                "a subagent's line is not a link",
                format!(r#"{{"type":"assistant","isSidechain":true,"timestamp":"T","message":{{"content":[{{"type":"tool_use","name":"SendMessage","input":{{"to":"{ID}"}}}}]}}}}"#),
                vec![],
            ),
        ];
        let dir = test_dir::TestDir::new("tomarigi-peer");
        for (i, (scene, line, want)) in cases.iter().enumerate() {
            let path = dir.join(format!("{i}.jsonl"));
            std::fs::write(&path, format!("{line}\n")).unwrap();
            let scan = scan_peer_names(path.to_str().unwrap(), 0).unwrap();
            let got: Vec<&str> = scan.names.iter().map(|(n, _)| n.as_str()).collect();
            assert_eq!(&got, want, "{scene}");
        }
    }

    /// The starter's notes folder links only from the first prompt, and only when the app wrote it
    #[test]
    fn scan_peer_names_reads_the_notes_folder_of_the_first_prompt_only() {
        const CHILD: &str = "local_0a1b2c3d-0000-4000-8000-0000000000bb";
        const TOP: &str = "local_0a1b2c3d-0000-4000-8000-0000000000aa";
        let first_by_app = format!(r#"{{"type":"user","timestamp":"T","turnOrigin":"sdk","message":{{"content":"notes: /a/side-session-notes/{CHILD}"}}}}"#);
        let later_notice = format!(r#"{{"type":"user","timestamp":"T","turnOrigin":"sdk","message":{{"content":"<side-sessions-event>notes are in /a/side-session-notes/{TOP}</side-sessions-event>"}}}}"#);
        let typed_first = r#"{"type":"user","timestamp":"T","turnOrigin":"human","message":{"content":"x"}}"#.to_string();
        let meta = r#"{"type":"user","isMeta":true,"timestamp":"T","message":{"content":"x"}}"#.to_string();
        let later_form = format!(r#"{{"type":"user","timestamp":"T","turnOrigin":"sdk","message":{{"content":"see side-session-notes/README, then notes: /a/side-session-notes/{CHILD}"}}}}"#);
        let odd = r#"{"type":"user","timestamp":"T","turnOrigin":"sdk","message":{"content":"notes: /a/side-session-notes/local_0a1b2c3dzz/x"}}"#.to_string();
        let cases: Vec<(&str, Vec<String>, Vec<&str>)> = vec![
            ("a later notice naming another folder doesn't link (the first prompt's does)", vec![first_by_app.clone(), later_notice.clone()], vec![CHILD]),
            ("a session the user started: a later notice naming a folder doesn't link", vec![typed_first, later_notice], vec![]),
            ("a meta line before the first prompt isn't the first prompt", vec![meta, first_by_app], vec![CHILD]),
            ("the id is local_ and hex digits and - only (as in lib/transcript.ts)", vec![odd], vec!["local_0a1b2c3d"]),
            ("the folder named first without an id, then with one: the one with an id (as in lib/transcript.ts)", vec![later_form], vec![CHILD]),
        ];
        let dir = test_dir::TestDir::new("tomarigi-notes");
        for (i, (scene, lines, want)) in cases.iter().enumerate() {
            let path = dir.join(format!("{i}.jsonl"));
            std::fs::write(&path, lines.join("\n") + "\n").unwrap();
            let scan = scan_peer_names(path.to_str().unwrap(), 0).unwrap();
            let got: Vec<&str> = scan.names.iter().map(|(n, _)| n.as_str()).collect();
            assert_eq!(&got, want, "{scene}");
        }
    }

    /// The first prompt is read from the top of the file only, with what came before it
    #[test]
    fn scan_peer_names_reads_the_first_prompt() {
        let dir = test_dir::TestDir::new("tomarigi-first");
        let path = dir.join("t.jsonl");
        let lines = [
            r#"{"type":"agent-name","agentName":"web-build"}"#,
            r#"{"type":"attachment","timestamp":"2026-11-09T04:45:58.312Z","attachment":{"hookEvent":"SessionStart"}}"#,
            r#"{"type":"user","isMeta":true,"timestamp":"2026-11-09T04:45:58.320Z","message":{"content":"x"}}"#,
            r#"{"type":"user","timestamp":"2026-11-09T04:45:58.331Z","turnOrigin":"human","message":{"content":"do it"}}"#,
            r#"{"type":"user","timestamp":"2026-11-09T04:46:00.000Z","turnOrigin":"sdk","message":{"content":"later"}}"#,
        ];
        std::fs::write(&path, lines.join("\n") + "\n").unwrap();
        let p = path.to_str().unwrap();
        let scan = scan_peer_names(p, 0).unwrap();
        assert_eq!(
            scan.first_prompt,
            Some(FirstPrompt {
                turn_origin: Some("human".into()),
                named_at_launch: true,
                session_start_at: Some("2026-11-09T04:45:58.312Z".into()),
                at: "2026-11-09T04:45:58.331Z".into(), send_lines: vec![],
            })
        );
        // A scan that goes on from where the last one stopped doesn't read it again
        assert_eq!(scan_peer_names(p, 10).unwrap().first_prompt, None);
        assert_eq!(read_first_prompt(p).unwrap(), scan.first_prompt);
        std::fs::write(&path, lines[..3].join("\n") + "\n").unwrap();
        assert_eq!(read_first_prompt(p).unwrap(), None);
    }

    /// Not a check: prints read_first_prompt of each path in TOMARIGI_FIRST_PROMPT_FILES (one per line) as
    /// `FIRST_PROMPT\t<path>\t<json>`, for tools/child-brief-measure.ts
    #[test]
    #[ignore]
    fn print_first_prompts() {
        let paths = std::env::var("TOMARIGI_FIRST_PROMPT_FILES").unwrap_or_default();
        for path in paths.lines().filter(|l| !l.is_empty()) {
            let first = read_first_prompt(path).ok().flatten();
            println!("FIRST_PROMPT\t{path}\t{}", serde_json::to_string(&first).unwrap());
        }
    }

    /// A transcript started as a fork begins with its parent's lines, copied with the parent's sessionId; only the
    /// session's own lines (sessionId = the file name) are read (docs/design/side-chats-and-forks.md "Side chats and forked sessions of the
    /// Claude desktop app"). Scenes shaped like the real records on this machine, ids and names made up
    #[test]
    fn scan_peer_names_reads_only_the_sessions_own_lines() {
        let dir = test_dir::TestDir::new("tomarigi-fork");
        const OWN: &str = "0a1b2c3d-0000-4000-8000-00000000f0f0";
        const PARENT: &str = "0a1b2c3d-0000-4000-8000-00000000aaaa";
        const SIBLING: &str = "local_0a1b2c3d-0000-4000-8000-0000000000bb";
        const PARENT_HOST: &str = "local_0a1b2c3d-0000-4000-8000-0000000000aa";
        // The parent's lines as a fork's transcript copies them
        let copied = vec![
            format!(r#"{{"type":"queue-operation","sessionId":"{PARENT}","timestamp":"2026-01-01T00:00:00.000Z"}}"#),
            format!(r#"{{"type":"agent-name","agentName":"parent","sessionId":"{PARENT}"}}"#),
            format!(r#"{{"type":"user","sessionId":"{PARENT}","timestamp":"2026-01-01T00:00:01.000Z","turnOrigin":"human","origin":{{"kind":"human"}},"isSidechain":false,"message":{{"content":"task"}}}}"#),
            format!(r#"{{"type":"assistant","sessionId":"{PARENT}","timestamp":"2026-01-01T00:00:02.000Z","isSidechain":false,"message":{{"content":[{{"type":"tool_use","name":"mcp__ccd_session__send_message","input":{{"session_id":"{SIBLING}"}}}}]}}}}"#),
            format!(r#"{{"type":"user","sessionId":"{PARENT}","timestamp":"2026-01-01T00:00:03.000Z","isSidechain":false,"message":{{"content":[{{"type":"tool_result","tool_use_id":"t","content":"Started session \"x\" (session_id: {SIBLING}, name: x)"}}]}}}}"#),
            format!(r#"{{"type":"user","isMeta":true,"sessionId":"{PARENT}","timestamp":"2026-01-01T00:00:04.000Z","turnOrigin":"peer","origin":{{"kind":"peer","name":"sibling","from":"{SIBLING}"}},"message":{{"content":"report"}}}}"#),
            format!(r#"{{"type":"user","sessionId":"{PARENT}","timestamp":"2026-01-01T00:00:05.000Z","turnOrigin":"human","origin":{{"kind":"human"}},"isSidechain":false,"message":{{"content":"again"}}}}"#),
        ];
        let own = |line: &str| line.replace("@OWN@", OWN);
        // A side chat the user typed in: the app's notice of the parent's stopped task, then the typed question
        let side_chat_typed = vec![
            own(r#"{"type":"custom-title","customTitle":"side chat","sessionId":"@OWN@"}"#),
            own(r#"{"type":"assistant","sessionId":"@OWN@","timestamp":"2026-01-01T01:00:00.000Z","isSidechain":false,"message":{"content":[{"type":"text","text":"ok"}]}}"#),
            own(r#"{"type":"user","sessionId":"@OWN@","timestamp":"2026-01-01T01:00:01.000Z","origin":{"kind":"task-notification"},"isSidechain":false,"message":{"content":"<task-notification>x</task-notification>"}}"#),
            own(r#"{"type":"user","sessionId":"@OWN@","timestamp":"2026-01-01T01:00:02.000Z","turnOrigin":"human","origin":{"kind":"human"},"isSidechain":false,"message":{"content":[{"type":"text","text":"<system-reminder>\n## The user forked this session from another session\n</system-reminder>\n\nwhat is X"}]}}"#),
            own(r#"{"type":"system","subtype":"stop_hook_summary","sessionId":"@OWN@","timestamp":"2026-01-01T01:00:08.000Z"}"#),
        ];
        // A side chat closed without typing: only untimed lines of its own
        let side_chat_closed = vec![
            own(r#"{"type":"custom-title","customTitle":"side chat","sessionId":"@OWN@"}"#),
            own(r#"{"type":"mode","mode":"normal","sessionId":"@OWN@"}"#),
        ];
        // A fork another session started: its own first prompt is the app's, naming the starter's notes folder
        let fork = vec![
            own(&format!(r#"{{"type":"user","sessionId":"@OWN@","timestamp":"2026-01-01T01:00:00.000Z","turnOrigin":"sdk","isSidechain":false,"message":{{"content":"<system-reminder>\n## You are a session started from another session\nnotes: /a/side-session-notes/{PARENT_HOST}\n</system-reminder>"}}}}"#)),
            own(&format!(r#"{{"type":"assistant","sessionId":"@OWN@","timestamp":"2026-01-01T01:00:05.000Z","isSidechain":false,"message":{{"content":[{{"type":"tool_use","name":"mcp__ccd_session__send_message","input":{{"session_id":"{PARENT_HOST}"}}}}]}}}}"#)),
        ];
        let first = |origin: Option<&str>, at: &str| FirstPrompt { turn_origin: origin.map(str::to_string), named_at_launch: false, session_start_at: None, at: at.into(), send_lines: vec![] };
        let typed = |scan: &PeerScan| scan.last_turn_starter.as_ref().map(|s| *s == TurnStarter::Typed);
        let names = |scan: &PeerScan| {
            let mut n: Vec<String> = scan.names.iter().map(|(name, _)| name.clone()).collect();
            n.sort();
            n.dedup();
            n
        };
        let cases: Vec<(&str, Vec<String>, Option<FirstPrompt>, Vec<&str>, Option<bool>)> = vec![
            ("side chat the user typed in", [copied.clone(), side_chat_typed].concat(), Some(first(None, "2026-01-01T01:00:01.000Z")), vec![], Some(true)),
            ("side chat closed without typing", [copied.clone(), side_chat_closed].concat(), None, vec![], None),
            ("fork started by another session", [copied.clone(), fork].concat(), Some(first(Some("sdk"), "2026-01-01T01:00:00.000Z")), vec![PARENT_HOST], None),
        ];
        for (name, lines, expected_first, expected_names, expected_typed) in cases {
            let path = dir.join(format!("{OWN}.jsonl"));
            std::fs::write(&path, lines.join("\n") + "\n").unwrap();
            let scan = scan_peer_names(path.to_str().unwrap(), 0).unwrap();
            assert_eq!(scan.first_prompt, expected_first, "{name}");
            assert_eq!(names(&scan), expected_names, "{name}");
            assert_eq!(typed(&scan), expected_typed, "{name}");
        }
        // The same copied lines in the parent's own transcript are all read, as before
        let path = dir.join(format!("{PARENT}.jsonl"));
        std::fs::write(&path, copied.join("\n") + "\n").unwrap();
        let scan = scan_peer_names(path.to_str().unwrap(), 0).unwrap();
        assert_eq!(scan.first_prompt, Some(FirstPrompt { named_at_launch: true, ..first(Some("human"), "2026-01-01T00:00:01.000Z") }));
        assert_eq!(names(&scan), vec![SIBLING, "sibling"]);
        assert_eq!(scan.last_turn_starter, Some(TurnStarter::Typed));
        // Lines without sessionId (older transcripts, tests) are read as the session's own
        let path = dir.join("no-ids.jsonl");
        let unmarked: Vec<String> = copied.iter().map(|l| l.replace(&format!(r#""sessionId":"{PARENT}","#), "").replace(&format!(r#","sessionId":"{PARENT}""#), "")).collect();
        std::fs::write(&path, unmarked.join("\n") + "\n").unwrap();
        assert_eq!(names(&scan_peer_names(path.to_str().unwrap(), 0).unwrap()), vec![SIBLING, "sibling"]);
        // A later scan from after the copy reads only what the fork wrote since
        let path = dir.join(format!("{OWN}.jsonl"));
        let copy_end = (copied.join("\n") + "\n").len() as u64;
        let late = own(&format!(r#"{{"type":"assistant","sessionId":"@OWN@","timestamp":"2026-01-01T02:00:00.000Z","isSidechain":false,"message":{{"content":[{{"type":"tool_use","name":"SendMessage","input":{{"to":"helper"}}}}]}}}}"#));
        std::fs::write(&path, [copied.clone(), vec![late]].concat().join("\n") + "\n").unwrap();
        assert_eq!(names(&scan_peer_names(path.to_str().unwrap(), copy_end).unwrap()), vec!["helper"]);
    }

    /// Whether the latest turn after the first prompt was started by a prompt the user typed (last_turn_starter is
    /// Typed), scene by scene: what a scan from the top reads, and what a later scan reads from after the first `from`
    /// lines (None: no prompt in that part, the previous answer stands)
    #[test]
    fn scan_peer_names_reads_who_started_the_latest_turn() {
        let dir = test_dir::TestDir::new("tomarigi-turn");
        // Lines as transcripts write them
        const DESKTOP_FIRST: &str = r#"{"type":"user","timestamp":"T0","turnOrigin":"sdk","message":{"content":"task"}}"#;
        const NAME: &str = r#"{"type":"agent-name","agentName":"c"}"#;
        const SESSION_START: &str = r#"{"type":"attachment","timestamp":"T0","attachment":{"hookEvent":"SessionStart"}}"#;
        const GHOSTTY_FIRST: &str = r#"{"type":"user","timestamp":"T0","turnOrigin":"human","origin":{"kind":"human"},"message":{"content":"task"}}"#;
        const TYPED: &str = r#"{"type":"user","timestamp":"T1","turnOrigin":"human","origin":{"kind":"human"},"message":{"content":"hi"}}"#;
        const TYPED_OLD: &str = r#"{"type":"user","timestamp":"T1","origin":{"kind":"human"},"message":{"content":"hi"}}"#;
        const PEER: &str = r#"{"type":"user","isMeta":true,"timestamp":"T2","turnOrigin":"peer","origin":{"kind":"peer","name":"p"},"message":{"content":"x"}}"#;
        const SIDE_EVENT: &str = r#"{"type":"user","timestamp":"T2","turnOrigin":"sdk","message":{"content":"<side-sessions-event>x"}}"#;
        const HOST_SYNTHETIC: &str = r#"{"type":"user","timestamp":"T2","turnOrigin":"host_synthetic","message":{"content":"x"}}"#;
        const TASK_TURN: &str = r#"{"type":"user","timestamp":"T2","turnOrigin":"task_notification","origin":{"kind":"task-notification"},"message":{"content":"<task-notification>x"}}"#;
        const TASK_MIDWORK: &str = r#"{"type":"attachment","timestamp":"T2","attachment":{"type":"queued_command","commandMode":"task-notification","origin":{"kind":"task-notification"},"prompt":"x"}}"#;
        const SUBAGENT_REPORT: &str = r#"{"type":"user","isMeta":true,"timestamp":"T2","turnOrigin":"peer","origin":{"kind":"peer","from":"a0000000000000001","senderTaskId":"a0000000000000001","handback":true},"message":{"content":"x"}}"#;
        const TURN_END: &str = r#"{"type":"system","subtype":"turn_duration","timestamp":"T3"}"#;
        const TASK_TRANSCRIPT_ONLY: &str = r#"{"type":"user","timestamp":"T4","origin":{"kind":"task-notification"},"promptSource":"system","queueTranscriptOnly":true,"message":{"role":"user","content":"<task-notification>x"}}"#;
        const TYPED_MIDWORK: &str = r#"{"type":"attachment","timestamp":"T2","attachment":{"type":"queued_command","commandMode":"prompt","origin":{"kind":"human"},"humanTurn":true,"prompt":"x"}}"#;
        const PEER_MIDWORK: &str = r#"{"type":"attachment","timestamp":"T2","attachment":{"type":"queued_command","origin":{"kind":"peer","name":"p"},"prompt":"x"}}"#;
        const TOOL_RESULT: &str = r#"{"type":"user","timestamp":"T2","turnOrigin":"human","message":{"content":[{"type":"tool_result","tool_use_id":"t","content":"x"}]}}"#;
        const META: &str = r#"{"type":"user","isMeta":true,"timestamp":"T2","turnOrigin":"system","message":{"content":"x"}}"#;
        const SIDECHAIN: &str = r#"{"type":"user","isSidechain":true,"timestamp":"T2","turnOrigin":"human","origin":{"kind":"human"},"message":{"content":"x"}}"#;
        const REPLY: &str = r#"{"type":"assistant","timestamp":"T3","message":{"content":[{"type":"text","text":"ok"}]}}"#;
        // (scene, lines, from top, (from, later scan))
        let scenes: Vec<(&str, Vec<&str>, Option<bool>, (usize, Option<bool>))> = vec![
            ("desktop: only its parent's task so far", vec![DESKTOP_FIRST, REPLY], None, (1, None)),
            ("desktop: the user typed and the turn ended", vec![DESKTOP_FIRST, TYPED, REPLY], Some(true), (1, Some(true))),
            ("desktop: then a turn started by its parent's message", vec![DESKTOP_FIRST, TYPED, REPLY, PEER, REPLY], Some(false), (3, Some(false))),
            ("desktop: a side-sessions-event starts the turn", vec![DESKTOP_FIRST, TYPED, REPLY, SIDE_EVENT, REPLY], Some(false), (3, Some(false))),
            ("desktop: a turn the app starts (host_synthetic)", vec![DESKTOP_FIRST, TYPED, REPLY, HOST_SYNTHETIC], Some(false), (3, Some(false))),
            // A turn its own background work starts goes on with the turn before it
            ("desktop: a task notification starts the turn", vec![DESKTOP_FIRST, TYPED, REPLY, TASK_TURN, REPLY], Some(true), (3, None)),
            ("desktop: its own subagent's report starts the turn", vec![DESKTOP_FIRST, TYPED, REPLY, SUBAGENT_REPORT, REPLY], Some(true), (3, None)),
            ("desktop: its parent's turn, then its own subagent's report", vec![DESKTOP_FIRST, TYPED, REPLY, PEER, REPLY, SUBAGENT_REPORT, REPLY], Some(false), (5, None)),
            ("desktop: only task notifications after its first prompt", vec![DESKTOP_FIRST, REPLY, TASK_TURN, REPLY], None, (2, None)),
            ("desktop: a task notification arrives while it works on a typed turn", vec![DESKTOP_FIRST, TYPED, TOOL_RESULT, TASK_MIDWORK, REPLY], Some(true), (1, Some(true))),
            ("ghostty: a notification written to the transcript only after the turn ended starts no turn", vec![NAME, SESSION_START, GHOSTTY_FIRST, REPLY, TYPED, REPLY, TURN_END, TASK_TRANSCRIPT_ONLY], Some(true), (6, None)),
            ("desktop: a later read sees only the notification while it works", vec![DESKTOP_FIRST, TYPED, TASK_MIDWORK, REPLY], Some(true), (2, None)),
            ("desktop: its parent's message arrives while it works on a typed turn", vec![DESKTOP_FIRST, TYPED, PEER_MIDWORK, REPLY], Some(true), (2, None)),
            ("desktop: tool results, meta lines and a subagent's lines don't start a turn", vec![DESKTOP_FIRST, PEER, TOOL_RESULT, META, SIDECHAIN], Some(false), (2, None)),
            ("desktop: the user typed into it while it worked on its parent's turn", vec![DESKTOP_FIRST, PEER, TOOL_RESULT, TYPED_MIDWORK, REPLY], Some(true), (2, Some(true))),
            ("desktop: typed into it while it worked, then its parent's next turn", vec![DESKTOP_FIRST, PEER, TYPED_MIDWORK, REPLY, PEER, REPLY], Some(false), (3, Some(false))),
            ("desktop: the user typed again after its parent's turn", vec![DESKTOP_FIRST, TYPED, PEER, REPLY, TYPED], Some(true), (4, Some(true))),
            ("an older transcript without turnOrigin, typed", vec![DESKTOP_FIRST, TYPED_OLD], Some(true), (1, Some(true))),
            ("ghostty: only its first prompt, which is human too", vec![NAME, SESSION_START, GHOSTTY_FIRST, REPLY], None, (3, None)),
            ("ghostty: the user typed in its pane", vec![NAME, SESSION_START, GHOSTTY_FIRST, REPLY, TYPED, REPLY], Some(true), (4, Some(true))),
            ("ghostty: then its parent's message", vec![NAME, SESSION_START, GHOSTTY_FIRST, TYPED, REPLY, PEER, REPLY], Some(false), (5, Some(false))),
            ("ghostty: the user typed into it while it worked on its parent's turn", vec![NAME, SESSION_START, GHOSTTY_FIRST, PEER, TYPED_MIDWORK, REPLY], Some(true), (4, Some(true))),
            ("ghostty: a task notification arrives while it works on a typed turn", vec![NAME, SESSION_START, GHOSTTY_FIRST, TYPED, TASK_MIDWORK, REPLY], Some(true), (4, None)),
        ];
        let typed = |scan: PeerScan| scan.last_turn_starter.map(|s| s == TurnStarter::Typed);
        for (i, (scene, lines, want, (from, want_later))) in scenes.iter().enumerate() {
            let path = dir.join(format!("{i}.jsonl"));
            std::fs::write(&path, lines.join("\n") + "\n").unwrap();
            let p = path.to_str().unwrap();
            assert_eq!(typed(scan_peer_names(p, 0).unwrap()), *want, "{scene}");
            let offset: usize = lines[..*from].iter().map(|l| l.len() + 1).sum();
            assert_eq!(typed(scan_peer_names(p, offset as u64).unwrap()), *want_later, "{scene} (later scan from line {from})");
        }
    }

    /// A session another session once sent a notice, whose next turn a third session's message started, and whose later
    /// turns its own subagents' reports and a task notification started (docs/design/watching.md "Watching"): the latest
    /// turn stays the third session's, a report arriving while it works isn't a sender, and the ledger still has each
    /// turn, the subagent's report started by something else, not by another session
    #[test]
    fn scan_peer_names_keeps_the_turn_its_own_background_work_goes_on_with() {
        let dir = test_dir::TestDir::new("tomarigi-own-work");
        const FIRST: &str = r#"{"type":"user","timestamp":"2026-01-01T00:00:00.000Z","turnOrigin":"human","origin":{"kind":"human"},"message":{"content":"task"}}"#;
        const NOTICE: &str = r#"{"type":"user","isMeta":true,"timestamp":"2026-01-01T00:01:00.000Z","turnOrigin":"peer","origin":{"kind":"peer","from":"uds:/tmp/cc-socks/301.sock","verifiedPeerPid":301,"name":"notifier"},"message":{"content":"done, go ahead"}}"#;
        const THIRD: &str = r#"{"type":"user","isMeta":true,"timestamp":"2026-01-01T00:02:00.000Z","turnOrigin":"peer","origin":{"kind":"peer","from":"uds:/tmp/cc-socks/302.sock","verifiedPeerPid":302,"name":"third"},"message":{"content":"report"}}"#;
        const REPORT: &str = r#"{"type":"user","isMeta":true,"timestamp":"2026-01-01T00:03:00.000Z","turnOrigin":"peer","origin":{"kind":"peer","from":"a0000000000000001","senderTaskId":"a0000000000000001","handback":true},"message":{"content":"[Subagent hand-back] x"}}"#;
        const REPORT_MIDWORK: &str = r#"{"type":"attachment","timestamp":"2026-01-01T00:03:05.000Z","attachment":{"type":"queued_command","origin":{"kind":"peer","from":"a0000000000000002","senderTaskId":"a0000000000000002","handback":true},"prompt":"x"}}"#;
        const TASK_TURN: &str = r#"{"type":"user","timestamp":"2026-01-01T00:04:00.000Z","turnOrigin":"task_notification","origin":{"kind":"task-notification"},"message":{"content":"<task-notification>x"}}"#;
        const REPLY: &str = r#"{"type":"assistant","timestamp":"2026-01-01T00:04:10.000Z","message":{"content":[{"type":"text","text":"ok"}]}}"#;
        let lines = [FIRST, REPLY, NOTICE, REPLY, THIRD, REPLY, REPORT, REPORT_MIDWORK, REPLY, TASK_TURN, REPLY];
        let path = dir.join("0.jsonl");
        std::fs::write(&path, lines.join("\n") + "\n").unwrap();
        let p = path.to_str().unwrap();
        let peer = |from: &str, pid: u64, name: &str| TurnStarter::Peer(PeerRef { name: Some(name.into()), pid: Some(pid), from: Some(from.into()) });
        let third = peer("uds:/tmp/cc-socks/302.sock", 302, "third");
        let turn = |at: &str, starter: Option<TurnStarter>| TurnSends { start_at: at.into(), starter, ..Default::default() };
        let top = scan_peer_names(p, 0).unwrap();
        assert_eq!(top.last_turn_starter, Some(third.clone()));
        assert!(top.turn_peers.is_empty());
        assert!(top.turn_started);
        assert_eq!(
            top.turn_sends,
            vec![
                turn("2026-01-01T00:00:00.000Z", None),
                turn("2026-01-01T00:01:00.000Z", Some(peer("uds:/tmp/cc-socks/301.sock", 301, "notifier"))),
                turn("2026-01-01T00:02:00.000Z", Some(third)),
                turn("2026-01-01T00:03:00.000Z", Some(TurnStarter::Other)),
                turn("2026-01-01T00:04:00.000Z", Some(TurnStarter::Other)),
            ]
        );
        // A later read of only the background work's turns leaves the previous latest turn as it was
        let offset: usize = lines[..6].iter().map(|l| l.len() + 1).sum();
        let later = scan_peer_names(p, offset as u64).unwrap();
        assert_eq!(later.last_turn_starter, None);
        assert!(later.turn_peers.is_empty());
        assert!(!later.turn_started);
    }

    /// What each turn sent to other sessions, in the shape of a child that asked its parent: its first prompt, a
    /// SendMessage to its parent, its reply, then the parent's answer starting the next turn. A later read that starts
    /// after the prompt gives the send as sent before its first turn start (lib/turn-sends.ts)
    #[test]
    fn scan_peer_names_reads_each_turns_sends() {
        let dir = test_dir::TestDir::new("tomarigi-turn-sends");
        const FIRST: &str = r#"{"type":"user","timestamp":"2026-01-01T00:00:00.000Z","turnOrigin":"human","origin":{"kind":"human"},"message":{"content":"担当: review"}}"#;
        const SEND: &str = r#"{"type":"assistant","timestamp":"2026-01-01T00:03:00.000Z","message":{"content":[{"type":"tool_use","id":"t1","name":"SendMessage","input":{"to":"hub-19","message":"決めてほしいこと"}}]}}"#;
        const REPLY: &str = r#"{"type":"assistant","timestamp":"2026-01-01T00:03:10.000Z","message":{"content":[{"type":"text","text":"確認したいこと（返事待ち）"}]}}"#;
        const ANSWER: &str = r#"{"type":"user","isMeta":true,"timestamp":"2026-01-01T00:03:15.000Z","turnOrigin":"peer","origin":{"kind":"peer","from":"uds:/tmp/cc-socks/111.sock","verifiedPeerPid":111,"name":"hub-19"},"message":{"content":"x"}}"#;
        let lines = [FIRST, SEND, REPLY, ANSWER];
        let path = dir.join("0.jsonl");
        std::fs::write(&path, lines.join("\n") + "\n").unwrap();
        let p = path.to_str().unwrap();
        let turn = |at: &str, sent: &[&str], starter: Option<TurnStarter>| TurnSends {
            start_at: at.into(),
            sent_to: sent.iter().map(|s| s.to_string()).collect(),
            starter,
            ..Default::default()
        };
        // The turn the first prompt starts has no starter; one started by a message names its sender
        let hub = || {
            Some(TurnStarter::Peer(PeerRef {
                name: Some("hub-19".into()),
                pid: Some(111),
                from: Some("uds:/tmp/cc-socks/111.sock".into()),
            }))
        };
        let top = scan_peer_names(p, 0).unwrap();
        assert_eq!(top.turn_sends, vec![turn("2026-01-01T00:00:00.000Z", &["hub-19"], None), turn("2026-01-01T00:03:15.000Z", &[], hub())]);
        assert!(top.sent_before_turn.is_empty());
        let later = scan_peer_names(p, (FIRST.len() + 1) as u64).unwrap();
        assert_eq!(later.turn_sends, vec![turn("2026-01-01T00:03:15.000Z", &[], hub())]);
        assert_eq!(later.sent_before_turn, vec!["hub-19".to_string()]);
    }

    /// A send whose tool result says it wasn't sent (success false, or an error) is told apart from one that went through,
    /// by the result read in the same part (sentToOf in lib/turn-sends.ts leaves the unsent one out)
    #[test]
    fn scan_peer_names_reads_which_sends_failed() {
        let dir = test_dir::TestDir::new("tomarigi-unsent");
        const FIRST: &str = r#"{"type":"user","timestamp":"2026-01-01T00:00:00.000Z","turnOrigin":"human","origin":{"kind":"human"},"message":{"content":"古い記述を消して"}}"#;
        const SEND1: &str = r#"{"type":"assistant","timestamp":"2026-01-01T00:01:00.000Z","message":{"content":[{"type":"tool_use","id":"s1","name":"SendMessage","input":{"to":"gone-peer","message":"消してください"}}]}}"#;
        const UNSENT: &str = r#"{"type":"user","timestamp":"2026-01-01T00:01:01.000Z","toolUseResult":{"success":false,"message":"No agent named 'gone-peer' is reachable."},"message":{"content":[{"tool_use_id":"s1","type":"tool_result","content":[{"type":"text","text":"{\"success\":false}"}]}]}}"#;
        const SEND2: &str = r#"{"type":"assistant","timestamp":"2026-01-01T00:02:00.000Z","message":{"content":[{"type":"tool_use","id":"s2","name":"SendMessage","input":{"to":"hub-19","message":"済みました"}}]}}"#;
        const SENT: &str = r#"{"type":"user","timestamp":"2026-01-01T00:02:01.000Z","toolUseResult":{"success":true,"message":"sent"},"message":{"content":[{"tool_use_id":"s2","type":"tool_result","content":[{"type":"text","text":"{\"success\":true}"}]}]}}"#;
        const SEND3: &str = r#"{"type":"assistant","timestamp":"2026-01-01T00:03:00.000Z","message":{"content":[{"type":"tool_use","id":"s3","name":"SendMessage","input":{"to":"bad"}}]}}"#;
        const ERRORED: &str = r#"{"type":"user","timestamp":"2026-01-01T00:03:01.000Z","message":{"content":[{"tool_use_id":"s3","type":"tool_result","is_error":true,"content":"InputValidationError"}]}}"#;
        const SEND4: &str = r#"{"type":"assistant","timestamp":"2026-01-01T00:04:00.000Z","message":{"content":[{"type":"tool_use","id":"s4","name":"SendMessage","input":{"to":"later-peer","message":"x"}}]}}"#;
        let lines = [FIRST, SEND1, UNSENT, SEND2, SENT, SEND3, ERRORED, SEND4];
        let path = dir.join("0.jsonl");
        std::fs::write(&path, lines.join("\n") + "\n").unwrap();
        let p = path.to_str().unwrap();
        let top = scan_peer_names(p, 0).unwrap();
        let strings = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(
            top.turn_sends,
            vec![TurnSends {
                start_at: "2026-01-01T00:00:00.000Z".into(),
                sent_to: strings(&["gone-peer", "hub-19", "bad", "later-peer"]),
                starter: None,
                unsent_to: strings(&["gone-peer", "bad"]),
                delivered_to: strings(&["hub-19"]),
            }]
        );
        // A read that starts after the turn's prompt gives them as before its first turn start
        let later = scan_peer_names(p, (FIRST.len() + 1) as u64).unwrap();
        assert_eq!(later.unsent_before_turn, strings(&["gone-peer", "bad"]));
        assert_eq!(later.delivered_before_turn, strings(&["hub-19"]));
    }

    /// Who started the latest turn and which sessions' messages arrived during it, read from lines shaped as Claude Code
    /// writes them: a message from another session that starts a turn (a meta user line, turnOrigin "peer", whose origin
    /// names the sender), one that arrives while it works (a queued_command attachment), a typed prompt, and the desktop
    /// app's own turn (docs/design/watching.md "Watching")
    #[test]
    fn scan_peer_names_reads_the_latest_turns_starter_and_senders() {
        let dir = test_dir::TestDir::new("tomarigi-starter");
        const FIRST: &str = r#"{"type":"user","timestamp":"T0","turnOrigin":"human","origin":{"kind":"human"},"promptSource":"typed","message":{"content":"go on"}}"#;
        const TYPED: &str = r#"{"type":"user","timestamp":"T1","turnOrigin":"human","origin":{"kind":"human"},"message":{"content":"hi"}}"#;
        const FROM_A: &str = r#"{"type":"user","isMeta":true,"timestamp":"T2","turnOrigin":"peer","origin":{"kind":"peer","from":"uds:/tmp/cc-socks/111.sock","verifiedPeerPid":111,"name":"a","fromMode":"prompting"},"message":{"content":"done, go ahead"}}"#;
        const FROM_C_MIDWORK: &str = r#"{"type":"attachment","timestamp":"T3","attachment":{"type":"queued_command","origin":{"kind":"peer","from":"uds:/tmp/cc-socks/333.sock","verifiedPeerPid":333,"name":"c"},"prompt":"report"}}"#;
        const FROM_A_MIDWORK: &str = r#"{"type":"attachment","timestamp":"T3","attachment":{"type":"queued_command","origin":{"kind":"peer","from":"uds:/tmp/cc-socks/111.sock","verifiedPeerPid":111,"name":"a"},"prompt":"one more"}}"#;
        const DESKTOP_TURN: &str = r#"{"type":"user","timestamp":"T2","turnOrigin":"sdk","message":{"content":"x"}}"#;
        const TYPED_MIDWORK: &str = r#"{"type":"attachment","timestamp":"T3","attachment":{"type":"queued_command","commandMode":"prompt","origin":{"kind":"human"},"humanTurn":true,"prompt":"x"}}"#;
        const REPLY: &str = r#"{"type":"assistant","timestamp":"T4","message":{"content":[{"type":"text","text":"ok"}]}}"#;
        let a = PeerRef { name: Some("a".into()), pid: Some(111), from: Some("uds:/tmp/cc-socks/111.sock".into()) };
        let c = PeerRef { name: Some("c".into()), pid: Some(333), from: Some("uds:/tmp/cc-socks/333.sock".into()) };
        // (scene, lines, starter and senders from the top, (from line, starter and senders of a later scan))
        type Want = (Option<TurnStarter>, Vec<PeerRef>);
        let scenes: Vec<(&str, Vec<&str>, Want, (usize, Want))> = vec![
            ("only the first prompt", vec![FIRST, REPLY], (None, vec![]), (1, (None, vec![]))),
            ("a turn started by a's message", vec![FIRST, REPLY, FROM_A, REPLY], (Some(TurnStarter::Peer(a.clone())), vec![]), (2, (Some(TurnStarter::Peer(a.clone())), vec![]))),
            ("a typed turn during which c's message arrives", vec![FIRST, REPLY, TYPED, FROM_C_MIDWORK, REPLY], (Some(TurnStarter::Typed), vec![c.clone()]), (3, (None, vec![c.clone()]))),
            ("a typed turn during which a's message arrives", vec![FIRST, TYPED, FROM_A_MIDWORK, REPLY], (Some(TurnStarter::Typed), vec![a.clone()]), (1, (Some(TurnStarter::Typed), vec![a.clone()]))),
            ("a message that arrived in an earlier turn doesn't stay", vec![FIRST, TYPED, FROM_A_MIDWORK, REPLY, TYPED, REPLY], (Some(TurnStarter::Typed), vec![]), (3, (Some(TurnStarter::Typed), vec![]))),
            ("the desktop app's own turn", vec![FIRST, FROM_A, REPLY, DESKTOP_TURN], (Some(TurnStarter::Other), vec![]), (3, (Some(TurnStarter::Other), vec![]))),
            ("the user types into it while it works, after a's message arrived in the turn", vec![FIRST, TYPED, FROM_A_MIDWORK, TYPED_MIDWORK, REPLY], (Some(TurnStarter::Typed), vec![a.clone()]), (2, (Some(TurnStarter::Typed), vec![a.clone()]))),
            ("a's turn, then the user types into it while it works", vec![FIRST, FROM_A, TYPED_MIDWORK, REPLY], (Some(TurnStarter::Typed), vec![]), (2, (Some(TurnStarter::Typed), vec![]))),
        ];
        for (i, (scene, lines, want, (from, want_later))) in scenes.iter().enumerate() {
            let path = dir.join(format!("{i}.jsonl"));
            std::fs::write(&path, lines.join("\n") + "\n").unwrap();
            let p = path.to_str().unwrap();
            let scan = scan_peer_names(p, 0).unwrap();
            assert_eq!((scan.last_turn_starter, scan.turn_peers), want.clone(), "{scene}");
            let offset: usize = lines[..*from].iter().map(|l| l.len() + 1).sum();
            let later = scan_peer_names(p, offset as u64).unwrap();
            assert_eq!((later.last_turn_starter, later.turn_peers), want_later.clone(), "{scene} (later scan from line {from})");
        }
        // A read with only the prompt typed while it worked says the turn didn't start there, so the senders before stay
        let path = dir.join("midwork.jsonl");
        let lines = [FIRST, TYPED, FROM_A_MIDWORK, TYPED_MIDWORK, REPLY];
        std::fs::write(&path, lines.join("\n") + "\n").unwrap();
        let p = path.to_str().unwrap();
        assert!(scan_peer_names(p, 0).unwrap().turn_started);
        let offset: usize = lines[..3].iter().map(|l| l.len() + 1).sum();
        let later = scan_peer_names(p, offset as u64).unwrap();
        assert_eq!((later.last_turn_starter, later.turn_peers, later.turn_started), (Some(TurnStarter::Typed), vec![], false));
        // A transcript that shrank below where the last read stopped is read again from the top, and the scan says so
        let shrunk = [FIRST, FROM_A, REPLY];
        std::fs::write(&path, shrunk.join("\n") + "\n").unwrap();
        let again = scan_peer_names(p, 10_000).unwrap();
        assert_eq!((again.start, again.last_turn_starter), (0, Some(TurnStarter::Peer(a.clone()))));
        assert_eq!(scan_peer_names(p, offset as u64).unwrap().start, offset as u64);
    }

    /// The start of a process is the same on every scan (names are numbered by it, docs/design/display-names.md)
    #[test]
    #[cfg(unix)]
    fn a_process_start_is_the_same_from_one_scan_to_the_next() {
        let mut child = Command::new("sleep").arg("30").spawn().unwrap();
        let pid = child.id();
        let first = process_starts(&[pid]);
        std::thread::sleep(std::time::Duration::from_millis(1_200));
        let second = process_starts(&[pid]);
        let running = running_pids(&[pid]);
        let tty = tty_processes_blocking();
        let _ = child.kill();
        let _ = child.wait();
        let start = *first.get(&pid).expect("sysinfo reads the start of a running process");
        assert_eq!(second.get(&pid), Some(&start));
        assert!(start <= crate::now_ms() as f64 && start > crate::now_ms() as f64 - 60_000.0);
        assert_eq!(running.map(|(alive, ok)| (alive.contains(&pid), ok)), Some((true, true)));
        // The tty listing reads every start the same way
        assert!(tty.processes.iter().filter(|p| p.pid == pid).all(|p| p.started_at_ms == Some(start)));
    }

    fn session(pid: u32, started_at: f64) -> LiveSession {
        serde_json::from_value(serde_json::json!({ "pid": pid, "sessionId": format!("s{pid}"), "startedAt": started_at }))
            .unwrap()
    }

    /// Whether a session is alive, and whether the run can be trusted, come from the liveness lookup only
    #[test]
    fn an_unreadable_process_start_changes_neither_alive_nor_reliable() {
        let running = |_: &[u32]| Some(([1, 2].into_iter().collect::<std::collections::HashSet<u32>>(), true));
        let all = || vec![session(1, 5_000.0), session(2, 5_000.0), session(3, 5_000.0)];
        let readable = alive_sessions(all(), 0, running, |_| [(1, 4_000.0), (2, 4_000.0)].into_iter().collect());
        let unreadable = alive_sessions(all(), 0, running, |_| HashMap::new());
        let pids = |scan: &LiveScan| scan.sessions.iter().map(|s| s.pid).collect::<Vec<_>>();
        assert_eq!((pids(&readable), readable.reliable), (vec![1, 2], true));
        assert_eq!((pids(&unreadable), unreadable.reliable), (vec![1, 2], true));
        assert_eq!(readable.sessions[0].proc_started_at, Some(4_000.0));
        assert_eq!(unreadable.sessions[0].proc_started_at, None);
    }

    /// A lookup that failed or timed out concludes nothing, whatever the starts are
    #[test]
    fn a_liveness_lookup_that_failed_removes_nothing_reliably() {
        let starts = |_: &[u32]| HashMap::from([(1, 4_000.0)]);
        let failed = alive_sessions(vec![session(1, 5_000.0)], 0, |_| None, starts);
        assert!(failed.sessions.is_empty() && !failed.reliable);
        let untrusted = alive_sessions(vec![session(1, 5_000.0)], 0, |_| Some((std::collections::HashSet::from([1]), false)), starts);
        assert!(untrusted.sessions.len() == 1 && !untrusted.reliable);
    }

    #[test]
    fn the_foreign_rule_is_one_for_lines_and_tool_marks() {
        assert!(!is_foreign_id(None, "a"));
        assert!(!is_foreign_id(Some("a"), "a"));
        assert!(is_foreign_id(Some("b"), "a"));
        let line = br#"{"type":"tool_use","timestamp":"t","sessionId":"b"}"#;
        assert_eq!(tool_mark_of(line, "a"), None);
        assert_eq!(tool_mark_of(line, "b"), Some("t".to_string()));
    }

    #[test]
    fn a_process_start_after_the_session_registered_is_another_process() {
        // Past the trust dialog 3 minutes after the process started
        assert_eq!(process_start_of(Some(1_000_000.0), Some(820_000.0)), Some(820_000.0));
        // A start rounded up by up to a second
        assert_eq!(process_start_of(Some(1_000_000.0), Some(1_000_900.0)), Some(1_000_900.0));
        // A pid reused by a process that started after the session's file was written
        assert_eq!(process_start_of(Some(1_000_000.0), Some(1_005_000.0)), None);
        assert_eq!(process_start_of(None, Some(1.0)), None);
        assert_eq!(process_start_of(Some(1.0), None), None);
    }

    #[test]
    fn live_sessions_do_not_read_a_process_start_from_the_file() {
        let s: LiveSession =
            serde_json::from_str(r#"{"pid":1,"sessionId":"a","startedAt":5,"procStartedAt":3}"#).unwrap();
        assert_eq!(s.proc_started_at, None);
    }

    #[test]
    #[cfg(unix)]
    fn ps_lines_keep_only_processes_with_a_tty() {
        let (pid, tty, command) = parse_ps_line("  4242 ttys010 /opt/homebrew/bin/opencode --model x").unwrap();
        assert_eq!((pid, tty.as_str(), command.as_str()), (4242, "ttys010", "/opt/homebrew/bin/opencode --model x"));
        assert!(parse_ps_line("  77 ??  /usr/sbin/cfprefsd agent").is_none());
        assert!(parse_ps_line(" 78 ttys001").is_none());
    }

    /// A shell started in a temp folder is found with that folder as its cwd, and a pid that has ended is missing
    #[test]
    #[cfg(unix)]
    fn process_cwds_and_alive_pids_follow_the_process() {
        let tmp = test_dir::TestDir::new("tomarigi-cwd");
        let dir = tmp.canonicalize().unwrap();
        let mut child = Command::new("sh").arg("-c").arg("exec sleep 600").current_dir(&dir).spawn().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(200));
        let scan = process_cwds_blocking(&[child.id()]);
        assert!(scan.reliable);
        assert_eq!(scan.cwds, vec![(child.id(), dir.to_string_lossy().into_owned())]);
        let pids = alive_pids_blocking(&[child.id()]);
        assert!(pids.reliable);
        assert_eq!(pids.alive, vec![child.id()]);

        child.kill().unwrap();
        child.wait().unwrap();
        let scan = process_cwds_blocking(&[child.id()]);
        assert!(scan.reliable);
        assert!(scan.cwds.is_empty());
        let pids = alive_pids_blocking(&[child.id()]);
        assert!(pids.reliable && pids.alive.is_empty());
    }

    #[test]
    fn a_background_command_counts_as_stopped_only_when_waiting_is_asked() {
        for (status, idle, waiting) in [
            (Some("idle"), true, true), (Some("shell"), false, true), (Some("busy"), false, false),
            (Some("waiting"), false, false), (None, false, false),
        ] {
            assert_eq!((stopped(status, false), stopped(status, true)), (idle, waiting), "{status:?}");
        }
    }

    #[test]
    fn close_codex_checks_shared_and_multiple_locks() {
        let thread = |id: &str, shared| CodexThread { pid: 10, thread_id: id.into(), shared };
        let mut scan = CodexLiveScan { reliable: true, threads: vec![thread("a", true)] };
        let title = |_| Some("one | app".to_string());
        assert!(codex_target(&scan, "a", None, title).is_none());
        assert!(codex_target(&scan, "a", Some(10), title).is_none());
        assert!(codex_target(&scan, "a", Some(11), |_| None).is_none());
        let target = codex_target(&scan, "a", Some(11), title).unwrap();
        assert_eq!(target.pid, 11);
        assert_eq!(target.conversation, Some((10, "one | app".into())));
        scan.threads = vec![thread("a", false), thread("b", false)];
        assert!(codex_target(&scan, "a", None, |_| None).is_none());
        assert_eq!(codex_target(&scan, "a", Some(11), title).unwrap().pid, 10);
        scan.threads.pop();
        assert!(codex_target(&scan, "a", None, |_| None).unwrap().conversation.is_none());
        scan.reliable = false;
        assert!(codex_target(&scan, "a", Some(11), title).is_none());
    }

    #[test]
    fn close_codex_requires_unique_thread_and_exact_rollout() {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE threads(id, name, cwd, rollout_path, archived);
            INSERT INTO threads VALUES ('a','one','/app','/a',0), ('b','one','/app','/b',1);").unwrap();
        assert_eq!(thread_title(&db, "a", "/app", "/a").as_deref(), Some("one | app"));
        assert!(thread_title(&db, "a", "/other/app", "/a").is_none());
        assert!(thread_title(&db, "a", "/app", "/b").is_none());
        assert!(thread_title(&db, "b", "/app", "/b").is_none());
        db.execute_batch("UPDATE threads SET archived=0").unwrap();
        assert!(thread_title(&db, "a", "/app", "/a").is_none());
    }

    /// A codex that has a thread open keeps its lock open. Once it exits the lock file stays but no longer counts
    /// (docs/design/removing-ended-birds.md "Removing birds of ended sessions")
    #[test]
    #[cfg(unix)]
    fn live_codex_threads_follows_the_process_holding_the_lock() {
        let dir = test_dir::TestDir::new("tomarigi-codex");
        let locks = dir.join("thread-writer-locks");
        std::fs::create_dir_all(&locks).unwrap();
        let held = "01a0ead5-4f95-7763-a6fe-2d9f9d8e7b0c";
        let stale = "01a0ead5-5023-76e0-ad34-c3651a23004f";
        for name in [format!("{held}.lock"), format!("{stale}.lock"), ".coordination.lock".to_string()] {
            std::fs::write(locks.join(name), "").unwrap();
        }
        let mut holder = Command::new("sh")
            .arg("-c")
            .arg(format!("exec 3<\"{}\"; exec sleep 600", locks.join(format!("{held}.lock")).display()))
            .spawn()
            .unwrap();
        std::thread::sleep(std::time::Duration::from_millis(200));

        let scan = live_codex_threads_blocking(dir.to_str().unwrap());
        assert!(scan.reliable);
        let found: Vec<(&str, u32)> = scan.threads.iter().map(|t| (t.thread_id.as_str(), t.pid)).collect();
        assert_eq!(found, vec![(held, holder.id())]);
        assert!(!scan.threads[0].shared);

        holder.kill().unwrap();
        holder.wait().unwrap();
        let scan = live_codex_threads_blocking(dir.to_str().unwrap());
        assert!(scan.reliable);
        assert!(scan.threads.is_empty());
        assert!(locks.join(format!("{held}.lock")).exists());

    }

    /// codex 0.163.0 TUIs share one `codex app-server`, which holds every thread's lock
    #[test]
    #[cfg(unix)]
    fn live_codex_threads_marks_locks_held_by_the_shared_app_server() {
        let dir = test_dir::TestDir::new("tomarigi-codex-server");
        let locks = dir.join("thread-writer-locks");
        std::fs::create_dir_all(&locks).unwrap();
        let held = "01a156c9-cc30-70f3-a3c5-c4c883e914b1";
        std::fs::write(locks.join(format!("{held}.lock")), "").unwrap();
        let mut server = Command::new("bash")
            .arg("-c")
            .arg(format!(
                "exec 3<\"{}\"; exec -a 'codex app-server --listen unix:// --managed-daemon' sleep 600",
                locks.join(format!("{held}.lock")).display()
            ))
            .spawn()
            .unwrap();
        std::thread::sleep(std::time::Duration::from_millis(200));

        let scan = live_codex_threads_blocking(dir.to_str().unwrap());
        server.kill().unwrap();
        server.wait().unwrap();
        assert!(scan.reliable);
        let found: Vec<(&str, u32, bool)> = scan.threads.iter().map(|t| (t.thread_id.as_str(), t.pid, t.shared)).collect();
        assert_eq!(found, vec![(held, server.id(), true)]);
    }

    #[test]
    fn app_server_is_an_argument_not_a_substring() {
        assert!(is_app_server("/Users/me/.codex/packages/app-server-daemon/releases/0.163.0/bin/codex app-server --listen unix://"));
        assert!(!is_app_server("/Users/me/.codex/packages/app-server-daemon/releases/0.163.0/bin/codex"));
        assert!(!is_app_server("codex resume"));
        assert!(!is_app_server("codex -c key=value -- explain app-server behavior"));
    }

    #[test]
    fn live_codex_threads_without_the_lock_folder_is_reliable_and_empty() {
        let scan = live_codex_threads_blocking("/nonexistent/tomarigi-codex");
        assert!(scan.reliable);
        assert!(scan.threads.is_empty());
    }
}
