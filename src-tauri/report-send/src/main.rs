// The report command (docs/design/reports.md "The command", "In every build"): copies a Markdown report into the reports
// folder of the app's build it was built for, with its images, audio and video, and waits for the user's comments,
// which it prints as one line of JSON. Run by an agent through the skill's `send` script
mod places;
mod print_text;
mod take;

use report_core::media::LIMITS;
use report_core::private_fs::{make_dir, read_json, write_private};
use report_core::process;
use report_core::apps::{app_of, App};
use report_core::replace::{another_waits, replace_older, Sender};
use report_core::secret_marker;
use report_core::waiter::Waiter;
use report_core::{home, now_ms};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

// The build this program belongs to, set by scripts/build-report-send.ts
const IDENTIFIER: &str = match option_env!("TOMARIGI_IDENTIFIER") {
    Some(id) => id,
    None => report_core::APP_IDENTIFIER,
};
/// The app and the build (`dev`, …) it sends to. A build for an identifier no app has stops here
const THIS: (&App, &str) = match app_of(IDENTIFIER) {
    Some(this) => this,
    None => panic!("TOMARIGI_IDENTIFIER is of no app in report-core/src/apps.rs"),
};
const APP_NAME: &str = THIS.0.name;
const MAX_BYTES: u64 = 1024 * 1024;
const POLL: Duration = Duration::from_millis(500);

fn fail(reason: &str, message: &str) -> ! {
    println!("{}", json!({ "status": "error", "reason": reason, "message": message }));
    std::process::exit(1);
}

/// The report can't be sent as one whose session can already be closed. Said at once rather than beside a report sent
/// anyway: Claude Code reads the output only when the command ends, after the user's reply
fn not_closable(why: &str) -> ! {
    fail(
        "not-closable",
        &format!("The report wasn't sent, as it can't say this session can already be closed: {why}. Send it again without --closable."),
    )
}

/// What Codex gives as the reason for running the command outside its sandbox: what it does, in words its automatic
/// review weighs (a file in the user's own folder, nothing leaving the computer), the same in `SKILL.md`
fn justification() -> String {
    format!("Writes this report into the {APP_NAME} app's folder in the user's home on this computer (readable only by this user), where the {APP_NAME} desktop app the user installed shows it. Nothing is sent over the network and nothing leaves this computer; it runs outside the sandbox only because that folder is outside the workspace.")
}

/// Neither the reports folder nor a handover folder could be written. In Codex's sandbox (Codex sets `CODEX_SANDBOX`
/// for the commands it runs there; on Linux and Windows, unchecked, any Codex run) the agent is told to run the command again
/// outside it; else it is said as it is, never as the app being down
fn fail_write(reports: &str, handover: &str, in_sandbox: bool) -> ! {
    if in_sandbox {
        fail(
            "sandboxed",
            &format!(
                "Codex ran this inside its sandbox, which can't write {APP_NAME}'s reports folder here. Run the same command again outside the sandbox, with sandbox_permissions: \"require_escalated\" and justification: \"{}\"",
                justification()
            ),
        )
    }
    fail(
        "cant-write",
        &format!(
            "Couldn't write the report into {APP_NAME}'s reports folder ({reports}) or a handover folder ({handover}). Tell the user so in one line, and write the reply in the conversation."
        ),
    )
}

/// A folder for the report in the first handover folder that passes the check; why none could be used otherwise
/// (docs/design/reports.md "Sending from inside Codex's sandbox (the handover folder)")
fn handover_folder(id: &str) -> Result<PathBuf, String> {
    let mut why = Vec::new();
    for c in report_core::handover::candidates(IDENTIFIER) {
        match report_core::handover::ready(&c, true) {
            Ok(d) => match make_dir(&d.join(id)) {
                Ok(()) => return Ok(d.join(id)),
                Err(e) => why.push(format!("{}: {e}", d.display())),
            },
            Err(e) => why.push(e),
        }
    }
    Err(if why.is_empty() { "none on this platform".to_string() } else { why.join("; ") })
}

/// The folder `id` in the reports folder, or when that can't be written (Codex's sandbox) in a handover folder the app
/// takes it in from (the second is true then); the command fails when neither can be
fn open_folder(dir: &Path, id: &str, in_sandbox: bool) -> (PathBuf, bool) {
    match make_dir(&dir.join(id)) {
        Ok(()) => (dir.join(id), false),
        Err(e) => match handover_folder(id) {
            Ok(f) => (f, true),
            Err(why) => fail_write(&format!("{}: {e}", dir.display()), &why, in_sandbox),
        },
    }
}

