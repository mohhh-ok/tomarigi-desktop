// Registering the report skill in the agents' skill folders (docs/design/reports.md "Registering the skill (RB2, RB8,
// RB10, RB11)"): only when the user presses the settings' button, except the dev run, which links its checkout at
// launch. A link to the skill inside the app on macOS and from a .deb; a copy carrying the program on Windows and in an
// AppImage (no link without developer mode there; a new mount path on every launch here)
use crate::private_fs::remove_entry;
use crate::settings_file::display_path;
use crate::{append_log, expand, home, this_app};
use report_core::apps::{app_receiving, App};
use serde::Serialize;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

const SKILL_NAME: &str = report_core::SKILL_NAME;
// The mark in the skill folder that it is of an app of this repo: `{ "app" }` in the bundled folder and the checkout, with
// `identifier`, `version` and `program` in a copy. `app` is Tomarigi's identifier in every app's, as a Tomarigi from
// before there were two looks for that; `receiver` says which app's it is (docs/design/reports-app.md "Which app receives (A9, A10)")
const MARK: &str = "tomarigi-app.json";
// R19's text, which the lines the user pasted point at (R27; `pasteFileName` in src/lib/report-paste-text.ts), so a
// copy refreshed at launch carries the new text
const TEXT_FILES: [&str; 2] = ["reply-as-report.ja.md", "reply-as-report.en.md"];

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum SkillState {
    Missing,
    Ours,
    /// Another app's link or copy, with that app's name
    OtherApp(&'static str),
    /// Another build's link or copy; `checkout` when it is a checkout of this repo (a dev run's)
    OtherBuild { checkout: bool },
    Broken,
    Foreign,
}

/// How this build registers its skill
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Own {
    Link(PathBuf),
    Copy { identifier: String, version: String },
}

#[derive(Debug, Default)]
struct Mark {
    app: String,
    receiver: Option<String>,
    identifier: Option<String>,
    version: Option<String>,
    program: Option<String>,
}

fn mark_of(folder: &Path) -> Option<Mark> {
    let v = crate::private_fs::read_json(&folder.join(MARK))?;
    let text = |key: &str| v[key].as_str().map(str::to_string);
    Some(Mark {
        app: text("app")?,
        receiver: text("receiver"),
        identifier: text("identifier"),
        version: text("version"),
        program: text("program"),
    })
}

fn is_of_these_apps(folder: &Path) -> bool {
    mark_of(folder).is_some_and(|m| m.app == report_core::APP_IDENTIFIER)
}

/// The app another than `this` that the mark names
fn other_app(mark: &Mark, this: &App) -> Option<SkillState> {
    let app = app_receiving(mark.receiver.as_deref())?;
    (app != this).then_some(SkillState::OtherApp(app.name))
}

/// The file whose going tells that the app is gone: the AppImage, else the app's program
fn app_file() -> Option<PathBuf> {
    std::env::var_os("APPIMAGE").filter(|_| is_appimage()).map(PathBuf::from).or_else(|| std::env::current_exe().ok())
}

/// A checkout of this repo's skill folder, also from before the mark was added
fn is_checkout_skill(skill: &Path) -> bool {
    let Some(repo) = skill.parent().and_then(Path::parent) else { return false };
    skill.file_name().is_some_and(|n| n == SKILL_NAME)
        && fs::read_to_string(repo.join("src-tauri").join("tauri.conf.json"))
            .is_ok_and(|t| t.contains(&format!("\"{}\"", report_core::APP_IDENTIFIER)))
}

fn same_place(a: &Path, b: &Path) -> bool {
    a == b || matches!((fs::canonicalize(a), fs::canonicalize(b)), (Ok(x), Ok(y)) if x == y)
}

/// What `<skills folder>/tomarigi-report` is, for this build
pub(crate) fn skill_state(path: &Path, own: &Own) -> SkillState {
    skill_state_for(path, own, this_app::get().app)
}

fn skill_state_for(path: &Path, own: &Own, this: &App) -> SkillState {
    let Ok(meta) = fs::symlink_metadata(path) else { return SkillState::Missing };
    if meta.file_type().is_symlink() {
        let Ok(to) = fs::read_link(path) else { return SkillState::Foreign };
        let to = if to.is_relative() { path.parent().map(|p| p.join(&to)).unwrap_or(to) } else { to };
        if let Own::Link(target) = own {
            if same_place(&to, target) {
                return SkillState::Ours;
            }
        }
        if !path.exists() {
            return SkillState::Broken;
        }
        let mark = mark_of(&to).filter(|m| m.app == report_core::APP_IDENTIFIER);
        // Before the checkout: a Tomarigi dev run takes back what another checkout has, never what another app has
        if let Some(other) = mark.as_ref().and_then(|m| other_app(m, this)) {
            return other;
        }
        if is_checkout_skill(&to) {
            return SkillState::OtherBuild { checkout: true };
        }
        return if mark.is_some() { SkillState::OtherBuild { checkout: false } } else { SkillState::Foreign };
    }
    if !meta.is_dir() {
        return SkillState::Foreign;
    }
    match mark_of(path) {
        Some(m) if m.app == report_core::APP_IDENTIFIER => match (own, &m.identifier) {
            (Own::Copy { identifier, .. }, Some(id)) if id == identifier => SkillState::Ours,
            _ if m.program.as_ref().is_some_and(|p| !Path::new(p).exists()) => SkillState::Broken,
            _ => other_app(&m, this).unwrap_or(SkillState::OtherBuild { checkout: false }),
        },
        _ => SkillState::Foreign,
    }
}

// ---- Changing the folder ----

/// The program a copy carries: the app's own `externalBin`, beside the app's executable
fn program_path() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    Some(exe.parent()?.join(format!("{}{}", this_app::get().app.program, std::env::consts::EXE_SUFFIX)))
}

