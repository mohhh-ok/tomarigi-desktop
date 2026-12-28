// Close requests (docs/design/close-requests.md): one small file per session the user asked, the answers the sessions
// give through the report command, and the commands the page moves a request on with
use report_core::answer::{self, Answer};
use report_core::now_ms;
use report_core::private_fs::{self, read_json, write_private};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum State {
    Checking,
    Closable,
    NotYet,
    NoAnswer,
}

impl State {
    fn name(self) -> &'static str {
        match self {
            State::Checking => "checking",
            State::Closable => "closable",
            State::NotYet => "not-yet",
            State::NoAnswer => "no-answer",
        }
    }
}

// Set when something changed that the page hasn't been told of (an answer taken in by the loop)
static DIRTY: Mutex<bool> = Mutex::new(false);

pub(crate) fn dir() -> PathBuf {
    crate::reports::reports_dir().parent().map(|p| p.join("close-requests")).unwrap_or_default()
}

// The page's commands, the reports loop's answers and the press run on different threads, and each reads a request
// then writes it back: one at a time, or an answer could be overwritten by a stale idle mark, and prune could remove a
// write's `.tmp` before its rename
static FILES: Mutex<()> = Mutex::new(());

fn locked<T>(f: impl FnOnce(&Path) -> T) -> T {
    let _guard = FILES.lock().unwrap_or_else(|e| e.into_inner());
    f(&dir())
}

fn file_of(dir: &Path, agent: &str, session: &str) -> Option<PathBuf> {
    (report_core::known_agent(agent) && report_core::plain_session_id(session)).then(|| dir.join(format!("{agent}-{session}.json")))
}

fn write(dir: &Path, request: &Value) -> bool {
    let (Some(agent), Some(session)) = (request["agent"].as_str(), request["sessionId"].as_str()) else { return false };
    let Some(path) = file_of(dir, agent, session) else { return false };
    private_fs::make_dir(dir).and_then(|()| write_private(&path, &request.to_string())).is_ok()
}

/// The requests kept, each as the page reads it
pub(crate) fn list_in(dir: &Path) -> Vec<Value> {
    let Ok(names) = fs::read_dir(dir) else { return Vec::new() };
    let mut out: Vec<Value> = names
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().ends_with(".json"))
        .filter_map(|e| read_json(&e.path()))
        .filter(|v| v["v"].as_u64() == Some(1))
        .collect();
    out.sort_by_key(|v| std::cmp::Reverse(v["requestedAt"].as_u64().unwrap_or(0)));
    out
}

fn find(dir: &Path, agent: &str, session: &str) -> Option<(PathBuf, Value)> {
    let path = file_of(dir, agent, session)?;
    let v = read_json(&path)?;
    Some((path, v))
}

/// The user pressed the close request button on a report from this session: a new request, replacing the session's
/// (C7), and any other standing for the same deciding session
pub(crate) fn requested_in(dir: &Path, agent: &str, session: &str, report_id: &str, cwd: &str, now: u64) -> bool {
    if !report_core::known_agent(agent) || !report_core::plain_session_id(session) {
        return false;
    }
    remove_same_decider(dir, agent, session, session);
    write(
        dir,
        &json!({ "v": 1, "agent": agent, "sessionId": session, "decider": session, "reportId": report_id, "cwd": cwd, "requestedAt": now, "state": State::Checking.name() }),
    )
}

fn remove_same_decider(dir: &Path, agent: &str, decider: &str, keep_session: &str) {
    for r in list_in(dir) {
        let same = r["agent"].as_str() == Some(agent) && r["decider"].as_str() == Some(decider);
        if same && r["sessionId"].as_str() != Some(keep_session) {
            if let Some(path) = file_of(dir, agent, r["sessionId"].as_str().unwrap_or("")) {
                fs::remove_file(path).ok();
            }
        }
    }
}