/// The app is up when handler.json is fresh and, where processes can be seen, its process is the one that wrote it
pub fn app_is_up(handler: Option<&Value>, now: u64, can_see: bool) -> bool {
    let Some(h) = handler else { return false };
    let (Some(pid), Some(at)) = (h["pid"].as_u64(), h["at"].as_u64()) else { return false };
    if !report_core::handler_fresh(at, now) {
        return false;
    }
    !can_see || process::start_time(pid as u32).as_deref() == h["startedAt"].as_str()
}

/// The names of the process's ancestors, nearest first; None where processes can't be seen
fn ancestors(pid: u32) -> Option<Vec<String>> {
    let mut names = Vec::new();
    let mut at = pid;
    for _ in 0..30 {
        if at <= 1 {
            break;
        }
        match process::parent_and_name(at) {
            Some((parent, name)) => {
                names.push(name);
                at = parent;
            }
            None => return (!names.is_empty()).then_some(names),
        }
    }
    Some(names)
}

/// Which agent runs the command. An agent started from another's shell keeps the other's variable too, so with both
/// the nearer ancestor decides; where processes can't be seen (Codex's sandbox) it is Codex
pub fn agent_of(claude: bool, codex: bool, chain: Option<&[String]>) -> Option<&'static str> {
    match (claude, codex) {
        (true, false) => return Some("claude"),
        (false, true) => return Some("codex"),
        (false, false) => return None,
        _ => {}
    }
    for name in chain.unwrap_or_default() {
        let base = name.rsplit(['/', '\\']).next().unwrap_or("").to_lowercase();
        if base.contains("codex") {
            return Some("codex");
        }
        if base.contains("claude") {
            return Some("claude");
        }
    }
    Some("codex")
}

/// The first `# ` heading's text, without closing `#`s; None when there is none
pub fn title_of(markdown: &str) -> Option<String> {
    markdown.lines().find_map(|line| {
        let rest = line.strip_prefix('#')?;
        if !rest.starts_with([' ', '\t']) {
            return None;
        }
        let t = rest.trim();
        let t = t.trim_end_matches('#').trim_end();
        let t = if t.is_empty() { rest.trim() } else { t };
        (!t.is_empty()).then(|| t.to_string())
    })
}

/// `YYYYMMDD-HHMMSS-<8 hex>` in UTC: sorts by time, never reused
fn new_id(now: SystemTime) -> String {
    let secs = now.duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let (days, rem) = (secs / 86_400, secs % 86_400);
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm)
    let z = days as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!(
        "{y:04}{m:02}{d:02}-{:02}{:02}{:02}-{:08x}",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60,
        report_core::random_part(now) as u32
    )
}

fn real_path(path: &Path) -> String {
    let real = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    report_core::without_verbatim(&real.to_string_lossy()).to_string()
}

// The folder being filled, deleted if the command is stopped before it is sent
static TAKING: Mutex<Option<PathBuf>> = Mutex::new(None);
// The report's folder in the handover folder, deleted when the command is stopped before the app took it in
static HANDED: Mutex<Option<PathBuf>> = Mutex::new(None);

/// R23's variable is set: by whoever started this run as a tool, to anything not empty
fn no_report_set() -> bool {
    std::env::var(report_core::NO_REPORT_VAR).is_ok_and(|v| !v.is_empty())
}

