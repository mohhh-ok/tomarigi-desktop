use super::{ancestors, owner_app, ps_snapshot, sb, tmux, Terminal};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub(crate) struct Pane {
    pid: u32,
    started: u64,
    tty: String,
    owner: u32,
    id: String,
    conversation: Option<(u32, String)>,
    accessed: Option<std::time::Duration>,
}

/// What looking for a session's pane gave
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Look {
    Found(Pane),
    /// Its terminal app (pid) can close a pane, but macOS hasn't let this app control it: `refused` once the user said no
    Permission { app: u32, refused: bool },
    Nothing,
}

impl Pane {
    /// The same pane in everything but the time of its terminal's last input
    pub(crate) fn differs_only_in_input(&self, other: &Pane) -> bool {
        self.accessed.is_some() && other.accessed.is_some() && self.accessed != other.accessed
            && *self == Pane { accessed: self.accessed, ..other.clone() }
    }

    /// Whether the pane has left its terminal, read from the terminal's own list, as the session's process lives on for
    /// a while after its pane. None when the list can't be read
    pub(crate) fn gone(&self) -> Option<bool> {
        if !report_core::process::alive(self.owner, "") {
            return Some(true);
        }
        let ids = if self.id.starts_with('%') { self.tmux_ids()? } else { self.ghostty_ids()? };
        Some(!ids.contains(&self.id))
    }

    fn tmux_ids(&self) -> Option<Vec<String>> {
        let procs = ps_snapshot()?;
        let socket = tmux::server_socket(procs.get(&self.owner)?);
        let list = tmux::run(&tmux::binary(), &socket, &["list-panes", "-a", "-F", "#{pane_id}"]).ok()?;
        Some(list.lines().map(str::to_string).collect())
    }

    #[cfg(target_os = "macos")]
    fn ghostty_ids(&self) -> Option<Vec<String>> {
        objc2::rc::autoreleasepool(|_| sb::read_texts(&*sb::app(self.owner)?, "terminals", "id"))
    }

