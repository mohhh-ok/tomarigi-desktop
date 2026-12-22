//! What the windows keep of their place and size between launches: a JSON file per window in the app's config folder,
//! written once the window has settled. What to keep is each window's own (window.rs, settings_window.rs,
//! report_window_size.rs)

use serde::{de::DeserializeOwned, Serialize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Manager};

fn path(app: &AppHandle, file: &str) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join(file))
}

pub(crate) fn read<T: DeserializeOwned>(app: &AppHandle, file: &str) -> Option<T> {
    serde_json::from_str(&std::fs::read_to_string(path(app, file)?).ok()?).ok()
}

pub(crate) fn write<T: Serialize>(app: &AppHandle, file: &str, value: &T) {
    let Some(path) = path(app, file) else { return };
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).ok();
    }
    let Ok(json) = serde_json::to_string(value) else { return };
    if let Err(e) = std::fs::write(path, json) {
        crate::append_log(&format!("[window] {file} not written: {e}"));
    }
}

/// Runs only the last of a run of calls, once none has come for a while: a window reports every step of a drag, and of
/// the way to full screen or maximized
pub(crate) struct Settled(AtomicU64);

impl Settled {
    pub(crate) const fn new() -> Self {
        Settled(AtomicU64::new(0))
    }

    pub(crate) fn after(&'static self, ms: u64, app: &AppHandle, run: impl FnOnce(&AppHandle) + Send + 'static) {
        let call = self.0.fetch_add(1, Ordering::SeqCst) + 1;
        let app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(ms));
            if self.0.load(Ordering::SeqCst) != call {
                return;
            }
            let handle = app.clone();
            app.run_on_main_thread(move || run(&handle)).ok();
        });
    }
}
