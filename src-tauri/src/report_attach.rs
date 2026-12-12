// A report's attachments (docs/design/reports.md "Attachments (R14)"), in every build as reports.rs. Files the user
// attaches in the report window are copied at once into <build folder>/attachments/<report id>/, so a file moved or
// deleted afterwards still reaches the agent. Paths never come from the page: a drop's paths stay here behind a token,
// and the picker and the clipboard are read here
use crate::private_fs::{self, make_dir as make_private_dir, set_mode, IfModeFails, DIR_MODE, FILE_MODE};
use crate::{append_log, now_ms};
use report_core::classify::{source_kind, SourceKind};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, DragDropEvent, Emitter, WebviewWindow};

#[derive(Clone, Copy, Debug)]
pub(crate) struct Limits {
    pub file: u64,
    pub report: u64,
}

pub(crate) const LIMITS: Limits = Limits { file: 1 << 30, report: 2 << 30 };
/// How long the copies beside a report stay: the attachments after the report was sent, and a media copy dragged out
/// of its window after the drag (report_drag_out)
pub(crate) const KEEP_COPIES_MS: u64 = 7 * 24 * 60 * 60 * 1000;
const CLEAN_EVERY_MS: u64 = 60 * 60 * 1000;
const DROP_TOKEN_LIFE: Duration = Duration::from_secs(30);
const PIECE: usize = 4 * 1024 * 1024;
const PROGRESS_EVERY: Duration = Duration::from_millis(200);
const THUMB_MAX: u64 = 20 * 1024 * 1024;
const SENT_FILE: &str = "sent.json";
// Inside a report's folder: copies being written, before they are renamed into place. A folder rather than a suffix of
// the name, so any name a user's file has (`x.part`) is an attachment like any other
const COPYING: &str = ".copying";

fn copying(folder: &Path, name: &str) -> PathBuf {
    folder.join(COPYING).join(name)
}

/// A name in the report's folder that is the folder's own, never an attachment
fn is_reserved(name: &str) -> bool {
    name == SENT_FILE || name == COPYING
}

fn is_taken(folder: &Path, name: &str) -> bool {
    is_reserved(name) || folder.join(name).exists() || copying(folder, name).exists()
}

// A drop's paths by its token, with when they came
type Drops = HashMap<String, (Vec<PathBuf>, Instant)>;
static DROPS: Mutex<Option<Drops>> = Mutex::new(None);
static CANCELLED: Mutex<Option<HashSet<String>>> = Mutex::new(None);
// Held while a name is chosen and its placeholder made, so two attaches at once never take the same name
static NAMING: Mutex<()> = Mutex::new(());
// What this run accepted into each attachments folder, by the copy's path, so the report's limit is counted here and
// not only from what the page says it has (the feature's security review)
static KEPT: Mutex<Option<HashMap<PathBuf, u64>>> = Mutex::new(None);

fn keep(folder: &Path, name: &str, bytes: u64) {
    KEPT.lock().unwrap().get_or_insert_with(HashMap::new).insert(folder.join(name), bytes);
}

/// The bytes accepted into `folder` that are still there (copied or being copied); one removed from the page but
/// still on disk counts, as it still takes the room
fn kept(folder: &Path) -> u64 {
    let kept = KEPT.lock().unwrap();
    let Some(kept) = kept.as_ref() else { return 0 };
    kept.iter()
        .filter(|(path, _)| path.parent() == Some(folder))
        .filter(|(path, _)| {
            let part = copying(folder, &path.file_name().unwrap_or_default().to_string_lossy());
            fs::symlink_metadata(path).is_ok() || fs::symlink_metadata(part).is_ok()
        })
        .map(|(_, bytes)| bytes)
        .sum()
}
static LAST_CLEAN_MS: Mutex<u64> = Mutex::new(0);

pub(crate) fn attachments_dir() -> PathBuf {
    crate::reports::reports_dir().with_file_name("attachments")
}

fn remove_any(path: &Path) {
    private_fs::remove_entry(path).ok();
}

// ---- Names ----

/// Windows' device names, which name a device in any folder whatever the extension (`CON`, `nul.txt`)
fn is_device_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or("").trim_end_matches([' ', '.']).to_ascii_uppercase();
    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ((stem.starts_with("COM") || stem.starts_with("LPT")) && stem.len() == 4 && stem.as_bytes()[3].is_ascii_digit())
}

/// What follows the last `/` or `\`, trimmed
fn last_part(raw: &str) -> &str {
    raw.rsplit(['/', '\\']).next().unwrap_or("").trim()
}

/// A name that names a file: not empty, `.` or `..`
fn is_usable_name(name: &str) -> bool {
    !name.is_empty() && name != "." && name != ".."
}

/// The name a copy is kept under: the last part of what the user attached, `file` when that is no name at all. On
/// Windows `C:x` joined to a folder is a path on drive C and `a:b` writes a stream of `a`, so `:` becomes `_`, and a
/// device name gets `_` before it (the feature's security review)
pub(crate) fn safe_name(raw: &str) -> String {
    let last = last_part(raw).replace([':', '\0'], "_");
    if !is_usable_name(&last) {
        "file".into()
    } else if is_device_name(&last) {
        format!("_{last}")
    } else {
        last
    }
}

/// `wanted`, or with ` (2)`, ` (3)`… before its extension when `taken` says the name is in use
pub(crate) fn unique_name(wanted: &str, taken: impl Fn(&str) -> bool) -> String {
    if !taken(wanted) {
        return wanted.into();
    }
    // A dotfile (`.env`) is all stem
    let (stem, ext) = match wanted.rfind('.') {
        Some(i) if i > 0 => wanted.split_at(i),
        _ => (wanted, ""),
    };
    (2..).map(|n| format!("{stem} ({n}){ext}")).find(|c| !taken(c)).unwrap_or_else(|| wanted.into())
}

/// An attachment's id is its name in the report's folder: one name, no separators, so nothing outside can be named
pub(crate) fn is_attachment_id(id: &str) -> bool {
    is_usable_name(id)
        && !is_reserved(id)
        && !id.contains(['/', '\\', ':', '\0'])
        && !is_device_name(id)
}

// ---- The report's own media, dragged onto a comment or the note (R15) ----

// Extensions that name the same kind, so a name with one of them keeps it
const SAME_KIND: &[&[&str]] = &[&["jpg", "jpeg"], &["mp4", "m4v"], &["m4a", "m4b"], &["ogg", "oga", "opus"], &["webm", "weba"], &["mov", "qt"]];

fn same_kind(a: &str, b: &str) -> bool {
    a == b || SAME_KIND.iter().any(|g| g.contains(&a) && g.contains(&b))
}

// The same reading as the report's own (report_core's classify), so an address it fetched is one here too
fn is_data(src: &str) -> bool {
    source_kind(src) == SourceKind::Data
}

fn is_network(src: &str) -> bool {
    source_kind(src) == SourceKind::Network
}

/// The last part of a `src` without its query or fragment (a local one percent-decoded); empty for `data:` and an
/// address with no path
fn src_name(src: &str) -> String {
    if is_data(src) {
        return String::new();
    }
    let cut = src.split(['?', '#']).next().unwrap_or("");
    let cut = if is_network(cut) { cut.to_string() } else { report_core::classify::decode(cut) };
    if is_network(&cut) && cut.matches('/').count() < 3 {
        return String::new();
    }
    last_part(&cut).to_string()
}

/// The name a media of the report is attached under: the last part of its `src` (no query or fragment; a local one
/// percent-decoded), else its alt text, else `media`; with `ext` (what the copy really is) in place of an extension
/// that means another kind, or added when there is none
pub(crate) fn media_name(src: &str, alt: &str, ext: &str) -> String {
    let alt = alt.trim().replace(['/', '\\'], "_");
    let base = [src_name(src), alt].into_iter().find(|n| is_usable_name(n)).unwrap_or_else(|| "media".into());
    let known = |e: &str| {
        crate::mime::of_name(&format!("x.{e}")).is_some() || SAME_KIND.iter().any(|g| g.contains(&e))
    };
    let named = match base.rfind('.') {
        Some(i) if i > 0 => {
            let have = base[i + 1..].to_ascii_lowercase();
            if same_kind(&have, ext) {
                base.clone()
            } else if known(&have) {
                format!("{}.{ext}", &base[..i])
            } else {
                format!("{base}.{ext}")
            }
        }
        _ => format!("{base}.{ext}"),
    };
    safe_name(&named)
}

/// Where the report had it, for the agent: the `src` as written (a local one decoded), or that it was embedded
pub(crate) fn report_media_of(src: &str) -> Value {
    if is_data(src) {
        json!({ "embedded": true })
    } else if is_network(src) {
        json!({ "src": src })
    } else {
        json!({ "src": report_core::classify::decode(src) })
    }
}

/// The report's entries for its media (`media.json`, or `images.json` from a command before audio and video, also when
/// `media.json` has no list); None when neither has one, a report sent before anything was taken
pub(crate) fn read_media_entries(report: &Path) -> Option<Vec<Value>> {
    private_fs::read_json(&report.join("media.json"))
        .and_then(|v| v["media"].as_array().cloned())
        .or_else(|| private_fs::read_json(&report.join("images.json")).and_then(|v| v["images"].as_array().cloned()))
}

