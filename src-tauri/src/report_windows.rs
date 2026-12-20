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
    sized: Sized,
}

/// What Rust did to the window's size, so a size the user set is left alone (R21, The width)
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub(crate) struct Sized {
    /// The logical size Rust last gave it
    pub(crate) set: (f64, f64),
    /// What it added for the list, 0 when none
    pub(crate) widened_by: f64,
    pub(crate) user_sized: bool,
}

impl Sized {
    /// A size the window reports (logical): one that isn't Rust's last is the user's
    pub(crate) fn resized(&mut self, size: (f64, f64)) {
        if (size.0 - self.set.0).abs() > 1.0 || (size.1 - self.set.1).abs() > 1.0 {
            self.user_sized = true;
        }
    }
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
    /// the window is kept on closing. `size`: the size it is given
    pub(crate) fn open(&mut self, by_itself: bool, size: (f64, f64), widened_by: f64) -> Opening {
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
        self.window = Some(Shown { label, spare_on_close, sized: Sized { set: size, widened_by, user_sized: false } });
        opening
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

    pub(crate) fn sized(&self, label: &str) -> Option<Sized> {
        self.window.as_ref().filter(|s| s.label == label).map(|s| s.sized)
    }

    /// The size record of the window on screen, when `label` is it
    pub(crate) fn sized_mut(&mut self, label: &str) -> Option<&mut Sized> {
        self.window.as_mut().filter(|s| s.label == label).map(|s| &mut s.sized)
    }

    #[cfg(test)]
    fn built(&self) -> u64 {
        self.built
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SIZE: (f64, f64) = (960.0, 720.0);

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
    fn a_window_opened_by_itself_is_kept_and_used_again() {
        let mut w = ReportWindows::new(true);
        let first = label(w.open(true, SIZE, 0.0));
        assert_eq!(w.label(), Some(first.as_str()));
        close_and_keep(&mut w);
        assert_eq!(w.label(), None, "nothing reaches a closed window");
        assert_eq!(w.open(true, SIZE, 0.0), Opening::Reuse(first.clone()));
        assert_eq!(w.label(), Some(first.as_str()));
        close_and_keep(&mut w);
        assert_eq!(w.open(true, SIZE, 0.0), Opening::Reuse(first));
        assert_eq!(w.built(), 1);
    }

    #[test]
    fn a_spare_is_not_taken_before_it_is_hidden() {
        let mut w = ReportWindows::new(true);
        w.open(true, SIZE, 0.0);
        let Some(Closing::Hide(l)) = w.close() else { panic!() };
        assert!(matches!(w.open(true, SIZE, 0.0), Opening::Build(_)));
        w.close();
        w.kept(&l);
        assert_eq!(w.open(true, SIZE, 0.0), Opening::Reuse(l));
    }

    #[test]
    fn a_click_never_takes_the_spare_and_its_window_is_destroyed() {
        let mut w = ReportWindows::new(true);
        w.open(true, SIZE, 0.0);
        close_and_keep(&mut w);
        let clicked = w.open(false, SIZE, 0.0);
        assert!(matches!(clicked, Opening::Build(_)));
        assert_eq!(w.close(), Some(Closing::Destroy(label(clicked))));
        assert!(matches!(w.open(true, SIZE, 0.0), Opening::Reuse(..)));
    }

    #[test]
    fn without_keeping_every_close_destroys() {
        let mut w = ReportWindows::new(false);
        let l = label(w.open(true, SIZE, 0.0));
        assert_eq!(w.close(), Some(Closing::Destroy(l)));
        assert!(matches!(w.open(true, SIZE, 0.0), Opening::Build(_)));
        assert_eq!(w.built(), 2);
    }

    #[test]
    fn labels_never_repeat_and_never_name_a_report() {
        let mut w = ReportWindows::new(false);
        let a = label(w.open(true, SIZE, 0.0));
        w.close();
        let b = label(w.open(false, SIZE, 0.0));
        assert_ne!(a, b);
        assert!(a.starts_with(PREFIX));
    }

    #[test]
    fn a_window_destroyed_leaves_the_map_wherever_it_is() {
        let mut w = ReportWindows::new(true);
        let a = label(w.open(true, SIZE, 0.0));
        close_and_keep(&mut w);
        let b = label(w.open(false, SIZE, 0.0));
        assert!(!w.destroyed(&a), "the spare isn't the one on screen");
        assert!(w.destroyed(&b));
        assert!(!w.is_open());
        assert!(matches!(w.open(true, SIZE, 0.0), Opening::Build(_)), "the spare went with it");
    }

    #[test]
    fn a_window_not_built_leaves_the_map() {
        let mut w = ReportWindows::new(true);
        w.open(true, SIZE, 0.0);
        w.failed();
        assert!(!w.is_open());
        assert_eq!(w.close(), None);
    }

    #[test]
    fn a_size_rust_did_not_set_is_the_users() {
        let mut w = ReportWindows::new(false);
        let l = label(w.open(false, SIZE, 0.0));
        let sized = w.sized_mut(&l).unwrap();
        sized.resized((960.4, 719.6));
        assert!(!sized.user_sized, "Rust's own size, rounded");
        sized.set = (1200.0, 720.0);
        sized.resized((1200.0, 720.0));
        assert!(!sized.user_sized);
        sized.resized((1100.0, 720.0));
        assert!(sized.user_sized);
        assert!(w.sized_mut("report-other").is_none());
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
