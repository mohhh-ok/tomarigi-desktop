// The tool calls Claude Code's auto mode blocked and asks the user about once the turn is over ("Run anyway?" above the
// input box), read from the transcript (docs/design/waiting-question-mark.md "A call that auto mode blocked"). Claude
// Code's own status says idle while it asks, so nothing else tells that the session waits

use crate::liveness::{is_turn_end, next_line, tool_results_of, TURN_END};
use memchr::memmem;
use serde::{Deserialize, Serialize};
use std::io::BufRead;

/// On the denied result of a call Claude Code asks the user about later. A block it doesn't ask about has no such field
const ASKED_LATER: &[u8] = b"\"toolDenialAskedLater\":true";
/// Copies of the requests sent to the API: they quote the calls and the results of other lines, and are large
const REQUEST_COPY: &[u8] = b"{\"type\":\"api-request";
/// The same as a wrap_up's ask and a card's title (TEXT_FIELD_LIMIT in lib/transcript-entry.ts)
const LABEL_MAX_CHARS: usize = 500;

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Call {
    id: String,
    /// The tool and its input without the description, which the model words anew when it repeats a call
    key: String,
    label: String,
}

/// A response's calls run in parallel, and each is its own line in the transcript
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
struct Response {
    id: String,
    call_ids: Vec<String>,
}

/// A blocked call Claude Code asks about. label is the model's description of it, as the prompt shows it
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BlockedCall {
    key: String,
    label: String,
    /// Timestamp of the end of the turn, when Claude Code starts asking
    at: String,
}

/// What a read leaves for the next one. The page keeps it and passes it back as it came
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BlockedCalls {
    /// Oldest first, the order Claude Code asks in
    pending: Vec<BlockedCall>,
    /// The running turn's calls with no result yet
    open: Vec<Call>,
    /// The running turn's last response that made calls
    last_response: Option<Response>,
    /// The call of that response whose block is one to ask about
    last_blocked: Option<Call>,
}

/// Where the lines BlockedCalls::read has to parse begin. Nothing before the turn of the first block asked about changes
/// its result, and that turn is only known once the block is reached, so the part is looked through first
pub(crate) struct FirstBlockedTurn {
    /// Position in the file
    pub(crate) from: u64,
    /// A turn ended in the part before from
    after_turn_end: bool,
    found: bool,
}

impl FirstBlockedTurn {
    pub(crate) fn new(start: u64, left: &BlockedCalls) -> Self {
        Self { from: start, after_turn_end: false, found: !left.pending.is_empty() || left.last_blocked.is_some() }
    }

    /// Every line of the part in order. next: the position after the line
    pub(crate) fn look(&mut self, line: &[u8], next: u64) {
        if self.found {
            return;
        }
        let block = memmem::find(line, ASKED_LATER);
        if memmem::rfind(&line[..block.unwrap_or(line.len())], TURN_END).is_some() {
            self.from = next;
            self.after_turn_end = true;
        }
        self.found = block.is_some();
    }
}

impl BlockedCalls {
    /// Goes on with the lines of the part read, given from turn.from on. typed: whether a line is a message the user typed
    pub(crate) fn read(
        &mut self,
        mut lines: impl BufRead,
        turn: &FirstBlockedTurn,
        is_own: impl Fn(&serde_json::Value) -> bool,
        typed: impl Fn(&serde_json::Value) -> bool,
    ) -> std::io::Result<()> {
        if turn.after_turn_end {
            self.open.clear();
        }
        let mut line = Vec::new();
        while next_line(&mut lines, &mut line)?.is_some() {
            if line.starts_with(REQUEST_COPY) {
                continue;
            }
            let Ok(entry) = serde_json::from_slice::<serde_json::Value>(&line) else { continue };
            if is_own(&entry) {
                self.step(&entry, typed(&entry));
            }
        }
        Ok(())
    }