fn media_entries(report: &Path) -> Vec<Value> {
    read_media_entries(report).unwrap_or_default()
}

/// The copy of the report's media `file` and the entry naming it, only for a copy's name (`<digits>.<ext>`, as the
/// scheme serves) that an entry of the report has and that is a plain file in its folder; the page names no path
pub(crate) fn report_media(report: &Path, file: &str) -> Option<(PathBuf, Value)> {
    crate::mime::of_report_media(file)?;
    let entry = media_entries(report).into_iter().find(|e| e["file"].as_str() == Some(file))?;
    Some((report_media_path(report, file)?, entry))
}

/// Where the copy `file` of the report's media is: a plain file in `media/`, else in `images/` (where a command before
/// audio and video put them). The folder holding it is a real folder too, not a link out of the report's folder
pub(crate) fn report_media_path(report: &Path, file: &str) -> Option<PathBuf> {
    let real_dir = |d: &Path| fs::symlink_metadata(d).is_ok_and(|m| m.file_type().is_dir());
    ["media", "images"]
        .into_iter()
        .map(|d| report.join(d))
        .filter(|d| real_dir(d))
        .map(|d| d.join(file))
        .find(|p| fs::symlink_metadata(p).is_ok_and(|m| m.file_type().is_file()))
}

/// The name the window shows on a player's tab, the one the media is attached under (`media_name`), when its `src`
/// gives one; otherwise the window shows the alt text, which the name is made from then
pub(crate) fn with_name(entry: &mut Value) {
    let (Some(file), Some(src)) = (entry["file"].as_str(), entry["src"].as_str()) else { return };
    if !is_usable_name(&src_name(src)) {
        return;
    }
    let ext = file.rsplit('.').next().unwrap_or("").to_string();
    let name = media_name(src, "", &ext);
    if let Some(obj) = entry.as_object_mut() {
        obj.insert("name".into(), Value::String(name));
    }
}


// ---- Measuring before copying ----

#[derive(Debug, PartialEq)]
pub(crate) struct Measured {
    pub bytes: u64,
    pub files: u64,
    pub dir: bool,
}

/// The folders a walk has entered, by their real paths, and the real path of the folder it started from. Inside an
/// attached folder a link is followed only when it leads somewhere inside that folder: a folder from an untrusted
/// checkout with `docs -> ~/.ssh` in it must not bring the user's keys along (the feature's security review). A link
/// attached by itself is still followed (R14)
#[derive(Default)]
pub(crate) struct Seen {
    root: Option<PathBuf>,
    dirs: HashSet<PathBuf>,
}

impl Seen {
    /// Enters a folder; false when it was entered before (a loop)
    fn enter(&mut self, real: PathBuf) -> bool {
        self.root.get_or_insert_with(|| real.clone());
        self.dirs.insert(real)
    }

    /// Whether an entry of a folder being walked is taken: not a link, or a link whose target is inside the root
    fn takes(&self, entry: &Path) -> bool {
        match fs::symlink_metadata(entry) {
            Ok(m) if m.file_type().is_symlink() => {
                let Some(root) = &self.root else { return false };
                fs::canonicalize(entry).is_ok_and(|real| real.starts_with(root))
            }
            Ok(_) => true,
            Err(_) => false,
        }
    }
}

/// The size of what a path points to (a link attached itself is followed), refused when a file is over the file limit,
/// a folder past the report limit by itself, or it can't be read. A folder is walked with each real folder entered once
/// (a link loop ends), links inside it only within it (`Seen`), and what is neither a file nor a folder (a socket, a
/// pipe, a link to nothing) is left out
pub(crate) fn measure(path: &Path, limits: Limits) -> Result<Measured, &'static str> {
    let meta = fs::metadata(path).map_err(|_| "unreadable")?;
    if meta.is_file() {
        if meta.len() > limits.file {
            return Err("too-large");
        }
        fs::File::open(path).map_err(|_| "unreadable")?;
        return Ok(Measured { bytes: meta.len(), files: 1, dir: false });
    }
    if !meta.is_dir() {
        return Err("unreadable");
    }
    let mut m = Measured { bytes: 0, files: 0, dir: true };
    walk(path, &mut Seen::default(), &mut m, limits)?;
    Ok(m)
}

fn walk(dir: &Path, seen: &mut Seen, m: &mut Measured, limits: Limits) -> Result<(), &'static str> {
    let real = fs::canonicalize(dir).map_err(|_| "unreadable")?;
    if !seen.enter(real) {
        return Ok(());
    }
    for e in fs::read_dir(dir).map_err(|_| "unreadable")? {
        let path = e.map_err(|_| "unreadable")?.path();
        if !seen.takes(&path) {
            continue;
        }
        let Ok(meta) = fs::metadata(&path) else { continue };
        if meta.is_file() {
            if meta.len() > limits.file {
                return Err("too-large");
            }
            m.bytes += meta.len();
            m.files += 1;
            if m.bytes > limits.report {
                return Err("total");
            }
        } else if meta.is_dir() {
            walk(&path, seen, m, limits)?;
        }
    }
    Ok(())
}

#[derive(Serialize, Debug, PartialEq)]
pub(crate) struct DirInfo {
    files: u64,
}

/// What the window is told for each thing it asked to attach
#[derive(Serialize, Debug, PartialEq)]
#[serde(untagged)]
pub(crate) enum Planned {
    Accepted {
        id: String,
        name: String,
        bytes: u64,
        #[serde(rename = "type", skip_serializing_if = "Option::is_none")]
        kind: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        dir: Option<DirInfo>,
        // One of the report's own media, dragged onto a comment or the note (R15): where the report had it
        #[serde(rename = "reportMedia", skip_serializing_if = "Option::is_none")]
        report_media: Option<Value>,
    },
    Refused {
        name: String,
        failed: &'static str,
    },
}

/// Measures every path in order against the limits (`so_far`: what the window already has) and, for those accepted,
/// takes a name in `folder` and leaves an empty `.copying/<name>` there so the name stays taken until the copy ends
pub(crate) fn plan(folder: &Path, paths: &[PathBuf], so_far: u64, limits: Limits) -> (Vec<Planned>, Vec<(PathBuf, String)>) {
    let named: Vec<_> = paths.iter().map(|p| (p.clone(), safe_name(&p.to_string_lossy()))).collect();
    plan_named(folder, &named, so_far, limits)
}

/// `plan` with the name each is wanted under given
pub(crate) fn plan_named(
    folder: &Path,
    items: &[(PathBuf, String)],
    so_far: u64,
    limits: Limits,
) -> (Vec<Planned>, Vec<(PathBuf, String)>) {
    let _naming = NAMING.lock().unwrap();
    let mut planned = Vec::new();
    let mut jobs = Vec::new();
    let mut total = so_far.max(kept(folder));
    for (path, wanted) in items {
        let wanted = wanted.clone();
        let m = match measure(path, limits) {
            Ok(m) if total + m.bytes > limits.report => Err("total"),
            other => other,
        };
        let m = match m {
            Ok(m) => m,
            Err(failed) => {
                planned.push(Planned::Refused { name: wanted, failed });
                continue;
            }
        };
        if make_private_dir(&folder.join(COPYING)).is_err() {
            planned.push(Planned::Refused { name: wanted, failed: "unreadable" });
            continue;
        }
        let name = unique_name(&wanted, |n| is_taken(folder, n));
        let part = copying(folder, &name);
        let made = if m.dir { fs::create_dir(&part) } else { fs::File::create(&part).map(drop) };
        if made.is_err() {
            planned.push(Planned::Refused { name: wanted, failed: "unreadable" });
            continue;
        }
        total += m.bytes;
        keep(folder, &name, m.bytes);
        let kind = if m.dir { Some("inode/directory".into()) } else { crate::mime::of_name(&name).map(str::to_string) };
        planned.push(Planned::Accepted {
            id: name.clone(),
            name: name.clone(),
            bytes: m.bytes,
            kind,
            dir: m.dir.then_some(DirInfo { files: m.files }),
            report_media: None,
        });
        jobs.push((path.clone(), name));
    }
    (planned, jobs)
}

// ---- Copying ----

fn cancel_key(report: &str, name: &str) -> String {
    format!("{report}/{name}")
}

fn is_cancelled(key: &str) -> bool {
    CANCELLED.lock().unwrap().as_ref().is_some_and(|s| s.contains(key))
}

/// Copies `src` (a file, or a folder with each real folder entered once and links inside it followed only within it) to `dst`, files 0600 and
/// folders 0700, calling `progress` with the bytes written and stopping with `cancelled` when `cancel` says so
pub(crate) fn copy_tree(
    src: &Path,
    dst: &Path,
    seen: &mut Seen,
    cancel: &dyn Fn() -> bool,
    progress: &mut dyn FnMut(u64),
) -> Result<(), &'static str> {
    let meta = fs::metadata(src).map_err(|_| "unreadable")?;
    if meta.is_file() {
        return copy_file(src, dst, cancel, progress);
    }
    if !meta.is_dir() {
        return Ok(());
    }
    let real = fs::canonicalize(src).map_err(|_| "unreadable")?;
    if !seen.enter(real) {
        return Ok(());
    }
    if !dst.is_dir() {
        fs::create_dir(dst).map_err(|_| "unreadable")?;
    }
    set_mode(dst, DIR_MODE).map_err(|_| "unreadable")?;
    for e in fs::read_dir(src).map_err(|_| "unreadable")? {
        let e = e.map_err(|_| "unreadable")?;
        if !seen.takes(&e.path()) {
            continue;
        }
        let Ok(child) = fs::metadata(e.path()) else { continue };
        if child.is_file() || child.is_dir() {
            copy_tree(&e.path(), &dst.join(e.file_name()), seen, cancel, progress)?;
        }
    }
    Ok(())
}