    #[cfg(not(target_os = "macos"))]
    fn ghostty_ids(&self) -> Option<Vec<String>> {
        None
    }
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

/// Whether a terminal's name is the conversation's title: as it is when idle or, only for a session known to wait on its
/// report, with the mark Codex turns in front of it (one braille character and a space)
#[cfg(any(target_os = "macos", test))]
fn is_title(name: &str, title: &str, waiting: bool) -> bool {
    let unmarked = || name.strip_prefix(|c: char| ('\u{2800}'..='\u{28ff}').contains(&c))?.strip_prefix(' ');
    name == title || (waiting && unmarked() == Some(title))
}

#[cfg(any(target_os = "macos", test))]
fn unique_idle_title(names: &[Option<String>], index: usize, title: &str, waiting: bool) -> bool {
    names.get(index).and_then(Option::as_deref).is_some_and(|n| is_title(n, title, waiting))
        && names.iter().enumerate().all(|(i, name)| {
            i == index || name.as_deref().is_some_and(|n| n != title && !n.ends_with(&format!(" {title}")))
        })
}

#[cfg(test)]
fn resolve(pid: u32, requested: u64, expected: Option<&Pane>, current: impl Fn() -> bool) -> Option<Pane> {
    resolve_process(&crate::liveness::PaneProcess { pid, conversation: None }, requested, expected, || true, current)
}

pub(crate) fn resolve_process(
    process: &crate::liveness::PaneProcess, requested: u64, expected: Option<&Pane>,
    process_current: impl Fn() -> bool, answer_current: impl Fn() -> bool,
) -> Option<Pane> {
    match look(process, requested, expected, false, process_current, answer_current) {
        Look::Found(pane) => Some(pane),
        _ => None,
    }
}

/// Finds the session's pane, and closes it when it is still the `expected` one. `waiting`: the session is known to wait
/// only on its report (docs/design/close-requests.md "Which state a report has"), so its title may show that it works
pub(crate) fn look(
    process: &crate::liveness::PaneProcess, requested: u64, expected: Option<&Pane>, waiting: bool,
    process_current: impl Fn() -> bool, answer_current: impl Fn() -> bool,
) -> Look {
    let refused = std::cell::Cell::new(None);
    let found = find(process, requested, expected, waiting, process_current, answer_current, |app, refusal| {
        refused.set(Some(Look::Permission { app, refused: refusal }));
    });
    found.map(Look::Found).or(refused.take()).unwrap_or(Look::Nothing)
}

#[cfg_attr(not(target_os = "macos"), allow(unused_variables))]
fn find(
    process: &crate::liveness::PaneProcess, requested: u64, expected: Option<&Pane>, waiting: bool,
    process_current: impl Fn() -> bool, answer_current: impl Fn() -> bool, no_permission: impl Fn(u32, bool),
) -> Option<Pane> {
    let pid = process.pid;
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
    let access = || std::fs::metadata(&tty).ok()?.accessed().ok()?.duration_since(std::time::UNIX_EPOCH).ok();
    let accessed = if process.conversation.is_some() {
        if chain.first()?.name() != "codex" {
            return None;
        }
        Some(access()?)
    } else {
        None
    };
    let check = |owner, id: String| {
        let pane = Pane { pid, started, tty: tty.clone(), owner, id, conversation: process.conversation.clone(), accessed };
        if pane.id.is_empty() || expected.is_some_and(|old| old != &pane) || !process_current() {
            return None;
        }
        Some(pane)
    };
    if let Some(server) = chain.iter().find(|p| p.name() == "tmux") {
        if process.conversation.is_some() {
            return None;
        }
        let socket = tmux::server_socket(server);
        let bin = tmux::binary();
        let list = tmux::run(&bin, &socket, &["list-panes", "-a", "-F", "#{pane_tty} #{pane_id} #{pid}"]).ok()?;
        let (id, owner) = tmux::pane_of(&list, &tty)?;
        if owner != server.pid.to_string() || id.strip_prefix('%')?.parse::<u64>().is_err() {
            return None;
        }
        let pane = check(server.pid, id)?;
        if !answer_current() {
            return None;
        }
        if expected.is_some() {
            tmux::run(&bin, &socket, &["kill-pane", "-t", &pane.id]).ok()?;
        }
        return Some(pane);
    }
    let (owner, bundle) = owner_app(&chain, sb::bundle_id_of, || None)?;
    if Terminal::of_bundle(&bundle) != Terminal::Ghostty {
        return None;
    }
    match sb::permission(owner, false) {
        sb::Automation::Allowed => {}
        sb::Automation::Refused => {
            no_permission(owner, true);
            return None;
        }
        sb::Automation::Other(sb::WOULD_REQUIRE_CONSENT) => {
            no_permission(owner, false);
            return None;
        }
        sb::Automation::Other(_) => return None,
    }
    #[cfg(target_os = "macos")]
    return objc2::rc::autoreleasepool(|_| {
        let app = sb::app(owner)?;
        let terminals = sb::value(&app, "terminals")?;
        let ttys = sb::texts(&terminals, "tty");
        let index = unique_index(&ttys, &tty)?;
        let indexed = sb::at(&terminals, index)?;
        let target = sb::by_id(&terminals, &indexed)?;
        if sb::text(&*sb::value(&target, "tty")?)? != tty {
            return None;
        }
        let pane = check(owner, sb::text(&*sb::value(&target, "id")?)?)?;
        if let Some((_, title)) = &process.conversation {
            let names = sb::texts(&terminals, "name");
            if names.len() != ttys.len() || !unique_idle_title(&names, index, title, waiting)
                || !is_title(&sb::text(&*sb::value(&target, "name")?)?, title, waiting)
                || sb::text(&*sb::value(&target, "tty")?)? != tty
                || report_core::process::start_times(&[pid]).get(&pid) != Some(&started)
            {
                return None;
            }
        }
        if !answer_current() || (accessed.is_some() && access() != accessed) {
            return None;
        }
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

    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "closes a disposable Ghostty pane explicitly identified on stdin"]
    fn closes_the_named_ghostty_test_pane() {
        let mut line = String::new();
        std::io::stdin().read_line(&mut line).unwrap();
        let parts: Vec<_> = line.split_whitespace().collect();
        let ["close-test-pane", pid, tty, id] = parts.as_slice() else {
            panic!("expected close-test-pane PID /dev/tty... TERMINAL-ID");
        };
        let pid = pid.parse().unwrap();
        let now = report_core::now_ms();
        let target = resolve(pid, now, None, || true).expect("no exclusive pane with automation permission");
        assert_eq!(target.tty, *tty);
        assert_eq!(target.id, *id);
        assert!(!target.id.starts_with('%'));
        assert!(resolve(pid, now, Some(&target), || false).is_none());
        assert_eq!(target.gone(), Some(false));
        assert_eq!(resolve(pid, now, Some(&target), || true), Some(target.clone()));
        std::thread::sleep(std::time::Duration::from_secs(2));
        assert_eq!(target.gone(), Some(true));
    }

    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "reads the running Ghostty, without changing anything in it"]
    fn a_list_ghostty_did_not_give_is_not_an_empty_one() {
        use objc2::{msg_send, runtime::AnyObject};
        let pid = sb::pids_of_bundle("com.mitchellh.ghostty")[0];
        objc2::rc::autoreleasepool(|_| {
            let app = sb::app(pid).unwrap();
            assert!(!sb::read_texts(&app, "terminals", "id").unwrap().is_empty());
            let windows = sb::value(&app, "windows").unwrap();
            let id = objc2_foundation::NSString::from_str("no-such-window");
            let missing: objc2::rc::Retained<AnyObject> = unsafe { msg_send![&*windows, objectWithID: &*id] };
            assert_eq!(sb::read_texts(&missing, "tabs", "id"), None);
        });
    }

    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "requires tmux;creates two disposable panes on a private server"]
    fn closes_only_the_verified_tmux_pane() {
        let bin = tmux::binary();
        let socket = vec!["-L".into(), format!("tomarigi-{}-{}", std::process::id(), report_core::now_ms())];
        let run = |args: &[&str]| tmux::run(&bin, &socket, args).unwrap().trim().to_owned();
        let first = run(&["-f", "/dev/null", "new-session", "-dP", "-F", "#{pane_pid}", "sleep 30"]);
        let second = run(&["split-window", "-dP", "-F", "#{pane_pid}", "sleep 30"]);
        let now = report_core::now_ms();
        let pid = first.parse().unwrap();
        let pane = resolve(pid, now, None, || true).unwrap();
        assert!(resolve(pid, now, Some(&pane), || false).is_none());
        assert!(resolve(second.parse().unwrap(), now, Some(&pane), || true).is_none());
        assert_eq!(run(&["list-panes", "-F", "#{pane_pid}"]).lines().count(), 2);
        assert_eq!(pane.gone(), Some(false));
        assert_eq!(resolve(pid, now, Some(&pane), || true), Some(pane.clone()));
        assert_eq!(run(&["list-panes", "-F", "#{pane_pid}"]), second);
        assert_eq!(pane.gone(), Some(true));
        let last = resolve(second.parse().unwrap(), now, None, || true).unwrap();
        assert!(resolve(last.pid, now, Some(&last), || true).is_some());
        std::thread::sleep(std::time::Duration::from_millis(500));
        assert_eq!(last.gone(), Some(true), "the server went with its last pane");
    }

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
    fn only_the_idle_conversation_on_the_selected_terminal() {
        let title = "one | app";
        let idle = Some(title.to_owned());
        let busy = Some(format!("⠴ {title}"));
        let other = Some("two | app".to_owned());
        for waiting in [false, true] {
            assert!(unique_idle_title(&[other.clone(), idle.clone()], 1, title, waiting));
            assert!(!unique_idle_title(&[other.clone(), idle.clone()], 0, title, waiting));
            assert!(!unique_idle_title(&[idle.clone(), busy.clone()], 0, title, waiting));
            assert!(!unique_idle_title(&[idle.clone(), idle.clone()], 0, title, waiting));
            assert!(!unique_idle_title(&[None], 0, title, waiting));
        }
        assert!(!unique_idle_title(&[busy.clone()], 0, title, false));
    }

    #[test]
    fn a_session_waiting_on_its_report_may_show_the_turning_mark_on_its_own_terminal_only() {
        let title = "one | app";
        let name = |n: &str| Some(n.to_owned());
        let busy = name(&format!("⠼ {title}"));
        assert!(unique_idle_title(&[name("two | app"), busy.clone()], 1, title, true));
        assert!(!unique_idle_title(&[busy.clone(), busy.clone()], 0, title, true), "two with the title");
        assert!(!unique_idle_title(&[busy, None], 0, title, true), "one that can't be read");
        for other in ["⠼⠼ one | app", "⠼one | app", "* one | app", "⠼ zone | app", "⠼ ⠼ one | app", " one | app"] {
            assert!(!unique_idle_title(&[name(other)], 0, title, true), "{other}");
        }
    }

    #[test]
    fn only_one_matching_tty() {
        let a = Some("tty1".to_string());
        assert_eq!(unique_index(&[None, a.clone()], "tty1"), Some(1));
        assert_eq!(unique_index(&[a.clone(), a], "tty1"), None);
        assert_eq!(unique_index(&[], "tty1"), None);
    }
}
