// What the report command (tomarigi-report-send) and the app must agree on: the kinds of files, the limits, the sources
// in the Markdown, the folders and how a process is told apart (docs/design/reports.md "In every build")
pub mod answer;
pub mod classify;
pub mod handover;
pub mod media;
pub mod private_fs;
pub mod replace;
pub mod secret_marker;
pub mod sources;
pub mod waiter;

use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const SKILL_NAME: &str = "tomarigi-report";
pub const APP_IDENTIFIER: &str = "net.mohtech.tomarigi-desktop";
/// The dev run's identifier (tauri.dev.conf.json)
pub const DEV_IDENTIFIER: &str = "net.mohtech.tomarigi-desktop.dev";

/// The app rewrites handler.json every 2 s; older than this, the app that wrote it is taken as gone, by the command
/// (the app is up) and by another run of the app (who handles reports)
pub const HANDLER_FRESH_MS: u64 = 10_000;

pub fn handler_fresh(at_ms: u64, now_ms: u64) -> bool {
    now_ms.saturating_sub(at_ms) <= HANDLER_FRESH_MS
}

/// An agent the command sends for, as it writes it in a report's `meta.json` and an answer
pub fn known_agent(agent: &str) -> bool {
    matches!(agent, "claude" | "codex")
}

/// A session id as the command writes it from the agent's environment (letters, digits, `-`, `_`, at most 128): the
/// app joins it into file names and paths, so a report or an answer naming any other is refused
pub fn plain_session_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 128 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// The home directory: HOME, or USERPROFILE on Windows (docs/design/platforms.md "Platforms"); None when it isn't set
/// or is empty, so each side decides what to do without one (the command must not take `/` for the home)
pub fn home() -> Option<PathBuf> {
    let var = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    std::env::var_os(var).filter(|v| !v.is_empty()).map(PathBuf::from)
}

/// What comes after the home in a path that starts with `~/`, None for another. Without more `/` at its start, as
/// joining `/x` to the home would lead out of it
pub fn after_home(path: &str) -> Option<&str> {
    path.strip_prefix("~/").map(|rest| rest.trim_start_matches('/'))
}

/// A Windows path without the `\\?\` that `canonicalize` puts before it
pub fn without_verbatim(path: &str) -> &str {
    path.strip_prefix(r"\\?\").unwrap_or(path)
}

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

/// The random part of the ids and tokens the command and the app make: the std hasher's random keys over the time
/// `now` and the process
pub fn random_part(now: SystemTime) -> u64 {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u128(now.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos()));
    h.write_u32(std::process::id());
    h.finish()
}

#[cfg(test)]
mod path_tests {
    use super::{after_home, without_verbatim};

    #[test]
    fn what_comes_after_the_home_never_leads_out_of_it() {
        assert_eq!([after_home("~/a/b"), after_home("~//etc/x"), after_home("~/")], [Some("a/b"), Some("etc/x"), Some("")]);
        assert_eq!([after_home("/a"), after_home("~a/b"), after_home("~"), after_home("a~/b")], [None; 4]);
    }

    #[test]
    fn the_verbatim_prefix_goes() {
        assert_eq!([without_verbatim(r"\\?\C:\a"), without_verbatim(r"C:\a"), without_verbatim("/a")], [r"C:\a", r"C:\a", "/a"]);
    }
}

#[cfg(test)]
mod random_part_tests {
    #[test]
    fn differs_at_the_same_time() {
        let now = std::time::SystemTime::now();
        assert_ne!(super::random_part(now), super::random_part(now));
    }
}

/// A build's data folder: `~/.tomarigi` for the everyday build, `~/.tomarigi/<suffix>` for `<identifier>.<suffix>`
pub fn dir_for(home: &Path, identifier: &str) -> PathBuf {
    let base = home.join(".tomarigi");
    match identifier.strip_prefix(APP_IDENTIFIER) {
        Some("") | None => base,
        Some(rest) => base.join(rest.trim_start_matches('.')),
    }
}

