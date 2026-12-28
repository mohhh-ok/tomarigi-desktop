// What of the settings file (settings_file.rs) is Tomarigi's own
use crate::settings_file::{Launch, SettingsApp};
use crate::window::{load_mode, switch_mode, WindowMode};
use serde_json::Value;
use tauri::AppHandle;

/// The settings the file holds, by their file key. TOMARIGI_SETTINGS in src/lib/settings-fields-tomarigi.ts has the
/// same ones (a unit test there reads this list)
pub(crate) const FIELDS: [&str; 15] = [
    "chirps",
    "chirpVolume",
    "readAloud",
    "readAloudVolume",
    "readoutVoice",
    "summaryProvider",
    "localAi",
    "windowMode",
    "conciergeLook",
    "iconSets",
    "watchedFolders",
    "defaultFolderLabels",
    "openReportsOnArrival",
    "reportTextSize",
    "automaticUpdateChecks",
];

/// One of FIELDS
pub(crate) const WINDOW_MODE_FIELD: &str = "windowMode";

pub(crate) const SETTINGS: SettingsApp = SettingsApp {
    fields: &FIELDS,
    readme: include_str!("../settings-file/README.md"),
    schema: include_str!("../settings-file/settings.schema.json"),
    check,
    accepted,
};

fn check(field: &str, value: &Value) -> Result<(), String> {
    if field == WINDOW_MODE_FIELD {
        serde_json::from_value::<WindowMode>(value.clone()).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn accepted(app: &AppHandle, field: &str, value: &Value) {
    if field != WINDOW_MODE_FIELD {
        return;
    }
    let Ok(mode) = serde_json::from_value::<WindowMode>(value.clone()) else { return };
    let handle = app.clone();
    app.run_on_main_thread(move || switch_mode(&handle, mode)).ok();
}

/// The window mode to start in. window-mode.json is read only when moving from the version before the settings file
pub(crate) fn window_mode(app: &AppHandle, launch: &Launch) -> WindowMode {
    launch.read(WINDOW_MODE_FIELD).or_else(|| load_mode(app)).unwrap_or(WindowMode::Floating)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings_file::{fill_template, Paths};
    use std::path::Path;

    #[test]
    fn a_window_mode_that_cant_be_read_is_refused() {
        assert!((SETTINGS.check)(WINDOW_MODE_FIELD, &"normal".into()).is_ok());
        assert!((SETTINGS.check)(WINDOW_MODE_FIELD, &"sideways".into()).is_err());
        assert!((SETTINGS.check)("chirps", &true.into()).is_ok());
    }

    #[test]
    fn the_built_in_texts_have_every_field_and_fill_in_the_paths() {
        let schema: Value = serde_json::from_str(SETTINGS.schema).unwrap();
        let props = schema["properties"].as_object().unwrap();
        for f in FIELDS {
            assert!(props.contains_key(f), "{f} in the schema");
        }
        let paths = Paths::in_dir(Path::new("/h/.tomarigi"), "/h/.tomarigi/settings.json".into(), "/x".into());
        let readme = fill_template(SETTINGS.readme, Path::new("/h"), &paths);
        assert!(readme.contains("~/.tomarigi/settings.json"));
        assert!(!readme.contains("{{"));
    }
}
