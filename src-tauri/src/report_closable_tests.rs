use super::*;
use serde_json::json;
use std::cell::Cell;

const SENT: u64 = 1_798_261_368_000; // 2026-12-26T05:02:48Z

fn seen() -> Seen {
    Seen {
        root: "/r".into(),
        path: "/t.jsonl".into(),
        size: 1,
        modified: 1,
        jump_pid: None,
        started_again_at: SENT - 1,
        said_at: SENT + 1,
        wake_pending: false,
        codex_child: false,
    }
}

fn pane() -> Pane {
    serde_json::from_value(json!({ "pid": 5, "started": 1, "tty": "/dev/ttys001", "owner": 2, "id": "%1", "conversation": null, "accessed": null })).unwrap()
}

fn found(sender: Sender, waiting: bool, look: Look) -> Found {
    Found { sender, waiting, look, process: None, jumped_to: None }
}

fn told() -> Flagged {
    Flagged { told: Told::Bird(seen()), ..Flagged::default() }
}

#[test]
fn the_state_a_report_has() {
    let dir = test_dir::TestDir::new("closable-state");
    let ready = || Look::Found(pane());
    let session = Sender::Session;
    let (young, settled) = (SENT + 5_000, SENT + SETTLE_MS);
    let rows = [
        ("ready", found(session, true, ready()), young, Some(Closable::Ready)),
        ("ready long after the send", found(session, true, ready()), settled + 9_999_999, Some(Closable::Ready)),
        ("a subagent's", found(Sender::Subagent, true, Look::Nothing), settled, None),
        ("not known yet who sent it", found(Sender::Unknown, true, Look::Nothing), young, None),
        ("never known who sent it", found(Sender::Unknown, true, Look::Nothing), SENT + SENDER_LOOK_MS, Some(Closable::ByHand)),
        ("still in its turn", found(session, false, Look::Nothing), young, Some(Closable::Checking)),
        ("something runs on", found(session, false, Look::Nothing), settled, Some(Closable::ByHand)),
        ("no pane", found(session, true, Look::Nothing), young, Some(Closable::ByHand)),
        ("not asked", found(session, true, Look::Permission { app: 7, refused: false }), young, Some(Closable::PermissionAsk)),
        ("refused", found(session, true, Look::Permission { app: 7, refused: true }), young, Some(Closable::PermissionRefused)),
    ];
    for (name, found, now, expected) in rows {
        let mut f = told();
        assert_eq!(f.settle(Some(found), "claude", SENT, now, dir.path()), expected, "{name}");
        assert_eq!(f.pane.is_some(), expected == Some(Closable::Ready), "{name}");
    }
}

#[test]
fn a_session_with_no_bird_is_closed_by_hand() {
    let dir = test_dir::TestDir::new("closable-no-bird");
    let unknown = || Some(found(Sender::Unknown, false, Look::Nothing));
    let mut f = Flagged { told: Told::NoBird, ..Flagged::default() };
    assert_eq!(f.settle(unknown(), "codex", SENT, SENT + 1, dir.path()), None, "it may be a new session's, whose bird comes");
    assert_eq!(f.settle(unknown(), "codex", SENT, SENT + SENDER_LOOK_MS, dir.path()), Some(Closable::ByHand));
    let mut nothing_told = Flagged::default();
    assert_eq!(nothing_told.settle(unknown(), "codex", SENT, SENT + 1, dir.path()), None);
}

