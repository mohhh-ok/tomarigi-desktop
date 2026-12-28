// Reports whose session said that it can already be closed (docs/design/close-requests.md "Reports from a session that
// can already be closed"): what state such a report has, and whether its session still waits only on it when the user
// presses. None of the forms read here is a public one: anything not in a known form ends in no press
use crate::focus::close::{Look, Pane};
use crate::liveness::PaneProcess;
use report_core::private_fs::{read_json, write_private};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// How long a session may take to finish the turn that sent the report before the user is told to close it by hand
const SETTLE_MS: u64 = 60_000;
/// How long who sent it is looked for
const SENDER_LOOK_MS: u64 = 30_000;
/// The waiting command goes with the pane, while Claude Code lives on up to 13 s: until then nobody has stopped waiting
const WAITER_GONE_HOLD_MS: u64 = 20_000;
/// How long a terminal may take to close a pane
const CLOSE_WAIT: Duration = Duration::from_secs(5);
const CLOSE_LOOK_EVERY: Duration = Duration::from_millis(200);
const INPUT_SETTLE: Duration = Duration::from_secs(1);
/// How much of a transcript's end is read
const TAIL_BYTES: u64 = 4 * 1024 * 1024;
// In the report's folder, so they hold over a restart and go with it
const MOVED_ON_FILE: &str = "moved-on";
const WAITED_FILE: &str = "waited";

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum Closable {
    Checking,
    Ready,
    PermissionAsk,
    PermissionRefused,
    ByHand,
    MovedOn,
}

/// What only the page knows of the session's bird (`reports_closable_seen`)
#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Seen {
    root: String,
    path: String,
    size: u64,
    modified: u64,
    jump_pid: Option<u32>,
    /// `startedAgainAt` (src/lib/sessions-for-reports.ts)
    started_again_at: u64,
    said_at: u64,
    wake_pending: bool,
    codex_child: bool,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) enum Told {
    #[default]
    Nothing,
    NoBird,
    Bird(Seen),
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) enum Sender {
    #[default]
    Unknown,
    Session,
    Subagent,
}

/// What is kept for a report with the flag, beside its entry
#[derive(Debug, Clone, Default)]
pub(crate) struct Flagged {
    pub(crate) told: Told,
    sender: Sender,
    /// When it was first seen waiting only on the report
    waited_at: Option<u64>,
    /// The session's process and its start: gone, the session was closed or ended
    process: Option<(u32, String)>,
    /// The process the bird jumps to, kept while `process` isn't known: a Codex conversation on a shared server whose
    /// name can't tell its pane. It can be another session's, so its end counts only once the bird is gone too
    jumped_to: Option<(u32, String)>,
    pane: Option<Pane>,
    /// The terminal app that macOS hasn't let this app control
    terminal: Option<u32>,
    moved_on: bool,
    waiter_gone_at: Option<u64>,
}

/// A report to look at, copied out of the state so that nothing here runs under its lock
#[derive(Clone)]
pub(crate) struct Job {
    pub(crate) id: String,
    pub(crate) folder: PathBuf,
    pub(crate) agent: String,
    pub(crate) session: String,
    pub(crate) source: String,
    pub(crate) sent_at: u64,
    pub(crate) waiter: u32,
    pub(crate) from_chick: bool,
    pub(crate) flagged: Flagged,
}

#[derive(Debug)]
pub(crate) struct Found {
    sender: Sender,
    waiting: bool,
    look: Look,
    process: Option<(u32, String)>,
    jumped_to: Option<(u32, String)>,
}

impl Flagged {
    /// Of a report whose meta.json has the flag
    pub(crate) fn of(meta: &Value, folder: &Path) -> Option<Flagged> {
        (meta["closable"] == true).then(|| Flagged {
            moved_on: folder.join(MOVED_ON_FILE).exists(),
            waited_at: read_json(&folder.join(WAITED_FILE)).and_then(|v| v.as_u64()),
            ..Flagged::default()
        })
    }

    /// Something new was started since the report was sent (F5). True the first time
    fn started_again(&self, agent: &str, sent_at: u64) -> bool {
        let Told::Bird(seen) = &self.told else { return false };
        // A notice Claude Code writes as a meta line of its own starts a turn that no other time has. Codex writes while
        // it waits
        let spoke = agent == "claude" && self.waited_at.is_some_and(|at| seen.said_at > at);
        seen.started_again_at > sent_at || spoke
    }