/// An answer from a session: it lands on the request that session decides; with none standing it is dropped (C7a)
pub(crate) fn answer_in(dir: &Path, a: &Answer, now: u64) -> bool {
    let target = list_in(dir)
        .into_iter()
        .find(|r| r["agent"].as_str() == Some(&a.agent) && r["decider"].as_str() == Some(&a.session_id));
    let Some(mut r) = target else { return false };
    let state = if a.not_yet.is_some() { State::NotYet } else { State::Closable };
    r["state"] = json!(state.name());
    match &a.not_yet {
        Some(reason) => r["reason"] = json!(reason),
        None => drop(r.as_object_mut().map(|o| o.remove("reason"))),
    }
    r["answeredAt"] = json!(now);
    r["sentAt"] = json!(a.at.min(now));
    if let Some(o) = r.as_object_mut() {
        o.remove("idleAt");
    }
    write(dir, &r)
}

/// Reads an answer folder's `answer.json` (not following links, at most `answer::MAX_BYTES`), then deletes the folder
pub(crate) fn read_answer_folder(folder: &Path) -> Result<Answer, String> {
    let path = folder.join(answer::FILE);
    let result = (|| {
        let text = crate::report_handover::read_text(&path, answer::MAX_BYTES)?;
        let v: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
        Answer::from_json(&v).map_err(str::to_string)
    })();
    fs::remove_dir_all(folder).ok();
    result
}

/// Whether a report-id folder holds an answer rather than a report
pub(crate) fn is_answer_folder(folder: &Path) -> bool {
    fs::symlink_metadata(folder.join(answer::FILE)).is_ok() && fs::symlink_metadata(folder.join("meta.json")).is_err()
}

fn from_where_it_can_come(a: &Answer, via_handover: bool) -> bool {
    !via_handover || a.agent == "codex"
}

/// Takes an answer in and logs what became of it. A handover folder is one Codex's sandbox can write, so an answer that
/// came through one lands only on a Codex request: a sandboxed process can't answer for a Claude Code session
pub(crate) fn take(a: Result<Answer, String>, id: &str, via_handover: bool) {
    match a {
        Ok(a) if !from_where_it_can_come(&a, via_handover) => crate::append_log(&format!(
            "[close-requests] removed answer {id}: from {} through a handover folder, which only Codex's sandbox uses",
            a.agent
        )),
        Ok(a) => {
            let landed = locked(|d| answer_in(d, &a, now_ms()));
            let how = if landed { "taken" } else { "dropped: no request stands" };
            crate::append_log(&format!("[close-requests] answer {id} from {} {}: {how}", a.agent, a.session_id));
            if landed {
                *DIRTY.lock().unwrap() = true;
            }
        }
        Err(why) => crate::append_log(&format!("[close-requests] removed answer {id}: {why}")),
    }
}

/// The answer folders in the reports folder, taken in on the reports loop's tick; the page is told when one landed
pub(crate) fn tick(app: &AppHandle, reports: &Path) {
    if let Ok(names) = fs::read_dir(reports) {
        for e in names.flatten() {
            let id = e.file_name().to_string_lossy().into_owned();
            let path = e.path();
            if crate::reports::is_report_id(&id) && path.is_dir() && is_answer_folder(&path) {
                take(read_answer_folder(&path), &id, false);
            }
        }
    }
    let changed = std::mem::take(&mut *DIRTY.lock().unwrap());
    if changed {
        app.emit("close-requests-changed", locked(list_in)).ok();
    }
}

fn changed(app: &AppHandle) {
    app.emit("close-requests-changed", locked(list_in)).ok();
}

/// For a Codex child's report the request is its parent's (C8)
pub(crate) fn set_decider_in(dir: &Path, agent: &str, session: &str, decider: &str) -> bool {
    if !report_core::plain_session_id(decider) {
        return false;
    }
    let Some((_, mut r)) = find(dir, agent, session) else { return false };
    if r["decider"].as_str() == Some(decider) {
        return false;
    }
    remove_same_decider(dir, agent, decider, session);
    r["decider"] = json!(decider);
    write(dir, &r)
}