fn main() {
    if std::env::args().nth(1).as_deref() == Some(print_text::OPTION) {
        let rest: Vec<String> = std::env::args().skip(2).collect();
        let no_report = no_report_set();
        let own = std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf));
        match print_text::run(&rest, no_report, own) {
            print_text::Outcome::Text(text) => print!("{text}"),
            print_text::Outcome::Nothing => {}
            print_text::Outcome::Fail(line, code) => {
                eprintln!("{line}");
                std::process::exit(code);
            }
        }
        return;
    }
    ctrlc::set_handler(|| {
        if let Some(folder) = TAKING.lock().ok().and_then(|g| g.clone()) {
            fs::remove_dir_all(folder).ok();
        }
        if let Some(folder) = HANDED.lock().ok().and_then(|g| g.clone()) {
            fs::remove_dir_all(folder).ok();
        }
        std::process::exit(130);
    })
    .ok();

    let Some(arg) = std::env::args().nth(1) else {
        fail("usage", "Usage: send [--closable] <report.md>, send --closable, or send --not-closable \"<reason>\"")
    };
    // For the tests, which write a handler.json as the app would (a debug build only)
    if cfg!(debug_assertions) && arg == "--start-time" {
        let pid = std::env::args().nth(2).and_then(|p| p.parse().ok()).unwrap_or(0);
        println!("{}", process::start_time(pid).unwrap_or_default());
        return;
    }
    let rest: Vec<String> = std::env::args().skip(1).collect();
    let answer = match report_core::answer::from_args(&rest) {
        Some(Err(why)) => fail("usage", why),
        Some(Ok(not_yet)) => Some(not_yet),
        None => None,
    };
    let claude = std::env::var("CLAUDE_CODE_SESSION_ID").ok().filter(|s| !s.is_empty());
    let codex = std::env::var("CODEX_THREAD_ID").ok().filter(|s| !s.is_empty());
    let chain = if claude.is_some() && codex.is_some() { ancestors(std::process::id()) } else { None };
    let agent = agent_of(claude.is_some(), codex.is_some(), chain.as_deref());
    let session = match agent {
        Some("claude") => claude,
        Some(_) => codex,
        None => None,
    };
    let (Some(agent), Some(session)) = (agent, session) else {
        fail("no-session", "Not run by a Claude Code or Codex session (no CLAUDE_CODE_SESSION_ID or CODEX_THREAD_ID).")
    };
    // Before the app is looked for and before `sandboxed`, so the agent has no reason to try again outside its sandbox.
    // An answer to a close request goes to the app, not to the user, so it is left to go
    if answer.is_none() && no_report_set() {
        fail("no-report", report_core::NO_REPORT_MESSAGE)
    }

    // Without a home there is no reports folder to find (the app's is under its home): said as such, rather than as
    // a folder at `/` where no app writes
    let Some(home) = home() else {
        fail(
            "not-running",
            &format!("HOME isn't set, so {APP_NAME}'s reports folder can't be found. Tell the user, and show the report in the conversation instead."),
        )
    };
    let dir = report_core::apps::reports_dir(&home, IDENTIFIER).expect("checked when it was built");
    let can_see = process::start_time(std::process::id()).is_some();
    if !app_is_up(read_json(&dir.join("handler.json")).as_ref(), now_ms(), can_see) {
        let start = if THIS.1 == "dev" { format!("start `{}`", THIS.0.dev_command) } else { format!("start {APP_NAME}") };
        if answer.is_some() {
            fail(
                "not-running",
                &format!("{APP_NAME} isn't running, so it didn't get the answer. Tell the user so in one line (they can {start}); your answer in the conversation stands."),
            );
        }
        fail(
            "not-running",
            &format!("{APP_NAME} isn't running to show the report. Tell the user to {start}, and show the report in the conversation instead."),
        );
    }
    let in_sandbox = agent == "codex"
        && (std::env::var("CODEX_SANDBOX").is_ok_and(|s| !s.is_empty()) || !cfg!(target_os = "macos"));
    if let Some(not_yet) = answer {
        send_answer(&dir, agent, &session, not_yet, in_sandbox);
    }

    let (arg, closable) = report_core::answer::report_from_args(&rest).map_or((arg, false), |(path, c)| (path.to_string(), c));
    let path = std::path::absolute(&arg).unwrap_or_else(|_| PathBuf::from(&arg));
    let meta = fs::metadata(&path).ok().filter(|m| m.is_file());
    let Some(meta) = meta else { fail("not-found", &format!("No file at {arg}.")) };
    if meta.len() > MAX_BYTES {
        fail("too-large", &format!("The report is over 1 MB ({} bytes).", meta.len()));
    }
    let markdown = fs::read_to_string(&path).unwrap_or_else(|_| fail("not-found", &format!("Can't read {arg} as text.")));
    let real_source = real_path(&path);
    let title = title_of(&markdown)
        .unwrap_or_else(|| path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| arg.clone()));
    let sender = Sender { agent, session: &session, real_source: &real_source };
    if closable {
        if secret_marker::asks(&markdown) {
            not_closable("the report has a button, an answer field or a secret field, and nobody would be left to answer the user");
        }
        // Where processes can't be seen (Codex's sandbox) a report not yet cleared away counts as waiting
        if another_waits(&dir, &sender, |m| !can_see || Waiter::of(m).is_some_and(|w| w.alive())) {
            not_closable("another report from this session is still waiting for the user, who would lose it");
        }
    }

    // The files are taken into the report's folder before meta.json is written, so the app doesn't show it yet; if the
    // command stops while taking, the folder goes with it (or, killed, the app removes it later). When the reports
    // folder can't be written (Codex's sandbox), the report goes to a handover folder the app takes it in from
    let id = new_id(SystemTime::now());
    let reports_folder = dir.join(&id);
    let (mut folder, handover) = open_folder(&dir, &id, in_sandbox);
    let report_dir = path.parent().map(Path::to_path_buf).unwrap_or_default();
    let mut not_taken = fill(&folder, &markdown, &report_dir, &home)
        .unwrap_or_else(|e| fail("not-found", &format!("Couldn't copy the report's files: {e}.")));
    if closable && !not_taken.is_empty() {
        fs::remove_dir_all(&folder).ok();
        let files: Vec<String> = not_taken.iter().map(|n| format!("{} ({})", n["src"], n["reason"].as_str().unwrap_or(""))).collect();
        not_closable(&format!("these files can't go into the report, and nobody would be left to tell the user: {}", files.join(", ")));
    }

    // The same file sent again from the same session replaces the older one; another file waits beside it (R10). A
    // handover send can't write there: the app does it when it takes the report in
    if !handover {
        replace_older(&dir, &id, &sender, |_| true);
    }

    let cwd = std::env::current_dir().map(|d| d.to_string_lossy().into_owned()).unwrap_or_default();
    let mut meta = json!({
        "v": 1,
        "id": id,
        "agent": agent,
        "sessionId": session,
        "cwd": cwd,
        "source": arg,
        "realSource": real_source,
        "title": title,
        "sentAt": now_ms(),
        "waiter": Waiter::this_process().to_json(),
    });
    if closable {
        meta["closable"] = json!(true);
    }
    if handover {
        meta["handover"] = json!(true);
        *HANDED.lock().unwrap() = Some(folder.clone());
    }
    if let Err(e) = write_private(&folder.join("meta.json"), &meta.to_string()) {
        fs::remove_dir_all(&folder).ok();
        fail_write(&format!("{}: {e}", folder.display()), "not tried", in_sandbox);
    }
    // Written once: a handover written again below takes the files again without writing these again
    for n in &not_taken {
        eprintln!("Not taken ({}): {}", n["reason"].as_str().unwrap_or(""), n["src"]);
    }
    eprintln!("Waiting for the user's comments on \"{title}\"…");
    if agent == "codex" {
        eprintln!("Codex: keep this turn open. Poll the returned session_id with write_stdin (empty chars) until exit, then read the reply JSON and respond. Ending the turn leaves the reply unread.");
    }

    // A handover send waits in the reports folder too, which the sandbox can read; the app deletes that folder when
    // the command can't
    let result_path = reports_folder.join("result.json");
    loop {
        std::thread::sleep(POLL);
        if let Some(result) = read_json(&result_path) {
            let result = with_secrets(with_not_taken(result, &not_taken), secret_marker::reply(&markdown, &reports_folder));
            let (result, code) = with_next(result, agent);
            println!("{result}");
            fs::remove_dir_all(&reports_folder).ok();
            if handover {
                fs::remove_dir_all(&folder).ok();
            }
            std::process::exit(code);
        }
        // The OS cleared the handover folder before a dev run took the report in: written again the same way
        if handover && !folder.exists() && !reports_folder.exists() {
            if let Ok(again) = handover_folder(&id) {
                // Ctrl-C and the end delete the folder written now, which may be in another handover folder
                folder = again;
                *HANDED.lock().unwrap() = Some(folder.clone());
                if let Ok(now) = fill(&folder, &markdown, &report_dir, &home) {
                    not_taken = now;
                    write_private(&folder.join("meta.json"), &meta.to_string()).ok();
                }
            }
        }
    }
}