fn copy_file(src: &Path, dst: &Path, cancel: &dyn Fn() -> bool, progress: &mut dyn FnMut(u64)) -> Result<(), &'static str> {
    let mut from = fs::File::open(src).map_err(|_| "unreadable")?;
    let mut to = private_fs::create_private(dst).map_err(|_| "unreadable")?;
    // An existing file keeps its mode through open
    set_mode(dst, FILE_MODE).map_err(|_| "unreadable")?;
    let mut buf = vec![0u8; PIECE];
    loop {
        if cancel() {
            return Err("cancelled");
        }
        let n = from.read(&mut buf).map_err(|_| "unreadable")?;
        if n == 0 {
            break;
        }
        to.write_all(&buf[..n]).map_err(|_| "unreadable")?;
        progress(n as u64);
    }
    to.flush().map_err(|_| "unreadable")
}

/// Copies each accepted path on a thread of its own, telling the window how far it has got
fn start_copies(app: &AppHandle, report: &str, folder: PathBuf, jobs: Vec<(PathBuf, String)>) {
    if jobs.is_empty() {
        return;
    }
    let app = app.clone();
    let report = report.to_string();
    std::thread::spawn(move || {
        for (src, name) in jobs {
            copy_one(&report, &folder, &src, &name, &mut |event, payload| {
                // Asked on each event: once the report's window closes, its window may show another report
                if let Some(label) = crate::reports::window_of(&report) {
                    app.emit_to(label.as_str(), event, payload).ok();
                }
            });
        }
    });
}

/// Copies one planned path into its `.copying/<name>` (made by `plan`, so one still waiting its turn reads as copying)
/// and renames it into place, telling `emit` how far it has got and how it ended
fn copy_one(report: &str, folder: &Path, src: &Path, name: &str, emit: &mut dyn FnMut(&str, Value)) {
    let key = cancel_key(report, name);
    let part = copying(folder, name);
    let mut copied = 0u64;
    let mut last = Instant::now();
    let result = copy_tree(src, &part, &mut Seen::default(), &|| is_cancelled(&key), &mut |n| {
        copied += n;
        if last.elapsed() >= PROGRESS_EVERY {
            last = Instant::now();
            emit("report-attach-progress", json!({ "id": name, "copied": copied }));
        }
    });
    let renamed = result.and_then(|()| fs::rename(&part, folder.join(name)).map_err(|_| "unreadable"));
    match renamed {
        Ok(()) => {
            append_log(&format!("[reports] {report}: attached {name} ({copied} bytes)"));
            emit("report-attach-done", json!({ "id": name }));
        }
        Err(reason) => {
            remove_any(&part);
            if reason != "cancelled" {
                append_log(&format!("[reports] {report}: couldn't attach {name}"));
                emit("report-attach-failed", json!({ "id": name, "reason": reason }));
            }
        }
    }
    if let Some(s) = CANCELLED.lock().unwrap().as_mut() {
        s.remove(&key);
    }
}

// ---- Where the paths come from ----

/// The paths of a drop by its token, once
pub(crate) fn take_drop(token: &str) -> Vec<PathBuf> {
    let mut drops = DROPS.lock().unwrap();
    drops
        .as_mut()
        .and_then(|d| d.remove(token))
        .filter(|(_, at)| at.elapsed() < DROP_TOKEN_LIFE)
        .map(|(p, _)| p)
        .unwrap_or_default()
}

/// wry gives macOS's place in the web view's points, elsewhere in physical pixels. A point is a CSS pixel at the zoom
/// of 1; the report windows' text size (R20) is the web view's zoom, so the place is divided by it too
fn css_place(w: &WebviewWindow, p: &tauri::PhysicalPosition<f64>) -> (f64, f64) {
    let scale = if cfg!(target_os = "macos") { 1.0 } else { w.scale_factor().unwrap_or(1.0) };
    css_of(p.x, p.y, scale, crate::report_text_size::zoom())
}

/// A place in the window (points or physical pixels, by `scale`) in CSS pixels at a zoom
fn css_of(x: f64, y: f64, scale: f64, zoom: f64) -> (f64, f64) {
    (x / scale / zoom, y / scale / zoom)
}

/// The report window's drag and drop (Tauri's native handler, which takes every drag, so the page gets no HTML drag
/// events): the place goes to the page in CSS pixels, and a drop's paths stay here behind a token
pub(crate) fn on_drag(w: &WebviewWindow, event: &DragDropEvent) {
    let place = |p: &tauri::PhysicalPosition<f64>| css_place(w, p);
    // The report's own media dragged out and back: the page's drag at that place in the window it came from; in
    // another report's window nothing (docs/design/reports.md "Out of the window (issue #47)")
    match crate::report_drag_out::route(w.label(), event) {
        crate::report_drag_out::Route::Ignore => return,
        crate::report_drag_out::Route::Media { file, alt } => {
            let media = json!({ "media": { "file": file, "alt": alt } });
            if let Some(payload) = drag_payload(event, place, media, |_| json!({ "mediaDrop": true })) {
                w.emit_to(w.label(), "report-drag", payload).ok();
            }
            return;
        }
        crate::report_drag_out::Route::Files => {}
    }
    on_file_drag(w, event, "report-drag");
}

/// What the page is told of a drag event: on Enter and Over its place with `fields`, on a Drop also `on_drop`'s, on a
/// Leave `leave`; None for any other event
fn drag_payload(
    event: &DragDropEvent,
    place: impl Fn(&tauri::PhysicalPosition<f64>) -> (f64, f64),
    fields: Value,
    on_drop: impl FnOnce(&[PathBuf]) -> Value,
) -> Option<Value> {
    let at = |position: &tauri::PhysicalPosition<f64>, more: Value| {
        let (x, y) = place(position);
        let mut v = json!({ "x": x, "y": y });
        for extra in [&fields, &more] {
            if let (Some(v), Some(extra)) = (v.as_object_mut(), extra.as_object()) {
                v.extend(extra.clone());
            }
        }
        v
    };
    Some(match event {
        DragDropEvent::Enter { position, .. } | DragDropEvent::Over { position } => at(position, json!({})),
        DragDropEvent::Drop { paths, position } => at(position, on_drop(paths)),
        DragDropEvent::Leave => json!({ "leave": true }),
        _ => return None,
    })
}

/// Files dragged over a window from outside the app, sent to the page as `name`; the report window and the settings
/// window (the concierge's own image) use it
pub(crate) fn on_file_drag(w: &WebviewWindow, event: &DragDropEvent, name: &str) {
    let keep_drop = |paths: &[PathBuf]| {
        let token = format!("{:016x}", report_core::random_part(std::time::SystemTime::now()));
        let mut drops = DROPS.lock().unwrap();
        let drops = drops.get_or_insert_with(HashMap::new);
        drops.retain(|_, (_, at)| at.elapsed() < DROP_TOKEN_LIFE);
        drops.insert(token.clone(), (paths.to_vec(), Instant::now()));
        json!({ "drop": token })
    };
    if let Some(payload) = drag_payload(event, |p| css_place(w, p), json!({}), keep_drop) {
        w.emit_to(w.label(), name, payload).ok();
    }
}

pub(crate) async fn on_main<T: Send + 'static>(app: &AppHandle, f: impl FnOnce() -> T + Send + 'static) -> Option<T> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || drop(tx.send(f()))).ok()?;
    tauri::async_runtime::spawn_blocking(move || rx.recv().ok()).await.ok().flatten()
}

/// What the picker button asks for: on macOS one panel takes both; elsewhere the page's menu asks for one kind
#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) enum PickKind {
    Any,
    Files,
    Folders,
}

impl PickKind {
    fn of(source: &Value) -> Option<PickKind> {
        match &source["pick"] {
            Value::Bool(true) => Some(PickKind::Any),
            Value::String(s) if s == "files" => Some(PickKind::Files),
            Value::String(s) if s == "folders" => Some(PickKind::Folders),
            _ => None,
        }
    }
}

/// The system's file picker, files and folders at once, several at a time (rfd can choose only one of the two)
#[cfg(target_os = "macos")]
async fn pick(app: &AppHandle, _kind: PickKind) -> Vec<PathBuf> {
    on_main(app, || {
        use objc2_app_kit::{NSModalResponseOK, NSOpenPanel};
        let Some(mtm) = objc2::MainThreadMarker::new() else { return Vec::new() };
        let panel = NSOpenPanel::openPanel(mtm);
        panel.setCanChooseFiles(true);
        panel.setCanChooseDirectories(true);
        panel.setAllowsMultipleSelection(true);
        if panel.runModal() != NSModalResponseOK {
            return Vec::new();
        }
        panel.URLs().iter().filter_map(|u| u.path()).map(|p| PathBuf::from(p.to_string())).collect()
    })
    .await
    .unwrap_or_default()
}

