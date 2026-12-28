// The apps built from this repo, for the app and the command (docs/design/reports-app.md "Which app this is")
use std::path::{Path, PathBuf};

#[derive(Debug, PartialEq)]
pub struct App {
    pub identifier: &'static str,
    /// As told to the user
    pub name: &'static str,
    /// The data folder, under the home
    pub folder: &'static str,
    /// In the skill's mark
    pub receiver: &'static str,
    /// The report command's file name, without `.exe`
    pub program: &'static str,
    pub log_folder: &'static str,
    /// What starts its dev build in this repo
    pub dev_command: &'static str,
}

pub const APPS: &[App] = &[
    App {
        identifier: crate::APP_IDENTIFIER,
        name: "Tomarigi",
        folder: ".tomarigi",
        receiver: "tomarigi",
        program: "tomarigi-report-send",
        log_folder: "tomarigi-desktop",
        dev_command: "bun run dev",
    },
    App {
        identifier: "net.mohtech.hatobumi",
        name: "Hatobumi",
        folder: ".hatobumi",
        receiver: "hatobumi",
        program: "hatobumi-report-send",
        log_folder: "hatobumi",
        dev_command: "bun run dev:hatobumi",
    },
];

/// The app that a skill's mark names as the one the reports go to. A mark without it is from before there were two apps
pub fn app_receiving(receiver: Option<&str>) -> Option<&'static App> {
    APPS.iter().find(|app| app.receiver == receiver.unwrap_or(APPS[0].receiver))
}

/// The app of an identifier and the build's name after it: "" for the everyday build, `dev`, `verify` or another name of
/// letters, digits and `-`. None for any other identifier, never another app's. `const`, so the command can refuse to be
/// built for one
pub const fn app_of(identifier: &str) -> Option<(&'static App, &str)> {
    let mut i = 0;
    while i < APPS.len() {
        if let Some(build) = build_of(identifier, APPS[i].identifier) {
            return Some((&APPS[i], build));
        }
        i += 1;
    }
    None
}

const fn build_of<'a>(identifier: &'a str, app: &str) -> Option<&'a str> {
    let (id, base) = (identifier.as_bytes(), app.as_bytes());
    if id.len() < base.len() {
        return None;
    }
    let mut i = 0;
    while i < base.len() {
        if id[i] != base[i] {
            return None;
        }
        i += 1;
    }
    if id.len() == base.len() {
        return Some("");
    }
    if id[i] != b'.' || id.len() == i + 1 {
        return None;
    }
    let mut j = i + 1;
    while j < id.len() {
        if !id[j].is_ascii_alphanumeric() && id[j] != b'-' {
            return None;
        }
        j += 1;
    }
    Some(identifier.split_at(i + 1).1)
}

/// A build's data folder: `~/.tomarigi` for the everyday build, `~/.tomarigi/<build>` for `<identifier>.<build>`
pub fn dir_for(home: &Path, identifier: &str) -> Option<PathBuf> {
    let (app, build) = app_of(identifier)?;
    let base = home.join(app.folder);
    Some(if build.is_empty() { base } else { base.join(build) })
}

/// The reports folder of the build with that identifier. `TOMARIGI_REPORTS_DIR` points a debug build elsewhere (the
/// tests); a released build always uses its own folder
pub fn reports_dir(home: &Path, identifier: &str) -> Option<PathBuf> {
    if cfg!(debug_assertions) {
        if let Some(dir) = std::env::var_os("TOMARIGI_REPORTS_DIR") {
            return Some(PathBuf::from(dir));
        }
    }
    dir_for(home, identifier).map(|dir| dir.join("reports"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_build_has_the_folder_of_its_app() {
        let dir = |id| dir_for(Path::new("/h"), id);
        for (id, want) in [
            ("net.mohtech.tomarigi-desktop", "/h/.tomarigi"),
            ("net.mohtech.tomarigi-desktop.dev", "/h/.tomarigi/dev"),
            ("net.mohtech.tomarigi-desktop.my-check2", "/h/.tomarigi/my-check2"),
            ("net.mohtech.hatobumi", "/h/.hatobumi"),
            ("net.mohtech.hatobumi.verify", "/h/.hatobumi/verify"),
        ] {
            assert_eq!(dir(id).as_deref(), Some(Path::new(want)), "{id}");
        }
    }

    #[test]
    fn an_unknown_identifier_is_no_app() {
        for id in [
            "",
            "net.mohtech",
            "net.mohtech.other",
            "net.mohtech.hatobumi2",
            "net.mohtech.hatobumi.",
            "net.mohtech.hatobumi.a.b",
            "net.mohtech.hatobumi.a/b",
            "net.mohtech.hatobumi...",
            "net.mohtech.hatobumi.é",
            "net.mohtech.tomarigi-desktop-dev",
        ] {
            assert_eq!(app_of(id), None, "{id}");
        }
    }

    #[test]
    fn the_apps_share_nothing() {
        let all = |of: fn(&App) -> &str| APPS.iter().map(of).collect::<std::collections::HashSet<_>>().len();
        let fields: [fn(&App) -> &str; 6] = [|a| a.identifier, |a| a.name, |a| a.folder, |a| a.receiver, |a| a.program, |a| a.log_folder];
        for of in fields {
            assert_eq!(all(of), APPS.len());
        }
    }

    #[test]
    fn every_configuration_is_of_an_app() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let mut seen = 0;
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            let name = path.file_name().unwrap().to_string_lossy().into_owned();
            if !(name.starts_with("tauri") && name.ends_with(".conf.json")) {
                continue;
            }
            let conf: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
            if let Some(id) = conf["identifier"].as_str() {
                assert!(app_of(id).is_some(), "{name}: {id}");
                seen += 1;
            }
        }
        assert!(seen >= 3, "{seen}");
    }
}
