// What of the settings file (settings_file.rs) is Hatobumi's own
use crate::settings_file::SettingsApp;

/// The settings the file holds, by their file key. HATOBUMI_SETTINGS in src/hatobumi/settings-file-hatobumi.ts has the
/// same ones (tests/hatobumi-border.test.ts reads this list)
const FIELDS: [&str; 8] = [
    "readAloud",
    "readAloudVolume",
    "readoutVoice",
    "watchedFolders",
    "defaultFolderLabels",
    "openReportsOnArrival",
    "reportTextSize",
    "automaticUpdateChecks",
];

pub(crate) const SETTINGS: SettingsApp = SettingsApp {
    fields: &FIELDS,
    readme: include_str!("../settings-file/hatobumi/README.md"),
    schema: include_str!("../settings-file/hatobumi/settings.schema.json"),
    check: |_, _| Ok(()),
    accepted: |_, _, _| {},
};

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings_file::{fill_template, Paths};
    use std::path::Path;

    #[test]
    fn the_built_in_texts_fill_in_the_paths() {
        let paths = Paths::in_dir(Path::new("/h/.hatobumi"), "/h/.hatobumi/settings.json".into(), "/x".into());
        let readme = fill_template(SETTINGS.readme, Path::new("/h"), &paths);
        assert!(readme.contains("~/.hatobumi/settings.json"));
        assert!(!readme.contains("{{") && !fill_template(SETTINGS.schema, Path::new("/h"), &paths).contains("{{"));
    }
}