/// Windows' and GTK's dialogs pick files or folders, not both, so the page's menu says which ("Any" is files)
#[cfg(not(target_os = "macos"))]
async fn pick(_app: &AppHandle, kind: PickKind) -> Vec<PathBuf> {
    let dialog = rfd::AsyncFileDialog::new();
    let picked = match kind {
        PickKind::Folders => dialog.pick_folders().await,
        PickKind::Any | PickKind::Files => dialog.pick_files().await,
    };
    picked.map(|files| files.iter().map(|f| f.path().to_path_buf()).collect()).unwrap_or_default()
}

/// Files copied in Finder, as paths: the page's paste event has them as nameless-path `File`s and a folder as an empty
/// one, so they are read from the pasteboard here
#[cfg(target_os = "macos")]
async fn clipboard(app: &AppHandle) -> Vec<PathBuf> {
    on_main(app, || {
        use objc2::ClassType;
        use objc2_app_kit::NSPasteboard;
        use objc2_foundation::{NSArray, NSURL};
        let pb = NSPasteboard::generalPasteboard();
        let classes = NSArray::from_slice(&[NSURL::class()]);
        let Some(items) = (unsafe { pb.readObjectsForClasses_options(&classes, None) }) else { return Vec::new() };
        items
            .iter()
            .filter_map(|item| {
                let url = item.downcast_ref::<NSURL>()?;
                if !url.isFileURL() {
                    return None;
                }
                url.filePathURL()?.path().map(|p| PathBuf::from(p.to_string()))
            })
            .collect()
    })
    .await
    .unwrap_or_default()
}

/// Files copied in Explorer: the clipboard's CF_HDROP, the same list a drop gives
#[cfg(target_os = "windows")]
async fn clipboard(app: &AppHandle) -> Vec<PathBuf> {
    on_main(app, || {
        use std::os::windows::ffi::OsStringExt;
        use windows::Win32::System::DataExchange::{CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard};
        use windows::Win32::System::Ole::CF_HDROP;
        use windows::Win32::UI::Shell::{DragQueryFileW, HDROP};
        let format = u32::from(CF_HDROP.0);
        unsafe {
            if IsClipboardFormatAvailable(format).is_err() || OpenClipboard(None).is_err() {
                return Vec::new();
            }
            let mut paths = Vec::new();
            if let Ok(handle) = GetClipboardData(format) {
                let drop = HDROP(handle.0);
                for i in 0..DragQueryFileW(drop, u32::MAX, None) {
                    let len = DragQueryFileW(drop, i, None) as usize;
                    let mut buf = vec![0u16; len + 1];
                    let got = DragQueryFileW(drop, i, Some(&mut buf)) as usize;
                    if got > 0 {
                        paths.push(PathBuf::from(std::ffi::OsString::from_wide(&buf[..got])));
                    }
                }
            }
            CloseClipboard().ok();
            paths
        }
    })
    .await
    .unwrap_or_default()
}

/// Files copied in the file manager: the clipboard's `text/uri-list` through GTK (X11 and Wayland alike), file URIs only
#[cfg(target_os = "linux")]
async fn clipboard(app: &AppHandle) -> Vec<PathBuf> {
    on_main(app, || {
        let clipboard = gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD);
        clipboard
            .wait_for_uris()
            .iter()
            .filter_map(|uri| gtk::glib::filename_from_uri(uri).ok().map(|(path, _)| path))
            .collect()
    })
    .await
    .unwrap_or_default()
}

// ---- Commands ----

/// Attaches what was dropped (`{ drop: token }`), picked (`{ pick: true }`) or copied in Finder (`{ clipboard: true }`)
/// to the report. Returns each thing's id or why it wasn't attached; copies go on in the background
#[tauri::command]
pub(crate) async fn reports_attach(app: AppHandle, id: String, source: Value, so_far: u64) -> Vec<Planned> {
    if !crate::reports::is_waiting(&id) {
        return Vec::new();
    }
    if let Some(file) = source["media"].as_str() {
        return attach_media(&app, &id, file, source["alt"].as_str().unwrap_or(""), so_far);
    }
    let paths = if let Some(token) = source["drop"].as_str() {
        take_drop(token)
    } else if let Some(kind) = PickKind::of(&source) {
        pick(&app, kind).await
    } else if source["clipboard"].as_bool() == Some(true) {
        clipboard(&app).await
    } else {
        Vec::new()
    };
    let folder = attachments_dir().join(&id);
    let (planned, jobs) = plan(&folder, &paths, so_far, LIMITS);
    let how = if source.get("drop").is_some() { "drop" } else if source.get("pick").is_some() { "picker" } else { "clipboard" };
    for p in &planned {
        match p {
            Planned::Accepted { id: att, bytes, .. } => append_log(&format!("[reports] {id}: from the {how}, copying {att} ({bytes} bytes)")),
            Planned::Refused { name, failed } => append_log(&format!("[reports] {id}: from the {how}, not attached {name}: {failed}")),
        }
    }
    start_copies(&app, &id, folder, jobs);
    planned
}

/// Plans one of the report's media as an attachment, named and marked with where the report had it (R15)
pub(crate) fn plan_media(report: &Path, folder: &Path, file: &str, alt: &str, so_far: u64, limits: Limits) -> (Vec<Planned>, Vec<(PathBuf, String)>) {
    let Some((path, entry)) = report_media(report, file) else { return (Vec::new(), Vec::new()) };
    let src = entry["src"].as_str().unwrap_or("");
    let ext = file.rsplit('.').next().unwrap_or("");
    let (mut planned, jobs) = plan_named(folder, &[(path, media_name(src, alt, ext))], so_far, limits);
    for p in planned.iter_mut() {
        if let Planned::Accepted { report_media, .. } = p {
            *report_media = Some(report_media_of(src));
        }
    }
    (planned, jobs)
}

fn attach_media(app: &AppHandle, id: &str, file: &str, alt: &str, so_far: u64) -> Vec<Planned> {
    let folder = attachments_dir().join(id);
    let (planned, jobs) = plan_media(&crate::reports::reports_dir().join(id), &folder, file, alt, so_far, LIMITS);
    if planned.is_empty() {
        append_log(&format!("[reports] {id}: the report's media {file:?} is not one of its copies, nothing attached"));
    }
    for p in &planned {
        match p {
            Planned::Accepted { id: att, bytes, .. } => {
                append_log(&format!("[reports] {id}: from the report's media {file}, copying {att} ({bytes} bytes)"))
            }
            Planned::Refused { name, failed } => {
                append_log(&format!("[reports] {id}: from the report's media {file}, not attached {name}: {failed}"))
            }
        }
    }
    start_copies(app, id, folder, jobs);
    planned
}

fn header(request: &tauri::ipc::Request<'_>, name: &str) -> String {
    header_text(request.headers().get(name).and_then(|v| v.to_str().ok()).unwrap_or(""))
}

/// The page sends each header through encodeURIComponent; anything else (a broken escape, bytes that aren't UTF-8) is
/// kept as it came, and a name goes through safe_name after
fn header_text(raw: &str) -> String {
    report_core::classify::decode(raw)
}

/// A pasted image with no file behind it (a screenshot), sent by the page as bytes: the body is the bytes, the report,
/// name, type and what the window already has are in headers
#[tauri::command]
pub(crate) fn reports_attach_bytes(request: tauri::ipc::Request<'_>) -> Vec<Planned> {
    let id = header(&request, "x-report");
    let wanted = safe_name(&header(&request, "x-name"));
    let kind = header(&request, "x-type");
    let so_far: u64 = header(&request, "x-so-far").parse().unwrap_or(0);
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        append_log(&format!("[reports] {id}: a pasted image came without its bytes"));
        return Vec::new();
    };
    if !crate::reports::is_waiting(&id) {
        return Vec::new();
    }
    let planned = write_bytes(&attachments_dir().join(&id), &wanted, &kind, bytes, so_far, LIMITS);
    append_log(&format!("[reports] {id}: pasted image {wanted} ({} bytes): {planned:?}", bytes.len()));
    vec![planned]
}

pub(crate) fn write_bytes(folder: &Path, wanted: &str, kind: &str, bytes: &[u8], so_far: u64, limits: Limits) -> Planned {
    let len = bytes.len() as u64;
    if len > limits.file {
        return Planned::Refused { name: wanted.into(), failed: "too-large" };
    }
    if so_far.max(kept(folder)) + len > limits.report {
        return Planned::Refused { name: wanted.into(), failed: "total" };
    }
    let _naming = NAMING.lock().unwrap();
    // `.copying` is made before the name is chosen, as in `plan`: on a case-insensitive disk a pasted `.COPYING` then
    // reads as taken and gets another name
    if make_private_dir(&folder.join(COPYING)).is_err() {
        return Planned::Refused { name: wanted.into(), failed: "unreadable" };
    }
    let name = unique_name(wanted, |n| is_taken(folder, n));
    let part = copying(folder, &name);
    // The folder is 0700, so the moment before the file's own mode is set doesn't show it to others
    let written = private_fs::write_atomic(&part, &folder.join(&name), bytes, IfModeFails::Fail);
    if written.is_err() {
        remove_any(&part);
        return Planned::Refused { name: wanted.into(), failed: "unreadable" };
    }
    keep(folder, &name, len);
    let kind = if kind.is_empty() { crate::mime::of_name(&name).map(str::to_string) } else { Some(kind.to_string()) };
    Planned::Accepted { id: name.clone(), name, bytes: len, kind, dir: None, report_media: None }
}