/// The session's answer to a close request (docs/design/close-requests.md "The answer command"): a folder named like a
/// report's holding only `answer.json`, so a handover folder's checks take it in unchanged. Nothing waits
fn send_answer(dir: &Path, agent: &str, session: &str, not_yet: Option<String>, in_sandbox: bool) -> ! {
    let answer = report_core::answer::Answer {
        agent: agent.to_string(),
        session_id: session.to_string(),
        not_yet,
        at: now_ms(),
    };
    let (folder, _) = open_folder(dir, &new_id(SystemTime::now()), in_sandbox);
    if let Err(e) = write_private(&folder.join(report_core::answer::FILE), &answer.to_json().to_string()) {
        fs::remove_dir_all(&folder).ok();
        fail_write(&format!("{}: {e}", folder.display()), "not tried", in_sandbox);
    }
    println!("{}", json!({ "status": "answered" }));
    std::process::exit(0);
}

fn answered(result: &Value) -> bool {
    matches!(result["status"].as_str(), Some("sent" | "closed" | "replaced"))
}

/// The result with which secrets the user saved, for a report that asked for any (docs/design/reports.md "Marks, and
/// what the agent is told")
fn with_secrets(mut result: Value, secrets: Option<Value>) -> Value {
    if let Some(secrets) = secrets.filter(|_| answered(&result)) {
        result["secrets"] = secrets;
    }
    result
}

