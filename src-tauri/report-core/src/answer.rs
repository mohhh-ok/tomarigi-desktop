//! A session's answer to a close request (docs/design/close-requests.md "The answer command"): a report-id folder in
//! the reports folder (or a handover folder) holding only `answer.json`. Written by the command, read by the app
use serde_json::{json, Value};

pub const FILE: &str = "answer.json";
/// The reason as kept; the full reason belongs in the conversation
pub const REASON_MAX_CHARS: usize = 2_000;
/// `answer.json` is never larger than this (a reason of 2,000 characters of up to 4 bytes, and the rest)
pub const MAX_BYTES: u64 = 10 * 1024;
const SESSION_MAX_CHARS: usize = 200;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Answer {
    pub agent: String,
    pub session_id: String,
    /// None: closable; Some(reason): not yet
    pub not_yet: Option<String>,
    pub at: u64,
}

/// What the command was asked to answer, from its arguments after the program's name; None when they aren't an
/// answer (a report's path, say). Err when they are one but can't be used
pub fn from_args(args: &[String]) -> Option<Result<Option<String>, &'static str>> {
    match args.first().map(String::as_str) {
        Some("--closable") if args.len() == 1 => Some(Ok(None)),
        Some("--closable") => Some(Err("`send --closable` takes nothing after it.")),
        Some("--not-closable") => {
            let reason = args[1..].join(" ");
            let reason = reason.trim();
            if reason.is_empty() {
                return Some(Err("`send --not-closable` needs a reason: send --not-closable \"<why, in one line>\"."));
            }
            Some(Ok(Some(reason.chars().take(REASON_MAX_CHARS).collect())))
        }
        _ => None,
    }
}

impl Answer {
    pub fn to_json(&self) -> Value {
        let mut v = json!({ "v": 1, "agent": self.agent, "sessionId": self.session_id, "closable": self.not_yet.is_none(), "at": self.at });
        if let Some(r) = &self.not_yet {
            v["reason"] = json!(r);
        }
        v
    }

    /// The answer in a file the app didn't write: only the shape the command writes is taken
    pub fn from_json(v: &Value) -> Result<Answer, &'static str> {
        if v["v"].as_u64() != Some(1) {
            return Err("not an answer the command writes");
        }
        let agent = match v["agent"].as_str() {
            Some(a @ ("claude" | "codex")) => a.to_string(),
            _ => return Err("names no agent"),
        };
        let session_id = match v["sessionId"].as_str() {
            Some(s) if !s.is_empty() && s.chars().count() <= SESSION_MAX_CHARS => s.to_string(),
            _ => return Err("names no session"),
        };
        let at = v["at"].as_u64().ok_or("has no time")?;
        let not_yet = match v["closable"].as_bool() {
            Some(true) => None,
            Some(false) => match v["reason"].as_str() {
                Some(r) if !r.trim().is_empty() => Some(r.chars().take(REASON_MAX_CHARS).collect()),
                _ => return Err("not closable without a reason"),
            },
            None => return Err("says neither closable nor not"),
        };
        Ok(Answer { agent, session_id, not_yet, at })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(v: &[&str]) -> Vec<String> {
        v.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn arguments() {
        assert_eq!(from_args(&args(&["--closable"])), Some(Ok(None)));
        assert!(matches!(from_args(&args(&["--closable", "x"])), Some(Err(_))));
        assert_eq!(from_args(&args(&["--not-closable", "  a server runs "])), Some(Ok(Some("a server runs".into()))));
        assert_eq!(from_args(&args(&["--not-closable", "two", "words"])), Some(Ok(Some("two words".into()))));
        assert!(matches!(from_args(&args(&["--not-closable", "  "])), Some(Err(_))));
        assert!(matches!(from_args(&args(&["--not-closable"])), Some(Err(_))));
        assert_eq!(from_args(&args(&["report.md"])), None);
        let long = "あ".repeat(3_000);
        let Some(Ok(Some(r))) = from_args(&args(&["--not-closable", &long])) else { panic!() };
        assert_eq!(r.chars().count(), REASON_MAX_CHARS);
    }

    #[test]
    fn the_shape_round_trips_and_others_are_refused() {
        let a = Answer { agent: "codex".into(), session_id: "t1".into(), not_yet: Some("why".into()), at: 5 };
        assert_eq!(Answer::from_json(&a.to_json()), Ok(a));
        let ok = Answer { agent: "claude".into(), session_id: "s".into(), not_yet: None, at: 1 };
        assert_eq!(Answer::from_json(&ok.to_json()), Ok(ok));
        assert!(Answer::from_json(&json!({ "v": 1, "agent": "claude", "sessionId": "s", "closable": false, "at": 1 })).is_err());
        assert!(Answer::from_json(&json!({ "v": 1, "agent": "other", "sessionId": "s", "closable": true, "at": 1 })).is_err());
        assert!(Answer::from_json(&json!({ "v": 2, "agent": "claude", "sessionId": "s", "closable": true, "at": 1 })).is_err());
        assert!(Answer::from_json(&json!({ "v": 1, "agent": "claude", "sessionId": "", "closable": true, "at": 1 })).is_err());
    }
}