/// Stops a copy that is running; what it wrote is deleted. One already copied is left for the send to delete
#[tauri::command]
pub(crate) fn reports_attach_cancel(id: String, att: String) {
    if crate::reports::is_known(&id) && is_attachment_id(&att) {
        CANCELLED.lock().unwrap().get_or_insert_with(HashSet::new).insert(cancel_key(&id, &att));
    }
}

/// Where each copy the window still shows as copying is: `done` (the copy is in place), `copying` (being written,
/// or waiting its turn: `.copying/<name>` is there from `plan` on) or `gone` (it failed or was
/// cancelled). The window asks this while copies run, so a copy whose end it missed (the event can come before the
/// window knows the copy's name) doesn't stay "copying"
#[tauri::command]
pub(crate) fn reports_attach_status(id: String, atts: Vec<String>) -> HashMap<String, &'static str> {
    if !crate::reports::is_known(&id) {
        return HashMap::new();
    }
    let folder = attachments_dir().join(&id);
    atts.into_iter().filter(|a| is_attachment_id(a)).map(|a| (a.clone(), copy_state(&folder, &a))).collect()
}

pub(crate) fn copy_state(folder: &Path, att: &str) -> &'static str {
    if fs::symlink_metadata(copying(folder, att)).is_ok() {
        "copying"
    } else if fs::symlink_metadata(folder.join(att)).is_ok() {
        "done"
    } else {
        "gone"
    }
}