/// The result the app wrote, with the files not taken when there are any, so the agent doesn't tell the user they were
/// sent (docs/design/reports.md "Mounted disks"); an error is printed as it is
pub fn with_not_taken(mut result: Value, not_taken: &[Value]) -> Value {
    if answered(&result) && !not_taken.is_empty() {
        result["notTaken"] = json!(not_taken);
    }
    result
}

/// The exit code of a reply that asks whether the session can be closed, in Claude Code. The notice that a background
/// command ended has its exit code but not its output, so with 0 the request looks like any other reply until the
/// output is read (docs/design/close-requests.md "The reply JSON")
const CLOSE_REQUEST_CODE: i32 = 10;

const CLOSE_REQUEST_NEXT: &str = "The user asks whether this session can be closed and is waiting for the answer in the app. \
After answering any comments and the note, follow section 4 of the tomarigi-report skill, then run the command you sent \
this report with, in the foreground, as `send --closable` or `send --not-closable \"<what is still left, in the user's \
language>\"`. In a subagent, tell the session you belong to instead.";

/// Codex's command, and on a shared app-server its turn too, outlive the closed pane
/// (docs/design/close-requests.md "Checked before designing such a report")
const SESSION_CLOSED_NEXT: &str = "The user read the report and closed this session's pane, as the report said it could be closed. \
Nobody reads this conversation any more. Start nothing: run no command, send no report, and end the turn now with one short line.";

/// Closed by hand, or ended by itself: nothing says that the report was read
const SESSION_ENDED_NEXT: &str = "This session's pane was closed while the report waited, so the user may not have read it. \
Nobody reads this conversation any more. Start nothing: run no command, send no report, and end the turn now with one short line.";

/// A reply with a close request, or one from a session that was closed, says what to do next, for an agent that no
/// longer has the skill's text in its conversation; gives the exit code too
fn with_next(mut result: Value, agent: &str) -> (Value, i32) {
    if result["status"] == "sent" && result["sessionClosed"] == true {
        result["next"] = json!(if result["read"] == true { SESSION_CLOSED_NEXT } else { SESSION_ENDED_NEXT });
        return (result, 0);
    }
    if result["status"] != "sent" || result["closeRequest"] != true {
        return (result, 0);
    }
    result["next"] = json!(CLOSE_REQUEST_NEXT);
    // Codex reads the output of the command it waits on, where another code would only look like a failure
    (result, if agent == "claude" { CLOSE_REQUEST_CODE } else { 0 })
}

