// The command that waits for a report's answer, as meta.json names it: `"waiter": { "pid", "startedAt" }`. The command
// writes it, the app fills `startedAt` for a handover send and reads it to tell when the command has gone
// (docs/design/reports.md "The folder")
use serde_json::{json, Value};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Waiter {
    pub pid: u32,
    /// The process's start time (`process::start_time`); empty when it couldn't be seen
    pub started_at: String,
}

impl Waiter {
    /// The waiter a meta.json names; None when it names none (no pid, 0, or past u32)
    pub fn of(meta: &Value) -> Option<Waiter> {
        let w = &meta["waiter"];
        let pid = w["pid"].as_u64().filter(|p| *p > 0).and_then(|p| u32::try_from(p).ok())?;
        Some(Waiter { pid, started_at: w["startedAt"].as_str().unwrap_or("").to_string() })
    }

    /// This process, with its start time when it can be seen
    pub fn this_process() -> Waiter {
        let pid = std::process::id();
        Waiter { pid, started_at: crate::process::start_time(pid).unwrap_or_default() }
    }

    /// As meta.json holds it: `startedAt` left out when it isn't known
    pub fn to_json(&self) -> Value {
        let mut w = json!({ "pid": self.pid });
        if !self.started_at.is_empty() {
            w["startedAt"] = json!(self.started_at);
        }
        w
    }

    /// A command that couldn't see processes itself (in Codex's sandbox) wrote no start time: then the pid alone tells
    pub fn alive(&self) -> bool {
        crate::process::alive(self.pid, &self.started_at)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_waiter_is_read_back_as_it_is_written() {
        for w in [Waiter { pid: 4242, started_at: "1700000000".into() }, Waiter { pid: 7, started_at: String::new() }] {
            assert_eq!(Waiter::of(&json!({ "waiter": w.to_json() })), Some(w));
        }
        assert_eq!(Waiter { pid: 7, started_at: String::new() }.to_json(), json!({ "pid": 7 }));
    }

    #[test]
    fn no_pid_zero_or_one_past_u32_names_no_waiter() {
        for meta in [
            json!({}),
            json!({ "waiter": null }),
            json!({ "waiter": { "startedAt": "s" } }),
            json!({ "waiter": { "pid": 0, "startedAt": "" } }),
            json!({ "waiter": { "pid": u64::from(u32::MAX) + 1 } }),
            json!({ "waiter": { "pid": -1 } }),
            json!({ "waiter": { "pid": "42" } }),
        ] {
            assert_eq!(Waiter::of(&meta), None, "{meta}");
        }
        assert_eq!(Waiter::of(&json!({ "waiter": { "pid": u32::MAX } })).map(|w| w.pid), Some(u32::MAX));
    }

    #[test]
    fn this_process_is_alive() {
        let me = Waiter::this_process();
        assert_eq!(me.pid, std::process::id());
        assert!(me.alive());
    }
}