/// The reports folder of the build with that identifier. `TOMARIGI_REPORTS_DIR` points a debug build elsewhere (the
/// tests); a released build always uses its own folder
pub fn reports_dir(home: &Path, identifier: &str) -> PathBuf {
    if cfg!(debug_assertions) {
        if let Some(dir) = std::env::var_os("TOMARIGI_REPORTS_DIR") {
            return PathBuf::from(dir);
        }
    }
    dir_for(home, identifier).join("reports")
}

/// Set by whatever starts an agent run whose reply it takes back, so no report from that run reaches the user
/// (docs/design/reports.md "Runs that must not send (R23)"). Without KEY, SECRET or TOKEN in it, which Codex can drop
pub const NO_REPORT_VAR: &str = "TOMARIGI_NO_REPORT";
/// What the agent is told when the command refuses a report for it
pub const NO_REPORT_MESSAGE: &str = "The one that started this run set TOMARIGI_NO_REPORT: your answer goes back to it, not to the user, so no report is sent. Don't send it another way (not outside the sandbox, not by asking for approval, not with another tool). Write your whole reply as your final message.";

pub mod process {
    use std::collections::HashMap;
    use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

    /// One snapshot of just these processes. None when sysinfo can't make a System (0.40 made System::new fallible)
    fn snapshot(pids: &[u32]) -> Option<System> {
        let mut sys = System::new().ok()?;
        let kind = ProcessRefreshKind::nothing().with_exe(UpdateKind::Never);
        let pids: Vec<Pid> = pids.iter().copied().map(Pid::from_u32).collect();
        sys.refresh_processes_specifics(ProcessesToUpdate::Some(&pids), true, kind);
        Some(sys)
    }

    fn system_with(pid: u32) -> Option<System> {
        let sys = snapshot(&[pid])?;
        sys.process(Pid::from_u32(pid))?;
        Some(sys)
    }

    /// The process's start time (seconds since the epoch, as text), so a pid reused by another process isn't taken
    /// for it. None when it isn't running or can't be seen (Codex's sandbox)
    pub fn start_time(pid: u32) -> Option<String> {
        let sys = system_with(pid)?;
        let p = sys.process(Pid::from_u32(pid))?;
        Some(p.start_time().to_string())
    }

    /// A process's start (seconds since the epoch). None when sysinfo couldn't read it: it gives 0 then, which isn't a
    /// start in 1970
    pub fn start_secs(p: &sysinfo::Process) -> Option<u64> {
        Some(p.start_time()).filter(|&s| s > 0)
    }

    /// The start times (seconds since the epoch) of these processes from one snapshot. A process that isn't running
    /// or whose start can't be read is missing
    pub fn start_times(pids: &[u32]) -> HashMap<u32, u64> {
        let Some(sys) = snapshot(pids) else {
            return HashMap::new();
        };
        pids.iter()
            .filter_map(|&pid| Some((pid, start_secs(sys.process(Pid::from_u32(pid))?)?)))
            .collect()
    }

    /// Whether a process with that pid runs and, when `started_at` is given, started then
    pub fn alive(pid: u32, started_at: &str) -> bool {
        start_time(pid).is_some_and(|s| started_at.is_empty() || s == started_at)
    }

    /// The parent pid and the program's name of a process
    pub fn parent_and_name(pid: u32) -> Option<(u32, String)> {
        let sys = system_with(pid)?;
        let p = sys.process(Pid::from_u32(pid))?;
        Some((p.parent()?.as_u32(), p.name().to_string_lossy().into_owned()))
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn start_times_read_running_processes_once_and_leave_out_the_rest() {
            let own = std::process::id();
            let starts = start_times(&[own, u32::MAX - 1]);
            assert_eq!(starts.len(), 1);
            assert_eq!(starts.get(&own).map(|s| s.to_string()), start_time(own));
        }
    }
}
