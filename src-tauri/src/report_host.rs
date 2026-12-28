// What the app tells the report code of itself (docs/design/reports-app.md "The border in Rust"). The report code names
// neither the floating window nor its mode (tests/report-border.test.ts)
use std::sync::OnceLock;

pub(crate) struct ReportHost {
    /// The label of the window whose page has the sessions: `report-go` goes to it
    pub sessions_page: &'static str,
    /// Whether the app has no Dock icon now. The app in front is then remembered when a window opens, and given back
    pub in_background: fn() -> bool,
    /// Whether something besides reports is shown in the report window, which then stays when its last report ends
    pub keeps_window: fn() -> bool,
    /// The set of app-commands.rs that its report window may call besides `report-window`
    pub window_permission: Option<&'static str>,
}

static HOST: OnceLock<ReportHost> = OnceLock::new();

/// Once, at setup, before any window opens
pub(crate) fn set(host: ReportHost) {
    HOST.set(host).ok();
}

pub(crate) fn get() -> &'static ReportHost {
    HOST.get().expect("report_host::set runs first at setup")
}