    fn move_on(&mut self, folder: &Path) {
        if !self.moved_on {
            self.moved_on = true;
            write_private(&folder.join(MOVED_ON_FILE), "").ok();
        }
    }

    /// Another report came from the session after this one (F8)
    pub(crate) fn another_came(&mut self, folder: &Path) {
        self.move_on(folder);
    }

    /// Takes in what was found, and gives the state the window shows; None for an ordinary report
    pub(crate) fn settle(&mut self, found: Option<Found>, agent: &str, sent_at: u64, now: u64, folder: &Path) -> Option<Closable> {
        let mut waiting = false;
        let mut look = Look::Nothing;
        if let Some(f) = found {
            if f.sender != Sender::Unknown {
                self.sender = f.sender;
            }
            waiting = f.waiting;
            look = f.look;
            if self.process.is_none() {
                self.process = f.process;
            }
            if f.jumped_to.is_some() {
                self.jumped_to = f.jumped_to;
            }
        }
        self.pane = None;
        self.terminal = None;
        let age = now.saturating_sub(sent_at);
        if self.sender == Sender::Subagent {
            return None;
        }
        // A session as new as its report has no bird yet either
        if self.sender == Sender::Unknown && !self.moved_on && age < SENDER_LOOK_MS {
            return None;
        }
        if self.started_again(agent, sent_at) {
            self.move_on(folder);
        }
        if self.moved_on {
            return Some(Closable::MovedOn);
        }
        if self.sender == Sender::Unknown || self.told == Told::NoBird {
            return Some(Closable::ByHand);
        }
        if !waiting {
            return Some(if age < SETTLE_MS { Closable::Checking } else { Closable::ByHand });
        }
        if self.waited_at.is_none() {
            self.waited_at = Some(now);
            write_private(&folder.join(WAITED_FILE), &now.to_string()).ok();
        }
        Some(match look {
            Look::Found(pane) => {
                self.pane = Some(pane);
                Closable::Ready
            }
            Look::Permission { app, refused } => {
                self.terminal = Some(app);
                if refused { Closable::PermissionRefused } else { Closable::PermissionAsk }
            }
            Look::Nothing => Closable::ByHand,
        })
    }

    /// The page saw the session start on something new: the press goes at once, not at the next look
    pub(crate) fn told_of_new_work(&mut self, agent: &str, sent_at: u64, folder: &Path) -> bool {
        if self.sender != Sender::Session || self.moved_on || !self.started_again(agent, sent_at) {
            return false;
        }
        self.move_on(folder);
        true
    }

    /// Whether the session was closed or ended, with nothing lost by it (F6): never with something written, or for a
    /// session that has moved on, whose report is withdrawn as any other
    pub(crate) fn session_ended(&self, writing: bool, alive: impl Fn(u32, &str) -> bool) -> bool {
        let ended = |p: &Option<(u32, String)>| p.as_ref().is_some_and(|(pid, start)| !alive(*pid, start));
        let by_bird = self.process.is_none() && self.told == Told::NoBird && ended(&self.jumped_to);
        !writing && self.holds() && (ended(&self.process) || by_bird)
    }

    fn holds(&self) -> bool {
        !self.moved_on && self.sender != Sender::Subagent
    }

    /// Whether a report whose waiting command is gone is held a moment, as the session may be on its way out
    pub(crate) fn hold_withdrawal(&mut self, writing: bool, now: u64) -> bool {
        if writing || !self.holds() || self.process.is_none() {
            return false;
        }
        now.saturating_sub(*self.waiter_gone_at.get_or_insert(now)) < WAITER_GONE_HOLD_MS
    }

    #[cfg(test)]
    pub(crate) fn set_process(&mut self, pid: u32) {
        self.process = Some((pid, String::new()));
    }

    #[cfg(test)]
    pub(crate) fn set_sent_by_the_session(&mut self) {
        self.sender = Sender::Session;
    }

    pub(crate) fn terminal(&self) -> Option<u32> {
        self.terminal
    }
}

/// The reply a command that outlived its session gets. `read` only with the user's press: a session ended by itself or by
/// hand says nothing about its report
pub(crate) fn closed_reply(pressed: bool) -> Value {
    let mut reply = serde_json::json!({ "status": "sent", "sessionClosed": true, "comments": [], "note": "" });
    if pressed {
        reply["read"] = true.into();
    }
    reply
}