#[test]
fn a_session_that_started_on_something_new_has_moved_on_for_good() {
    let dir = test_dir::TestDir::new("closable-moved");
    let ok = || Some(found(Sender::Session, true, Look::Found(pane())));
    let bird = |started: u64, said: u64| Told::Bird(Seen { started_again_at: started, said_at: said, ..seen() });
    let first = SENT + 5_000;
    // (agent, told after it was first seen waiting, moved on)
    let rows = [
        ("claude", bird(SENT + 1, SENT + 1), true),
        ("codex", bird(SENT + 1, SENT + 1), true),
        ("claude", bird(SENT, first), false),
        ("claude", bird(SENT - 1, first + 1), true),
        ("codex", bird(SENT - 1, first + 9_000), false),
    ];
    for (n, (agent, later, moved)) in rows.into_iter().enumerate() {
        let folder = dir.join(n.to_string());
        fs::create_dir_all(&folder).unwrap();
        let mut f = told();
        assert_eq!(f.settle(ok(), agent, SENT, first, &folder), Some(Closable::Ready));
        f.told = later;
        assert_eq!(f.told_of_new_work(agent, SENT, &folder), moved, "{n}");
        assert!(!f.told_of_new_work(agent, SENT, &folder), "said once");
        f.told = Told::Bird(seen());
        let then = f.settle(ok(), agent, SENT, first + 10_000, &folder);
        assert_eq!(then, Some(if moved { Closable::MovedOn } else { Closable::Ready }), "{n}");
        // After a restart
        let mut again = Flagged::of(&json!({ "closable": true }), &folder).unwrap();
        assert_eq!((again.moved_on, again.waited_at), (moved, Some(first)), "{n}");
        assert_eq!(again.settle(None, agent, SENT, first, &folder), moved.then_some(Closable::MovedOn), "{n}");
    }
    assert!(Flagged::of(&json!({ "closable": "yes" }), dir.path()).is_none());
    assert!(Flagged::of(&json!({}), dir.path()).is_none());
}

#[test]
fn another_report_after_it_moves_it_on_but_a_subagents_stays_ordinary() {
    let dir = test_dir::TestDir::new("closable-another");
    let mut f = told();
    f.another_came(dir.path());
    assert_eq!(f.settle(Some(found(Sender::Session, true, Look::Found(pane()))), "codex", SENT, SENT + 1, dir.path()), Some(Closable::MovedOn));
    let mut chick = told();
    chick.another_came(dir.path());
    assert_eq!(chick.settle(Some(found(Sender::Subagent, false, Look::Nothing)), "claude", SENT, SENT + 1, dir.path()), None);
}

#[test]
fn a_press_goes_on_after_input_only_when_it_has_stopped_and_nothing_else_changed() {
    let conversation = |accessed: Option<u64>, title: &str| -> Pane {
        serde_json::from_value(json!({ "pid": 5, "started": 1, "tty": "/dev/ttys001", "owner": 2, "id": "a",
            "conversation": [9, title], "accessed": accessed.map(|s| json!({ "secs": s, "nanos": 0 })) })).unwrap()
    };
    let at = |s| Some(conversation(Some(s), "n"));
    let found = conversation(Some(1), "n");
    let rows = [
        ("input, then none", vec![at(2), at(2)], at(2)),
        ("someone types", vec![at(2), at(3)], None),
        ("no input: refused for another reason", vec![at(1), at(1)], None),
        ("another conversation", vec![Some(conversation(Some(2), "m")), at(2)], None),
        ("another conversation after the wait", vec![at(2), Some(conversation(Some(2), "m"))], None),
        ("not found again", vec![at(2), None], None),
        ("not found", vec![None, at(2)], None),
        ("a time that can't be read", vec![Some(conversation(None, "n")), at(2)], None),
    ];
    for (name, looks, expected) in rows {
        let mut looks = looks.into_iter();
        assert_eq!(settled_after_input(&found, || looks.next().unwrap(), || ()), expected, "{name}");
    }
    assert_eq!(settled_after_input(&pane(), || Some(pane()), || ()), None, "a pane whose input isn't compared");
}

#[test]
fn a_process_is_the_conversations_own_unless_a_shared_server_runs_it() {
    let target = |conversation| PaneProcess { pid: 5, conversation };
    assert!(runs_the_conversation(&target(None)));
    assert!(runs_the_conversation(&target(Some((5, "one of its own two".into())))));
    assert!(!runs_the_conversation(&target(Some((9, "on the shared server".into())))));
}

