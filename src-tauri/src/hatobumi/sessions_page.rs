// The page that is never shown (docs/design/reports-app.md "The page that isn't shown"): it reads the sessions when told
// to, and is loaded again when it doesn't answer or its process ended, since nobody would see that it stopped
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

use crate::append_log;

pub(super) const LABEL: &str = "main";
const POLL_EVERY: Duration = Duration::from_secs(3);
const NO_ANSWER: Duration = Duration::from_secs(60);
/// One scan, however alive the page is: a call in it may never come back. The first one reads long transcripts from the top
const LONGEST_SCAN: Duration = Duration::from_secs(1200);
const FIRST_PAUSE: Duration = Duration::from_secs(10);
const LONGEST_PAUSE: Duration = Duration::from_secs(600);

#[derive(Debug, PartialEq)]
enum Next {
    Nothing,
    /// Tell the page to read the sessions
    Poll,
    Reload,
}

/// What the page answers to a poll
#[derive(Debug, PartialEq, Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Answer {
    /// The scan before is still going on
    Reading,
    Read,
    Failed,
}

struct Page {
    /// Since when a scan is waited for
    asked: Option<Instant>,
    /// The last answer while it is, or when it was asked
    heard: Option<Instant>,
    /// Loads since the last good scan, for want of an answer and because the process ended
    unanswered: u32,
    ended: u32,
    reload_at: Option<Instant>,
}

static PAGE: Mutex<Page> = Mutex::new(Page::new());

fn doubled(first: Duration, times: u32) -> Duration {
    first.saturating_mul(2u32.saturating_pow(times)).min(LONGEST_PAUSE)
}

impl Page {
    const fn new() -> Self {
        Page { asked: None, heard: None, unanswered: 0, ended: 0, reload_at: None }
    }

    fn tick(&mut self, now: Instant) -> Next {
        if let Some(at) = self.reload_at {
            if now < at {
                return Next::Nothing;
            }
            self.reload_at = None;
            return Next::Reload;
        }
        let asked = *self.asked.get_or_insert(now);
        let heard = *self.heard.get_or_insert(now);
        if now.duration_since(heard) >= doubled(NO_ANSWER, self.unanswered) || now.duration_since(asked) >= LONGEST_SCAN {
            self.unanswered += 1;
            (self.asked, self.heard) = (Some(now), Some(now));
            return Next::Reload;
        }
        Next::Poll
    }

    fn answered(&mut self, answer: Answer, now: Instant) {
        self.heard = Some(now);
        if answer != Answer::Reading {
            self.asked = None;
        }
        if answer == Answer::Read {
            (self.unanswered, self.ended) = (0, 0);
        }
    }

    /// The page's process ended: at once the first time, then after a pause, as it may end at the same place again
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    fn process_ended(&mut self, now: Instant) -> Next {
        (self.asked, self.heard) = (None, None);
        self.ended += 1;
        if self.ended == 1 {
            return Next::Reload;
        }
        self.reload_at = Some(now + doubled(FIRST_PAUSE, self.ended - 2));
        Next::Nothing
    }
}

fn reload(app: &AppHandle, why: &str) {
    append_log(&format!("[sessions-page] loaded again: {why}"));
    if let Some(Err(e)) = app.get_webview_window(LABEL).map(|w| w.reload()) {
        append_log(&format!("[sessions-page] couldn't be loaded again: {e}"));
    }
}

pub(super) fn start(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || loop {
        let next = PAGE.lock().unwrap().tick(Instant::now());
        match next {
            Next::Nothing => {}
            Next::Poll => {
                app.emit_to(LABEL, "sessions-poll", ()).ok();
            }
            Next::Reload => reload(&app, "it gave no answer, or its process had ended"),
        }
        std::thread::sleep(POLL_EVERY);
    });
}

#[cfg(target_os = "macos")]
pub(super) fn process_ended(app: &AppHandle) {
    append_log("[sessions-page] its process ended");
    if PAGE.lock().unwrap().process_ended(Instant::now()) == Next::Reload {
        reload(app, "its process ended");
    }
}

#[tauri::command]
pub(crate) fn sessions_polled(answer: Answer) {
    PAGE.lock().unwrap().answered(answer, Instant::now());
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn s(secs: u64) -> Duration {
        Duration::from_secs(secs)
    }

    #[test]
    fn a_silent_page_is_loaded_again_after_a_growing_wait() {
        let (mut page, mut t) = (Page::new(), Instant::now());
        assert_eq!(page.tick(t), Next::Poll);
        for wait in [60, 120, 240, 480, 600, 600] {
            assert_eq!(page.tick(t + s(wait - 1)), Next::Poll, "{wait}");
            t += s(wait);
            assert_eq!(page.tick(t), Next::Reload, "{wait}");
        }
        // Reading or a failed scan isn't a good one: the wait stays long
        page.answered(Answer::Reading, t);
        page.answered(Answer::Failed, t);
        assert_eq!(page.tick(t + s(599)), Next::Poll);
        page.answered(Answer::Read, t);
        assert_eq!(page.tick(t), Next::Poll);
        assert_eq!(page.tick(t + s(60)), Next::Reload);
    }

    #[test]
    fn a_long_scan_goes_on_while_the_page_answers_but_not_for_ever() {
        let (mut page, t) = (Page::new(), Instant::now());
        for at in (0..1200).step_by(30) {
            assert_eq!(page.tick(t + s(at)), Next::Poll, "{at}");
            page.answered(Answer::Reading, t + s(at));
        }
        assert_eq!(page.tick(t + s(1200)), Next::Reload);
    }

    #[test]
    fn a_page_whose_process_ends_again_is_loaded_after_a_growing_pause() {
        let (mut page, mut t) = (Page::new(), Instant::now());
        assert_eq!(page.process_ended(t), Next::Reload);
        for pause in [10, 20, 40, 80, 160, 320, 600, 600] {
            assert_eq!(page.process_ended(t), Next::Nothing);
            assert_eq!(page.tick(t + s(pause - 1)), Next::Nothing, "{pause}");
            t += s(pause);
            assert_eq!(page.tick(t), Next::Reload, "{pause}");
            page.answered(Answer::Failed, t);
        }
        page.answered(Answer::Read, t);
        assert_eq!(page.process_ended(t), Next::Reload, "at once again after a good scan");
    }
}
