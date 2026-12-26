// The same file sent again from the same session replaces the older report that still waits (R10): done by the command
// for a send it writes into the reports folder, and by the app for one it takes in from a handover folder
use crate::private_fs::{read_json, write_private};
use serde_json::{json, Value};
use std::fs;
use std::path::Path;

/// The sender of a report, as its `meta.json` has it
pub struct Sender<'a> {
    pub agent: &'a str,
    pub session: &'a str,
    pub real_source: &'a str,
}

impl Sender<'_> {
    pub fn sent(&self, meta: &Value) -> bool {
        meta["agent"] == self.agent && meta["sessionId"] == self.session && meta["realSource"] == self.real_source
    }
}

/// Answers `replaced` every report in `reports` but `id` that `sender` sent, that has no answer yet and that `may_end`
/// lets go
pub fn replace_older(reports: &Path, id: &str, sender: &Sender, may_end: impl Fn(&Value) -> bool) {
    let Ok(names) = fs::read_dir(reports) else { return };
    for e in names.flatten() {
        if e.file_name().to_string_lossy() == id {
            continue;
        }
        let Some(m) = read_json(&e.path().join("meta.json")) else { continue };
        if !sender.sent(&m) || !may_end(&m) || e.path().join("result.json").exists() {
            continue;
        }
        write_private(&e.path().join("result.json"), &json!({ "status": "replaced" }).to_string()).ok();
    }
}

/// Whether another report of the same session waits for the user: not the same file's, which a new send replaces, nor one
/// answered already. `waits` says whether the command of a report still runs
pub fn another_waits(reports: &Path, sender: &Sender, waits: impl Fn(&Value) -> bool) -> bool {
    let Ok(names) = fs::read_dir(reports) else { return false };
    names.flatten().any(|e| {
        !e.path().join("result.json").exists()
            && read_json(&e.path().join("meta.json")).is_some_and(|m| {
                m["agent"] == sender.agent && m["sessionId"] == sender.session && m["realSource"] != sender.real_source && waits(&m)
            })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn another_report_waits_only_for_the_same_session_and_another_file() {
        let sender = Sender { agent: "codex", session: "s", real_source: "/r.md" };
        let rows = [
            ("another file", "codex", "s", "/o.md", true, false, true),
            ("the same file, to be replaced", "codex", "s", "/r.md", true, false, false),
            ("another session", "codex", "t", "/o.md", true, false, false),
            ("another agent", "claude", "s", "/o.md", true, false, false),
            ("its command has gone", "codex", "s", "/o.md", false, false, false),
            ("answered", "codex", "s", "/o.md", true, true, false),
        ];
        for (name, agent, session, src, waits, answered, expected) in rows {
            let reports = test_dir::TestDir::new("tomarigi-another");
            put(&reports, "one", json!({ "agent": agent, "sessionId": session, "realSource": src, "waits": waits }));
            if answered {
                fs::write(reports.join("one").join("result.json"), "{}").unwrap();
            }
            assert_eq!(another_waits(&reports, &sender, |m| m["waits"] == true), expected, "{name}");
        }
    }

    fn put(reports: &Path, id: &str, meta: Value) {
        fs::create_dir_all(reports.join(id)).unwrap();
        fs::write(reports.join(id).join("meta.json"), meta.to_string()).unwrap();
    }

    #[test]
    fn only_the_same_senders_unanswered_others_that_may_end() {
        let reports = test_dir::TestDir::new("tomarigi-replace");
        let m = |agent: &str, session: &str, src: &str, handover: bool| {
            json!({ "agent": agent, "sessionId": session, "realSource": src, "handover": handover })
        };
        put(&reports, "new", m("codex", "s", "/r.md", true));
        put(&reports, "same", m("codex", "s", "/r.md", true));
        put(&reports, "usual", m("codex", "s", "/r.md", false));
        put(&reports, "other-file", m("codex", "s", "/o.md", true));
        put(&reports, "other-session", m("codex", "t", "/r.md", true));
        put(&reports, "other-agent", m("claude", "s", "/r.md", true));
        put(&reports, "answered", m("codex", "s", "/r.md", true));
        fs::write(reports.join("answered").join("result.json"), r#"{"status":"sent"}"#).unwrap();
        let sender = Sender { agent: "codex", session: "s", real_source: "/r.md" };
        replace_older(&reports, "new", &sender, |m| m["handover"] == true);
        let result = |id: &str| read_json(&reports.join(id).join("result.json"));
        assert_eq!(result("same"), Some(json!({ "status": "replaced" })));
        for id in ["new", "usual", "other-file", "other-session", "other-agent"] {
            assert_eq!(result(id), None, "{id}");
        }
        assert_eq!(result("answered"), Some(json!({ "status": "sent" })));
    }
}
