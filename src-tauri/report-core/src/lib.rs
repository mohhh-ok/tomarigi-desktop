// What the report command (tomarigi-report-send) and the app must agree on: the kinds of files, the limits, the sources
// in the Markdown, the folders and how a process is told apart (docs/design/reports.md "In every build")
pub mod classify;
pub mod media;
pub mod sources;

use std::path::{Path, PathBuf};

pub const SKILL_NAME: &str = "tomarigi-report";
pub const APP_IDENTIFIER: &str = "net.mohtech.tomarigi-desktop";

/// A build's data folder: `~/.tomarigi` for the everyday build, `~/.tomarigi/<suffix>` for `<identifier>.<suffix>`
pub fn dir_for(home: &Path, identifier: &str) -> PathBuf {
    let base = home.join(".tomarigi");
    match identifier.strip_prefix(APP_IDENTIFIER) {
        Some("") | None => base,
        Some(rest) => base.join(rest.trim_start_matches('.')),
    }
}

pub mod process {
    use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

    fn system_with(pid: u32) -> Option<System> {
        let mut sys = System::new().ok()?;
        let kind = ProcessRefreshKind::nothing().with_exe(UpdateKind::Never);
        sys.refresh_processes_specifics(ProcessesToUpdate::Some(&[Pid::from_u32(pid)]), true, kind);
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
}
