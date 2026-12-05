// Which window shows which report (docs/design/reports.md "Opening by itself", Closing it). A label never names a
// report: a panel opened by itself is hidden on closing and used again for the next report opened by itself, as
// destroying it crashed the app on macOS.

use std::collections::HashMap;

pub(crate) const PREFIX: &str = "report-";

#[derive(Debug, Clone, PartialEq)]
struct Shown {
    label: String,
    /// Kept on closing, to be used again
    spare_on_close: bool,
}

#[derive(Debug)]
pub(crate) struct ReportWindows {
    open: HashMap<String, Shown>,
    /// Hidden windows, each with the URL its page had, so the next report's page is on the same origin
    spare: Vec<(String, String)>,
    built: u64,
    /// False where a window built hidden and shown later takes the foreground (Windows, Linux): nothing is kept
    keep_spare: bool,
}

impl Default for ReportWindows {
    fn default() -> Self {
        ReportWindows::new(cfg!(target_os = "macos"))
    }
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Opening {
    /// A hidden window (label, its page's last URL), to be shown with this report
    Reuse(String, String),
    /// A new window to build under this label
    Build(String),
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Closing {
    /// Hidden; `kept` gives it back once it is
    Hide(String),
    Destroy(String),
}

impl ReportWindows {
    pub(crate) fn new(keep_spare: bool) -> Self {
        ReportWindows { open: HashMap::new(), spare: Vec::new(), built: 0, keep_spare }
    }

    pub(crate) fn label_of(&self, id: &str) -> Option<&str> {
        self.open.get(id).map(|s| s.label.as_str())
    }

    pub(crate) fn is_open(&self, id: &str) -> bool {
        self.open.contains_key(id)
    }

    pub(crate) fn open_ids(&self) -> impl Iterator<Item = &String> {
        self.open.keys()
    }

    /// Report windows on screen
    pub(crate) fn on_screen(&self) -> usize {
        self.open.len()
    }

    /// `by_itself`: opened when it came, so a kept window may be used and the window is kept on closing
    pub(crate) fn open(&mut self, id: &str, by_itself: bool) -> Opening {
        let spare_on_close = by_itself && self.keep_spare;
        let opening = match if spare_on_close { self.spare.pop() } else { None } {
            Some((label, url)) => Opening::Reuse(label, url),
            None => {
                self.built += 1;
                Opening::Build(format!("{PREFIX}{}", self.built))
            }
        };
        let label = match &opening {
            Opening::Reuse(l, _) | Opening::Build(l) => l.clone(),
        };
        self.open.insert(id.to_string(), Shown { label, spare_on_close });
        opening
    }

    /// Its window couldn't be built
    pub(crate) fn failed(&mut self, id: &str) {
        self.open.remove(id);
    }

    /// The report stops being shown at once, so nothing more reaches its window as that report's
    pub(crate) fn close(&mut self, id: &str) -> Option<Closing> {
        let shown = self.open.remove(id)?;
        Some(if shown.spare_on_close { Closing::Hide(shown.label) } else { Closing::Destroy(shown.label) })
    }

    /// A window hidden by `Closing::Hide` may be used again
    pub(crate) fn kept(&mut self, label: &str, url: &str) {
        if !self.spare.iter().any(|(l, _)| l == label) {
            self.spare.push((label.to_string(), url.to_string()));
        }
    }

    /// The window is gone (quitting): the report it showed, if any
    pub(crate) fn destroyed(&mut self, label: &str) -> Option<String> {
        self.spare.retain(|(l, _)| l != label);
        let id = self.open.iter().find(|(_, s)| s.label == label).map(|(id, _)| id.clone())?;
        self.open.remove(&id);
        Some(id)
    }

    #[cfg(test)]
    fn built(&self) -> u64 {
        self.built
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const URL: &str = "tauri://localhost/index.html?view=report&id=a";

    fn label(o: Opening) -> String {
        match o {
            Opening::Reuse(l, _) | Opening::Build(l) => l,
        }
    }

    fn close_and_keep(w: &mut ReportWindows, id: &str) {
        match w.close(id) {
            Some(Closing::Hide(l)) => w.kept(&l, URL),
            other => panic!("{id}: {other:?}"),
        }
    }

    #[test]
    fn a_window_opened_by_itself_is_kept_and_used_again() {
        let mut w = ReportWindows::new(true);
        let first = label(w.open("a", true));
        assert_eq!(w.label_of("a"), Some(first.as_str()));
        close_and_keep(&mut w, "a");
        assert_eq!(w.label_of("a"), None, "nothing reaches a closed report's window");
        assert_eq!(w.open("b", true), Opening::Reuse(first.clone(), URL.into()));
        assert_eq!(w.label_of("b"), Some(first.as_str()));
        assert_eq!(w.built(), 1);
    }

    #[test]
    fn the_windows_built_are_the_most_on_screen_at_once() {
        let mut w = ReportWindows::new(true);
        for round in 0..3 {
            let ids: Vec<String> = (0..4).map(|i| format!("r{round}-{i}")).collect();
            for id in &ids {
                w.open(id, true);
            }
            assert_eq!(w.on_screen(), 4);
            for id in &ids {
                close_and_keep(&mut w, id);
            }
        }
        assert_eq!(w.built(), 4);
        w.open("x", true);
        w.open("y", true);
        close_and_keep(&mut w, "x");
        w.open("z", true);
        assert_eq!(w.built(), 4);
    }

    #[test]
    fn a_spare_is_not_taken_before_it_is_hidden() {
        let mut w = ReportWindows::new(true);
        w.open("a", true);
        let Some(Closing::Hide(l)) = w.close("a") else { panic!() };
        assert!(matches!(w.open("b", true), Opening::Build(_)));
        w.kept(&l, URL);
        assert_eq!(w.open("c", true), Opening::Reuse(l, URL.into()));
    }

    #[test]
    fn a_click_never_takes_a_spare_and_its_window_is_destroyed() {
        let mut w = ReportWindows::new(true);
        w.open("a", true);
        close_and_keep(&mut w, "a");
        let clicked = w.open("b", false);
        assert!(matches!(clicked, Opening::Build(_)));
        assert_eq!(w.close("b"), Some(Closing::Destroy(label(clicked))));
        assert!(matches!(w.open("c", true), Opening::Reuse(..)));
    }

    #[test]
    fn without_keeping_every_close_destroys() {
        let mut w = ReportWindows::new(false);
        let l = label(w.open("a", true));
        assert_eq!(w.close("a"), Some(Closing::Destroy(l)));
        assert!(matches!(w.open("b", true), Opening::Build(_)));
        assert_eq!(w.built(), 2);
    }

    #[test]
    fn labels_never_repeat_and_never_name_a_report() {
        let mut w = ReportWindows::new(false);
        let a = label(w.open("20260101-000000-aaaaaaaa", true));
        w.close("20260101-000000-aaaaaaaa");
        let b = label(w.open("20260101-000000-aaaaaaaa", false));
        assert_ne!(a, b);
        assert!(a.starts_with(PREFIX) && !a.contains("2026"));
    }

    #[test]
    fn a_window_destroyed_leaves_the_map_wherever_it_is() {
        let mut w = ReportWindows::new(true);
        let a = label(w.open("a", true));
        let b = label(w.open("b", true));
        close_and_keep(&mut w, "a");
        assert_eq!(w.destroyed(&a), None);
        assert_eq!(w.destroyed(&b), Some("b".into()));
        assert_eq!(w.on_screen(), 0);
        assert!(matches!(w.open("c", true), Opening::Build(_)));
    }

    #[test]
    fn a_window_not_built_leaves_the_map() {
        let mut w = ReportWindows::new(true);
        w.open("a", true);
        w.failed("a");
        assert!(!w.is_open("a"));
        assert_eq!(w.close("a"), None);
    }

    #[test]
    fn report_window_labels_are_made_only_here() {
        for (name, src) in [
            ("reports.rs", include_str!("reports.rs")),
            ("report_fetch.rs", include_str!("report_fetch.rs")),
            ("report_attach.rs", include_str!("report_attach.rs")),
            ("report_drag_out.rs", include_str!("report_drag_out.rs")),
            ("window_front.rs", include_str!("window_front.rs")),
            ("lib.rs", include_str!("lib.rs")),
        ] {
            for banned in ["\"report-{", "window_label("] {
                assert!(!src.contains(banned), "{name} has {banned}: ask reports::window_of");
            }
        }
    }
}