/// Reads everything about the session anew
pub(crate) fn look(job: &Job) -> Found {
    read(job, None, &|| true)
}

/// The user's press: reads everything again, closes the pane only when it is still the one found before, and waits to
/// see it gone. `current`: the report itself can still be ended this way
pub(crate) fn close(job: &Job, current: &dyn Fn() -> bool) -> bool {
    let Some(pane) = &job.flagged.pane else { return false };
    if job.flagged.moved_on || !current() {
        return false;
    }
    let closes = |pane: &Pane| matches!(read(job, Some(pane), current).look, Look::Found(_));
    if !closes(pane) {
        let look = || match read(job, None, current).look {
            Look::Found(pane) => Some(pane),
            _ => None,
        };
        let Some(now) = settled_after_input(pane, look, || std::thread::sleep(INPUT_SETTLE)) else { return false };
        if !closes(&now) {
            return false;
        }
    }
    wait_until_gone(|| pane.gone(), CLOSE_WAIT, CLOSE_LOOK_EVERY)
}

/// The pane as it is now, when the only thing that changed since it was found is its terminal's last input, and that has
/// stopped. Leaving the pane for the report window is input too: Codex has its terminal report the focus
fn settled_after_input(found: &Pane, mut look: impl FnMut() -> Option<Pane>, wait: impl FnOnce()) -> Option<Pane> {
    let first = look().filter(|now| found.differs_only_in_input(now))?;
    wait();
    look().filter(|now| *now == first)
}

fn wait_until_gone(gone: impl Fn() -> Option<bool>, within: Duration, every: Duration) -> bool {
    let started = std::time::Instant::now();
    loop {
        if gone() == Some(true) {
            return true;
        }
        if started.elapsed() >= within {
            return false;
        }
        std::thread::sleep(every);
    }
}

fn read(job: &Job, expected: Option<&Pane>, current: &dyn Fn() -> bool) -> Found {
    let start = |pid: u32| Some((pid, report_core::process::start_time(pid)?));
    let mut found = Found { sender: job.flagged.sender, waiting: false, look: Look::Nothing, process: None, jumped_to: None };
    if job.agent == "claude" && job.flagged.process.is_none() {
        found.process = crate::focus::terminal_up_from(job.waiter).and_then(start);
    }
    let Told::Bird(seen) = &job.flagged.told else { return found };
    if found.sender == Sender::Unknown {
        found.sender = sender_of(job, seen);
    }
    if job.flagged.process.is_none() {
        found.jumped_to = seen.jump_pid.and_then(start);
    }
    let process = || {
        crate::liveness::pane_process(&job.agent, &seen.root, &job.session, seen.jump_pid, &seen.path, true)
    };
    let Some(target) = process() else { return found };
    let codex_unknown = job.agent == "codex" && job.flagged.process.is_none();
    if codex_unknown && runs_the_conversation(&target) {
        found.process = start(target.pid);
    }
    found.waiting = waits_only_on_it(job, seen, &target);
    if !found.waiting || found.sender != Sender::Session {
        return found;
    }
    found.look = crate::focus::close::look(
        &target,
        job.sent_at,
        expected,
        true,
        || expected.is_none() || (process().as_ref() == Some(&target) && waits_only_on_it(job, seen, &target)),
        || expected.is_none() || (unchanged(&job.agent, seen) && current()),
    );
    // The pane's title has told that the process shows this conversation
    if codex_unknown && matches!(found.look, Look::Found(_)) {
        found.process = start(target.pid);
    }
    found
}

/// Whether a Codex process is the conversation's own. On a shared server it is the one the bird jumps to, which can be
/// another session's: taken for this one's, its end would take away a report nobody has read
fn runs_the_conversation(target: &PaneProcess) -> bool {
    target.conversation.as_ref().is_none_or(|(holder, _)| *holder == target.pid)
}