#[test]
fn a_session_has_ended_only_with_nothing_lost() {
    let known = |sender, moved_on| Flagged { sender, moved_on, process: Some((9, "1".into())), ..Flagged::default() };
    let gone = |_: u32, _: &str| false;
    assert!(known(Sender::Session, false).session_ended(false, gone));
    assert!(!known(Sender::Session, false).session_ended(false, |pid, start| pid == 9 && start == "1"), "it runs");
    assert!(!known(Sender::Session, false).session_ended(true, gone), "something is written");
    assert!(!known(Sender::Session, true).session_ended(false, gone), "it has moved on");
    assert!(!known(Sender::Subagent, false).session_ended(false, gone));
    assert!(!Flagged::default().session_ended(false, gone), "its process was never known");
    let by_bird = |told| Flagged { told, jumped_to: Some((8, "1".into())), sender: Sender::Session, ..Flagged::default() };
    assert!(by_bird(Told::NoBird).session_ended(false, gone), "neither its bird nor the process it jumped to is there");
    assert!(!by_bird(Told::Bird(seen())).session_ended(false, gone), "the process may have been another session's");
    assert!(!by_bird(Told::NoBird).session_ended(false, |pid, _| pid == 8));
    assert!(!by_bird(Told::NoBird).session_ended(true, gone));
}

#[test]
fn a_command_that_went_first_is_held_for_a_while() {
    let mut f = Flagged { sender: Sender::Session, process: Some((9, "1".into())), ..Flagged::default() };
    assert!(f.hold_withdrawal(false, 100));
    assert!(f.hold_withdrawal(false, 99 + WAITER_GONE_HOLD_MS));
    assert!(!f.hold_withdrawal(false, 100 + WAITER_GONE_HOLD_MS));
    let mut written = Flagged { process: Some((9, "1".into())), ..Flagged::default() };
    assert!(!written.hold_withdrawal(true, 100));
    assert!(!Flagged::default().hold_withdrawal(false, 100));
}

#[test]
fn a_pane_is_closed_only_once_it_is_seen_gone() {
    let after = |answers: Vec<Option<bool>>| {
        let n = Cell::new(0);
        wait_until_gone(
            || {
                n.set(n.get() + 1);
                answers.get(n.get() - 1).copied().unwrap_or(*answers.last().unwrap())
            },
            Duration::from_millis(60),
            Duration::from_millis(5),
        )
    };
    assert!(after(vec![Some(false), None, Some(true)]));
    assert!(!after(vec![Some(false)]), "the terminal asked, and nobody agreed");
    assert!(!after(vec![None]), "a list that can't be read isn't a pane gone");
}

#[test]
fn claude_code_waits_only_on_the_send() {
    const SHELL: &str = "/bin/zsh -c source /h/.claude/shell-snapshots/snapshot-zsh-1.sh && eval";
    let base = format!("  1     0 /sbin/launchd\n 10     1 -zsh\n 20    10 claude\n 30    20 {SHELL} 'send --closable r.md'\n 31    30 send --closable r.md\n 40    20 npm exec some-mcp-server\n 41    20 caffeinate -i\n");
    assert!(only_the_send_runs(&base, 20, 31));
    assert!(only_the_send_runs(&base, 20, 30), "the shell became the command");
    for (name, ps, waiter) in [
        ("another background command or a Monitor", format!("{base} 50    20 {SHELL} 'tail -f log'\n"), 31),
        ("the command of another process", format!("{base} 60     1 send\n"), 60),
        ("a waiting command not there", base.clone(), 99),
        ("no snapshot", base.replace("/shell-snapshots/", "/x/"), 31),
        ("an empty list", String::new(), 31),
    ] {
        assert!(!only_the_send_runs(&ps, 20, waiter), "{name}");
    }
    let elsewhere = format!("{base} 70    21 {SHELL} 'sleep 9'\n");
    assert!(only_the_send_runs(&elsewhere, 20, 31), "another session's command");
}

