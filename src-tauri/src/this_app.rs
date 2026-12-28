// Which of the repo's apps, and which build of it, this process is (docs/design/reports-app.md "Which app this is")
use report_core::apps::{app_of, App};
use std::path::PathBuf;
use std::sync::OnceLock;

pub(crate) struct ThisApp {
    pub app: &'static App,
    /// "" for the everyday build, `dev`, `verify`, …
    pub build: String,
    pub identifier: String,
}

static THIS: OnceLock<ThisApp> = OnceLock::new();

fn of(identifier: &str) -> Option<ThisApp> {
    let (app, build) = app_of(identifier)?;
    Some(ThisApp { app, build: build.to_string(), identifier: identifier.to_string() })
}

/// Before anything is logged or written, as the log's folder and the data folder are the app's
pub(crate) fn set(identifier: &str) -> Result<(), String> {
    let this = of(identifier).ok_or_else(|| format!("no app has the identifier {identifier} (report-core/src/apps.rs)"))?;
    THIS.set(this).map_err(|_| "the app is already set".to_string())
}

/// This app. The unit tests, which start no app, are Tomarigi's dev build
pub(crate) fn get() -> &'static ThisApp {
    if cfg!(test) {
        return THIS.get_or_init(|| of(report_core::DEV_IDENTIFIER).expect("the dev build"));
    }
    THIS.get().expect("this_app::set comes first in run()")
}

pub(crate) fn is_hatobumi() -> bool {
    get().app.receiver == "hatobumi"
}

/// This build's data folder (`~/.tomarigi/`, `~/.tomarigi/dev/`)
pub(crate) fn dir() -> PathBuf {
    report_core::apps::dir_for(&crate::home(), &get().identifier).expect("checked by set")
}

pub(crate) fn reports_dir() -> PathBuf {
    report_core::apps::reports_dir(&crate::home(), &get().identifier).expect("checked by set")
}