fn copy_program_name() -> &'static str {
    if cfg!(windows) {
        "send.exe"
    } else {
        "send"
    }
}

/// Moves what is at `path` out of the way and deletes it. A copy whose program still runs (a command waiting, on
/// Windows) can't be deleted: it is left as `tomarigi-report.old-<pid>-<n>` without its SKILL.md, so no agent reads it
/// as a skill, and the next launch deletes it
fn retire(path: &Path) -> std::io::Result<()> {
    if removed_unless_folder(path)? {
        return Ok(());
    }
    let dir = path.parent().unwrap_or(Path::new("."));
    let aside = (0..100)
        .map(|n| dir.join(format!("{SKILL_NAME}.old-{}-{n}", std::process::id())))
        .find(|p| fs::symlink_metadata(p).is_err())
        .ok_or_else(|| std::io::Error::other("no free name to move the old copy to"))?;
    fs::rename(path, &aside)?;
    if let Err(e) = remove_marked(&aside) {
        append_log(&format!("[reports] left {} until the next launch: {e}", aside.display()));
    }
    Ok(())
}

/// Deletes a folder of this app's (a copy moved aside, a half-written one) keeping its mark to the last: a program in
/// use on Windows stops the deletion part way, and a folder left without its mark would never be known as this app's
/// again, so `clean_leftovers` would leave it for good. `SKILL.md` goes first, so no agent reads what is left as a skill
fn remove_marked(folder: &Path) -> std::io::Result<()> {
    if removed_unless_folder(folder)? {
        return Ok(());
    }
    let listed = fs::read_dir(folder)?.map(|e| e.map(|e| e.path())).collect();
    remove_marked_with(folder, listed, remove_entry)
}

/// Deletes what is at `path` when it is not a folder (a link to one too: only it goes, never what a link points to),
/// and says whether it did
fn removed_unless_folder(path: &Path) -> std::io::Result<bool> {
    if fs::symlink_metadata(path)?.is_dir() {
        return Ok(false);
    }
    remove_entry(path)?;
    Ok(true)
}

/// `listed` is what reading the folder gave, an entry that couldn't be read included: that keeps the mark as one that
/// couldn't be deleted does
fn remove_marked_with(
    folder: &Path,
    listed: Vec<std::io::Result<PathBuf>>,
    remove: impl Fn(&Path) -> std::io::Result<()>,
) -> std::io::Result<()> {
    let skill = folder.join("SKILL.md");
    let mut failed = None;
    let mut rest = Vec::new();
    for entry in listed {
        match entry {
            Ok(p) if p.file_name().is_some_and(|n| n != MARK && n != "SKILL.md") => rest.push(p),
            Ok(_) => {}
            Err(e) => {
                failed.get_or_insert(e);
            }
        }
    }
    if fs::symlink_metadata(&skill).is_ok() {
        rest.insert(0, skill);
    }
    for p in &rest {
        if let Err(e) = remove(p) {
            failed.get_or_insert(e);
        }
    }
    if let Some(e) = failed {
        return Err(e);
    }
    let mark = folder.join(MARK);
    if fs::symlink_metadata(&mark).is_ok() {
        remove(&mark)?;
    }
    fs::remove_dir(folder)
}

fn make_link(target: &Path, path: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    return std::os::unix::fs::symlink(target, path);
    #[cfg(windows)]
    return std::os::windows::fs::symlink_dir(target, path);
}

/// Writes this build's copy next to `path` and swaps it in
fn write_copy(path: &Path, skill: &Path, program: &Path, identifier: &str, version: &str) -> std::io::Result<()> {
    let dir = path.parent().unwrap_or(Path::new("."));
    fs::create_dir_all(dir)?;
    let tmp = dir.join(format!("{SKILL_NAME}.tmp-{}", std::process::id()));
    remove_marked(&tmp).ok();
    fs::create_dir_all(&tmp)?;
    let written = (|| {
        // The mark first, so a copy left half-written by a crash already says it is this app's and the next launch deletes it
        let mark = json!({
            "app": report_core::APP_IDENTIFIER,
            "receiver": this_app::get().app.receiver,
            "identifier": identifier,
            "version": version,
            "program": app_file(),
        });
        fs::write(tmp.join(MARK), mark.to_string())?;
        fs::copy(skill.join("SKILL.md"), tmp.join("SKILL.md"))?;
        for name in TEXT_FILES {
            fs::copy(skill.join(name), tmp.join(name))?;
        }
        let send = tmp.join(copy_program_name());
        fs::copy(program, &send)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&send, fs::Permissions::from_mode(0o755))?;
        }
        Ok(())
    })();
    if let Err(e) = written {
        remove_marked(&tmp).ok();
        return Err(e);
    }
    if fs::symlink_metadata(path).is_ok() {
        retire(path)?;
    }
    fs::rename(&tmp, path)
}