    fn step(&mut self, entry: &serde_json::Value, typed: bool) {
        // The user was at the input box, right under the prompt: whatever they typed is their answer
        if typed {
            *self = Self::default();
            return;
        }
        let blocks = || entry.pointer("/message/content").and_then(|c| c.as_array()).into_iter().flatten();
        match entry.get("type").and_then(|t| t.as_str()) {
            Some("assistant") => {
                let message_id = entry.pointer("/message/id").and_then(|i| i.as_str());
                for call in blocks().filter_map(call_of) {
                    let response_id = message_id.unwrap_or(&call.id);
                    if self.last_response.as_ref().is_none_or(|r| r.id != response_id) {
                        self.last_blocked = None;
                        self.last_response = Some(Response { id: response_id.to_string(), call_ids: Vec::new() });
                    }
                    if let Some(response) = &mut self.last_response {
                        response.call_ids.push(call.id.clone());
                    }
                    self.open.push(call);
                }
            }
            Some("user") => {
                for (id, _) in tool_results_of(entry) {
                    let Some(i) = self.open.iter().position(|c| c.id == id) else { continue };
                    let call = self.open.remove(i);
                    if entry.get("toolDenialKind").is_none() {
                        self.pending.retain(|p| p.key != call.key);
                    } else if entry.get("toolDenialAskedLater").and_then(|v| v.as_bool()) == Some(true) {
                        // Of several blocked, the one called last, whichever result came last
                        let place = |id: &str| self.last_response.as_ref().and_then(|r| r.call_ids.iter().position(|c| c == id));
                        if place(&id) > self.last_blocked.as_ref().and_then(|b| place(&b.id)) {
                            self.last_blocked = Some(call);
                        }
                    }
                }
            }
            _ if is_turn_end(entry) => {
                self.open.clear();
                let Some(call) = self.last_blocked.take() else { return };
                let at = entry.get("timestamp").and_then(|t| t.as_str()).unwrap_or_default().to_string();
                let asked = BlockedCall { key: call.key, label: call.label, at };
                // The prompt of the earlier one may have gone with a process that ended: the time of the last block tells
                match self.pending.iter_mut().find(|p| p.key == asked.key) {
                    Some(earlier) => *earlier = asked,
                    None => self.pending.push(asked),
                }
            }
            _ => {}
        }
    }
}

