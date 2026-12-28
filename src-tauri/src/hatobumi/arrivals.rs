// Noticing a report or an answer (docs/design/reports-app.md "Noticing a report or an answer (A3, A5)"): the menu bar icon at once, and the
// window by itself when the page that isn't shown hasn't asked for it in time
use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};
use tauri::AppHandle;

use super::{answers, menu};
use crate::{append_log, reports, settings_file};
use report_core::now_ms;

const LOOK_EVERY: Duration = Duration::from_secs(1);
/// AUTO_OPEN_WAIT_FOR_SESSIONS_MS in src/lib/reports.ts: the page waits as long for the session's name
const PAGE_FIRST: Duration = Duration::from_secs(5);

/// Each report on the list: since when its window is waited for, None once that is settled
#[derive(Default)]
struct Arrivals(HashMap<String, Option<Instant>>);

impl Arrivals {
    /// The reports whose window opens now. As the page decides (`autoOpenChoices`), each is tried once, and one that came
    /// with the setting off doesn't open when it is turned on
    fn due<'a>(&mut self, waiting: impl Iterator<Item = (&'a str, bool)>, on: bool, now: Instant) -> Vec<String> {
        let mut still = HashMap::new();
        let mut due = Vec::new();
        for (id, opened) in waiting {
            let since = self.0.get(id).copied().unwrap_or(Some(now)).filter(|_| on && !opened);
            let open = since.is_some_and(|s| now.duration_since(s) >= PAGE_FIRST);
            if open {
                due.push(id.to_string());
            }
            still.insert(id.to_string(), since.filter(|_| !open));
        }
        self.0 = still;
        due
    }
}

/// NOTICE_FRESH_MS in src/lib/report-host.ts: an answer from before that is one left from an earlier run
const ANSWER_FRESH_MS: u64 = 60_000;

/// The answers whose window was opened, or wasn't as the setting was off
#[derive(Default)]
struct Answered(HashSet<(String, u64)>);

impl Answered {
    /// Whether one of these, none of them seen yet, opens the window now: once the page has told of it, so that it can be
    /// pressed at once, or when it hasn't in time
    fn due(&mut self, unseen: &[answers::Line], on: bool, now: u64) -> bool {
        self.0.retain(|(key, at)| unseen.iter().any(|l| (&l.key, l.changed_at) == (key, *at)));
        let mut due = false;
        for l in unseen {
            let since = now.saturating_sub(l.changed_at);
            let told = l.can_go || l.can_close || since >= answers::PAGE_FIRST_MS;
            if (!on || told) && self.0.insert((l.key.clone(), l.changed_at)) {
                due |= on && since < ANSWER_FRESH_MS;
            }
        }
        due
    }
}

/// On from the start, as REPORTS_OPEN_BY_DEFAULT in src/lib/this-app.ts
fn opens_by_itself() -> bool {
    settings_file::settings_get("openReportsOnArrival".into()).and_then(|v| v.as_bool()).unwrap_or(true)
}

pub(super) fn start(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let (mut arrivals, mut answered) = (Arrivals::default(), Answered::default());
        loop {
            let on = opens_by_itself();
            let waiting = reports::waiting();
            for id in arrivals.due(waiting.iter().map(|r| (r.id.as_str(), r.opened)), on, Instant::now()) {
                append_log(&format!("[reports] {id} opens without the page, which hasn't asked for it"));
                reports::open_waiting(&app, &id, true);
            }
            let lines = answers::list();
            answers::send(&app, &lines);
            let unseen = answers::unseen(&lines);
            if answered.due(&unseen, on, now_ms()) {
                append_log("[close-requests] an answer opens the window");
                reports::open_any(&app, true);
            }
            menu::show(&app, &waiting, &unseen);
            std::thread::sleep(LOOK_EVERY);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_report_the_page_hasnt_opened_in_time_is_opened_once() {
        let (mut a, t) = (Arrivals::default(), Instant::now());
        let s = |n| t + Duration::from_secs(n);
        let list = |opened| [("a", opened)].into_iter();
        assert!(a.due(list(false), true, s(0)).is_empty());
        assert!(a.due(list(false), true, s(4)).is_empty());
        assert_eq!(a.due(list(false), true, s(5)), ["a"]);
        assert!(a.due(list(false), true, s(60)).is_empty(), "tried once, even if its window failed");

        let mut a = Arrivals::default();
        a.due(list(false), true, s(0));
        a.due(list(true), true, s(2));
        assert!(a.due(list(true), true, s(9)).is_empty(), "the page opened it");
    }

    #[test]
    fn an_answer_opens_the_window_once_when_the_page_has_told_of_it_or_in_time() {
        let line = |can_go: bool| answers::Line {
            key: "codex-a".into(), state: "closable".into(), name: "docs".into(), reason: None, changed_at: 1_000, can_go, can_close: false, failed: None,
        };
        let mut a = Answered::default();
        assert!(!a.due(&[line(false)], true, 1_500), "the page may still tell of it");
        assert!(a.due(&[line(true)], true, 2_000));
        assert!(!a.due(&[line(true)], true, 9_000), "once");
        assert!(Answered::default().due(&[line(false)], true, 6_000), "without the page");
        assert!(!Answered::default().due(&[line(true)], true, 61_000), "left from an earlier run");
        let mut off = Answered::default();
        assert!(!off.due(&[line(true)], false, 2_000));
        assert!(!off.due(&[line(true)], true, 3_000), "it came with the setting off");
    }

    #[test]
    fn one_that_came_with_the_setting_off_stays_closed_when_it_is_turned_on() {
        let (mut a, t) = (Arrivals::default(), Instant::now());
        let s = |n| t + Duration::from_secs(n);
        a.due([("a", false)].into_iter(), false, s(0));
        a.due([("a", false), ("b", false)].into_iter(), true, s(1));
        assert_eq!(a.due([("a", false), ("b", false)].into_iter(), true, s(6)), ["b"]);
        // Turned off while it is waited for
        a.due([("c", false)].into_iter(), true, s(7));
        a.due([("c", false)].into_iter(), false, s(8));
        assert!(a.due([("c", false)].into_iter(), true, s(20)).is_empty());
    }
}
