// Jumping to the terminal pane where an agent runs (docs/design/jumping-to-terminal.md "Jumping to the terminal pane").
// pid → tty and the chain of ancestor processes from `ps` → tmux (switches the pane, then continues with the client's
// tty) → the terminal app that owns an ancestor (by bundle id) → that terminal's adapter focuses the pane whose tty
// matches. Only the adapter of the owning app is called. Each adapter is one file in this folder. A terminal inside a
// VS Code window is found through Tomarigi's extension before the owning app is looked up (vscode.rs). A session of the
// Claude desktop app is opened in that app instead (desktop.rs)
// Windows (win32.rs) and Linux (x11.rs) have their own focus_pid_sync (docs/design/platforms.md "Platforms")
pub(crate) mod desktop;
mod ghostty;
pub(crate) mod close;
mod iterm2;
mod kitty;
pub(crate) mod sb;
mod terminal_app;
mod tmux;
mod vscode;
mod wezterm;
#[cfg(windows)]
mod win32;
#[cfg(target_os = "linux")]
mod x11;

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
use std::process::Command;

use crate::liveness::live_codex_threads;
use crate::{append_log, expand};

/// How far a jump got. Pane: the pane itself was focused. App: only the app was brought to the front (asked for with
/// fallback_to_app). None: nothing was done. Permission: macOS refused this app's Apple Events to the terminal app,
/// so its pane can't be found (the app is brought forward when fallback_to_app asked for it)
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub(crate) enum FocusLevel {
    Pane,
    App,
    None,
    Permission,
}

#[derive(Serialize, Debug)]
pub(crate) struct FocusResult {
    pub(crate) level: FocusLevel,
    /// For the log only
    pub(crate) detail: String,
}

impl FocusResult {
    fn none(detail: impl Into<String>) -> Self {
        FocusResult { level: FocusLevel::None, detail: detail.into() }
    }

    pub(crate) fn nothing(detail: impl Into<String>) -> Self {
        Self::none(detail)
    }
}

/// The first process of the chain (the pid itself first) that has a terminal. A command an agent runs has none (Claude
/// Code's Bash tool runs it in a shell with no tty) while the agent above it has its pane's (docs/design/reports.md
/// "Going to the session's pane (R22)")
pub(crate) fn first_with_terminal(chain: &[Proc]) -> Option<u32> {
    chain.iter().find(|p| p.tty_path().is_some()).map(|p| p.pid)
}

/// `first_with_terminal` of pid's chain as `ps` lists it now; None where `ps` isn't there (Windows) or pid isn't listed
pub(crate) fn terminal_up_from(pid: u32) -> Option<u32> {
    let procs = ps_snapshot()?;
    first_with_terminal(&ancestors(&procs, pid))
}

/// One row of `ps -axo pid=,ppid=,tty=,comm=`. tty is "ttys003" or "??"; comm is the executable path (may contain spaces)
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Proc {
    pub(crate) pid: u32,
    pub(crate) ppid: u32,
    pub(crate) tty: String,
    pub(crate) comm: String,
}

impl Proc {
    /// /dev/ttysNNN, or None when the process has no terminal
    pub(crate) fn tty_path(&self) -> Option<String> {
        (!self.tty.is_empty() && self.tty != "??" && self.tty != "?").then(|| format!("/dev/{}", self.tty))
    }

    pub(crate) fn name(&self) -> &str {
        let base = self.comm.rsplit('/').next().unwrap_or(&self.comm);
        // Login shells show as "-zsh"
        base.trim_start_matches('-')
    }
}