fn call_of(block: &serde_json::Value) -> Option<Call> {
    if block.get("type").and_then(|t| t.as_str()) != Some("tool_use") {
        return None;
    }
    let id = block.get("id")?.as_str()?.to_string();
    let name = block.get("name")?.as_str()?;
    let mut input = block.get("input").cloned().unwrap_or_default();
    let described = input.as_object_mut().and_then(|o| o.remove("description"));
    let input_text = |k: &str| input.get(k).and_then(|v| v.as_str());
    // Not the command or the URL: they can hold a secret, and the label is sent to the concierge's provider
    let label = [described.as_ref().and_then(|d| d.as_str()), input_text("file_path"), Some(name)]
        .into_iter()
        .flatten()
        .map(|t| t.split_whitespace().collect::<Vec<_>>().join(" "))
        .find(|t| !t.is_empty())?;
    Some(Call { id, key: format!("{name} {input}"), label: label.chars().take(LABEL_MAX_CHARS).collect() })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const DELETE: &str = "rm -r build";

    fn call(id: &str, command: &str, description: &str) -> String {
        json!({ "type": "assistant", "message": { "content": [{ "type": "tool_use", "id": id, "name": "Bash", "input": { "command": command, "description": description } }] } }).to_string()
    }
    fn call_in(response: &str, id: &str, command: &str, description: &str) -> String {
        let mut line: serde_json::Value = serde_json::from_str(&call(id, command, description)).unwrap();
        line["message"]["id"] = json!(response);
        line.to_string()
    }
    fn ran(id: &str) -> String {
        json!({ "type": "user", "message": { "content": [{ "type": "tool_result", "tool_use_id": id, "content": "ok" }] } }).to_string()
    }
    fn blocked(id: &str, asked_later: bool) -> String {
        let mut line = json!({ "type": "user", "toolDenialKind": "automode-blocked", "message": { "content": [{ "type": "tool_result", "tool_use_id": id, "is_error": true, "content": "Permission for this action was denied" }] } });
        if asked_later {
            line["toolDenialAskedLater"] = json!(true);
        }
        line.to_string()
    }
    fn end(at: &str) -> String {
        json!({ "type": "system", "subtype": "turn_duration", "timestamp": at }).to_string()
    }
    fn prompt(kind: &str) -> String {
        json!({ "type": "user", "turnOrigin": kind, "message": { "content": "go" } }).to_string()
    }

    fn read(state: &mut BlockedCalls, lines: &[String]) {
        let part = lines.join("\n") + "\n";
        let mut turn = FirstBlockedTurn::new(0, state);
        let mut at = 0;
        for line in part.split_inclusive('\n') {
            at += line.len();
            turn.look(line.as_bytes(), at as u64);
        }
        let from = &part.as_bytes()[turn.from as usize..];
        state.read(from, &turn, |e| e.get("isSidechain").is_none(), |e| e["turnOrigin"] == "human").unwrap();
    }
    fn labels(state: &BlockedCalls) -> Vec<&str> {
        state.pending.iter().map(|p| p.label.as_str()).collect()
    }
    fn after(lines: &[String]) -> Vec<String> {
        let mut state = BlockedCalls::default();
        read(&mut state, lines);
        labels(&state).iter().map(|l| l.to_string()).collect()
    }

    #[test]
    fn a_blocked_last_call_waits_through_turns_the_user_did_not_start() {
        let mut lines = vec![prompt("human"), call("a", DELETE, "delete the build"), blocked("a", true)];
        assert!(after(&lines).is_empty(), "nothing is asked while the turn runs");
        lines.push(end("t1"));
        lines.extend([prompt("peer"), call("b", "ls", "list"), ran("b"), end("t2"), prompt("task_notification"), end("t3")]);
        assert_eq!(after(&lines), ["delete the build"]);
    }

    #[test]
    fn a_block_claude_code_does_not_ask_about_is_no_wait() {
        assert!(after(&[call("a", DELETE, "delete"), blocked("a", false), end("t")]).is_empty(), "no mark");
        assert!(after(&[call("a", DELETE, "delete"), blocked("a", true), call("b", "ls", "list"), ran("b"), end("t")]).is_empty(), "not the last call");
    }

    #[test]
    fn a_block_among_the_parallel_calls_of_the_last_response_is_a_wait() {
        let (a, b) = (call_in("m1", "a", DELETE, "delete the build"), call_in("m1", "b", "ls", "list"));
        let (denied, listed) = (blocked("a", true), ran("b"));
        for lines in [
            [&a, &b, &denied, &listed],
            [&a, &b, &listed, &denied],
            [&a, &denied, &b, &listed],
            [&b, &a, &denied, &listed],
        ] {
            let lines: Vec<String> = lines.into_iter().cloned().collect();
            assert_eq!(after(&[&lines[..], &[end("t")]].concat()), ["delete the build"], "{lines:?}");
            let later = [call_in("m2", "c", "ls", "list again"), ran("c"), end("t")];
            assert!(after(&[&lines[..], &later].concat()).is_empty(), "a later response made a call: {lines:?}");
        }
    }

    #[test]
    fn of_several_blocked_in_a_response_the_one_called_last_is_asked_about() {
        let calls = [call_in("m1", "a", DELETE, "delete the build"), call_in("m1", "b", "rm -r cache", "delete the cache")];
        for results in [["a", "b"], ["b", "a"]] {
            let results = results.map(|id| blocked(id, true));
            assert_eq!(after(&[&calls[..], &results[..], &[end("t")]].concat()), ["delete the cache"]);
        }
    }

    #[test]
    fn what_ends_the_wait() {
        let waiting = [call("a", DELETE, "delete the build"), blocked("a", true), end("t1")];
        assert!(after(&[&waiting[..], &[prompt("human")]].concat()).is_empty(), "the user typed something");
        assert!(after(&[&waiting[..], &[call("b", DELETE, "delete it, allowed"), ran("b")]].concat()).is_empty(), "the call ran");
        assert_eq!(after(&[&waiting[..], &[call("b", "rm -r cache", "delete"), ran("b")]].concat()), ["delete the build"], "another call ran");
    }

    #[test]
    fn blocks_are_asked_about_oldest_first_and_once_per_call_with_the_time_of_the_last() {
        let lines = [
            call("a", DELETE, "delete the build"), blocked("a", true), end("t1"),
            call("b", "rm -r cache", "delete the cache"), blocked("b", true), end("t2"),
            call("c", DELETE, "delete the build again"), blocked("c", true), end("t3"),
        ];
        assert_eq!(after(&lines), ["delete the build again", "delete the cache"]);
        let mut state = BlockedCalls::default();
        read(&mut state, &lines);
        assert_eq!(state.pending.iter().map(|p| p.at.as_str()).collect::<Vec<_>>(), ["t3", "t2"]);
    }

    /// The page reads only what was added since, and passes back what the read before left
    #[test]
    fn reads_in_parts_give_what_one_read_gives() {
        let lines = [
            prompt("human"), call("z", "ls", "list"), ran("z"), end("t0"),
            prompt("peer"), call("a", DELETE, "delete the build"), blocked("a", true), end("t1"), prompt("peer"), end("t2"),
        ];
        for cut in 0..=lines.len() {
            let mut state = BlockedCalls::default();
            read(&mut state, &lines[..cut]);
            let passed = serde_json::to_string(&state).unwrap();
            let mut state: BlockedCalls = serde_json::from_str(&passed).unwrap();
            read(&mut state, &lines[cut..]);
            assert_eq!(labels(&state), ["delete the build"], "cut at {cut}");
        }
    }

    #[test]
    fn a_subagents_line_and_a_copy_of_a_request_are_not_read() {
        let mut side: serde_json::Value = serde_json::from_str(&call("s", "ls", "list")).unwrap();
        side["isSidechain"] = json!(true);
        let copy = r#"{"type":"api-request-blob","message":{"content":[]},"toolDenialAskedLater":true}"#.to_string();
        assert_eq!(after(&[call("a", DELETE, "delete the build"), blocked("a", true), side.to_string(), copy, end("t")]), ["delete the build"]);
    }

    /// Not a check: prints what the scan leaves for each transcript in TOMARIGI_BLOCKED_FILES (one per line) as
    /// `BLOCKED\t<path>\t<ms>\t<json>`, to compare with what the panes show
    #[test]
    #[ignore]
    fn print_blocked_calls() {
        for path in std::env::var("TOMARIGI_BLOCKED_FILES").unwrap_or_default().lines().filter(|l| !l.is_empty()) {
            let started = std::time::Instant::now();
            let Ok(scan) = crate::liveness::scan_transcript_peers(path, 0, &[], BlockedCalls::default(), None) else { continue };
            println!("BLOCKED\t{path}\t{}\t{}", started.elapsed().as_millis(), serde_json::to_string(&scan.blocked_calls.pending).unwrap());
        }
    }

    #[test]
    fn a_call_without_a_description_is_named_by_its_file_or_tool_not_its_command() {
        let label = |input: serde_json::Value| call_of(&json!({ "type": "tool_use", "id": "a", "name": "Write", "input": input })).unwrap().label;
        assert_eq!(label(json!({ "command": "curl -H 'Authorization: x'", "url": "https://example.com/?key=x" })), "Write");
        assert_eq!(label(json!({ "command": "ls", "description": "List  the\n files" })), "List the files");
        assert_eq!(label(json!({ "file_path": "/tmp/a", "content": "x" })), "/tmp/a");
        assert_eq!(label(json!({ "description": " " })), "Write");
    }
}