fn register_at(path: &Path, own: &Own, skill: &Path) -> Result<(), String> {
    let state = skill_state(path, own);
    if state == SkillState::Foreign {
        return Err(format!("{} isn't this app's; left as it is", path.display()));
    }
    let made = match own {
        Own::Link(target) => {
            if state == SkillState::Ours {
                return Ok(());
            }
            (|| {
                if let Some(dir) = path.parent() {
                    fs::create_dir_all(dir)?;
                }
                if fs::symlink_metadata(path).is_ok() {
                    retire(path)?;
                }
                make_link(target, path)
            })()
        }
        Own::Copy { identifier, version } => {
            let program = program_path().ok_or("the app's folder isn't known")?;
            write_copy(path, skill, &program, identifier, version)
        }
    };
    made.map_err(|e| format!("couldn't register {}: {e}", path.display()))?;
    append_log(&format!("[reports] registered the skill at {}", path.display()));
    Ok(())
}

fn unregister_at(path: &Path, own: &Own) -> Result<(), String> {
    if skill_state(path, own) != SkillState::Ours {
        return Ok(());
    }
    retire(path).map_err(|e| format!("couldn't remove {}: {e}", path.display()))?;
    append_log(&format!("[reports] unregistered the skill at {}", path.display()));
    Ok(())
}

/// Deletes what an earlier register or update left: half-written copies and old copies that were still in use. Only
/// those with this app's mark (any build's), or a half-written one still empty; never one being written now by a run
/// that is alive, and never a folder of the user's that only has such a name
fn clean_leftovers(skills: &Path) {
    clean_leftovers_with(skills, |pid| report_core::process::alive(pid, ""));
}

fn clean_leftovers_with(skills: &Path, running: impl Fn(u32) -> bool) {
    let Ok(names) = fs::read_dir(skills) else { return };
    for e in names.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        let path = e.path();
        if !fs::symlink_metadata(&path).is_ok_and(|m| m.is_dir()) {
            continue;
        }
        let ours = if name.starts_with(&format!("{SKILL_NAME}.old-")) {
            is_of_these_apps(&path)
        } else if let Some(pid) = name.strip_prefix(&format!("{SKILL_NAME}.tmp-")) {
            let Ok(pid) = pid.parse::<u32>() else { continue };
            let empty = fs::read_dir(&path).is_ok_and(|mut d| d.next().is_none());
            !running(pid) && (empty || is_of_these_apps(&path))
        } else {
            false
        };
        if ours && remove_marked(&path).is_ok() {
            append_log(&format!("[reports] removed {name}"));
        }
    }
}

// ---- The agents' folders ----

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct AgentFolder {
    pub(crate) id: String,
    pub(crate) agent: &'static str,
    /// The agent's own folder: missing means the agent isn't installed
    pub(crate) home: PathBuf,
    pub(crate) skills: PathBuf,
}

/// Claude Code's folders: `~/.claude` and the folder of every watched `…/projects` of Claude Code; Codex's
/// `~/.agents/skills`. From the settings file and the defaults, never from the page (RB6)
pub(crate) fn agent_folders(home: &Path, watched: &[Value], expand: impl Fn(&str) -> PathBuf) -> Vec<AgentFolder> {
    let mut roots = vec![home.join(".claude")];
    for f in watched {
        if f["agent"].as_str() != Some("claude") {
            continue;
        }
        let path = expand(f["path"].as_str().unwrap_or(""));
        if path.file_name().is_some_and(|n| n == "projects") {
            if let Some(root) = path.parent().map(Path::to_path_buf) {
                if !roots.contains(&root) {
                    roots.push(root);
                }
            }
        }
    }
    let mut folders: Vec<AgentFolder> = roots
        .into_iter()
        .map(|root| AgentFolder {
            id: format!("claude:{}", display_path(home, &root)),
            agent: "claude",
            skills: root.join("skills"),
            home: root,
        })
        .collect();
    folders.push(AgentFolder {
        id: "codex".into(),
        agent: "codex",
        home: home.join(".codex"),
        skills: home.join(".agents").join("skills"),
    });
    folders
}

/// The Claude Code folders whose transcripts tell which session sent a report
pub(crate) fn claude_roots() -> Vec<PathBuf> {
    folders_now().into_iter().filter(|f| f.agent == "claude").map(|f| f.home).collect()
}

fn folders_now() -> Vec<AgentFolder> {
    let watched = crate::settings_file::settings_get("watchedFolders".into())
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default();
    agent_folders(&home(), &watched, |p| expand(p))
}

fn is_appimage() -> bool {
    cfg!(target_os = "linux") && std::env::var_os("APPIMAGE").is_some()
}