pub(crate) fn parse_ps(text: &str) -> HashMap<u32, Proc> {
    let mut procs = HashMap::new();
    for line in text.lines() {
        let mut rest = line.trim_start();
        let mut field = || {
            let end = rest.find(char::is_whitespace).unwrap_or(rest.len());
            let (head, tail) = rest.split_at(end);
            rest = tail.trim_start();
            head.to_string()
        };
        let (Ok(pid), Ok(ppid)) = (field().parse::<u32>(), field().parse::<u32>()) else { continue };
        let tty = field();
        procs.insert(pid, Proc { pid, ppid, tty, comm: rest.trim_end().to_string() });
    }
    procs
}

/// pid itself, then its parent, and so on up to (not including) launchd. Stops on a loop or a missing parent
pub(crate) fn ancestors(procs: &HashMap<u32, Proc>, pid: u32) -> Vec<Proc> {
    let mut chain: Vec<Proc> = Vec::new();
    let mut cur = pid;
    while cur > 1 {
        let Some(p) = procs.get(&cur) else { break };
        if chain.iter().any(|c| c.pid == cur) {
            break;
        }
        chain.push(p.clone());
        cur = p.ppid;
    }
    chain
}

/// Terminals with an adapter. Anything else is only brought to the front
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum Terminal {
    Ghostty,
    ITerm2,
    TerminalApp,
    WezTerm,
    Kitty,
    Other,
}

impl Terminal {
    pub(crate) fn of_bundle(bundle_id: &str) -> Terminal {
        match bundle_id {
            "com.mitchellh.ghostty" => Terminal::Ghostty,
            ITERM2_BUNDLE_ID => Terminal::ITerm2,
            "com.apple.Terminal" => Terminal::TerminalApp,
            "com.github.wez.wezterm" => Terminal::WezTerm,
            "net.kovidgoyal.kitty" => Terminal::Kitty,
            _ => Terminal::Other,
        }
    }

    /// Its adapter sends Apple Events (ScriptingBridge), which macOS lets through only with the user's permission
    pub(crate) fn scripted(self) -> bool {
        matches!(self, Terminal::Ghostty | Terminal::ITerm2 | Terminal::TerminalApp)
    }
}

/// The app process that owns the chain: the nearest ancestor that is a running app with a bundle id.
/// iTerm2 can run its shells under an iTermServer process whose parent is launchd, so that name counts as iTerm2
/// (iterm2_pid gives the running iTerm2)
pub(crate) fn owner_app(
    chain: &[Proc],
    bundle_of: impl Fn(u32) -> Option<String>,
    iterm2_pid: impl Fn() -> Option<u32>,
) -> Option<(u32, String)> {
    for p in chain {
        if let Some(bundle) = bundle_of(p.pid) {
            return Some((p.pid, bundle));
        }
        if p.name().starts_with("iTermServer") {
            return iterm2_pid().map(|pid| (pid, ITERM2_BUNDLE_ID.to_string()));
        }
    }
    None
}

const ITERM2_BUNDLE_ID: &str = "com.googlecode.iterm2";

/// What an adapter gets: the tty to find, the chain from the agent (or the tmux client) up to the app, and the app's pid
pub(crate) struct Target<'a> {
    pub(crate) tty: &'a str,
    pub(crate) chain: &'a [Proc],
    pub(crate) app_pid: u32,
}

fn ps_snapshot() -> Option<HashMap<u32, Proc>> {
    let out = Command::new("ps").args(["-axo", "pid=,ppid=,tty=,comm="]).output().ok()?;
    out.status.success().then(|| parse_ps(&String::from_utf8_lossy(&out.stdout)))
}

/// Asks the user, when macOS hasn't yet, whether this app may control the app running as pid; what came of it, for the log
pub(crate) fn ask_automation(pid: u32) -> String {
    format!("{:?}", sb::automation(pid))
}

