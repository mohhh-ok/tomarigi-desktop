// The report window (docs/design/reports.md "One window for every report (R21)", "Step 2: one window"): one window holds
// every report on the list. A label never names a report: a panel opened by itself is hidden on closing and used again
// the next time the window opens by itself, as destroying it crashed the app on macOS ("Opening by itself", Closing it).

pub(crate) const PREFIX: &str = "report-";

/// The window on screen
#[derive(Debug, Clone, PartialEq)]
struct Shown {
    label: String,
    /// Kept on closing, to be used again
    spare_on_close: bool,
    /// Its page has said it answers the close button, since its last load started (docs/design/reports.md "The report
    /// window", Closing by the user)
    page_listens: bool,
}

#[derive(Debug)]
pub(crate) struct ReportWindows {
    window: Option<Shown>,
    /// The hidden panel
    spare: Option<String>,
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
    /// The hidden panel, to be shown
    Reuse(String),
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
        ReportWindows { window: None, spare: None, built: 0, keep_spare }
    }

    /// The window on screen
    pub(crate) fn label(&self) -> Option<&str> {
        self.window.as_ref().map(|s| s.label.as_str())
    }

    pub(crate) fn is_open(&self) -> bool {
        self.window.is_some()
    }

    /// No window is on screen: called only then. `by_itself`: opened when a report came, so the kept panel may be used and
    /// the window is kept on closing
    pub(crate) fn open(&mut self, by_itself: bool) -> Opening {
        let spare_on_close = by_itself && self.keep_spare;
        let opening = match if spare_on_close { self.spare.take() } else { None } {
            Some(label) => Opening::Reuse(label),
            None => {
                self.built += 1;
                Opening::Build(format!("{PREFIX}{}", self.built))
            }
        };
        let label = match &opening {
            Opening::Reuse(l) | Opening::Build(l) => l.clone(),
        };
        self.window = Some(Shown { label, spare_on_close, page_listens: false });
        opening
    }

    /// A load of this window's page started: until the new page says it listens, the close button isn't handed to it
    pub(crate) fn page_loading(&mut self, label: &str) {
        self.set_page_listens(label, false);
    }

    pub(crate) fn page_listens(&mut self, label: &str) {
        self.set_page_listens(label, true);
    }

    fn set_page_listens(&mut self, label: &str, listens: bool) {
        if let Some(shown) = self.window.as_mut().filter(|s| s.label == label) {
            shown.page_listens = listens;
        }
    }

    /// Whether the close button of the window under this label is handed to its page
    pub(crate) fn page_answers_close(&self, label: &str) -> bool {
        self.window.as_ref().is_some_and(|s| s.label == label && s.page_listens)
    }

    /// Its window couldn't be built
    pub(crate) fn failed(&mut self) {
        self.window = None;
    }

    /// The window stops being the report window at once, so nothing more reaches it
    pub(crate) fn close(&mut self) -> Option<Closing> {
        let shown = self.window.take()?;
        Some(if shown.spare_on_close { Closing::Hide(shown.label) } else { Closing::Destroy(shown.label) })
    }

    /// A window hidden by `Closing::Hide` may be used again
    pub(crate) fn kept(&mut self, label: &str) {
        self.spare = Some(label.to_string());
    }

    /// The window is gone (quitting): whether it was the one on screen
    pub(crate) fn destroyed(&mut self, label: &str) -> bool {
        if self.spare.as_deref() == Some(label) {
            self.spare = None;
        }
        if self.label() == Some(label) {
            self.window = None;
            return true;
        }
        false
    }

    #[cfg(test)]
    fn built(&self) -> u64 {
        self.built
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn label(o: Opening) -> String {
        match o {
            Opening::Reuse(l) | Opening::Build(l) => l,
        }
    }

    fn close_and_keep(w: &mut ReportWindows) {
        match w.close() {
            Some(Closing::Hide(l)) => w.kept(&l),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn the_close_button_goes_to_the_page_only_once_its_load_says_it_listens() {
        let mut w = ReportWindows::new(true);
        let first = label(w.open(true));
        assert!(!w.page_answers_close(&first), "a page that never loaded isn't asked");
        w.page_listens(&first);
        assert!(w.page_answers_close(&first));
        w.page_loading(&first);
        assert!(!w.page_answers_close(&first), "a reload takes it back");
        w.page_listens("report-99");
        assert!(!w.page_answers_close(&first), "another window's page says nothing of this one");
        assert!(!w.page_answers_close("report-99"));
        w.page_listens(&first);
        close_and_keep(&mut w);
        w.page_listens(&first);
        assert!(!w.page_answers_close(&first), "a hidden panel is no window on screen");
        assert_eq!(w.open(true), Opening::Reuse(first.clone()));
        assert!(!w.page_answers_close(&first), "shown again, its page is loaded anew");
    }

    #[test]
    fn a_window_opened_by_itself_is_kept_and_used_again() {
        let mut w = ReportWindows::new(true);
        let first = label(w.open(true));
        assert_eq!(w.label(), Some(first.as_str()));
        close_and_keep(&mut w);
        assert_eq!(w.label(), None, "nothing reaches a closed window");
        assert_eq!(w.open(true), Opening::Reuse(first.clone()));
        assert_eq!(w.label(), Some(first.as_str()));
        close_and_keep(&mut w);
        assert_eq!(w.open(true), Opening::Reuse(first));
        assert_eq!(w.built(), 1);
    }

    #[test]
    fn a_spare_is_not_taken_before_it_is_hidden() {
        let mut w = ReportWindows::new(true);
        w.open(true);
        let Some(Closing::Hide(l)) = w.close() else { panic!() };
        assert!(matches!(w.open(true), Opening::Build(_)));
        w.close();
        w.kept(&l);
        assert_eq!(w.open(true), Opening::Reuse(l));
    }

    #[test]
    fn a_click_never_takes_the_spare_and_its_window_is_destroyed() {
        let mut w = ReportWindows::new(true);
        w.open(true);
        close_and_keep(&mut w);
        let clicked = w.open(false);
        assert!(matches!(clicked, Opening::Build(_)));
        assert_eq!(w.close(), Some(Closing::Destroy(label(clicked))));
        assert!(matches!(w.open(true), Opening::Reuse(..)));
    }

    #[test]
    fn without_keeping_every_close_destroys() {
        let mut w = ReportWindows::new(false);
        let l = label(w.open(true));
        assert_eq!(w.close(), Some(Closing::Destroy(l)));
        assert!(matches!(w.open(true), Opening::Build(_)));
        assert_eq!(w.built(), 2);
    }

    #[test]
    fn labels_never_repeat_and_never_name_a_report() {
        let mut w = ReportWindows::new(false);
        let a = label(w.open(true));
        w.close();
        let b = label(w.open(false));
        assert_ne!(a, b);
        assert!(a.starts_with(PREFIX));
    }

    #[test]
    fn a_window_destroyed_leaves_the_map_wherever_it_is() {
        let mut w = ReportWindows::new(true);
        let a = label(w.open(true));
        close_and_keep(&mut w);
        let b = label(w.open(false));
        assert!(!w.destroyed(&a), "the spare isn't the one on screen");
        assert!(w.destroyed(&b));
        assert!(!w.is_open());
        assert!(matches!(w.open(true), Opening::Build(_)), "the spare went with it");
    }

    #[test]
    fn a_window_not_built_leaves_the_map() {
        let mut w = ReportWindows::new(true);
        w.open(true);
        w.failed();
        assert!(!w.is_open());
        assert_eq!(w.close(), None);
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