#[test]
fn who_sent_it_in_claude_code() {
    let dir = test_dir::TestDir::new("closable-sender");
    let main = dir.join("s.jsonl");
    let chicks = dir.join("s").join("subagents");
    fs::create_dir_all(&chicks).unwrap();
    fs::write(&main, "{\"toolUseResult\":{\"backgroundTaskId\":\"own1\"}}\n{\"text\":\"task chick1 ended\"}\n").unwrap();
    fs::write(chicks.join("agent-a.jsonl"), "{\"toolUseResult\":{\"backgroundTaskId\":\"chick1\"}}\n").unwrap();
    assert_eq!(claude_sender("own1", &main), Some(Sender::Session));
    assert_eq!(claude_sender("chick1", &main), Some(Sender::Subagent));
    assert_eq!(claude_sender("own", &main), None);
    for (out, id) in [
        ("/tmp/claude/p/tasks/b12f.output", Some("b12f")),
        ("/tmp/claude/p/other/b12f.output", None),
        ("/tmp/claude/p/tasks/b12f.txt", None),
        ("/dev/ttys001", None),
        ("/tmp/tasks/a\"b.output", None),
    ] {
        assert_eq!(task_of(out).as_deref(), id, "{out}");
    }
}

/// Who a transcript that a real Claude Code wrote says ran a background command. On stdin: the task's id and the
/// session's transcript
#[test]
#[ignore = "reads the Claude Code transcript named on stdin"]
fn reads_a_real_claude_code_transcript() {
    let mut line = String::new();
    std::io::stdin().read_line(&mut line).unwrap();
    let (task, transcript) = line.trim().split_once(' ').unwrap();
    println!("{task}: {:?}", claude_sender(task, Path::new(transcript)));
}

fn row(at: &str, kind: &str, payload: Value) -> String {
    format!("{{\"timestamp\":\"2026-12-26T05:{at}Z\",\"type\":\"{kind}\",\"payload\":{payload}}}\n")
}

fn commands(at: &str, text: &str) -> String {
    let text = format!("<command_sessions>{text}</command_sessions>");
    row(at, "response_item", json!({ "type": "message", "role": "developer", "content": [{ "type": "input_text", "text": text }] }))
}

fn exec(at: &str, script: &str) -> String {
    row(at, "response_item", json!({ "type": "custom_tool_call", "name": "exec", "input": script }))
}

#[test]
fn codex_waits_only_on_the_send() {
    let sent = exec("02:47.000", "text(await tools.exec_command({cmd:\"send --closable /w/r.md\",yield_time_ms:1000}))");
    let one = commands("02:51.048", "running 65635");
    let poll = exec("02:54.464", "let r;do{r=await tools.write_stdin({session_id:65635,chars:\"\"})}while(r.session_id);text(r)");
    let call = |name: &str| row("02:54.464", "response_item", json!({ "type": "function_call", "name": name, "arguments": "{}" }));
    let end = |kind: &str, at: &str| row(at, "event_msg", json!({ "type": kind }));
    let base = format!("{sent}{one}");
    let rows = [
        ("just sent", base.clone(), true),
        ("polling in a script", format!("{base}{poll}"), true),
        ("wait", format!("{base}{}", call("wait")), true),
        ("write_stdin", format!("{base}{}", call("write_stdin")), true),
        ("another call", format!("{base}{}", call("apply_patch")), false),
        ("a script that does more", format!("{base}{}", exec("02:55.000", "await tools.write_stdin({});await tools.apply_patch({})")), false),
        ("a script that picks its tools", format!("{base}{}", exec("02:55.000", "await tools[n]({});await tools.write_stdin({})")), false),
        ("a script with no tool", format!("{base}{}", exec("02:55.000", "text(1)")), false),
        ("the next command", format!("{base}{}", exec("02:55.000", "await tools.exec_command({cmd:\"ls\"})")), false),
        ("before the list of commands came", sent.clone(), false),
        ("a list from before the send", format!("{}{sent}", commands("02:40.000", "running 1")), false),
        ("two commands", format!("{sent}{}{poll}", commands("02:51.048", "running 65635 7")), false),
        ("one in use", format!("{sent}{}{poll}", commands("02:51.048", "running 65635 (in use)")), true),
        ("one that exited", format!("{sent}{}{poll}", commands("02:51.048", "running 65635 | exited; poll to collect 41")), true),
        ("a list cut short", format!("{sent}{}{poll}", commands("02:51.048", "running 65635 | exited; poll to collect 41 | 3 omitted")), false),
        ("none", format!("{base}{}{poll}", commands("02:52.000", "none")), false),
        ("a form not known", format!("{sent}{}{poll}", commands("02:51.048", "running 65635 as cell 3")), false),
        ("its turn ended", format!("{base}{poll}{}", end("task_complete", "03:00.000")), false),
        ("stopped", format!("{base}{poll}{}", end("turn_aborted", "03:00.000")), false),
        ("the turn before ended", format!("{}{base}{poll}", end("task_complete", "02:00.000")), true),
        ("the words in an output", format!("{base}{poll}{}", row("03:00.000", "response_item", json!({ "type": "custom_tool_call_output", "output": "\"task_complete\"" }))), true),
    ];
    for (name, text, expected) in rows {
        assert_eq!(codex_waits(&Tail { text, whole: true }, SENT, "r.md"), expected, "{name}");
    }
    let late = format!("{one}{poll}");
    assert!(!codex_waits(&Tail { text: late, whole: false }, SENT, "r.md"), "more came after the send than is read");
    assert!(codex_waits(&Tail { text: format!("{base}{poll}"), whole: false }, SENT, "r.md"));
}

