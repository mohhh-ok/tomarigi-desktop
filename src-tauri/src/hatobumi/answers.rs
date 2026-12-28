// The sessions asked whether they can be closed, as the report window lists them (docs/design/reports-app.md "The report
// window in Hatobumi"). The page that isn't shown has their names and whether each can be gone to and closed; a request
// it hasn't told of as it now stands is told from its file alone, so an answer shows also while that page is stopped
use report_core::now_ms;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::cmp::Reverse;
use std::collections::HashSet;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};
use unicode_segmentation::UnicodeSegmentation;

use super::sessions_page;
use crate::{append_log, close_requests, reports, settings_window};

/// `CloseRequestLine` in src/lib/close-requests.ts, with what can be done as flags in place of functions
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Line {
    /// `<agent>-<session>`
    pub key: String,
    /// checking, closable, not-yet or no-answer
    pub state: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    pub changed_at: u64,
    #[serde(default)]
    pub can_go: bool,
    #[serde(default)]
    pub can_close: bool,
    /// What the last press got when it didn't do what it says: `AnswerFailure` in src/lib/report-answers.ts
    #[serde(skip_serializing_if = "Option::is_none")]
    pub failed: Option<String>,
}

impl Line {
    pub(super) fn answered(&self) -> bool {
        self.state != "checking"
    }

    fn mark(&self) -> (String, u64) {
        (self.key.clone(), self.changed_at)
    }
}

/// What the page told last, and when
#[derive(Default)]
struct Told {
    lines: Vec<Line>,
    at: u64,
}

static TOLD: Mutex<Option<Told>> = Mutex::new(None);
/// The answers that have been on screen in the window
static SEEN: Mutex<Option<HashSet<(String, u64)>>> = Mutex::new(None);
static SENT: Mutex<Vec<Line>> = Mutex::new(Vec::new());

/// How long the page has to tell of a request that changed, or to ask for a report's window (arrivals.rs).
/// AUTO_OPEN_WAIT_FOR_SESSIONS_MS in src/lib/reports.ts: it waits as long for the session's name
pub(super) const PAGE_FIRST_MS: u64 = 5_000;

/// The page's lines, for the requests that stand as it told of them, and the others from their files, in the page's order.
/// One the page left out for longer than it has to tell of a change is one it hides, as its session is being closed
fn merged(told: &Told, requests: &[Value]) -> Vec<Line> {
    let of_file: Vec<Line> = requests.iter().filter_map(line_of).collect();
    let stands = |l: &&Line| of_file.iter().any(|f| f.mark() == l.mark() && f.state == l.state);
    let mut lines: Vec<Line> = told.lines.iter().filter(stands).cloned().collect();
    for f in of_file {
        let before = told.lines.iter().find(|l| l.key == f.key);
        let hidden = before.is_none() && told.at >= f.changed_at + PAGE_FIRST_MS;
        if hidden || lines.iter().any(|l| l.key == f.key) {
            continue;
        }
        lines.push(Line { name: before.map_or(f.name.clone(), |b| b.name.clone()), ..f });
    }
    lines.sort_by_key(|l| (state_order(&l.state), Reverse(l.changed_at)));
    lines
}

/// STATE_ORDER in src/lib/close-requests.ts
fn state_order(state: &str) -> usize {
    ["closable", "not-yet", "no-answer", "checking"].iter().position(|s| *s == state).unwrap_or(usize::MAX)
}

/// `cutReason` in src/lib/close-requests.ts
fn cut_reason(reason: &str) -> String {
    const MAX: usize = 80;
    // What JavaScript's \s and trim take
    let space = |c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}');
    let words: Vec<&str> = reason.split(space).filter(|w| !w.is_empty()).collect();
    let joined = words.join(" ");
    let text = joined.trim_end_matches(['.', '。', '．', '।']);
    match text.grapheme_indices(true).nth(MAX) {
        Some((end, _)) => format!("{}…", text[..end].trim_end()),
        None => text.to_string(),
    }
}

fn line_of(r: &Value) -> Option<Line> {
    let text = |k: &str| r[k].as_str().map(str::to_string);
    let state = text("state")?;
    Some(Line {
        key: format!("{}-{}", text("agent")?, text("sessionId")?),
        name: r["cwd"].as_str().filter(|c| !c.is_empty()).map(|c| reports::folder_name(c).to_string()).unwrap_or_else(|| text("decider").unwrap_or_default().chars().take(8).collect()),
        reason: r["reason"].as_str().filter(|_| state == "not-yet").map(cut_reason),
        state,
        changed_at: r["answeredAt"].as_u64().or(r["requestedAt"].as_u64())?,
        can_go: false,
        can_close: false,
        failed: None,
    })
}

pub(super) fn list() -> Vec<Line> {
    let requests = close_requests::close_requests_list();
    merged(TOLD.lock().unwrap().get_or_insert_default(), &requests)
}

/// Those whose answer hasn't been on screen
pub(super) fn unseen(lines: &[Line]) -> Vec<Line> {
    let mut guard = SEEN.lock().unwrap();
    let seen = guard.get_or_insert_default();
    seen.retain(|s| lines.iter().any(|l| l.mark() == *s));
    lines.iter().filter(|l| l.answered() && !seen.contains(&l.mark())).cloned().collect()
}