/// Focuses the terminal pane where pid runs. With fallback_to_app, when no pane is found the owning app is still
/// brought to the front
#[cfg_attr(not(target_os = "macos"), allow(unreachable_code))]
pub(crate) fn focus_pid_sync(pid: u32, fallback_to_app: bool) -> FocusResult {
    #[cfg(windows)]
    return win32::focus_pid_sync(pid, fallback_to_app);
    #[cfg(target_os = "linux")]
    return x11::focus_pid_sync(pid, fallback_to_app);
    let Some(procs) = ps_snapshot() else { return FocusResult::none(format!("pid={pid} ps failed")) };
    let mut chain = ancestors(&procs, pid);
    let Some(mut tty) = chain.first().and_then(Proc::tty_path) else {
        return FocusResult::none(format!("pid={pid} no tty"));
    };
    let mut detail = format!("pid={pid} tty={tty}");
    // tmux: select the pane, then go on with the client's tty and chain so the outer terminal is focused
    if let Some(server) = chain.iter().find(|p| p.name() == "tmux") {
        match tmux::switch_to(server, &tty) {
            Ok(client) => {
                detail.push_str(&format!(" tmux={} client={}", client.pane_id, client.tty));
                chain = ancestors(&procs, client.pid);
                tty = client.tty;
            }
            Err(e) => detail.push_str(&format!(" tmux: {e}")),
        }
    }
    // VS Code and its forks: found by the terminal pids the extension wrote, whichever app the editor is
    match vscode::focus(&chain, &procs) {
        Ok(d) => return FocusResult { level: FocusLevel::Pane, detail: format!("{detail} {d}") },
        Err(e) => detail.push_str(&format!(" {e}")),
    }
    let iterm2_pid = || sb::pids_of_bundle(ITERM2_BUNDLE_ID).first().copied();
    let Some((app_pid, bundle)) = owner_app(&chain, sb::bundle_id_of, iterm2_pid) else {
        return FocusResult::none(format!("{detail} no terminal app"));
    };
    detail.push_str(&format!(" app={bundle}({app_pid})"));
    let target = Target { tty: &tty, chain: &chain, app_pid };
    let terminal = Terminal::of_bundle(&bundle);
    // Asked before the adapter, outside the 5 s each of its Apple Events may wait: macOS closes its dialog when the
    // event that asked times out (docs/design/jumping-to-terminal.md "Asking for that permission")
    if terminal.scripted() {
        match sb::automation(app_pid) {
            sb::Automation::Refused => {
                if fallback_to_app {
                    sb::activate(app_pid);
                }
                return FocusResult { level: FocusLevel::Permission, detail: format!("{detail} automation refused") };
            }
            sb::Automation::Other(status) => detail.push_str(&format!(" automation={status}")),
            sb::Automation::Allowed => {}
        }
    }
    let found = match terminal {
        Terminal::Ghostty => ghostty::focus(&target),
        Terminal::ITerm2 => iterm2::focus(&target),
        Terminal::TerminalApp => terminal_app::focus(&target),
        Terminal::WezTerm => wezterm::focus(&target),
        Terminal::Kitty => kitty::focus(&target),
        Terminal::Other => Err("no adapter".to_string()),
    };
    match found {
        Ok(d) => FocusResult { level: FocusLevel::Pane, detail: format!("{detail} {d}") },
        Err(e) if fallback_to_app => {
            sb::activate(app_pid);
            FocusResult { level: FocusLevel::App, detail: format!("{detail} {e}; app activated") }
        }
        Err(e) => FocusResult::none(format!("{detail} {e}")),
    }
}

/// Focuses the pane whose tty this is, through a process running on it (for the focus self-test to jump back)
pub(crate) fn focus_tty_sync(tty: &str) -> FocusResult {
    let Some(procs) = ps_snapshot() else { return FocusResult::none("ps failed") };
    let name = tty.trim_start_matches("/dev/");
    match procs.values().filter(|p| p.tty == name).map(|p| p.pid).min() {
        Some(pid) => focus_pid_sync(pid, false),
        None => FocusResult::none(format!("no process on {tty}")),
    }
}