/// An attached image's bytes for its thumbnail
#[tauri::command]
pub(crate) fn reports_attachment(id: String, att: String) -> Result<tauri::ipc::Response, String> {
    if !crate::reports::is_known(&id) || !is_attachment_id(&att) {
        return Err("no such attachment".into());
    }
    let path = attachments_dir().join(&id).join(&att);
    let meta = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
    if !meta.file_type().is_file() || meta.len() > THUMB_MAX {
        return Err("no such attachment".into());
    }
    fs::read(&path).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

// ---- Sending, discarding, keeping ----

/// Turns each attachment's `id` in the result into its absolute `path`, leaving out any that isn't there, and gives the
/// names it kept. Nothing is deleted: that waits for the result to be written (`prune_sent`), so a send that fails can
/// be made again with the same attachments
pub(crate) fn resolve_sent(folder: &Path, result: &mut Value) -> HashSet<String> {
    let mut named = HashSet::new();
    let mut resolve = |list: &mut Value| {
        let Some(items) = list.as_array_mut() else { return };
        items.retain_mut(|item| {
            let id = item["id"].as_str().unwrap_or("").to_string();
            let path = folder.join(&id);
            if !is_attachment_id(&id) || fs::symlink_metadata(&path).is_err() {
                return false;
            }
            let Some(obj) = item.as_object_mut() else { return false };
            obj.remove("id");
            obj.insert("path".into(), Value::String(path.to_string_lossy().into()));
            named.insert(id);
            true
        });
    };
    // Indexing a missing key of a JSON object puts a null there, so each list is taken out and put back only when it has any
    let mut resolve_in = |obj: &mut Value, key: &str| {
        let Some(map) = obj.as_object_mut() else { return };
        let Some(mut list) = map.remove(key) else { return };
        resolve(&mut list);
        if list.as_array().is_some_and(|l| !l.is_empty()) {
            map.insert(key.into(), list);
        }
    };
    if let Some(comments) = result.get_mut("comments").and_then(Value::as_array_mut) {
        for c in comments.iter_mut() {
            resolve_in(c, "attachments");
        }
    }
    resolve_in(result, "noteAttachments");
    named
}

/// Called only after result.json is written: deleting before that would lose the attachments a send tried again needs
pub(crate) fn prune_sent(folder: &Path, named: &HashSet<String>, now: u64) {
    if named.is_empty() {
        fs::remove_dir_all(folder).ok();
        return;
    }
    if let Ok(entries) = fs::read_dir(folder) {
        for e in entries.flatten() {
            if !named.contains(e.file_name().to_string_lossy().as_ref()) {
                remove_any(&e.path());
            }
        }
    }
    let tmp = copying(folder, SENT_FILE);
    make_private_dir(&folder.join(COPYING)).ok();
    private_fs::write_atomic(&tmp, &folder.join(SENT_FILE), json!({ "sentAt": now }).to_string(), IfModeFails::Fail).ok();
    fs::remove_dir(folder.join(COPYING)).ok();
}

/// A report's attachments, when it ends unsent (closed, discarded, withdrawn and closed)
pub(crate) fn remove(report: &str) {
    if is_usable_name(report) && !report.contains(['/', '\\']) {
        fs::remove_dir_all(attachments_dir().join(report)).ok();
    }
}

/// Deletes sent attachments over 7 days old, and folders with no send record and no report (left by a crash)
pub(crate) fn clean(attachments: &Path, reports: &Path, now: u64) {
    let Ok(entries) = fs::read_dir(attachments) else { return };
    for e in entries.flatten() {
        let path = e.path();
        if !path.is_dir() {
            continue;
        }
        let name = e.file_name().to_string_lossy().to_string();
        let sent_at = fs::read_to_string(path.join(SENT_FILE))
            .ok()
            .and_then(|t| serde_json::from_str::<Value>(&t).ok())
            .and_then(|v| v["sentAt"].as_u64());
        let remove = match sent_at {
            Some(at) => now.saturating_sub(at) > KEEP_COPIES_MS,
            None => !reports.join(&name).is_dir(),
        };
        if remove {
            fs::remove_dir_all(&path).ok();
            append_log(&format!("[reports] removed the attachments of {name}"));
        }
    }
}

/// Deletes every sent report's attachments now; a report still being written keeps its own. The count deleted
pub(crate) fn clear_sent(attachments: &Path) -> usize {
    let Ok(entries) = fs::read_dir(attachments) else { return 0 };
    let mut removed = 0;
    for e in entries.flatten() {
        let path = e.path();
        if path.is_dir() && path.join(SENT_FILE).is_file() && fs::remove_dir_all(&path).is_ok() {
            removed += 1;
        }
    }
    append_log(&format!("[reports] removed the sent attachments of {removed} reports from the settings"));
    removed
}

/// The settings' "delete attachments now" (docs/design/reports.md "Registering the skill (RB2, RB8, RB10, RB11)")
#[tauri::command]
pub(crate) fn reports_attachments_clear() -> usize {
    clear_sent(&attachments_dir())
}

/// At the first call and then hourly, by the run handling reports
pub(crate) fn clean_now_and_then(force: bool) {
    let now = now_ms();
    {
        let mut last = LAST_CLEAN_MS.lock().unwrap();
        if !force && now.saturating_sub(*last) < CLEAN_EVERY_MS {
            return;
        }
        *last = now;
    }
    clean(&attachments_dir(), &crate::reports::reports_dir(), now);
    crate::report_drag_out::clean(&crate::report_drag_out::dir(), now);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_drop_place_in_css_pixels_at_the_text_size() {
        // macOS (points): at 100% as before, at 200% half, at 80% more
        assert_eq!(css_of(400.0, 300.0, 1.0, 1.0), (400.0, 300.0));
        assert_eq!(css_of(400.0, 300.0, 1.0, 2.0), (200.0, 150.0));
        assert_eq!(css_of(400.0, 300.0, 1.0, 0.8), (500.0, 375.0));
        // Elsewhere (physical pixels at scale 2)
        assert_eq!(css_of(800.0, 600.0, 2.0, 1.0), (400.0, 300.0));
        assert_eq!(css_of(800.0, 600.0, 2.0, 2.0), (200.0, 150.0));
    }

    #[test]
    fn drag_payloads_for_the_page() {
        let position = tauri::PhysicalPosition::new(20.0, 10.0);
        let half = |p: &tauri::PhysicalPosition<f64>| (p.x / 2.0, p.y / 2.0);
        let paths = vec![PathBuf::from("/x/a.png")];
        let enter = DragDropEvent::Enter { paths: paths.clone(), position };
        let over = DragDropEvent::Over { position };
        let drop = DragDropEvent::Drop { paths: paths.clone(), position };
        let media = || json!({ "media": { "file": "1.png", "alt": "a" } });
        let as_media = |e: &DragDropEvent| drag_payload(e, half, media(), |_| json!({ "mediaDrop": true }));
        let m = json!({ "file": "1.png", "alt": "a" });
        assert_eq!(as_media(&enter), Some(json!({ "x": 10.0, "y": 5.0, "media": m })));
        assert_eq!(as_media(&over), Some(json!({ "x": 10.0, "y": 5.0, "media": m })));
        assert_eq!(as_media(&drop), Some(json!({ "x": 10.0, "y": 5.0, "media": m, "mediaDrop": true })));
        assert_eq!(as_media(&DragDropEvent::Leave), Some(json!({ "leave": true })));

        let as_files = |e: &DragDropEvent| {
            drag_payload(e, half, json!({}), |p| json!({ "drop": p[0].to_string_lossy() }))
        };
        assert_eq!(as_files(&enter), Some(json!({ "x": 10.0, "y": 5.0 })));
        assert_eq!(as_files(&drop), Some(json!({ "x": 10.0, "y": 5.0, "drop": "/x/a.png" })));
        assert_eq!(as_files(&DragDropEvent::Leave), Some(json!({ "leave": true })));
    }

    fn tmp(name: &str) -> test_dir::TestDir {
        test_dir::TestDir::new(&format!("report-attach-{name}"))
    }

    fn send_all(folder: &Path, result: &mut Value) {
        let named = resolve_sent(folder, result);
        prune_sent(folder, &named, 1000);
    }

    #[test]
    fn a_report_media_is_named_from_its_src() {
        let cases = [
            ("shots/scan.png", "", "png", "scan.png"),
            ("/abs/path/demo.mov", "", "mov", "demo.mov"),
            ("https://example.com/a/b/clip.mp4?token=1#t=3", "", "mp4", "clip.mp4"),
            ("https://example.com/a/", "Chart", "png", "Chart.png"),
            ("https://example.com", "", "png", "media.png"),
            ("data:image/png;base64,AAAA", "the chart", "png", "the chart.png"),
            ("data:image/png;base64,AAAA", "", "png", "media.png"),
            ("data:image/png;base64,AAAA", "a/b", "png", "a_b.png"),
            ("chart.jpg", "", "png", "chart.png"),
            ("photo.JPEG", "", "jpg", "photo.JPEG"),
            ("rec.m4v", "", "mp4", "rec.m4v"),
            ("voice.opus", "", "ogg", "voice.opus"),
            ("talk.webm", "", "weba", "talk.webm"),
            ("chart", "", "png", "chart.png"),
            ("v1.2", "", "png", "v1.2.png"),
            ("%E7%94%BB%E5%83%8F.png", "", "png", "画像.png"),
            ("dir/a%20b.wav", "", "wav", "a b.wav"),
            ("C:x.png", "", "png", "C_x.png"),
        ];
        for (src, alt, ext, want) in cases {
            assert_eq!(media_name(src, alt, ext), want, "{src} {alt:?}");
        }
        assert_eq!(report_media_of("shots/a%20b.png"), json!({ "src": "shots/a b.png" }));
        assert_eq!(report_media_of("https://x.test/a%20b.png?q=1"), json!({ "src": "https://x.test/a%20b.png?q=1" }));
        assert_eq!(report_media_of("data:image/png;base64,AAAA"), json!({ "embedded": true }));
    }

    #[test]
    fn network_and_data_are_read_as_the_report_reads_them() {
        use report_core::classify::{classify, Source};
        for src in ["https://x.test/a.png", "HTTP://x.test/a.png", "https:x%20y.png", "Https:/a.png", "data:image/png,AA", "DATA:image/png,AA", "file:///a.png", "a.png", "C:x.png"] {
            let source = classify(src, "/r", None, false);
            assert_eq!(is_network(src), matches!(source, Source::Remote(_)), "{src}");
            assert_eq!(is_data(src), matches!(source, Source::Data { .. }), "{src}");
        }
        assert_eq!(report_media_of("https:x%20y.png"), json!({ "src": "https:x%20y.png" }));
    }

    #[test]
    fn media_entries_fall_back_to_images_json_when_media_json_has_no_list() {
        let dir = tmp("entries");
        assert_eq!(read_media_entries(&dir), None);
        fs::write(dir.join("images.json"), r#"{"images":[{"file":"1.png"}]}"#).unwrap();
        fs::write(dir.join("media.json"), r#"{"other":1}"#).unwrap();
        assert_eq!(read_media_entries(&dir), Some(vec![json!({ "file": "1.png" })]));
        fs::write(dir.join("media.json"), r#"{"media":[{"file":"2.mov"}]}"#).unwrap();
        assert_eq!(read_media_entries(&dir), Some(vec![json!({ "file": "2.mov" })]));
    }

    #[test]
    fn only_a_copy_the_report_has_is_attached_from_its_media() {
        let dir = tmp("media");
        let report = dir.join("report");
        fs::create_dir_all(report.join("media")).unwrap();
        fs::write(report.join("media/1.png"), b"png!").unwrap();
        fs::write(report.join("media/2.mp4"), b"mp4").unwrap();
        fs::write(dir.join("secret.png"), b"secret").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(dir.join("secret.png"), report.join("media/3.png")).unwrap();
        let media = json!({ "v": 1, "media": [
            { "src": "shots/scan.png", "file": "1.png", "kind": "image", "type": "image/png", "bytes": 4 },
            { "src": "data:video/mp4;base64,AA", "file": "2.mp4", "kind": "video", "type": "video/mp4", "bytes": 3 },
            { "src": "link.png", "file": "3.png", "kind": "image", "type": "image/png", "bytes": 6 },
            { "src": "gone.png", "failed": "missing" }
        ]});
        fs::write(report.join("media.json"), media.to_string()).unwrap();
        fs::write(report.join("media/4.png"), b"not in media.json").unwrap();
        let to = dir.join("to");
        for bad in ["../secret.png", "a/1.png", "1.png/..", "4.png", "3.png", "1.exe", "", "1.png.tmp", "x.png"] {
            let (planned, jobs) = plan_media(&report, &to, bad, "", 0, LIMITS);
            assert!(planned.is_empty() && jobs.is_empty(), "{bad} was attached");
        }
        let (planned, jobs) = plan_media(&report, &to, "1.png", "", 0, LIMITS);
        assert_eq!(
            planned,
            vec![Planned::Accepted {
                id: "scan.png".into(),
                name: "scan.png".into(),
                bytes: 4,
                kind: Some("image/png".into()),
                dir: None,
                report_media: Some(json!({ "src": "shots/scan.png" })),
            }]
        );
        assert_eq!(jobs, vec![(report.join("media/1.png"), "scan.png".to_string())]);
        let (again, _) = plan_media(&report, &to, "1.png", "", 0, LIMITS);
        assert!(matches!(&again[0], Planned::Accepted { id, .. } if id == "scan (2).png"), "{again:?}");
        let (video, _) = plan_media(&report, &to, "2.mp4", "the demo", 0, LIMITS);
        assert!(
            matches!(&video[0], Planned::Accepted { id, report_media: Some(m), .. } if id == "the demo.mp4" && *m == json!({ "embedded": true })),
            "{video:?}"
        );
        let mut entry = json!({ "src": "shots/scan.png", "file": "1.png" });
        with_name(&mut entry);
        assert_eq!(entry["name"], "scan.png");
        let mut embedded = json!({ "src": "data:image/png;base64,AA", "file": "1.png" });
        with_name(&mut embedded);
        assert!(embedded.get("name").is_none());
        #[cfg(unix)]
        {
            let linked = dir.join("linked");
            fs::create_dir_all(&linked).unwrap();
            fs::copy(report.join("media.json"), linked.join("media.json")).unwrap();
            std::os::unix::fs::symlink(report.join("media"), linked.join("media")).unwrap();
            let (planned, _) = plan_media(&linked, &to, "1.png", "", 0, LIMITS);
            assert!(planned.is_empty(), "a media folder that is a link was followed");
        }
    }

    /// What the report:// scheme serves and what is attached from the report are found the same way
    #[test]
    fn a_copy_is_found_only_as_a_plain_file_in_a_real_folder() {
        let dir = tmp("media-path");
        let report = dir.join("report");
        fs::create_dir_all(report.join("media")).unwrap();
        fs::create_dir_all(report.join("images")).unwrap();
        fs::write(report.join("media/1.png"), b"new").unwrap();
        fs::write(report.join("images/1.png"), b"old").unwrap();
        fs::write(report.join("images/2.png"), b"old only").unwrap();
        assert_eq!(report_media_path(&report, "1.png"), Some(report.join("media/1.png")));
        assert_eq!(report_media_path(&report, "2.png"), Some(report.join("images/2.png")));
        assert_eq!(report_media_path(&report, "3.png"), None);
        #[cfg(unix)]
        {
            let outside = dir.join("outside");
            fs::create_dir_all(&outside).unwrap();
            fs::write(outside.join("4.png"), b"outside").unwrap();
            fs::write(dir.join("secret.png"), b"secret").unwrap();
            std::os::unix::fs::symlink(dir.join("secret.png"), report.join("media/5.png")).unwrap();
            assert_eq!(report_media_path(&report, "5.png"), None, "a copy that is a link was followed");
            let linked = dir.join("linked");
            fs::create_dir_all(&linked).unwrap();
            std::os::unix::fs::symlink(&outside, linked.join("media")).unwrap();
            assert_eq!(report_media_path(&linked, "4.png"), None, "a media folder that is a link was followed");
        }
    }

    #[test]
    fn the_picker_kind_comes_from_the_source() {
        assert_eq!(PickKind::of(&json!({ "pick": true })), Some(PickKind::Any));
        assert_eq!(PickKind::of(&json!({ "pick": "files" })), Some(PickKind::Files));
        assert_eq!(PickKind::of(&json!({ "pick": "folders" })), Some(PickKind::Folders));
        assert_eq!(PickKind::of(&json!({ "pick": "/etc" })), None);
        assert_eq!(PickKind::of(&json!({ "pick": false })), None);
        assert_eq!(PickKind::of(&json!({ "clipboard": true })), None);
    }

    #[test]
    fn names_clash_with_a_number_before_the_extension() {
        let taken = |set: &'static [&'static str]| move |n: &str| set.contains(&n);
        assert_eq!(unique_name("a.png", taken(&[])), "a.png");
        assert_eq!(unique_name("a.png", taken(&["a.png"])), "a (2).png");
        assert_eq!(unique_name("a.png", taken(&["a.png", "a (2).png"])), "a (3).png");
        assert_eq!(unique_name("logs", taken(&["logs"])), "logs (2)");
        assert_eq!(unique_name(".env", taken(&[".env"])), ".env (2)");
        assert_eq!(unique_name("a.tar.gz", taken(&["a.tar.gz"])), "a.tar (2).gz");
        assert_eq!(safe_name("/x/y/shot.png"), "shot.png");
        assert_eq!(safe_name(".."), "file");
        assert_eq!(safe_name(""), "file");
        assert_eq!(safe_name("a/b"), "b");
        assert_eq!(safe_name("C:x.png"), "C_x.png");
        assert_eq!(safe_name("a.txt:stream"), "a.txt_stream");
        assert_eq!(safe_name("CON"), "_CON");
        assert_eq!(safe_name("nul.txt"), "_nul.txt");
        assert_eq!(safe_name("com1.log"), "_com1.log");
        assert_eq!(safe_name("console.log"), "console.log");
        assert_eq!(safe_name("com10.log"), "com10.log");
        assert_eq!(header_text("%E3%81%82.png"), "あ.png");
        assert_eq!(header_text("a%2Fb.png"), "a/b.png");
        assert_eq!(header_text("%E3%81%82%zz.png"), "%E3%81%82%zz.png");
        assert_eq!(header_text("a%ff.png"), "a%ff.png");
        assert_eq!(header_text("a%"), "a%");
    }

    // The report's limit is counted from what this run accepted too, not only from what the page says it has
    #[test]
    fn the_limit_counts_what_was_accepted_whatever_the_page_says() {
        let dir = tmp("kept");
        let small = Limits { file: 10, report: 12 };
        assert!(matches!(write_bytes(&dir, "a.png", "image/png", b"12345678", 0, small), Planned::Accepted { .. }));
        // The page says it has nothing: still refused, 8 are kept
        assert_eq!(write_bytes(&dir, "b.png", "image/png", b"12345", 0, small), Planned::Refused { name: "b.png".into(), failed: "total" });
        fs::write(dir.join("c.txt"), "12345").unwrap();
        let (planned, _) = plan(&dir.join("to"), &[dir.join("c.txt")], 0, small);
        assert!(matches!(planned[0], Planned::Accepted { .. }), "another folder has its own count");
        // Gone from the folder, it no longer counts
        fs::remove_file(dir.join("a.png")).unwrap();
        assert!(matches!(write_bytes(&dir, "b.png", "image/png", b"12345", 0, small), Planned::Accepted { .. }));
    }

    #[test]
    fn only_a_name_in_the_folder_is_an_id() {
        for ok in ["a.png", "a (2).png", "logs", ".env", "a.png.part", "sent.json.part"] {
            assert!(is_attachment_id(ok), "{ok}");
        }
        for bad in ["", ".", "..", "../x", "a/b", "a\\b", "sent.json", ".copying", "C:x", "a:b", "CON", "lpt1.txt", "a\0b"] {
            assert!(!is_attachment_id(bad), "{bad}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn what_is_attached_is_measured_before_it_is_copied() {
        let dir = tmp("measure");
        let small = Limits { file: 10, report: 25 };
        fs::write(dir.join("a.txt"), "12345").unwrap();
        fs::write(dir.join("big.bin"), "12345678901").unwrap();
        let folder = dir.join("folder");
        fs::create_dir_all(folder.join("sub")).unwrap();
        fs::write(folder.join("x.txt"), "123").unwrap();
        fs::write(folder.join("sub/y.txt"), "4567").unwrap();
        std::os::unix::fs::symlink(&folder, folder.join("sub/loop")).unwrap();
        std::os::unix::fs::symlink(dir.join("a.txt"), folder.join("link.txt")).unwrap();
        std::os::unix::fs::symlink(dir.join("nothing"), folder.join("dangling")).unwrap();
        // Links inside the folder are followed only when they lead inside it: link.txt (to a.txt beside the folder) is
        // left out, these two are counted
        std::os::unix::fs::symlink(folder.join("x.txt"), folder.join("inside.txt")).unwrap();
        std::os::unix::fs::symlink(folder.join("sub"), folder.join("inside-dir")).unwrap();
        let _socket = std::os::unix::net::UnixListener::bind(folder.join("s.sock")).unwrap();

        assert_eq!(measure(&dir.join("a.txt"), small), Ok(Measured { bytes: 5, files: 1, dir: false }));
        assert_eq!(measure(&dir.join("big.bin"), small), Err("too-large"));
        assert_eq!(measure(&dir.join("missing"), small), Err("unreadable"));
        assert_eq!(measure(&folder, small), Ok(Measured { bytes: 10, files: 3, dir: true }));
        assert_eq!(measure(&folder, Limits { file: 10, report: 8 }), Err("total"));

        let to = dir.join("to");
        let (planned, jobs) = plan(&to, &[dir.join("a.txt"), dir.join("a.txt"), dir.join("big.bin"), folder.clone()], 15, small);
        assert_eq!(
            planned,
            vec![
                Planned::Accepted { id: "a.txt".into(), name: "a.txt".into(), bytes: 5, kind: Some("text/plain".into()), dir: None, report_media: None },
                Planned::Accepted { id: "a (2).txt".into(), name: "a (2).txt".into(), bytes: 5, kind: Some("text/plain".into()), dir: None, report_media: None },
                Planned::Refused { name: "big.bin".into(), failed: "too-large" },
                Planned::Refused { name: "folder".into(), failed: "total" },
            ]
        );
        assert_eq!(jobs.len(), 2);
        assert!(to.join(".copying/a.txt").exists() && to.join(".copying/a (2).txt").exists());
    }

    // Several files attached at once are copied one after another on one thread; the window asks every second how
    // each is, and must not take one still waiting its turn as failed
    #[cfg(unix)]
    #[test]
    fn a_copy_waiting_its_turn_reads_as_copying() {
        let dir = tmp("queue");
        let folder = dir.join("folder");
        fs::create_dir_all(folder.join("sub")).unwrap();
        fs::write(folder.join("sub/x.txt"), "123").unwrap();
        fs::write(dir.join("b.txt"), "45").unwrap();
        let to = dir.join("to");
        let (_, jobs) = plan(&to, &[folder.clone(), dir.join("b.txt")], 0, LIMITS);
        assert_eq!(jobs.iter().map(|(_, n)| n.as_str()).collect::<Vec<_>>(), ["folder", "b.txt"]);
        let states = || (copy_state(&to, "folder"), copy_state(&to, "b.txt"));
        assert_eq!(states(), ("copying", "copying"), "before the thread starts");

        let mut events = Vec::new();
        let (src, name) = &jobs[0];
        copy_one("r", &to, src, name, &mut |e, p| events.push((e.to_string(), p)));
        assert_eq!(states(), ("done", "copying"), "the second still waits its turn");
        let (src, name) = &jobs[1];
        copy_one("r", &to, src, name, &mut |e, p| events.push((e.to_string(), p)));
        assert_eq!(states(), ("done", "done"));
        let ends: Vec<_> = events.iter().filter(|(e, _)| e != "report-attach-progress").collect();
        assert_eq!(
            ends,
            [&("report-attach-done".to_string(), json!({ "id": "folder" })), &("report-attach-done".to_string(), json!({ "id": "b.txt" }))]
        );
        assert_eq!(fs::read_to_string(to.join("folder/sub/x.txt")).unwrap(), "123");
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_is_copied_whole_and_a_cancelled_copy_stops() {
        let dir = tmp("copy");
        let folder = dir.join("folder");
        fs::create_dir_all(folder.join("sub")).unwrap();
        fs::write(folder.join("x.txt"), "123").unwrap();
        fs::write(folder.join("sub/y.txt"), "4567").unwrap();
        std::os::unix::fs::symlink(&folder, folder.join("sub/loop")).unwrap();
        let dst = dir.join("dst");
        let mut copied = 0;
        copy_tree(&folder, &dst, &mut Seen::default(), &|| false, &mut |n| copied += n).unwrap();
        assert_eq!(copied, 7);
        assert_eq!(fs::read_to_string(dst.join("sub/y.txt")).unwrap(), "4567");
        assert!(!dst.join("sub/loop").exists());
        fs::remove_dir_all(&dst).ok();

        // A link inside the folder to somewhere outside it is not copied (a checkout with `docs -> ~/.ssh`)
        let secrets = dir.join("secrets");
        fs::create_dir_all(&secrets).unwrap();
        fs::write(secrets.join("key"), "private").unwrap();
        std::os::unix::fs::symlink(&secrets, folder.join("docs")).unwrap();
        std::os::unix::fs::symlink(secrets.join("key"), folder.join("key")).unwrap();
        copy_tree(&folder, &dst, &mut Seen::default(), &|| false, &mut |_| {}).unwrap();
        assert!(!dst.join("docs").exists() && !dst.join("key").exists());
        assert_eq!(fs::read_to_string(dst.join("x.txt")).unwrap(), "123");
        // Attached by itself, a link is still followed (R14)
        let mut seen = Seen::default();
        copy_tree(&folder.join("docs"), &dir.join("docs-copy"), &mut seen, &|| false, &mut |_| {}).unwrap();
        assert_eq!(fs::read_to_string(dir.join("docs-copy/key")).unwrap(), "private");
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(fs::metadata(dst.join("x.txt")).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(fs::metadata(&dst).unwrap().permissions().mode() & 0o777, 0o700);
        let stopped = copy_tree(&folder.join("x.txt"), &dir.join("c.txt"), &mut Seen::default(), &|| true, &mut |_| {});
        assert_eq!(stopped, Err("cancelled"));
    }

    #[test]
    fn the_window_can_ask_where_a_copy_is() {
        let dir = tmp("state");
        fs::create_dir(dir.join(".copying")).unwrap();
        fs::write(dir.join(".copying/a.png"), "").unwrap();
        fs::write(dir.join("d.png.part"), "x").unwrap();
        fs::write(dir.join("b.png"), "x").unwrap();
        fs::create_dir(dir.join("logs")).unwrap();
        assert_eq!(copy_state(&dir, "a.png"), "copying");
        assert_eq!(copy_state(&dir, "b.png"), "done");
        assert_eq!(copy_state(&dir, "logs"), "done");
        assert_eq!(copy_state(&dir, "c.png"), "gone");
        assert_eq!(copy_state(&dir, "d.png.part"), "done");
    }

    #[test]
    fn pasted_bytes_are_written_under_a_free_name() {
        let dir = tmp("bytes");
        let small = Limits { file: 10, report: 12 };
        let first = write_bytes(&dir, "pasted.png", "image/png", b"12345", 0, small);
        let again = write_bytes(&dir, "pasted.png", "", b"12345", 5, small);
        assert_eq!(first, Planned::Accepted { id: "pasted.png".into(), name: "pasted.png".into(), bytes: 5, kind: Some("image/png".into()), dir: None, report_media: None });
        assert!(matches!(again, Planned::Accepted { ref id, .. } if id == "pasted (2).png"));
        assert_eq!(write_bytes(&dir, "a", "", b"12345678901", 0, small), Planned::Refused { name: "a".into(), failed: "too-large" });
        assert_eq!(write_bytes(&dir, "a", "", b"12345", 10, small), Planned::Refused { name: "a".into(), failed: "total" });
        assert_eq!(fs::read(dir.join("pasted (2).png")).unwrap(), b"12345");
    }

    #[test]
    fn the_send_gives_paths_and_deletes_what_it_does_not_name() {
        let dir = tmp("send");
        for n in ["kept.png", "removed.txt", "note.pdf"] {
            fs::write(dir.join(n), "x").unwrap();
        }
        let mut result = json!({
            "status": "sent",
            "comments": [
                { "quote": "q", "comment": "c", "attachments": [{ "id": "kept.png", "name": "kept.png", "bytes": 1 }, { "id": "../evil", "name": "x", "bytes": 1 }] },
                { "quote": "q2", "comment": "c2", "attachments": [{ "id": "gone.png", "name": "gone.png", "bytes": 1 }] }
            ],
            "note": "",
            "noteAttachments": [{ "id": "note.pdf", "name": "note.pdf", "bytes": 1, "type": "application/pdf" }]
        });
        send_all(&dir, &mut result);
        assert_eq!(result["comments"][0]["attachments"][0]["path"], json!(dir.join("kept.png").to_string_lossy()));
        assert!(result["comments"][0]["attachments"][0].get("id").is_none());
        assert_eq!(result["comments"][0]["attachments"].as_array().unwrap().len(), 1);
        assert!(result["comments"][1].get("attachments").is_none());
        assert_eq!(result["noteAttachments"][0]["type"], "application/pdf");
        assert!(!dir.join("removed.txt").exists());
        assert!(dir.join("sent.json").exists() && dir.join("kept.png").exists());

        let empty = tmp("send-empty");
        fs::write(empty.join("a.txt"), "x").unwrap();
        let mut none = json!({ "status": "sent", "comments": [], "note": "n" });
        send_all(&empty, &mut none);
        assert!(!empty.exists());
        assert!(none.get("noteAttachments").is_none());
    }

    // A browser's unfinished download is `x.part`; it reaches the agent like any other file, and the send's own
    // temporary file never writes over a file of the user's
    #[test]
    fn a_file_named_like_a_temporary_one_reaches_the_agent() {
        let dir = tmp("part-name");
        fs::write(dir.join("x.part"), "download").unwrap();
        fs::write(dir.join("sent.json.part"), "mine").unwrap();
        fs::write(dir.join(".copying"), "dot").unwrap();
        let to = dir.join("to");
        let srcs = [dir.join("x.part"), dir.join("sent.json.part"), dir.join(".copying")];
        let (planned, jobs) = plan(&to, &srcs, 0, LIMITS);
        let ids: Vec<_> = planned.iter().map(|p| match p { Planned::Accepted { id, .. } => id.as_str(), _ => "refused" }).collect();
        assert_eq!(ids, ["x.part", "sent.json.part", ".copying (2)"]);
        for (src, name) in &jobs {
            assert_eq!(copy_state(&to, name), "copying");
            copy_one("r", &to, src, name, &mut |_, _| {});
            assert_eq!(copy_state(&to, name), "done");
        }
        let att = |id: &str| json!({ "id": id, "name": id, "bytes": 1 });
        let mut result = json!({ "status": "sent", "note": "", "noteAttachments": [att("x.part"), att("sent.json.part"), att(".copying (2)")] });
        send_all(&to, &mut result);
        let paths: Vec<_> = result["noteAttachments"].as_array().unwrap().iter().map(|a| a["path"].as_str().unwrap().to_string()).collect();
        assert_eq!(paths.len(), 3);
        assert_eq!(fs::read_to_string(to.join("x.part")).unwrap(), "download");
        assert_eq!(fs::read_to_string(to.join("sent.json.part")).unwrap(), "mine");
        assert!(to.join("sent.json").is_file() && !to.join(COPYING).exists());
    }

    // On a case-insensitive disk `.COPYING` is the copies' own folder, so a pasted one gets another name
    #[test]
    fn a_pasted_file_named_like_the_copies_folder_is_kept() {
        let dir = tmp("pasted-copying");
        for wanted in [".COPYING", ".copying"] {
            let to = dir.join(if wanted == ".COPYING" { "upper" } else { "lower" });
            let Planned::Accepted { name, .. } = write_bytes(&to, wanted, "", b"dot", 0, LIMITS) else { panic!("{wanted} refused") };
            assert_ne!(name, COPYING);
            assert!(to.join(COPYING).is_dir());
            assert_eq!(fs::read_to_string(to.join(&name)).unwrap(), "dot");
        }
    }

    #[test]
    fn deleting_now_takes_only_sent_attachments() {
        let dir = tmp("clear");
        for (name, sent) in [("20261203-101500-0a1b2c3d", true), ("20261203-101600-0a1b2c3e", false)] {
            fs::create_dir_all(dir.join(name)).unwrap();
            fs::write(dir.join(name).join("a.png"), "x").unwrap();
            if sent {
                fs::write(dir.join(name).join(SENT_FILE), r#"{"sentAt":1}"#).unwrap();
            }
        }
        assert_eq!(clear_sent(&dir), 1);
        assert!(!dir.join("20261203-101500-0a1b2c3d").exists());
        assert!(dir.join("20261203-101600-0a1b2c3e").join("a.png").exists(), "a report being written keeps its own");
        assert_eq!(clear_sent(&dir.join("missing")), 0);
    }

    #[test]
    fn sent_attachments_are_kept_seven_days() {
        let root = tmp("clean");
        let attachments = root.join("attachments");
        let reports = root.join("reports");
        let day = 24 * 60 * 60 * 1000;
        let now = 100 * day;
        for (name, sent) in [("old", Some(now - 8 * day)), ("new", Some(now - 6 * day)), ("waiting", None), ("crashed", None)] {
            fs::create_dir_all(attachments.join(name)).unwrap();
            if let Some(at) = sent {
                fs::write(attachments.join(name).join(SENT_FILE), json!({ "sentAt": at }).to_string()).unwrap();
            }
        }
        fs::create_dir_all(reports.join("waiting")).unwrap();
        clean(&attachments, &reports, now);
        assert!(!attachments.join("old").exists());
        assert!(attachments.join("new").exists());
        assert!(attachments.join("waiting").exists());
        assert!(!attachments.join("crashed").exists());
    }
}