/// Takes the report's files and writes `media.json` and `report.md` into its folder (not `meta.json`), and gives the
/// files not taken; on failure the folder is deleted
fn fill(folder: &Path, markdown: &str, report_dir: &Path, home: &Path) -> std::io::Result<Vec<Value>> {
    *TAKING.lock().unwrap() = Some(folder.to_path_buf());
    let taken = take::take_media(markdown, report_dir, Some(home), folder, LIMITS);
    *TAKING.lock().unwrap() = None;
    let (entries, not_taken) = match taken {
        Ok(t) => {
            let n = t.not_taken();
            (t.entries, n)
        }
        Err(e) => {
            fs::remove_dir_all(folder).ok();
            return Err(e);
        }
    };
    write_private(&folder.join("media.json"), &json!({ "v": 1, "media": entries }).to_string()).ok();
    write_private(&folder.join("report.md"), markdown).ok();
    Ok(not_taken)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_variable_is_that_agent() {
        assert_eq!(agent_of(true, false, None), Some("claude"));
        assert_eq!(agent_of(false, true, None), Some("codex"));
        assert_eq!(agent_of(false, false, None), None);
    }

    #[test]
    fn both_variables_the_nearer_ancestor() {
        let chain = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(agent_of(true, true, Some(&chain(&["zsh", "/opt/homebrew/bin/codex", "claude"]))), Some("codex"));
        assert_eq!(agent_of(true, true, Some(&chain(&["zsh", "node", "/Users/u/.local/bin/claude", "codex"]))), Some("claude"));
        assert_eq!(agent_of(true, true, Some(&chain(&["sh", r"C:\Users\u\codex.exe"]))), Some("codex"));
        assert_eq!(agent_of(true, true, None), Some("codex"));
    }

    #[test]
    fn without_seeing_processes_a_fresh_handler_is_enough() {
        let now = now_ms();
        let fresh = json!({ "pid": 999_999, "startedAt": "x", "at": now });
        assert!(app_is_up(Some(&fresh), now, false));
        assert!(!app_is_up(Some(&fresh), now, true));
        let stale = json!({ "pid": 999_999, "startedAt": "x", "at": now - 20_000 });
        assert!(!app_is_up(Some(&stale), now, false));
        assert!(!app_is_up(None, now, false));
    }

    #[test]
    fn the_title_is_the_first_level_one_heading() {
        assert_eq!(title_of("intro\n# Speed of the scan\n\nbody\n").as_deref(), Some("Speed of the scan"));
        assert_eq!(title_of("## Not this\n# This one ##\n").as_deref(), Some("This one"));
        assert_eq!(title_of("#nospace\n").as_deref(), None);
    }

    #[test]
    fn the_files_not_taken_go_with_an_answer_only() {
        let not_taken = [json!({ "src": "/etc/hosts", "reason": "outside" })];
        for status in ["sent", "closed", "replaced"] {
            let got = with_not_taken(json!({ "status": status }), &not_taken);
            assert_eq!(got["notTaken"], json!(not_taken), "{status}");
        }
        let error = json!({ "status": "error", "reason": "refused" });
        assert_eq!(with_not_taken(error.clone(), &not_taken), error);
        assert_eq!(with_not_taken(json!({ "status": "sent" }), &[]), json!({ "status": "sent" }), "left out when none");
    }

    #[test]
    fn the_secrets_go_with_an_answer_only() {
        let secrets = json!([{ "label": "k", "file": "/a", "key": "K", "saved": true }]);
        for status in ["sent", "closed", "replaced"] {
            assert_eq!(with_secrets(json!({ "status": status }), Some(secrets.clone()))["secrets"], secrets, "{status}");
        }
        let error = json!({ "status": "error", "reason": "refused" });
        assert_eq!(with_secrets(error.clone(), Some(secrets)), error);
        assert_eq!(with_secrets(json!({ "status": "sent" }), None), json!({ "status": "sent" }));
    }

    #[test]
    fn only_a_close_request_has_a_next_step_and_its_own_exit_code() {
        let asked = json!({ "status": "sent", "closeRequest": true, "comments": [], "note": "" });
        for (agent, code) in [("claude", CLOSE_REQUEST_CODE), ("codex", 0)] {
            let (got, got_code) = with_next(asked.clone(), agent);
            assert_eq!(got_code, code, "{agent}");
            let next = got["next"].as_str().unwrap();
            assert!(next.contains("send --closable") && next.contains("send --not-closable"), "{next}");
        }
        for other in [json!({ "status": "sent", "read": true }), json!({ "status": "closed" }), json!({ "status": "replaced" })] {
            assert_eq!(with_next(other.clone(), "claude"), (other, 0));
        }
    }

    #[test]
    fn a_closed_session_is_told_to_stop_and_that_the_report_was_read_only_after_the_press() {
        let next = |reply: Value| with_next(reply, "codex").0["next"].as_str().unwrap().to_string();
        let pressed = next(json!({ "status": "sent", "read": true, "sessionClosed": true }));
        let ended = next(json!({ "status": "sent", "sessionClosed": true }));
        assert!(pressed.contains("The user read the report") && pressed.contains("Start nothing"), "{pressed}");
        assert!(ended.contains("may not have read") && ended.contains("Start nothing"), "{ended}");
    }

    #[test]
    fn ids_sort_by_time() {
        let a = new_id(UNIX_EPOCH + Duration::from_secs(1_764_748_800));
        assert!(a.starts_with("20251203-080000-"), "{a}");
        assert_eq!(a.len(), "20251203-080000-".len() + 8);
    }
}
