// Noticing a report (docs/design/reports-app.md "Noticing a report or an answer (A3, A5)"): the menu bar icon at once, and the
// window by itself when the page that isn't shown hasn't asked for it in time
use std::collections::HashMap;
use std::time::{Duration, Instant};
use tauri::AppHandle;

use super::menu;
use crate::{append_log, reports, settings_file};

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

/// On from the start, as REPORTS_OPEN_BY_DEFAULT in src/lib/this-app.ts
fn opens_by_itself() -> bool {
    settings_file::settings_get("openReportsOnArrival".into()).and_then(|v| v.as_bool()).unwrap_or(true)
}

pub(super) fn start(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let mut arrivals = Arrivals::default();
        loop {
            let waiting = reports::waiting();
            for id in arrivals.due(waiting.iter().map(|r| (r.id.as_str(), r.opened)), opens_by_itself(), Instant::now()) {
                append_log(&format!("[reports] {id} opens without the page, which hasn't asked for it"));
                reports::open_waiting(&app, &id, true);
            }
            menu::show(&app, &waiting);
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
