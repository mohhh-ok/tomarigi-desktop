use super::{ancestors, owner_app, ps_snapshot, sb, tmux, Terminal};
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize, PartialEq)]
pub(crate) struct Pane {
    pid: u32,
    started: u64,
    tty: String,
    owner: u32,
    id: String,
}

fn exclusive(procs: &std::collections::HashMap<u32, super::Proc>, chain: &[super::Proc]) -> bool {
    let Some(agent) = chain.first() else { return false };
    procs.values().filter(|p| p.tty == agent.tty).all(|p| {
        chain.iter().any(|a| a.pid == p.pid) || ancestors(procs, p.pid).iter().any(|a| a.pid == agent.pid)
    })
}

#[cfg(any(target_os = "macos", test))]
fn unique_index(ttys: &[Option<String>], tty: &str) -> Option<usize> {
    let mut found = ttys.iter().enumerate().filter(|(_, t)| t.as_deref() == Some(tty));
    let (i, _) = found.next()?;
    found.next().is_none().then_some(i)
}

pub(crate) fn resolve(pid: u32, requested: u64, expected: Option<&Pane>, current: impl Fn() -> bool) -> Option<Pane> {
    let started = *report_core::process::start_times(&[pid]).get(&pid)?;
    if started > requested / 1000 {
        return None;
    }
    let procs = ps_snapshot()?;
    let chain = ancestors(&procs, pid);
    let tty = chain.first()?.tty_path()?;
    // A shell with another job on this tty is not an exclusive target.
    if !exclusive(&procs, &chain) {
        return None;
    }
    let check = |owner, id: String| {
        let pane = Pane { pid, started, tty: tty.clone(), owner, id };
        if pane.id.is_empty() || expected.is_some_and(|old| old != &pane) || !current() {
            return None;
        }
        Some(pane)
    };
    if let Some(server) = chain.iter().find(|p| p.name() == "tmux") {
        let socket = tmux::server_socket(server);
        let bin = tmux::binary();
        let list = tmux::run(&bin, &socket, &["list-panes", "-a", "-F", "#{pane_tty} #{pane_id} #{pid}"]).ok()?;
        let (id, owner) = tmux::pane_of(&list, &tty)?;
        if owner != server.pid.to_string() || id.strip_prefix('%')?.parse::<u64>().is_err() {
            return None;
        }
        let pane = check(server.pid, id)?;
        if expected.is_some() {
            tmux::run(&bin, &socket, &["kill-pane", "-t", &pane.id]).ok()?;
        }
        return Some(pane);
    }
    let (owner, bundle) = owner_app(&chain, sb::bundle_id_of, || None)?;
    if Terminal::of_bundle(&bundle) != Terminal::Ghostty || !matches!(sb::permission(owner, false), sb::Automation::Allowed) {
        return None;
    }
    #[cfg(target_os = "macos")]
    return objc2::rc::autoreleasepool(|_| {
        let app = sb::app(owner)?;
        let terminals = sb::value(&app, "terminals")?;
        let index = unique_index(&sb::texts(&terminals, "tty"), &tty)?;
        let indexed = sb::at(&terminals, index)?;
        let target = sb::by_id(&terminals, &indexed)?;
        if sb::text(&*sb::value(&target, "tty")?)? != tty {
            return None;
        }
        let pane = check(owner, sb::text(&*sb::value(&target, "id")?)?)?;
        if expected.is_some() {
            sb::send(&target, b"Ghst", b"Clos");
        }
        Some(pane)
    });
    #[cfg(not(target_os = "macos"))]
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn helpers_are_part_of_the_session_but_sibling_jobs_are_not() {
        let rows = "10 1 tty1 shell\n11 10 tty1 codex\n12 11 tty1 helper\n13 12 tty1 server\n14 1 tty2 other";
        let procs = super::super::parse_ps(rows);
        let chain = ancestors(&procs, 11);
        assert!(exclusive(&procs, &chain));
        let jobs = super::super::parse_ps(&format!("{rows}\n15 10 tty1 job"));
        assert!(!exclusive(&jobs, &chain));
    }

    #[test]
    fn only_one_matching_tty() {
        let a = Some("tty1".to_string());
        assert_eq!(unique_index(&[None, a.clone()], "tty1"), Some(1));
        assert_eq!(unique_index(&[a.clone(), a], "tty1"), None);
        assert_eq!(unique_index(&[], "tty1"), None);
    }
}