/// What a rollout that a real Codex wrote gives, line by line. On stdin, one JSON line: `rollout`, and `sentAt` and
/// `source` of the report's meta.json. A report sent without the flag is read as if it had it
#[test]
#[ignore = "reads the Codex rollout named on stdin"]
fn reads_a_real_codex_rollout() {
    let mut line = String::new();
    std::io::stdin().read_line(&mut line).unwrap();
    let of: Value = serde_json::from_str(&line).unwrap();
    let (sent_at, source) = (of["sentAt"].as_u64().unwrap(), of["source"].as_str().unwrap());
    let rollout = fs::read_to_string(of["rollout"].as_str().unwrap()).unwrap();
    let rollout = rollout.replace("report-send /", "report-send --closable /");
    let mut text = String::new();
    let mut before = None;
    for (n, line) in rollout.lines().enumerate() {
        text.push_str(line);
        text.push('\n');
        let waits = codex_waits(&Tail { text: text.clone(), whole: true }, sent_at, source);
        if before != Some(waits) {
            let v: Value = serde_json::from_str(line).unwrap();
            println!("line {} {} {} {}: waits={waits}", n + 1, v["timestamp"], v["type"], v["payload"]["type"]);
        }
        before = Some(waits);
    }
}

#[test]
fn codex_writes_that_only_wait() {
    let ok = [
        row("03:00.000", "event_msg", json!({ "type": "token_count" })),
        row("03:00.000", "response_item", json!({ "type": "custom_tool_call_output" })),
        exec("03:01.000", "await tools.write_stdin({})"),
        commands("03:01.000", "running 1"),
        row("03:01.000", "world_state", json!({})),
    ];
    assert!(only_waiting_lines(&ok.concat()));
    for (name, line) in [
        ("the user typed", row("03:02.000", "response_item", json!({ "type": "message", "role": "user" }))),
        ("a turn started", row("03:02.000", "event_msg", json!({ "type": "task_started" }))),
        ("a turn ended", row("03:02.000", "event_msg", json!({ "type": "task_complete" }))),
        ("another call", exec("03:02.000", "await tools.exec_command({})")),
        ("a kind not known", row("03:02.000", "surprise", json!({}))),
        ("half a line", "{\"timestamp\":".to_string()),
    ] {
        assert!(!only_waiting_lines(&format!("{}{line}", ok.concat())), "{name}");
    }
}