/// This build's way of registering, and the skill folder it registers
fn own(app: &AppHandle) -> Option<(Own, PathBuf)> {
    if this_app::get().build == "dev" {
        // Hatobumi's is made by scripts/build-skill.ts before its dev run
        let skills = if this_app::is_hatobumi() { "skills-hatobumi" } else { "skills" };
        let checkout = Path::new(env!("CARGO_MANIFEST_DIR")).parent()?.join(skills).join(SKILL_NAME);
        return Some((Own::Link(checkout.clone()), checkout));
    }
    let skill = app.path().resource_dir().ok()?.join("skills").join(SKILL_NAME);
    if cfg!(windows) || is_appimage() {
        let version = app.package_info().version.to_string();
        return Some((Own::Copy { identifier: this_app::get().identifier.clone(), version }, skill));
    }
    Some((Own::Link(skill.clone()), skill))
}

// ---- At launch ----

/// Cleans leftovers, refreshes this build's copies after an update, and, in a dev run, links the checkout where
/// nothing else of this app's is registered: missing, broken, or another checkout. A link to an installed build is left
/// (RB10). Only the run handling the reports calls it
pub(crate) fn at_launch(app: &AppHandle) {
    let Some((own, skill)) = own(app) else { return };
    let dev = this_app::get().build == "dev";
    for folder in folders_now() {
        clean_leftovers(&folder.skills);
        let path = folder.skills.join(SKILL_NAME);
        let state = skill_state(&path, &own);
        if let Own::Copy { version, .. } = &own {
            // Of the version before, or saying the place the app was at before it was moved
            let stale = state == SkillState::Ours
                && mark_of(&path).is_none_or(|m| {
                    m.version.as_deref() != Some(version) || m.program.map(PathBuf::from) != app_file()
                });
            if stale {
                if let Err(e) = refresh(&path, &own, &skill) {
                    append_log(&format!("[reports] {e}"));
                }
            }
        }
        if !dev {
            continue;
        }
        let shown = display_path(&home(), &path);
        match state {
            SkillState::Missing | SkillState::Broken | SkillState::OtherBuild { checkout: true } => {
                if let Err(e) = register_at(&path, &own, &skill) {
                    append_log(&format!("[reports] {e}"));
                }
            }
            SkillState::Ours => {}
            SkillState::OtherBuild { checkout: false } => {
                append_log(&format!("[reports] left {shown}: registered by an installed {}", this_app::get().app.name))
            }
            SkillState::OtherApp(name) => append_log(&format!("[reports] left {shown}: registered by {name}")),
            SkillState::Foreign => append_log(&format!("[reports] left {shown}: not this app's skill")),
        }
    }
}

fn refresh(path: &Path, own: &Own, skill: &Path) -> Result<(), String> {
    let Own::Copy { identifier, version } = own else { return Ok(()) };
    let program = program_path().ok_or("the app's folder isn't known")?;
    write_copy(path, skill, &program, identifier, version).map_err(|e| format!("couldn't refresh {}: {e}", path.display()))?;
    append_log(&format!("[reports] refreshed the skill at {} for {version}", path.display()));
    Ok(())
}

// ---- The settings' rows ----

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SkillRow {
    id: String,
    agent: &'static str,
    /// The agent's folder as the user knows it (`~/.claude`), told apart when there are several
    folder: String,
    installed: bool,
    /// missing | ours | other-app | other-build | other-checkout | broken | foreign
    state: &'static str,
    /// The other app's name, with other-app
    app: Option<&'static str>,
    /// Where the skill is (`~/.claude/skills/tomarigi-report`), for the row's words
    path: String,
    /// The same place in full, for showing it in the file manager
    absolute: String,
}

fn state_name(state: &SkillState) -> &'static str {
    match state {
        SkillState::Missing => "missing",
        SkillState::Ours => "ours",
        SkillState::OtherApp(_) => "other-app",
        SkillState::OtherBuild { checkout: false } => "other-build",
        SkillState::OtherBuild { checkout: true } => "other-checkout",
        SkillState::Broken => "broken",
        SkillState::Foreign => "foreign",
    }
}

fn rows(app: &AppHandle) -> Vec<SkillRow> {
    let Some((own, _)) = own(app) else { return Vec::new() };
    let home = home();
    folders_now()
        .into_iter()
        .map(|f| {
            let path = f.skills.join(SKILL_NAME);
            let state = skill_state(&path, &own);
            SkillRow {
                state: state_name(&state),
                app: if let SkillState::OtherApp(name) = state { Some(name) } else { None },
                installed: f.home.is_dir(),
                folder: display_path(&home, &f.home),
                path: display_path(&home, &path),
                absolute: path.to_string_lossy().into_owned(),
                agent: f.agent,
                id: f.id,
            }
        })
        .collect()
}

#[tauri::command]
pub(crate) fn reports_skill_state(app: AppHandle) -> Vec<SkillRow> {
    rows(&app)
}

/// Why no report comes to this app, in the words of the row to look at first
#[derive(Debug, Serialize, PartialEq)]
pub(crate) struct NotReady {
    installed: bool,
    state: &'static str,
    app: Option<&'static str>,
}