/// Whether the session itself sent the report, or a subagent, which has its session's id and processes (F9)
fn sender_of(job: &Job, seen: &Seen) -> Sender {
    if job.from_chick || seen.codex_child {
        return Sender::Subagent;
    }
    let sender = match job.agent.as_str() {
        "claude" => crate::liveness::stdout_file(job.waiter)
            .and_then(|out| claude_sender(&task_of(&out)?, &crate::expand(&seen.path))),
        "codex" => crate::session_db::open_codex_state(&seen.root).and_then(|db| {
            let child: bool = db
                .query_row("SELECT EXISTS (SELECT 1 FROM thread_spawn_edges WHERE child_thread_id=?1)", [&job.session], |r| r.get(0))
                .ok()?;
            Some(if child { Sender::Subagent } else { Sender::Session })
        }),
        _ => None,
    };
    sender.unwrap_or_default()
}

/// The task id in a background command's output file, `…/tasks/<task id>.output`
fn task_of(output: &str) -> Option<String> {
    let path = Path::new(output);
    let id = path.file_name()?.to_str()?.strip_suffix(".output")?;
    (path.parent()?.file_name()? == "tasks" && report_core::plain_session_id(id)).then(|| id.to_string())
}

/// Whose transcript has the background command: the session's own, or a subagent's beside it
fn claude_sender(task: &str, transcript: &Path) -> Option<Sender> {
    let mark = format!("\"backgroundTaskId\":\"{task}\"");
    let has = |path: &Path| tail(path, TAIL_BYTES).is_some_and(|t| t.text.contains(&mark));
    if has(transcript) {
        return Some(Sender::Session);
    }
    let files = fs::read_dir(transcript.with_extension("").join("subagents")).ok()?;
    let by_subagent = files.flatten().map(|f| f.path()).filter(|p| p.extension().is_some_and(|e| e == "jsonl")).any(|p| has(&p));
    by_subagent.then_some(Sender::Subagent)
}

fn waits_only_on_it(job: &Job, seen: &Seen, target: &PaneProcess) -> bool {
    match job.agent.as_str() {
        "claude" => !seen.wake_pending && command_lines().is_some_and(|ps| only_the_send_runs(&ps, target.pid, job.waiter)),
        "codex" => {
            tail(&crate::expand(&seen.path), TAIL_BYTES).is_some_and(|t| codex_waits(&t, job.sent_at, &job.source))
                && crate::session_db::open_codex_state(&seen.root).is_some_and(|db| no_child_runs(&db, &job.session))
        }
        _ => false,
    }
}

// ---- Claude Code ----