/// The page saw the session finish without answering (C5): only a request still being checked turns so
pub(crate) fn no_answer_in(dir: &Path, agent: &str, session: &str, now: u64) -> bool {
    let Some((_, mut r)) = find(dir, agent, session) else { return false };
    if r["state"].as_str() != Some(State::Checking.name()) {
        return false;
    }
    r["state"] = json!(State::NoAnswer.name());
    r["answeredAt"] = json!(now);
    r["idleAt"] = json!(now);
    write(dir, &r)
}

/// The page first saw the session not working after its answer (C7)
pub(crate) fn mark_idle_in(dir: &Path, agent: &str, session: &str, at: u64) -> bool {
    let Some((_, mut r)) = find(dir, agent, session) else { return false };
    let answered = matches!(r["state"].as_str(), Some("closable" | "not-yet" | "no-answer"));
    if !answered || r["idleAt"].as_u64().is_some() {
        return false;
    }
    r["idleAt"] = json!(at);
    write(dir, &r)
}

pub(crate) fn remove_in(dir: &Path, agent: &str, session: &str) -> bool {
    file_of(dir, agent, session).is_some_and(|p| fs::remove_file(p).is_ok())
}

/// At start, the requests of sessions with no bird go (docs/design/close-requests.md "What is kept")
pub(crate) fn prune_in(dir: &Path, live: &[(String, String)]) -> bool {
    let mut any = false;
    for r in list_in(dir) {
        let (agent, session) = (r["agent"].as_str().unwrap_or(""), r["sessionId"].as_str().unwrap_or(""));
        let decider = r["decider"].as_str().unwrap_or(session);
        let alive = live.iter().any(|(a, s)| a == agent && (s == session || s == decider));
        if !alive {
            any |= remove_in(dir, agent, session);
        }
    }
    // Files that aren't requests (a leftover `.tmp`, say)
    if let Ok(names) = fs::read_dir(dir) {
        for e in names.flatten() {
            let keep = e.file_name().to_string_lossy().ends_with(".json") && read_json(&e.path()).is_some();
            if !keep {
                private_fs::remove_entry(&e.path()).ok();
            }
        }
    }
    any
}

fn same_request(dir: &Path, request: &Value) -> bool {
    let (Some(agent), Some(session)) = (request["agent"].as_str(), request["sessionId"].as_str()) else { return false };
    find(dir, agent, session).is_some_and(|(_, stored)| &stored == request)
}

fn eligible(dir: &Path, request: &Value, transcript: &Value) -> bool {
    if request["state"] != "closable" || !request["idleAt"].is_u64() || !same_request(dir, request) {
        return false;
    }
    let Some(path) = transcript["path"].as_str() else { return false };
    let (Some(size), Some(modified)) = (transcript["size"].as_u64(), transcript["modified"].as_u64()) else { return false };
    crate::liveness::as_read(&crate::expand(path), size, modified)
}

#[tauri::command]
pub(crate) async fn close_requests_pane(
    request: Value,
    root: String,
    transcript: Value,
    jump_pid: Option<u32>,
    expected: Option<crate::focus::close::Pane>,
) -> Option<crate::focus::close::Pane> {
    tauri::async_runtime::spawn_blocking(move || {
        pane_in(&dir(), &request, &root, &transcript, jump_pid, expected.as_ref())
    }).await.ok().flatten()
}

fn pane_in(
    directory: &Path, request: &Value, root: &str, transcript: &Value, jump_pid: Option<u32>,
    expected: Option<&crate::focus::close::Pane>,
) -> Option<crate::focus::close::Pane> {
    let current = || locked(|_| eligible(directory, request, transcript));
    if !current() {
        return None;
    }
    let process = || crate::liveness::pane_process(
        request["agent"].as_str()?, root, request["decider"].as_str()?, jump_pid, transcript["path"].as_str()?, false,
    );
    let target = process()?;
    crate::focus::close::resolve_process(&target, request["requestedAt"].as_u64()?, expected, || {
        expected.is_none() || process().as_ref() == Some(&target)
    }, current)
}

#[tauri::command]
pub(crate) fn close_requests_list() -> Vec<Value> {
    locked(list_in)
}

#[tauri::command]
pub(crate) fn close_requests_set_decider(app: AppHandle, agent: String, session_id: String, decider: String) {
    if locked(|d| set_decider_in(d, &agent, &session_id, &decider)) {
        changed(&app);
    }
}