/// The report window stays when its last report ends (report_host.rs)
pub(super) fn any() -> bool {
    list().iter().any(Line::answered)
}

/// Tells the window of a change
pub(super) fn send(app: &AppHandle, lines: &[Line]) {
    let mut sent = SENT.lock().unwrap();
    if *sent != lines {
        *sent = lines.to_vec();
        app.emit("reports-answers-changed", lines).ok();
    }
}

/// From the page that isn't shown, at each scan and each change
#[tauri::command]
pub(crate) fn reports_answers_set(app: AppHandle, lines: Vec<Line>) {
    *TOLD.lock().unwrap() = Some(Told { lines, at: now_ms() });
    send(&app, &list());
}

#[tauri::command]
pub(crate) fn reports_answers() -> Vec<Line> {
    list()
}

#[tauri::command]
pub(crate) fn reports_answers_seen(answers: Vec<(String, u64)>) {
    SEEN.lock().unwrap().get_or_insert_default().extend(answers);
}

/// A press on one line of the window. Only a line on the list, so the window can't name a session of its own. Going and
/// closing are the page's, which finds the terminal; taking the notice away needs nothing of the session
#[tauri::command]
pub(crate) fn reports_answer_press(app: AppHandle, key: String, what: String) -> bool {
    let Some(line) = list().into_iter().find(|l| l.key == key) else { return false };
    let done = match what.as_str() {
        "away" => close_requests::take_away(&app, &line.key),
        "go" if line.can_go => app.emit_to(sessions_page::LABEL, "report-answer-press", (&line.key, "go")).is_ok(),
        "close" if line.can_close => app.emit_to(sessions_page::LABEL, "report-answer-press", (&line.key, "close")).is_ok(),
        _ => false,
    };
    append_log(&format!("[close-requests] {what} pressed on {}: {done}", line.key));
    if done && what == "away" {
        send(&app, &list());
    }
    done
}

/// The window's "Settings", and the link to "Reports" when no report has come
#[tauri::command]
pub(crate) fn reports_open_settings(app: AppHandle, reports: bool) {
    settings_window::open_settings(app, reports.then(|| "reports".to_string()));
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn request(session: &str, state: &str, at: u64) -> Value {
        json!({ "agent": "codex", "sessionId": session, "decider": session, "cwd": "/w/docs/", "requestedAt": 1, "answeredAt": at, "state": state, "reason": "x" })
    }

    fn page(session: &str, state: &str, at: u64) -> Line {
        Line { key: format!("codex-{session}"), state: state.into(), name: "named".into(), reason: None, changed_at: at, can_go: true, can_close: true, failed: None }
    }

    #[test]
    fn an_answer_the_page_hasnt_told_of_is_listed_from_its_file() {
        let alone = merged(&Told::default(), &[request("a", "closable", 100)]);
        assert_eq!((alone[0].name.as_str(), alone[0].can_close, &alone[0].reason), ("docs", false, &None));
        // Told while it was still being checked: the name is kept, and nothing can be pressed on the old state
        let told = Told { lines: vec![page("a", "checking", 1)], at: 90 };
        let changed = merged(&told, &[request("a", "not-yet", 100)]);
        assert_eq!((changed[0].name.as_str(), changed[0].state.as_str(), changed[0].can_go), ("named", "not-yet", false));
        assert_eq!(changed[0].reason.as_deref(), Some("x"));
    }

    #[test]
    fn the_pages_line_is_used_while_its_request_stands_and_one_it_hides_stays_hidden() {
        let told = Told { lines: vec![page("a", "closable", 100)], at: 200 };
        assert_eq!(merged(&told, &[request("a", "closable", 100)]), told.lines);
        assert!(merged(&told, &[]).is_empty(), "the request is gone");
        let hidden = Told { lines: Vec::new(), at: 100 + PAGE_FIRST_MS };
        assert!(merged(&hidden, &[request("a", "closable", 100)]).is_empty());
        assert_eq!(merged(&hidden, &[request("a", "closable", 101)]).len(), 1, "it may not have heard of it yet");
    }

    // The page's side of the same file: tests/close-requests.test.ts
    #[test]
    fn a_line_from_its_file_is_the_pages() {
        let cases: Value = serde_json::from_str(include_str!("../../../tests/fixtures/close-request-lines.json")).unwrap();
        let lines = merged(&Told::default(), cases["requests"].as_array().unwrap());
        let shown: Vec<Value> = lines
            .iter()
            .map(|l| {
                let mut line = json!({ "key": l.key, "state": l.state, "name": l.name, "changedAt": l.changed_at });
                if let Some(reason) = &l.reason {
                    line["reason"] = json!(reason);
                }
                line
            })
            .collect();
        assert_eq!(json!(shown), cases["lines"]);
    }

    #[test]
    fn an_answer_is_unseen_until_it_was_on_screen_and_again_when_it_changes() {
        let lines = [page("seen", "closable", 7), page("asked", "checking", 7)];
        assert_eq!(unseen(&lines), lines[..1]);
        reports_answers_seen(vec![("codex-seen".into(), 7)]);
        assert!(unseen(&lines).is_empty());
        assert_eq!(unseen(&[page("seen", "not-yet", 8)]).len(), 1);
    }
}