/// Moves to the terminal pane where pid runs (any agent). The jump commands of each agent end here
#[tauri::command]
pub(crate) async fn focus_pid(pid: u32, fallback_to_app: bool) -> FocusResult {
    let result = tauri::async_runtime::spawn_blocking(move || focus_pid_sync(pid, fallback_to_app))
        .await
        .unwrap_or_else(|e| FocusResult::none(format!("pid={pid} {e}")));
    append_log(&format!("[focus] pid {pid} -> {:?} {}", result.level, result.detail));
    result
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AppProcess {
    pid: u32,
    /// ms since the epoch; absent when it can't be read
    started_at: Option<f64>,
}

#[derive(Serialize, Debug)]
pub(crate) struct AppProcesses {
    processes: Vec<AppProcess>,
    reliable: bool,
}

/// The running apps whose bundle id is exactly bundle_id (macOS; none elsewhere). Only the app's own process has it: its
/// helpers have their own bundle ids (the ChatGPT app's are `com.openai.codex.helper`), so they are never returned. For
/// apps without a terminal, such as the ChatGPT app whose log the dots are read from (docs/design/chatgpt-dots.md)
#[tauri::command]
pub(crate) async fn app_processes(bundle_id: String) -> AppProcesses {
    tauri::async_runtime::spawn_blocking(move || {
        let pids = sb::pids_of_bundle(&bundle_id);
        let starts = crate::liveness::process_starts(&pids);
        let processes = pids
            .into_iter()
            .map(|pid| AppProcess { pid, started_at: starts.get(&pid).copied() })
            .collect();
        AppProcesses { processes, reliable: true }
    })
    .await
    .unwrap_or(AppProcesses { processes: Vec::new(), reliable: false })
}

/// Whether the app running as a pid is the one asked for: its bundle id is bundle_id itself, not a helper's that starts
/// with it
pub(crate) fn is_bundle(found: Option<&str>, bundle_id: &str) -> bool {
    found == Some(bundle_id)
}

/// Brings forward the app running as pid, when it is still the app of bundle_id (a pid reused by another process is
/// left alone). For apps with no terminal pane (ChatGPT dots)
#[tauri::command]
pub(crate) async fn focus_app(pid: u32, bundle_id: String) -> FocusResult {
    let result = tauri::async_runtime::spawn_blocking(move || {
        let found = sb::bundle_id_of(pid);
        if !is_bundle(found.as_deref(), &bundle_id) {
            return FocusResult::none(format!("pid={pid} bundle={found:?}"));
        }
        sb::open_app(pid);
        FocusResult { level: FocusLevel::App, detail: format!("pid={pid} bundle={bundle_id}") }
    })
    .await
    .unwrap_or_else(|e| FocusResult::none(format!("pid={pid} {e}")));
    append_log(&format!("[focus] app {pid} -> {:?} {}", result.level, result.detail));
    result
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClaudeSessionFile {
    pid: u32,
    session_id: String,
}

/// Finds the pid for session_id from `<config_dir>/sessions/<pid>.json` (an internal Claude Code file)
fn pid_of_session(config_dir: &Path, session_id: &str) -> Option<u32> {
    let dir = config_dir.join("sessions");
    for item in std::fs::read_dir(dir).ok()?.flatten() {
        let path = item.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(&path) else { continue };
        let Ok(parsed) = serde_json::from_str::<ClaudeSessionFile>(&text) else { continue };
        if parsed.session_id == session_id {
            return Some(parsed.pid);
        }
    }
    None
}

/// Moves to the terminal pane where the Claude Code session is running
#[tauri::command]
pub(crate) async fn focus_session(config_dir: String, session_id: String, fallback_to_app: bool) -> FocusResult {
    match pid_of_session(&expand(&config_dir), &session_id) {
        None => {
            append_log(&format!("[focus] {config_dir} {session_id} -> no session file"));
            FocusResult::none("no session file")
        }
        Some(pid) => {
            append_log(&format!("[focus] {config_dir} {session_id} -> pid {pid}"));
            focus_pid(pid, fallback_to_app).await
        }
    }
}

/// Moves to the terminal pane where the codex that has the thread open is running. Does nothing if no process
/// has the thread's lock open
#[tauri::command]
pub(crate) async fn focus_codex(codex_dir: String, thread_id: String, fallback_to_app: bool) -> FocusResult {
    let scan = live_codex_threads(codex_dir.clone()).await;
    match scan.threads.iter().find(|t| t.thread_id == thread_id) {
        None => {
            append_log(&format!("[focus] {codex_dir} {thread_id} -> no process has the thread lock open"));
            FocusResult::none("no process has the thread lock open")
        }
        // The shared app-server has no terminal; the TUI's pid comes from the JS side (jumpPidOf)
        Some(t) if t.shared => {
            append_log(&format!("[focus] {codex_dir} {thread_id} -> held by the shared app-server pid {}", t.pid));
            FocusResult::none("the thread lock is held by the shared app-server")
        }
        Some(t) => {
            append_log(&format!("[focus] {codex_dir} {thread_id} -> pid {}", t.pid));
            focus_pid(t.pid, fallback_to_app).await
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The ChatGPT app's own process is brought forward, never one of its helpers (docs/design/chatgpt-dots.md)
    #[test]
    fn only_the_app_of_the_bundle_id_itself_is_brought_forward() {
        let app = "com.openai.codex";
        for (found, expected) in [
            (Some("com.openai.codex"), true),
            (Some("com.openai.codex.helper"), false),
            (Some("com.openai.chat"), false),
            (None, false),
        ] {
            assert_eq!(is_bundle(found, app), expected, "{found:?}");
        }
    }

    #[test]
    fn app_processes_returns_none_for_an_app_that_isnt_running() {
        let scan = tauri::async_runtime::block_on(app_processes("tomarigi.no-such-app".into()));
        assert!(scan.reliable);
        assert!(scan.processes.is_empty());
    }

    const PS: &str = "    1     0 ??       /sbin/launchd
 4237     1 ??       /Applications/Ghostty.app/Contents/MacOS/ghostty
 4240  4237 ttys000  /usr/bin/login
 4241  4240 ttys000  -/bin/zsh
 4373  4241 ttys000  claude
  900     1 ??       /Applications/Google Chrome.app/Contents/MacOS/Google Chrome
  901   900 ??       /Users/me/.local/bin/claude
";

    #[test]
    fn parse_ps_keeps_paths_with_spaces() {
        let procs = parse_ps(PS);
        assert_eq!(procs[&900].comm, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
        assert_eq!(procs[&4241].name(), "zsh");
        assert_eq!(procs[&4373].tty_path().as_deref(), Some("/dev/ttys000"));
        assert_eq!(procs[&901].tty_path(), None);
    }

    #[test]
    fn ancestors_walk_up_to_the_app_and_stop_before_launchd() {
        let procs = parse_ps(PS);
        let pids: Vec<u32> = ancestors(&procs, 4373).iter().map(|p| p.pid).collect();
        assert_eq!(pids, vec![4373, 4241, 4240, 4237]);
        assert!(ancestors(&procs, 12345).is_empty());
    }

    #[test]
    fn ancestors_stop_on_a_loop() {
        let procs = parse_ps("10 11 ?? a\n11 10 ?? b\n");
        assert_eq!(ancestors(&procs, 10).len(), 2);
    }

    #[test]
    fn the_first_with_a_terminal_up_a_chain() {
        // A command run by an agent's tool (no tty) under its shell, under the agent in the pane
        let procs = parse_ps("30 20 ?? /bin/sleep\n20 10 ?? /bin/zsh\n10 5 ttys019 claude\n5 1 ?? /Applications/Ghostty.app/x\n");
        assert_eq!(first_with_terminal(&ancestors(&procs, 30)), Some(10));
        assert_eq!(first_with_terminal(&ancestors(&procs, 10)), Some(10));
        // Under a daemon with no terminal (Codex's shared app-server)
        let daemon = parse_ps("31 21 ?? /bin/zsh\n21 1 ?? codex\n");
        assert_eq!(first_with_terminal(&ancestors(&daemon, 31)), None);
    }

    #[test]
    fn owner_app_is_the_nearest_ancestor_with_a_bundle_id() {
        let procs = parse_ps(PS);
        let chain = ancestors(&procs, 4373);
        let bundle_of = |pid: u32| (pid == 4237).then(|| "com.mitchellh.ghostty".to_string());
        assert_eq!(owner_app(&chain, bundle_of, || None), Some((4237, "com.mitchellh.ghostty".to_string())));
        assert_eq!(owner_app(&chain, |_| None, || None), None);
    }

    #[test]
    fn an_iterm_server_left_under_launchd_counts_as_iterm2() {
        let procs = parse_ps(
            "21655 1 ?? /Users/me/Library/Application Support/iTerm2/iTermServer-3.6.11\n\
             30223 21655 ttys022 /usr/bin/login\n30231 30223 ttys022 -zsh\n30526 30231 ttys022 claude\n",
        );
        let chain = ancestors(&procs, 30526);
        assert_eq!(owner_app(&chain, |_| None, || Some(93181)), Some((93181, "com.googlecode.iterm2".to_string())));
        assert_eq!(owner_app(&chain, |_| None, || None), None);
    }

    #[test]
    fn terminals_are_told_apart_by_bundle_id() {
        assert_eq!(Terminal::of_bundle("com.mitchellh.ghostty"), Terminal::Ghostty);
        assert_eq!(Terminal::of_bundle("com.googlecode.iterm2"), Terminal::ITerm2);
        assert_eq!(Terminal::of_bundle("com.apple.Terminal"), Terminal::TerminalApp);
        assert_eq!(Terminal::of_bundle("com.github.wez.wezterm"), Terminal::WezTerm);
        assert_eq!(Terminal::of_bundle("net.kovidgoyal.kitty"), Terminal::Kitty);
        assert_eq!(Terminal::of_bundle("dev.warp.Warp-Stable"), Terminal::Other);
    }

    #[test]
    fn focus_result_serializes_for_the_webview() {
        let r = FocusResult { level: FocusLevel::Pane, detail: "x".into() };
        assert_eq!(serde_json::to_string(&r).unwrap(), r#"{"level":"pane","detail":"x"}"#);
        let r = FocusResult { level: FocusLevel::Permission, detail: "x".into() };
        assert_eq!(serde_json::to_string(&r).unwrap(), r#"{"level":"permission","detail":"x"}"#);
    }

    /// AppleEvents.h's answers (docs/design/jumping-to-terminal.md "Asking for that permission")
    #[test]
    fn automation_status_is_read_as_apple_events_h_says() {
        assert_eq!(sb::automation_of(0), sb::Automation::Allowed);
        assert_eq!(sb::automation_of(-1743), sb::Automation::Refused);
        // procNotFound, and -1744 if asking ever returned it: the adapter runs as before
        assert_eq!(sb::automation_of(-600), sb::Automation::Other(-600));
        assert_eq!(sb::automation_of(-1744), sb::Automation::Other(-1744));
    }

    /// Only the adapters that send Apple Events ask for the permission
    #[test]
    fn only_scripted_terminals_ask_for_automation() {
        for (terminal, scripted) in [
            (Terminal::Ghostty, true),
            (Terminal::ITerm2, true),
            (Terminal::TerminalApp, true),
            (Terminal::WezTerm, false),
            (Terminal::Kitty, false),
            (Terminal::Other, false),
        ] {
            assert_eq!(terminal.scripted(), scripted, "{terminal:?}");
        }
    }
}