#[tauri::command]
pub(crate) fn close_requests_no_answer(app: AppHandle, agent: String, session_id: String) {
    if locked(|d| no_answer_in(d, &agent, &session_id, now_ms())) {
        crate::append_log(&format!("[close-requests] no answer from {agent} {session_id}"));
        changed(&app);
    }
}

#[tauri::command]
pub(crate) fn close_requests_mark_idle(app: AppHandle, agent: String, session_id: String, request: Value) {
    if locked(|d| same_request(d, &request) && mark_idle_in(d, &agent, &session_id, now_ms())) {
        changed(&app);
    }
}

#[tauri::command]
pub(crate) fn close_requests_remove(app: AppHandle, agent: String, session_id: String, request: Value) {
    if locked(|d| same_request(d, &request) && remove_in(d, &agent, &session_id)) {
        changed(&app);
    }
}

/// The user took the notice away: the request of `<agent>-<session>` goes, and its session runs on
pub(crate) fn take_away(app: &AppHandle, key: &str) -> bool {
    let gone = key.split_once('-').is_some_and(|(agent, session)| locked(|d| remove_in(d, agent, session)));
    if gone {
        changed(app);
    }
    gone
}

#[tauri::command]
pub(crate) fn close_requests_prune(app: AppHandle, live: Vec<(String, String)>) {
    if locked(|d| prune_in(d, &live)) {
        changed(&app);
    }
}