/// `ps -axww -o pid=,ppid=,command=`. None where there is no ps (Windows)
fn command_lines() -> Option<String> {
    let mut cmd = std::process::Command::new("ps");
    cmd.args(["-axww", "-o", "pid=,ppid=,command="]);
    let out = crate::liveness::output_with_timeout(&mut cmd, Duration::from_secs(2))?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// Whether the only thing Claude Code runs in the background is the command that waits on the report. Every background
/// command and Monitor is a direct child that sources a shell snapshot; MCP servers and hooks' helpers don't
fn only_the_send_runs(ps: &str, session: u32, waiter: u32) -> bool {
    let rows: std::collections::HashMap<u32, (u32, &str)> = ps
        .lines()
        .filter_map(|l| {
            let (pid, rest) = l.trim_start().split_once(char::is_whitespace)?;
            let (ppid, command) = rest.trim_start().split_once(char::is_whitespace)?;
            Some((pid.parse().ok()?, (ppid.parse().ok()?, command)))
        })
        .collect();
    let running: Vec<u32> =
        rows.iter().filter(|(_, (ppid, command))| *ppid == session && command.contains("/shell-snapshots/")).map(|(pid, _)| *pid).collect();
    let [only] = running[..] else { return false };
    let mut at = waiter;
    // A chain is never longer than the list
    for _ in 0..rows.len() {
        if at == only {
            return true;
        }
        let Some((parent, _)) = rows.get(&at) else { return false };
        at = *parent;
    }
    false
}

// ---- Codex ----

/// Whether the rollout says that Codex waits in the turn that sent the report, on that one command
fn codex_waits(tail: &Tail, sent_at: u64, source: &str) -> bool {
    let mut running = None;
    let mut last_call = None;
    let mut reaches_the_send = tail.whole;
    for line in tail.text.lines() {
        if !reaches_the_send {
            reaches_the_send = line_time(line).is_some_and(|t| t <= sent_at);
        }
        let interesting = ["command_sessions>", "\"task_complete\"", "\"turn_aborted\"", "tool_call\"", "function_call\""];
        if !interesting.iter().any(|m| line.contains(m)) {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
        let since = line_time(line).is_some_and(|t| t > sent_at);
        let p = &v["payload"];
        match (v["type"].as_str(), p["type"].as_str()) {
            (Some("event_msg"), Some("task_complete" | "turn_aborted")) if since => return false,
            (Some("response_item"), Some("message")) if since && p["role"] == "developer" => {
                if let Some(n) = running_commands(&p["content"]) {
                    running = Some(n);
                }
            }
            (Some("response_item"), Some("function_call" | "custom_tool_call")) => last_call = Some(p.clone()),
            _ => {}
        }
    }
    reaches_the_send && running == Some(1) && last_call.is_some_and(|c| only_waits(&c) || ran_the_send(&c, source))
}

/// The number of running commands a `<command_sessions>` message lists: `running 58938 88343 (in use) | exited; …`. None
/// for another message; a form not known counts as several
fn running_commands(content: &Value) -> Option<usize> {
    let text = content.as_array()?.iter().find_map(|c| c["text"].as_str().filter(|t| t.contains("<command_sessions>")))?;
    let inside = text.split_once("<command_sessions>")?.1.split_once("</command_sessions>")?.0.trim();
    // `… | 3 omitted`: a long list is cut, and what was left out may be running
    if inside.contains("omitted") {
        return Some(usize::MAX);
    }
    let Some(list) = inside.strip_prefix("running ") else {
        return Some(if inside == "none" || inside.starts_with("exited") { 0 } else { usize::MAX });
    };
    let list = list.split('|').next().unwrap_or_default().replace("(in use)", " ");
    let known = list.split_whitespace().all(|w| w.bytes().all(|b| b.is_ascii_digit()));
    Some(if known { list.split_whitespace().count() } else { usize::MAX })
}

/// The tools a script given to `exec` calls. None when it reaches them in another way
fn tools_called(script: &str) -> Option<Vec<&str>> {
    if script.contains("tools[") {
        return None;
    }
    let name = |rest: &str| rest.find(|c: char| !c.is_ascii_alphanumeric() && c != '_').unwrap_or(rest.len());
    Some(script.split("tools.").skip(1).map(|rest| &rest[..name(rest)]).collect())
}

fn only_waits(call: &Value) -> bool {
    match call["name"].as_str() {
        Some("wait" | "write_stdin") => true,
        Some("exec") => call["input"]
            .as_str()
            .and_then(tools_called)
            .is_some_and(|tools| !tools.is_empty() && tools.iter().all(|t| *t == "write_stdin")),
        _ => false,
    }
}

fn ran_the_send(call: &Value, source: &str) -> bool {
    let file = source.rsplit(['/', '\\']).next().unwrap_or(source);
    let text = call["input"].as_str().or(call["arguments"].as_str()).unwrap_or_default();
    let only_commands = match call["name"].as_str() {
        Some("exec") => tools_called(text).is_some_and(|tools| tools.iter().all(|t| matches!(*t, "exec_command" | "write_stdin"))),
        Some("exec_command") => true,
        _ => false,
    };
    only_commands && !file.is_empty() && text.contains("--closable") && text.contains(file)
}

/// Whether none of the session's child agents, nor theirs, is in a turn. One that can't be read counts as running
fn no_child_runs(db: &rusqlite::Connection, session: &str) -> bool {
    let paths = || -> rusqlite::Result<Vec<Option<String>>> {
        let mut q = db.prepare(
            "WITH RECURSIVE kids(id) AS (
               SELECT child_thread_id FROM thread_spawn_edges WHERE parent_thread_id=?1
               UNION SELECT e.child_thread_id FROM thread_spawn_edges e JOIN kids k ON e.parent_thread_id=k.id)
             SELECT t.rollout_path FROM kids LEFT JOIN threads t ON t.id=kids.id",
        )?;
        let rows = q.query_map([session], |r| r.get(0))?;
        rows.collect()
    };
    paths().is_ok_and(|all| all.iter().all(|p| p.as_deref().is_some_and(|p| turn_ended(&crate::expand(p)))))
}

/// Whether the last turn in a rollout has ended. Its end is at the end of the file, so little is read first
fn turn_ended(rollout: &Path) -> bool {
    for bytes in [64 * 1024, TAIL_BYTES] {
        let Some(t) = tail(rollout, bytes) else { return false };
        let last = t.text.lines().rev().find_map(|line| {
            if !["\"task_started\"", "\"task_complete\"", "\"turn_aborted\""].iter().any(|m| line.contains(m)) {
                return None;
            }
            let v: Value = serde_json::from_str(line).ok()?;
            let kind = v["payload"]["type"].as_str().filter(|_| v["type"] == "event_msg")?;
            ["task_started", "task_complete", "turn_aborted"].contains(&kind).then(|| kind != "task_started")
        });
        if last.is_some() || t.whole {
            return last == Some(true);
        }
    }
    false
}

/// Whether the transcript is as the page read it. Codex writes while it waits, so lines that only wait may have come
fn unchanged(agent: &str, seen: &Seen) -> bool {
    let path = crate::expand(&seen.path);
    if crate::liveness::as_read(&path, seen.size, seen.modified) {
        return true;
    }
    let Ok(meta) = fs::metadata(&path) else { return false };
    agent == "codex" && meta.len() > seen.size && meta.len() - seen.size <= TAIL_BYTES && {
        let mut text = Vec::new();
        let read = fs::File::open(&path)
            .and_then(|mut f| f.seek(SeekFrom::Start(seen.size)).and_then(|_| f.read_to_end(&mut text)));
        read.is_ok() && only_waiting_lines(&String::from_utf8_lossy(&text))
    }
}

fn only_waiting_lines(text: &str) -> bool {
    text.lines().filter(|l| !l.trim().is_empty()).all(|line| {
        // A line half written is one not known yet
        let Ok(v) = serde_json::from_str::<Value>(line) else { return false };
        let p = &v["payload"];
        match (v["type"].as_str(), p["type"].as_str()) {
            (Some("token_usage_record" | "world_state"), _) => true,
            (Some("event_msg"), Some(kind)) => matches!(kind, "token_count" | "item_completed" | "agent_message" | "agent_reasoning"),
            (Some("response_item"), Some("function_call" | "custom_tool_call")) => only_waits(p),
            (Some("response_item"), Some("reasoning" | "function_call_output" | "custom_tool_call_output")) => true,
            (Some("response_item"), Some("message")) => p["role"] == "assistant" || p["role"] == "developer",
            _ => false,
        }
    })
}

// ---- Files ----

struct Tail {
    text: String,
    /// The file from its start
    whole: bool,
}

/// The end of a file, from the start of a line
fn tail(path: &Path, bytes: u64) -> Option<Tail> {
    let mut f = fs::File::open(path).ok()?;
    let from = f.metadata().ok()?.len().saturating_sub(bytes);
    f.seek(SeekFrom::Start(from)).ok()?;
    let mut raw = Vec::new();
    f.take(bytes).read_to_end(&mut raw).ok()?;
    let text = String::from_utf8_lossy(&raw).into_owned();
    if from == 0 {
        return Some(Tail { text, whole: true });
    }
    Some(Tail { text: text.split_once('\n').map(|(_, rest)| rest.to_string()).unwrap_or_default(), whole: false })
}

/// The `timestamp` a rollout's line starts with, `{"timestamp":"2026-12-26T05:02:51.048Z",…`, in ms since the epoch
fn line_time(line: &str) -> Option<u64> {
    let stamp = line.strip_prefix("{\"timestamp\":\"")?.split('"').next()?.strip_suffix('Z')?;
    let (date, time) = stamp.split_once('T')?;
    let mut d = date.split('-').map(|n| n.parse::<i64>().ok());
    let (y, m, day) = (d.next()??, d.next()??, d.next()??);
    let (clock, fraction) = time.split_once('.').unwrap_or((time, "0"));
    let mut c = clock.split(':').map(|n| n.parse::<i64>().ok());
    let (h, min, s) = (c.next()??, c.next()??, c.next()??);
    let ms: i64 = format!("{fraction:0<3}").get(..3)?.parse().ok()?;
    // Days since the epoch of a date of the Gregorian calendar, years counted from March
    let (y, m) = if m <= 2 { (y - 1, m + 9) } else { (y, m - 3) };
    let days = 365 * y + y / 4 - y / 100 + y / 400 + (153 * m + 2) / 5 + day - 1 - 719_468;
    u64::try_from((((days * 24 + h) * 60 + min) * 60 + s) * 1000 + ms).ok()
}

#[cfg(test)]
#[path = "report_closable_tests.rs"]
mod tests;