#[test]
fn a_transcript_that_grew_is_another_one_except_for_codex_waiting() {
    let dir = test_dir::TestDir::new("closable-unchanged");
    let path = dir.join("t.jsonl");
    let poll = exec("03:01.000", "await tools.write_stdin({})");
    fs::write(&path, &poll).unwrap();
    let meta = fs::metadata(&path).unwrap();
    let modified = meta.modified().unwrap().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64;
    let s = Seen { path: path.to_str().unwrap().into(), size: meta.len(), modified, ..seen() };
    assert!(unchanged("claude", &s) && unchanged("codex", &s));
    fs::write(&path, format!("{poll}{poll}")).unwrap();
    assert!(!unchanged("claude", &s));
    assert!(unchanged("codex", &s));
    fs::write(&path, format!("{poll}{}", row("03:02.000", "event_msg", json!({ "type": "task_started" })))).unwrap();
    assert!(!unchanged("codex", &s));
    fs::write(&path, "").unwrap();
    assert!(!unchanged("codex", &s), "another file");
    fs::remove_file(&path).unwrap();
    assert!(!unchanged("claude", &s));
}

#[test]
fn a_child_agent_in_a_turn_keeps_the_session_working() {
    let dir = test_dir::TestDir::new("closable-children");
    let db = rusqlite::Connection::open_in_memory().unwrap();
    db.execute_batch(
        "CREATE TABLE thread_spawn_edges(parent_thread_id, child_thread_id, status); CREATE TABLE threads(id, rollout_path);
         INSERT INTO thread_spawn_edges VALUES ('p','a','open'), ('a','b','open'), ('other','c','open');",
    )
    .unwrap();
    let event = |kind: &str| row("03:00.000", "event_msg", json!({ "type": kind }));
    for (id, text) in [("a", event("task_complete")), ("b", event("task_complete")), ("c", event("task_started"))] {
        let path = dir.join(id);
        fs::write(&path, text).unwrap();
        db.execute("INSERT INTO threads VALUES (?1, ?2)", (id, path.to_str().unwrap())).unwrap();
    }
    assert!(no_child_runs(&db, "p") && no_child_runs(&db, "none"));
    assert!(!no_child_runs(&db, "other"));
    fs::write(dir.join("b"), format!("{}{}", event("task_complete"), event("task_started"))).unwrap();
    assert!(!no_child_runs(&db, "p"), "a child's child");
    fs::write(dir.join("b"), format!("{}{}", event("task_started"), event("turn_aborted"))).unwrap();
    assert!(no_child_runs(&db, "p"));
    fs::write(dir.join("b"), "").unwrap();
    assert!(!no_child_runs(&db, "p"), "no turn seen");
    // The end is far from the end of the file
    let filler = row("03:00.000", "event_msg", json!({ "type": "token_count", "x": "y".repeat(100_000) }));
    fs::write(dir.join("b"), format!("{}{filler}", event("task_complete"))).unwrap();
    assert!(no_child_runs(&db, "p"));
    fs::remove_file(dir.join("a")).unwrap();
    assert!(!no_child_runs(&db, "p"), "one that can't be read");
}

#[test]
fn a_lines_time_is_read_in_milliseconds() {
    for (stamp, ms) in [
        ("2026-12-26T05:02:48.000Z", Some(SENT)),
        ("2026-12-26T05:02:48.5Z", Some(SENT + 500)),
        ("2026-12-26T05:02:48Z", Some(SENT)),
        ("1970-01-01T00:00:00.001Z", Some(1)),
        ("2028-02-29T00:00:00.000Z", Some(1_835_395_200_000)),
        ("yesterday", None),
        ("2026-12-26T05:02:48+09:00", None),
    ] {
        assert_eq!(line_time(&format!("{{\"timestamp\":\"{stamp}\",\"type\":\"x\"}}")), ms, "{stamp}");
    }
    assert_eq!(line_time("{\"type\":\"x\"}"), None);
}

#[test]
fn a_tail_starts_at_a_line() {
    let dir = test_dir::TestDir::new("closable-tail");
    let path = dir.join("t");
    fs::write(&path, "first\nsecond\nthird\n").unwrap();
    let t = tail(&path, 9).unwrap();
    assert_eq!((t.text.as_str(), t.whole), ("third\n", false));
    let t = tail(&path, 100).unwrap();
    assert_eq!((t.text.lines().count(), t.whole), (3, true));
    assert!(tail(&dir.join("none"), 9).is_none());
}