/// Called by the reports' send when the result asks to close (docs/design/close-requests.md "The button")
pub(crate) fn requested(app: &AppHandle, agent: &str, session: &str, report_id: &str, cwd: &str) {
    if locked(|d| requested_in(d, agent, session, report_id, cwd, now_ms())) {
        crate::append_log(&format!("[close-requests] requested {agent} {session} ({report_id})"));
        changed(app);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A folder of its own that goes with the test, and the requests folder inside it (made by the first write)
    fn tmp(name: &str) -> (test_dir::TestDir, PathBuf) {
        let root = test_dir::TestDir::new(&format!("tomarigi-close-requests-{name}"));
        let d = root.path().join("close-requests");
        (root, d)
    }

    fn answer(session: &str, not_yet: Option<&str>) -> Answer {
        Answer { agent: "claude".into(), session_id: session.into(), not_yet: not_yet.map(str::to_string), at: 1 }
    }

    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "reads a live Codex pane specified on stdin without closing it"]
    fn verifies_codex_pane_without_closing() {
        check_codex_pane(false);
    }

    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "closes the explicitly named disposable Ghostty pane on the test page's click"]
    fn closes_verified_codex_test_pane() {
        check_codex_pane(true);
    }

    #[cfg(target_os = "macos")]
    fn check_codex_pane(close: bool) {
        use std::io::Write;
        let mut line = String::new();
        std::io::stdin().read_line(&mut line).unwrap();
        let input: Value = serde_json::from_str(&line).unwrap();
        let session = input["thread"].as_str().unwrap();
        let root = input["root"].as_str().unwrap();
        let pid = u32::try_from(input["pid"].as_u64().unwrap()).unwrap();
        let path = input["path"].as_str().unwrap();
        let meta = fs::metadata(crate::expand(path)).unwrap();
        let time = meta.modified().unwrap().duration_since(std::time::UNIX_EPOCH).unwrap();
        let revision = json!({"path":path, "modified":time.as_millis(), "size":meta.len()});
        let (_tmp, d) = tmp("codex-pane");
        let now = now_ms();
        assert!(requested_in(&d, "codex", session, "r", "", now));
        assert!(answer_in(&d, &Answer { agent: "codex".into(), at: now, ..answer(session, None) }, now));
        assert!(mark_idle_in(&d, "codex", session, now));
        let request = list_in(&d).remove(0);
        let lookup = || pane_in(&d, &request, root, &revision, Some(pid), None);
        let first = lookup().expect("no verified target");
        assert!(lookup().as_ref() == Some(&first), "target changed");
        if input["page"] == true {
            let target = json!(first);
            if close {
                let id = input["closeTestPane"].as_str().unwrap();
                assert!(!id.is_empty() && !id.starts_with('%') && target["id"] == id);
            }
            println!("verified-pane {target}");
            std::io::stdout().flush().unwrap();
            if close {
                line.clear();
                std::io::stdin().read_line(&mut line).unwrap();
                let expected = serde_json::from_str(&line).unwrap();
                assert!(first == expected);
                assert!(pane_in(&d, &request, root, &revision, Some(pid), Some(&expected)).is_some());
            }
        }
    }

    #[test]
    fn closing_requires_an_unchanged_idle_answer_and_transcript() {
        let (root, d) = tmp("pane");
        let path = root.path().join("session.jsonl");
        fs::write(&path, "a").unwrap();
        let time = fs::metadata(&path).unwrap().modified().unwrap().duration_since(std::time::UNIX_EPOCH).unwrap();
        let revision = json!({"path":path, "modified":time.as_millis(), "size":1});
        requested_in(&d, "claude", "s", "r", "/w", 1);
        answer_in(&d, &answer("s", None), 2);
        assert!(!eligible(&d, &list_in(&d)[0], &revision));
        mark_idle_in(&d, "claude", "s", 3);
        let r = list_in(&d).remove(0);
        assert!(eligible(&d, &r, &revision));
        fs::write(&path, "ab").unwrap();
        assert!(!eligible(&d, &r, &revision));
        answer_in(&d, &answer("s", Some("busy")), 4);
        assert!(!same_request(&d, &r));
    }

    #[test]
    fn through_a_handover_folder_only_codex_answers() {
        let claude = answer("s", None);
        let codex = Answer { agent: "codex".into(), ..answer("t", None) };
        assert!(from_where_it_can_come(&claude, false));
        assert!(from_where_it_can_come(&codex, false));
        assert!(from_where_it_can_come(&codex, true));
        assert!(!from_where_it_can_come(&claude, true), "Codex's sandbox can't answer for a Claude Code session");
    }

    #[test]
    fn a_press_writes_one_file_per_session_and_replaces_it() {
        let (_root, d) = tmp("press");
        assert!(requested_in(&d, "claude", "s1", "r1", "/w", 10));
        assert!(requested_in(&d, "claude", "s1", "r2", "/w", 20));
        let l = list_in(&d);
        assert_eq!(l.len(), 1);
        assert_eq!(l[0]["reportId"], "r2");
        assert_eq!(l[0]["state"], "checking");
        assert_eq!(l[0]["decider"], "s1");
        assert!(!requested_in(&d, "claude", "../x", "r", "/w", 1), "a session id names a file only when plain");
        assert!(!requested_in(&d, "gemini", "s", "r", "/w", 1));
    }

    #[test]
    fn answers_land_on_the_deciders_request_and_the_latest_counts() {
        let (_root, d) = tmp("answer");
        assert!(!answer_in(&d, &answer("s1", None), 5), "dropped with no request (C7a)");
        requested_in(&d, "claude", "s1", "r", "/w", 10);
        assert!(answer_in(&d, &answer("s1", Some("a server runs")), 20));
        let r = &list_in(&d)[0];
        assert_eq!((r["state"].as_str(), r["reason"].as_str(), r["answeredAt"].as_u64()), (Some("not-yet"), Some("a server runs"), Some(20)));
        assert!(mark_idle_in(&d, "claude", "s1", 25));
        assert!(answer_in(&d, &answer("s1", None), 30));
        let r = &list_in(&d)[0];
        assert_eq!(r["state"], "closable");
        assert!(r.get("reason").is_none() && r.get("idleAt").is_none());
        let codex = Answer { agent: "codex".into(), ..answer("s1", None) };
        assert!(!answer_in(&d, &codex, 40), "another agent's session of the same id");
    }

    #[test]
    fn a_codex_childs_request_is_answered_by_its_parent() {
        let (_root, d) = tmp("decider");
        requested_in(&d, "codex", "parent", "r0", "/w", 5);
        requested_in(&d, "codex", "child", "r1", "/w", 10);
        assert!(set_decider_in(&d, "codex", "child", "parent"));
        let l = list_in(&d);
        assert_eq!(l.len(), 1, "one line per deciding session");
        assert_eq!(l[0]["sessionId"], "child");
        assert!(!set_decider_in(&d, "codex", "child", "parent"), "nothing to change");
        let from_parent = Answer { agent: "codex".into(), ..answer("parent", None) };
        assert!(answer_in(&d, &from_parent, 20));
        assert_eq!(list_in(&d)[0]["state"], "closable");
    }

    #[test]
    fn no_answer_only_from_checking_then_idle_and_removed() {
        let (_root, d) = tmp("noanswer");
        requested_in(&d, "claude", "s1", "r", "/w", 10);
        assert!(!mark_idle_in(&d, "claude", "s1", 11), "not answered yet");
        assert!(no_answer_in(&d, "claude", "s1", 20));
        assert!(!no_answer_in(&d, "claude", "s1", 21));
        assert_eq!(list_in(&d)[0]["idleAt"], 20);
        assert!(answer_in(&d, &answer("s1", None), 30), "a late answer still lands");
        assert!(remove_in(&d, "claude", "s1"));
        assert!(list_in(&d).is_empty());
    }

    #[test]
    fn prune_keeps_the_live_sessions_only() {
        let (_root, d) = tmp("prune");
        requested_in(&d, "claude", "live", "r", "/w", 1);
        requested_in(&d, "claude", "gone", "r", "/w", 1);
        requested_in(&d, "codex", "child", "r", "/w", 1);
        set_decider_in(&d, "codex", "child", "parent");
        fs::write(d.join("x.tmp"), "").unwrap();
        prune_in(&d, &[("claude".into(), "live".into()), ("codex".into(), "parent".into())]);
        let mut left: Vec<String> = list_in(&d).iter().map(|r| r["sessionId"].as_str().unwrap().to_string()).collect();
        left.sort();
        assert_eq!(left, ["child", "live"]);
        assert!(!d.join("x.tmp").exists());
    }

    #[test]
    fn an_answer_folder_is_read_once_and_a_broken_one_goes() {
        let (_root, d) = tmp("folder");
        let good = d.join("20261220-010203-0000000a");
        private_fs::make_dir(&d).unwrap();
        private_fs::make_dir(&good).unwrap();
        fs::write(good.join(answer::FILE), answer("s", Some("why")).to_json().to_string()).unwrap();
        assert!(is_answer_folder(&good));
        assert_eq!(read_answer_folder(&good), Ok(answer("s", Some("why"))));
        assert!(!good.exists());
        let bad = d.join("20261220-010203-0000000b");
        private_fs::make_dir(&bad).unwrap();
        fs::write(bad.join(answer::FILE), "{}").unwrap();
        assert!(read_answer_folder(&bad).is_err());
        assert!(!bad.exists());
        let report = d.join("20261220-010203-0000000c");
        private_fs::make_dir(&report).unwrap();
        fs::write(report.join("meta.json"), "{}").unwrap();
        fs::write(report.join(answer::FILE), "{}").unwrap();
        assert!(!is_answer_folder(&report), "a report's folder isn't an answer");
    }

    // A handover folder can be written from Codex's sandbox: a FIFO put as answer.json doesn't stop the loop
    #[cfg(unix)]
    #[test]
    fn a_fifo_answer_doesnt_block() {
        let (_root, d) = tmp("fifo");
        let f = d.join("20261220-010203-0000000d");
        private_fs::make_dir(&d).unwrap();
        private_fs::make_dir(&f).unwrap();
        let c = std::ffi::CString::new(f.join(answer::FILE).to_string_lossy().as_bytes()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(c.as_ptr(), 0o600) }, 0);
        let (tx, rx) = std::sync::mpsc::channel();
        let folder = f.clone();
        std::thread::spawn(move || tx.send(read_answer_folder(&folder)).ok());
        let out = rx.recv_timeout(std::time::Duration::from_secs(5)).expect("the read isn't blocked");
        assert!(out.is_err());
        assert!(!f.exists());
    }
}
