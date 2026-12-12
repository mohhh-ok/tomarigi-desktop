// The report windows' text size (docs/design/reports.md "Keyboard shortcuts (R20)", Text size): one size for every
// report window, saved as the settings file's `reportTextSize`, applied as the web view's zoom. The page's ⌘+ / ⌘− / ⌘0
// call reports_text_size; the steps live here (src/lib/settings-file-fields.ts REPORT_TEXT_SIZES has the same list,
// for checking an edit of the file)

use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use crate::append_log;

pub(crate) const TEXT_SIZES: [u32; 8] = [80, 90, 100, 110, 125, 150, 175, 200];
const DEFAULT_TEXT_SIZE: u32 = 100;
pub(crate) const TEXT_SIZE_FIELD: &str = "reportTextSize";

#[derive(Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub(crate) enum SizeChange {
    Larger,
    Smaller,
    Reset,
}

/// The size after a key, or None when it doesn't change (past either end, or reset at 100)
pub(crate) fn next_text_size(now: u32, change: SizeChange) -> Option<u32> {
    let at = TEXT_SIZES.iter().position(|&s| s == now);
    let next = match (change, at) {
        (SizeChange::Reset, _) | (_, None) => DEFAULT_TEXT_SIZE,
        (SizeChange::Larger, Some(i)) => *TEXT_SIZES.get(i + 1)?,
        (SizeChange::Smaller, Some(i)) => *TEXT_SIZES.get(i.checked_sub(1)?)?,
    };
    (next != now).then_some(next)
}

/// The size a value of the file stands for: one of the steps, else 100 (missing, or not a step)
pub(crate) fn text_size_of(value: Option<&Value>) -> u32 {
    value
        .and_then(Value::as_u64)
        .and_then(|v| u32::try_from(v).ok())
        .filter(|v| TEXT_SIZES.contains(v))
        .unwrap_or(DEFAULT_TEXT_SIZE)
}

pub(crate) fn text_size() -> u32 {
    text_size_of(crate::settings_file::settings_get(TEXT_SIZE_FIELD.to_string()).as_ref())
}

/// The web view's zoom the size gives
pub(crate) fn zoom() -> f64 {
    f64::from(text_size()) / 100.0
}

/// Every report window, hidden ones kept for reuse included, takes the size now
pub(crate) fn apply_to_all(app: &AppHandle) {
    let z = zoom();
    for (label, w) in app.webview_windows() {
        if label.starts_with(crate::report_windows::PREFIX) {
            if let Err(e) = w.set_zoom(z) {
                append_log(&format!("[reports] {label} zoom failed: {e}"));
            }
        }
    }
}

/// ⌘+ / ⌘− / ⌘0 in a report window: the new size, saved and applied to every report window; the size as it stays when
/// the key changes nothing
#[tauri::command]
pub(crate) fn reports_text_size(app: AppHandle, change: SizeChange) -> u32 {
    let now = text_size();
    let Some(next) = next_text_size(now, change) else { return now };
    if let Err(e) = crate::settings_file::settings_set(TEXT_SIZE_FIELD.to_string(), json!(next)) {
        append_log(&format!("[reports] text size not saved: {e}"));
        return now;
    }
    apply_to_all(&app);
    append_log(&format!("[reports] text size {next}%"));
    next
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_step_up_and_down() {
        for w in TEXT_SIZES.windows(2) {
            assert_eq!(next_text_size(w[0], SizeChange::Larger), Some(w[1]));
            assert_eq!(next_text_size(w[1], SizeChange::Smaller), Some(w[0]));
        }
    }

    #[test]
    fn past_either_end_nothing() {
        assert_eq!(next_text_size(200, SizeChange::Larger), None);
        assert_eq!(next_text_size(80, SizeChange::Smaller), None);
    }

    #[test]
    fn reset_from_each_and_at_100() {
        for s in TEXT_SIZES {
            assert_eq!(next_text_size(s, SizeChange::Reset), (s != 100).then_some(100));
        }
    }

    #[test]
    fn a_size_not_a_step_goes_back_to_100() {
        assert_eq!(next_text_size(130, SizeChange::Larger), Some(100));
    }

    #[test]
    fn the_value_in_the_file() {
        assert_eq!(text_size_of(Some(&json!(150))), 150);
        assert_eq!(text_size_of(Some(&json!(130))), 100);
        assert_eq!(text_size_of(Some(&json!("150"))), 100);
        assert_eq!(text_size_of(Some(&json!(-1))), 100);
        assert_eq!(text_size_of(None), 100);
    }

    #[test]
    fn the_changes_the_page_sends() {
        let c: SizeChange = serde_json::from_value(json!("larger")).unwrap();
        assert_eq!(c, SizeChange::Larger);
        assert!(serde_json::from_value::<SizeChange>(json!("bigger")).is_err());
    }

    #[test]
    fn the_steps_are_the_page_s_and_the_schema_s() {
        let ts = include_str!("../../src/lib/settings-file-fields.ts");
        let steps = TEXT_SIZES.map(|s| s.to_string()).join(", ");
        assert!(ts.contains(&format!("REPORT_TEXT_SIZES = [{steps}]")), "src/lib/settings-file-fields.ts REPORT_TEXT_SIZES");
        let schema = include_str!("../settings-file/settings.schema.json");
        assert!(schema.contains(&format!("\"enum\": [{steps}]")), "settings.schema.json reportTextSize");
    }
}