fn not_ready(rows: &[SkillRow]) -> Option<NotReady> {
    if rows.iter().any(|r| r.installed && r.state == "ours") {
        return None;
    }
    let order = |r: &&SkillRow| match (r.installed, r.state) {
        (false, _) => 3,
        (true, "other-app") => 0,
        (true, "foreign") => 2,
        (true, _) => 1,
    };
    let row = rows.iter().min_by_key(order)?;
    Some(NotReady { installed: row.installed, state: row.state, app: row.app })
}

/// For the report window, which isn't given the rows: they name the user's folders
#[tauri::command]
pub(crate) fn reports_not_ready(app: AppHandle) -> Option<NotReady> {
    not_ready(&rows(&app))
}

/// Registers (`on`) or unregisters the skill for one row; the id names a row Rust made, so the page never sends a path
#[tauri::command]
pub(crate) fn reports_skill_set(app: AppHandle, id: String, on: bool) -> Result<Vec<SkillRow>, String> {
    let (own, skill) = own(&app).ok_or("this build has no skill to register")?;
    let folder = folders_now().into_iter().find(|f| f.id == id).ok_or("no such agent folder")?;
    if !folder.home.is_dir() {
        return Err("the agent isn't installed".into());
    }
    let path = folder.skills.join(SKILL_NAME);
    let done = if on { register_at(&path, &own, &skill) } else { unregister_at(&path, &own) };
    if let Err(e) = done {
        append_log(&format!("[reports] {e}"));
        return Err(e);
    }
    Ok(rows(&app))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> test_dir::TestDir {
        test_dir::TestDir::new(&format!("report-skill-{name}"))
    }

    fn skill_folder(at: &Path, mark: Option<Value>) -> PathBuf {
        fs::create_dir_all(at).unwrap();
        fs::write(at.join("SKILL.md"), "---\nname: tomarigi-report\n---\n").unwrap();
        for name in TEXT_FILES {
            fs::write(at.join(name), format!("text {name}")).unwrap();
        }
        if let Some(m) = mark {
            fs::write(at.join(MARK), m.to_string()).unwrap();
        }
        at.to_path_buf()
    }

    #[cfg(unix)]
    #[test]
    fn each_thing_at_the_skills_place_has_its_state() {
        use std::os::unix::fs::symlink;
        let dir = tmp("state");
        let app_mark = json!({ "app": report_core::APP_IDENTIFIER });
        let mine = skill_folder(&dir.join("Mine.app/Contents/Resources/skills/tomarigi-report"), Some(app_mark.clone()));
        let other = skill_folder(&dir.join("Other.app/Contents/Resources/skills/tomarigi-report"), Some(app_mark.clone()));
        let repo = dir.join("repo");
        fs::create_dir_all(repo.join("src-tauri")).unwrap();
        fs::write(repo.join("src-tauri/tauri.conf.json"), r#"{"identifier": "net.mohtech.tomarigi-desktop"}"#).unwrap();
        let checkout = skill_folder(&repo.join("skills/tomarigi-report"), None);
        let users = skill_folder(&dir.join("users-own"), None);
        let link = Own::Link(mine.clone());
        let copy = Own::Copy { identifier: "net.mohtech.tomarigi-desktop".into(), version: "1.0.0".into() };

        let at = |name: &str| dir.join("skills").join(name).join(SKILL_NAME);
        let place = |name: &str| {
            fs::create_dir_all(dir.join("skills").join(name)).unwrap();
            at(name)
        };
        symlink(&mine, place("ours")).unwrap();
        symlink(&other, place("other")).unwrap();
        symlink(&checkout, place("checkout")).unwrap();
        symlink(dir.join("gone"), place("broken")).unwrap();
        symlink(&users, place("foreign-link")).unwrap();
        skill_folder(&place("foreign-folder"), None);
        skill_folder(&place("copy-ours"), Some(json!({ "app": report_core::APP_IDENTIFIER, "identifier": "net.mohtech.tomarigi-desktop", "version": "0.9.0" })));
        skill_folder(&place("copy-verify"), Some(json!({ "app": report_core::APP_IDENTIFIER, "identifier": "net.mohtech.tomarigi-desktop.verify", "version": "1.0.0" })));
        skill_folder(&place("copy-else"), Some(json!({ "app": "someone.else" })));
        fs::create_dir_all(dir.join("skills/file")).unwrap();
        fs::write(at("file"), "x").unwrap();

        for (name, own, want) in [
            ("none", &link, SkillState::Missing),
            ("ours", &link, SkillState::Ours),
            ("other", &link, SkillState::OtherBuild { checkout: false }),
            ("checkout", &link, SkillState::OtherBuild { checkout: true }),
            ("broken", &link, SkillState::Broken),
            ("foreign-link", &link, SkillState::Foreign),
            ("foreign-folder", &link, SkillState::Foreign),
            ("file", &link, SkillState::Foreign),
            ("copy-ours", &link, SkillState::OtherBuild { checkout: false }),
            ("copy-ours", &copy, SkillState::Ours),
            ("copy-verify", &copy, SkillState::OtherBuild { checkout: false }),
            ("copy-else", &copy, SkillState::Foreign),
            ("ours", &copy, SkillState::OtherBuild { checkout: false }),
        ] {
            assert_eq!(skill_state(&at(name), own), want, "{name}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn the_other_apps_skill_is_told_apart_from_another_build() {
        use std::os::unix::fs::symlink;
        let [tomarigi, hatobumi] = report_core::apps::APPS else { panic!("two apps") };
        let dir = tmp("other-app");
        let mark = |more: Value| {
            let mut m = json!({ "app": report_core::APP_IDENTIFIER });
            m.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
            Some(m)
        };
        let repo = dir.join("repo");
        fs::create_dir_all(repo.join("src-tauri")).unwrap();
        fs::write(repo.join("src-tauri/tauri.conf.json"), r#"{"identifier": "net.mohtech.tomarigi-desktop"}"#).unwrap();
        fs::write(dir.join("program"), "x").unwrap();
        let (here, gone) = (dir.join("program"), dir.join("removed"));
        let link = |name: &str, to: &Path| {
            let at = dir.join("skills").join(name).join(SKILL_NAME);
            fs::create_dir_all(at.parent().unwrap()).unwrap();
            symlink(to, &at).unwrap();
        };
        let at = |name: &str| dir.join("skills").join(name).join(SKILL_NAME);
        link("tomarigi", &skill_folder(&dir.join("T.app/skills/tomarigi-report"), mark(json!({}))));
        link("hatobumi", &skill_folder(&dir.join("H.app/skills/tomarigi-report"), mark(json!({ "receiver": "hatobumi" }))));
        link("hatobumi-checkout", &skill_folder(&repo.join("skills/tomarigi-report"), mark(json!({ "receiver": "hatobumi" }))));
        skill_folder(&at("copy-before-the-split"), mark(json!({ "identifier": "net.mohtech.tomarigi-desktop" })));
        skill_folder(&at("copy-here"), mark(json!({ "receiver": "hatobumi", "identifier": "net.mohtech.hatobumi", "program": here })));
        skill_folder(&at("copy-gone"), mark(json!({ "receiver": "hatobumi", "identifier": "net.mohtech.hatobumi", "program": gone })));

        let own = |identifier: &str| Own::Copy { identifier: identifier.into(), version: "1".into() };
        let (own_t, own_h) = (own(tomarigi.identifier), own(hatobumi.identifier));
        let other = |app: &App| SkillState::OtherApp(if app == tomarigi { "Tomarigi" } else { "Hatobumi" });
        for (name, for_tomarigi, for_hatobumi) in [
            ("tomarigi", SkillState::OtherBuild { checkout: false }, other(tomarigi)),
            ("hatobumi", other(hatobumi), SkillState::OtherBuild { checkout: false }),
            ("hatobumi-checkout", other(hatobumi), SkillState::OtherBuild { checkout: true }),
            ("copy-before-the-split", SkillState::Ours, other(tomarigi)),
            ("copy-here", other(hatobumi), SkillState::Ours),
            // Its own app moved: refreshed at launch, not broken
            ("copy-gone", SkillState::Broken, SkillState::Ours),
        ] {
            assert_eq!(skill_state_for(&at(name), &own_t, tomarigi), for_tomarigi, "{name}");
            assert_eq!(skill_state_for(&at(name), &own_h, hatobumi), for_hatobumi, "{name}");
        }

        // Taken from the other app by the button, and taken back: neither app's own folder changes
        let (t_skill, h_skill) = (dir.join("T.app/skills/tomarigi-report"), dir.join("H.app/skills/tomarigi-report"));
        let (t_link, h_link) = (Own::Link(t_skill.clone()), Own::Link(h_skill.clone()));
        register_at(&at("hatobumi"), &t_link, &t_skill).unwrap();
        assert_eq!(skill_state_for(&at("hatobumi"), &h_link, hatobumi), other(tomarigi));
        register_at(&at("hatobumi"), &h_link, &h_skill).unwrap();
        assert_eq!(skill_state_for(&at("hatobumi"), &t_link, tomarigi), other(hatobumi));
        assert!(t_skill.join("SKILL.md").is_file() && h_skill.join("SKILL.md").is_file());
    }

    #[cfg(unix)]
    #[test]
    fn registering_replaces_only_this_apps_things_and_unregistering_removes_only_ours() {
        use std::os::unix::fs::symlink;
        let dir = tmp("register");
        let mine = skill_folder(&dir.join("Mine.app/skills/tomarigi-report"), Some(json!({ "app": report_core::APP_IDENTIFIER })));
        let other = skill_folder(&dir.join("Other.app/skills/tomarigi-report"), Some(json!({ "app": report_core::APP_IDENTIFIER })));
        let own = Own::Link(mine.clone());
        let path = dir.join("skills").join(SKILL_NAME);

        register_at(&path, &own, &mine).unwrap();
        assert_eq!(skill_state(&path, &own), SkillState::Ours, "made the skills folder and linked");
        unregister_at(&path, &own).unwrap();
        assert_eq!(skill_state(&path, &own), SkillState::Missing);

        symlink(&other, &path).unwrap();
        register_at(&path, &own, &mine).unwrap();
        assert_eq!(skill_state(&path, &own), SkillState::Ours, "another build's link is replaced");
        assert!(other.join("SKILL.md").exists(), "the other build's folder is untouched");

        fs::remove_file(&path).unwrap();
        symlink(&other, &path).unwrap();
        unregister_at(&path, &own).unwrap();
        assert_eq!(skill_state(&path, &own), SkillState::OtherBuild { checkout: false }, "unregister leaves another build's");

        fs::remove_file(&path).unwrap();
        let users = skill_folder(&path, None);
        assert!(register_at(&path, &own, &mine).is_err());
        unregister_at(&path, &own).unwrap();
        assert!(users.join("SKILL.md").exists(), "the user's own folder is never touched");
    }

    #[test]
    fn a_copy_carries_the_program_and_is_swapped_in() {
        let dir = tmp("copy");
        let skill = skill_folder(&dir.join("app/skills/tomarigi-report"), Some(json!({ "app": report_core::APP_IDENTIFIER })));
        let program = dir.join("program");
        fs::write(&program, "binary").unwrap();
        let path = dir.join("skills").join(SKILL_NAME);
        let own = Own::Copy { identifier: "net.mohtech.tomarigi-desktop".into(), version: "1.0.0".into() };

        write_copy(&path, &skill, &program, "net.mohtech.tomarigi-desktop", "0.9.0").unwrap();
        assert_eq!(skill_state(&path, &own), SkillState::Ours);
        assert_eq!(fs::read_to_string(path.join(copy_program_name())).unwrap(), "binary");
        let mark = mark_of(&path).unwrap();
        assert_eq!((mark.version.as_deref(), mark.receiver.as_deref()), (Some("0.9.0"), Some("tomarigi")));
        assert_eq!(mark.program.map(PathBuf::from), std::env::current_exe().ok());
        for name in TEXT_FILES {
            assert_eq!(fs::read_to_string(path.join(name)).unwrap(), format!("text {name}"), "the copy carries {name}");
        }

        fs::write(&program, "binary 2").unwrap();
        write_copy(&path, &skill, &program, "net.mohtech.tomarigi-desktop", "1.0.0").unwrap();
        assert_eq!(fs::read_to_string(path.join(copy_program_name())).unwrap(), "binary 2");
        assert_eq!(mark_of(&path).unwrap().version.as_deref(), Some("1.0.0"));
        let left: Vec<String> = fs::read_dir(dir.join("skills")).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into()).collect();
        assert_eq!(left, vec![SKILL_NAME.to_string()], "no .tmp or .old folder left");

        unregister_at(&path, &own).unwrap();
        assert_eq!(skill_state(&path, &own), SkillState::Missing);
    }

    #[test]
    fn leftovers_are_cleaned_and_nothing_else() {
        let dir = tmp("leftovers");
        let ours = json!({ "app": report_core::APP_IDENTIFIER, "identifier": "x", "version": "1" });
        let theirs = json!({ "app": "someone.else", "identifier": "x", "version": "1" });
        // An old copy: its SKILL.md was removed when it was moved aside, its mark kept
        let mark_only = |name: &str, mark: &Value| {
            fs::create_dir_all(dir.join(name)).unwrap();
            fs::write(dir.join(name).join(MARK), mark.to_string()).unwrap();
        };
        mark_only("tomarigi-report.old-12-0", &ours);
        mark_only("tomarigi-report.tmp-34", &ours);
        fs::create_dir_all(dir.join("tomarigi-report.tmp-35")).unwrap();
        mark_only("tomarigi-report.tmp-36", &ours);
        mark_only("tomarigi-report.old-12-1", &theirs);
        fs::create_dir_all(dir.join("tomarigi-report.old-mine")).unwrap();
        fs::write(dir.join("tomarigi-report.old-mine").join("notes.md"), "x").unwrap();
        fs::create_dir_all(dir.join("tomarigi-report.tmp-37")).unwrap();
        fs::write(dir.join("tomarigi-report.tmp-37").join("notes.md"), "x").unwrap();
        fs::create_dir_all(dir.join("tomarigi-report.tmp-notapid")).unwrap();
        skill_folder(&dir.join("tomarigi-report"), Some(ours.clone()));
        fs::create_dir_all(dir.join("other-skill")).unwrap();
        // 36 is a run writing its copy now
        clean_leftovers_with(&dir, |pid| pid == 36);
        let mut left: Vec<String> = fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into()).collect();
        left.sort();
        let want = [
            "other-skill",
            "tomarigi-report",
            "tomarigi-report.old-12-1",
            "tomarigi-report.old-mine",
            "tomarigi-report.tmp-36",
            "tomarigi-report.tmp-37",
            "tomarigi-report.tmp-notapid",
        ];
        assert_eq!(left, want);
    }

    // A program still in use on Windows can't be deleted: the rest goes, SKILL.md first, and the mark stays, so the
    // next launch still knows the folder as this app's and deletes it
    #[test]
    fn a_copy_that_cant_all_be_deleted_keeps_its_mark() {
        let dir = tmp("keeps-mark");
        let old = dir.join("tomarigi-report.old-12-0");
        skill_folder(&old, Some(json!({ "app": report_core::APP_IDENTIFIER, "identifier": "x", "version": "1" })));
        fs::write(old.join("send.exe"), "in use").unwrap();
        fs::create_dir_all(old.join("z")).unwrap();
        let tried = std::cell::RefCell::new(Vec::new());
        let in_use = |p: &Path| {
            let name = p.file_name().unwrap().to_string_lossy().to_string();
            tried.borrow_mut().push(name.clone());
            if name == "send.exe" {
                Err(std::io::Error::other("in use"))
            } else {
                remove_entry(p)
            }
        };
        assert!(remove_marked_with(&old, listing(&old), in_use).is_err());
        let tried = tried.into_inner();
        assert_eq!(tried[0], "SKILL.md");
        assert!(!tried.contains(&MARK.to_string()), "the mark isn't touched while something is left");
        assert!(old.join(MARK).is_file() && old.join("send.exe").is_file());
        assert!(!old.join("SKILL.md").exists() && !old.join("z").exists());
        assert!(is_of_these_apps(&old));

        clean_leftovers_with(&dir, |_| false);
        assert!(!old.exists());
    }

    // A link where a copy is cleared (the half-written copy's name) goes alone: what it points to stays
    #[cfg(unix)]
    #[test]
    fn clearing_a_link_leaves_what_it_points_to() {
        let dir = tmp("clear-link");
        let other = skill_folder(&dir.join("elsewhere"), Some(json!({ "app": report_core::APP_IDENTIFIER, "identifier": "x", "version": "1" })));
        let link = dir.join("tomarigi-report.tmp-12");
        make_link(&other, &link).unwrap();
        remove_marked(&link).unwrap();
        assert!(fs::symlink_metadata(&link).is_err());
        assert!(other.join("SKILL.md").is_file() && other.join(MARK).is_file());
    }

    fn listing(folder: &Path) -> Vec<std::io::Result<PathBuf>> {
        fs::read_dir(folder).unwrap().map(|e| e.map(|e| e.path())).collect()
    }

    // An entry the folder's reading couldn't give may be something left in it: the mark stays as for one that
    // couldn't be deleted
    #[test]
    fn an_entry_that_cant_be_read_keeps_the_mark() {
        let dir = tmp("unread-entry");
        let old = dir.join("tomarigi-report.old-12-0");
        skill_folder(&old, Some(json!({ "app": report_core::APP_IDENTIFIER, "identifier": "x", "version": "1" })));
        let mut listed = listing(&old);
        listed.push(Err(std::io::Error::other("unreadable")));
        assert!(remove_marked_with(&old, listed, remove_entry).is_err());
        assert!(old.join(MARK).is_file() && !old.join("SKILL.md").exists());
        assert!(is_of_these_apps(&old));
    }

    #[test]
    fn reports_come_once_one_agent_has_this_builds_skill_and_else_the_first_thing_to_do_is_told() {
        let row = |installed, state, app| SkillRow {
            id: String::new(),
            agent: "claude",
            folder: String::new(),
            installed,
            state,
            app,
            path: String::new(),
            absolute: String::new(),
        };
        let told = |rows: &[SkillRow]| not_ready(rows).map(|n| (n.installed, n.state, n.app));
        assert_eq!(told(&[row(true, "other-app", Some("Tomarigi")), row(true, "ours", None)]), None);
        assert_eq!(told(&[row(true, "missing", None), row(true, "other-app", Some("Tomarigi"))]), Some((true, "other-app", Some("Tomarigi"))));
        assert_eq!(told(&[row(false, "missing", None), row(true, "foreign", None), row(true, "broken", None)]), Some((true, "broken", None)));
        assert_eq!(told(&[row(false, "missing", None)]), Some((false, "missing", None)));
        assert_eq!(told(&[]), None, "a build without a skill can't tell");
    }

    #[test]
    fn the_folders_come_from_the_watched_claude_folders() {
        let home = Path::new("/h");
        let watched = vec![
            json!({ "agent": "claude", "path": "~/work/.claude/projects", "label": "w" }),
            json!({ "agent": "claude", "path": "~/.claude/projects", "label": "dup" }),
            json!({ "agent": "claude", "path": "~/odd/place", "label": "not a projects folder" }),
            json!({ "agent": "codex", "path": "~/.codex/sessions", "label": "c" }),
        ];
        let folders = agent_folders(home, &watched, |p| PathBuf::from(p.replacen('~', "/h", 1)));
        let ids: Vec<&str> = folders.iter().map(|f| f.id.as_str()).collect();
        assert_eq!(ids, vec!["claude:~/.claude", "claude:~/work/.claude", "codex"]);
        assert_eq!(folders[1].skills, Path::new("/h/work/.claude/skills"));
        assert_eq!(folders[2].skills, Path::new("/h/.agents/skills"));
        assert_eq!(folders[2].home, Path::new("/h/.codex"));
    }
}
