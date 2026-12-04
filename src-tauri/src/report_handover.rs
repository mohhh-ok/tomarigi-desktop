// Taking reports in from the hand-over folders: the command writes there when Codex's sandbox can't write the reports
// folder. Everything found there is untrusted input: another process of the user, or a sandboxed agent, can write it
// (docs/design/reports.md "Sending from inside Codex's sandbox (the hand-over folder)")
use crate::private_fs::{self, read_json, write_private};
use report_core::media::{limit_of, of_copy_name, sniff_media, Kind, HEAD_BYTES, LIMITS};
use serde_json::{json, Value};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

const META_MAX: u64 = 64 * 1024;
const REPORT_MAX: u64 = 1024 * 1024;
const MEDIA_JSON_MAX: u64 = 1024 * 1024;
const FIELD_MAX: usize = 4096;
// A folder the command was still writing into when it was killed: no meta.json, left over an hour
const UNSENT_KEEP: Duration = Duration::from_secs(60 * 60);
/// A refused report's answer is kept this long, even when its waiting command is gone or unknown
pub(crate) const REFUSED_KEEP_MS: u64 = 60_000;

/// What became of each entry, for the log
#[derive(Debug, PartialEq)]
pub(crate) enum Outcome {
    Taken(String),
    Dropped { id: String, why: String, refused: bool },
    Removed { id: String, why: &'static str },
}

struct Valid {
    meta: Value,
    pid: u32,
    started_at: String,
    markdown: String,
    media_json: Value,
    files: Vec<(String, fs::File)>,
}

/// Opens a regular file without following a link: the entry must be a file, and the file opened the same one
fn open_regular(path: &Path, max: u64) -> Result<fs::File, String> {
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let before = fs::symlink_metadata(path).map_err(|e| format!("{name}: {e}"))?;
    if !before.file_type().is_file() {
        return Err(format!("{name} isn't a plain file"));
    }
    // Swapped for a link or a FIFO after the check above: a link isn't followed, and opening a FIFO doesn't block the scan
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::custom_flags(&mut options, libc::O_NOFOLLOW | libc::O_NONBLOCK);
    let file = options.open(path).map_err(|e| format!("{name}: {e}"))?;
    let after = file.metadata().map_err(|e| format!("{name}: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if (before.dev(), before.ino()) != (after.dev(), after.ino()) {
            return Err(format!("{name} changed while opened"));
        }
    }
    if !after.is_file() {
        return Err(format!("{name} isn't a plain file"));
    }
    if after.len() > max {
        return Err(format!("{name} is over {max} bytes"));
    }
    Ok(file)
}

fn read_text(path: &Path, max: u64) -> Result<String, String> {
    let mut s = String::new();
    open_regular(path, max)?.take(max + 1).read_to_string(&mut s).map_err(|e| format!("{}: {e}", path.display()))?;
    if s.len() as u64 > max {
        return Err(format!("{} is over {max} bytes", path.display()));
    }
    Ok(s)
}

/// The waiting command named by a meta.json, when it can be read: (pid, start time)
fn waiter_of(meta: &Value) -> Option<(u32, String)> {
    let pid = meta["waiter"]["pid"].as_u64().filter(|p| *p > 0 && *p <= u64::from(u32::MAX))? as u32;
    Some((pid, meta["waiter"]["startedAt"].as_str().unwrap_or("").to_string()))
}

fn check_meta(meta: &Value, id: &str) -> Result<(), String> {
    if meta["v"] != 1 || meta["id"] != id || meta["handover"] != true {
        return Err("meta.json isn't one the command writes".into());
    }
    if !matches!(meta["agent"].as_str(), Some("claude" | "codex")) {
        return Err("meta.json names no agent".into());
    }
    if waiter_of(meta).is_none() {
        return Err("meta.json names no waiting command".into());
    }
    for k in ["sessionId", "cwd", "source", "realSource", "title"] {
        match &meta[k] {
            Value::Null => {}
            Value::String(s) if s.len() <= FIELD_MAX => {}
            _ => return Err(format!("meta.json's {k} isn't a short text")),
        }
    }
    if !meta["sentAt"].is_u64() {
        return Err("meta.json has no time".into());
    }
    Ok(())
}

/// The media files `media.json` names, checked as the command would have taken them: a name it writes, a plain file,
/// what its bytes say it is, and within the limits one by one and in all
fn check_media(folder: &Path, media_json: &Value) -> Result<Vec<(String, fs::File)>, String> {
    if media_json["v"] != 1 || !media_json["media"].is_array() {
        return Err("media.json isn't one the command writes".into());
    }
    let mut files = Vec::new();
    let (mut images, mut total) = (0u64, 0u64);
    for entry in media_json["media"].as_array().into_iter().flatten() {
        let Some(name) = entry.get("file") else { continue };
        let name = name.as_str().ok_or("a media name isn't text")?;
        let mime = of_copy_name(name).ok_or_else(|| format!("{name} isn't a name the command writes"))?;
        if entry["type"] != mime {
            return Err(format!("{name}'s type isn't {mime}"));
        }
        let media_dir = folder.join("media");
        let dir_meta = fs::symlink_metadata(&media_dir).map_err(|e| format!("media: {e}"))?;
        if !dir_meta.is_dir() {
            return Err("media isn't a plain folder".into());
        }
        let mut file = open_regular(&media_dir.join(name), LIMITS.media_bytes)?;
        let len = file.metadata().map_err(|e| e.to_string())?.len();
        let mut head = vec![0u8; HEAD_BYTES.min(len as usize)];
        file.read_exact(&mut head).map_err(|e| format!("{name}: {e}"))?;
        let sniffed = sniff_media(&head).filter(|s| s.mime == mime).ok_or_else(|| format!("{name} isn't what its name says"))?;
        if len > limit_of(sniffed, &LIMITS) {
            return Err(format!("{name} is over its limit"));
        }
        if sniffed.kind == Kind::Image {
            images += len;
        }
        total += len;
        if images > LIMITS.images_total_bytes || total > LIMITS.total_bytes {
            return Err("the media are over the limits in all".into());
        }
        files.push((name.to_string(), file));
    }
    Ok(files)
}

fn check(folder: &Path, id: &str) -> Result<Valid, (String, Option<(u32, String)>)> {
    let meta: Value = read_text(&folder.join("meta.json"), META_MAX)
        .and_then(|t| serde_json::from_str(&t).map_err(|e| format!("meta.json: {e}")))
        .map_err(|e| (e, None))?;
    let waiter = waiter_of(&meta);
    let fail = |e: String| (e, waiter.clone());
    check_meta(&meta, id).map_err(fail)?;
    let markdown = read_text(&folder.join("report.md"), REPORT_MAX).map_err(fail)?;
    let media_json: Value = read_text(&folder.join("media.json"), MEDIA_JSON_MAX)
        .and_then(|t| serde_json::from_str(&t).map_err(|e| format!("media.json: {e}")))
        .map_err(fail)?;
    let files = check_media(folder, &media_json).map_err(fail)?;
    let (pid, started_at) = waiter.clone().expect("checked by check_meta");
    Ok(Valid { meta, pid, started_at, markdown, media_json, files })
}

fn copy_in(v: Valid, to: &Path, start_of: &dyn Fn(u32) -> Option<String>) -> std::io::Result<()> {
    private_fs::make_dir(&to.join("media"))?;
    let (mut images, mut total) = (0u64, 0u64);
    for (name, mut file) in v.files {
        use std::io::Seek;
        file.seek(std::io::SeekFrom::Start(0))?;
        let dest = to.join("media").join(&name);
        let mut out = private_fs::create_options().write(true).truncate(true).open(&dest)?;
        std::io::copy(&mut file.take(LIMITS.media_bytes + 1), &mut out)?;
        out.flush()?;
        drop(out);
        // The source may have been rewritten since it was checked: the copy is checked again, as it is what is shown
        let mime = of_copy_name(&name).unwrap_or("");
        let mut copied = fs::File::open(&dest)?;
        let len = copied.metadata()?.len();
        let mut head = vec![0u8; HEAD_BYTES.min(len as usize)];
        copied.read_exact(&mut head)?;
        let sniffed = sniff_media(&head).filter(|s| s.mime == mime && len <= limit_of(*s, &LIMITS));
        let Some(sniffed) = sniffed else {
            return Err(std::io::Error::other(format!("{name} changed after it was checked")));
        };
        if sniffed.kind == Kind::Image {
            images += len;
        }
        total += len;
        if images > LIMITS.images_total_bytes || total > LIMITS.total_bytes {
            return Err(std::io::Error::other("the media grew over the limits in all after they were checked"));
        }
    }
    write_private(&to.join("media.json"), &v.media_json.to_string())?;
    write_private(&to.join("report.md"), &v.markdown)?;
    let mut meta = v.meta;
    let started = if v.started_at.is_empty() { start_of(v.pid).unwrap_or_default() } else { v.started_at };
    meta["waiter"] = json!({ "pid": v.pid, "startedAt": started });
    meta["handover"] = json!(true);
    write_private(&to.join("meta.json"), &meta.to_string())
}

/// The same file sent again from the same session replaces the older one (R10), as the command does for a send it
/// writes into the reports folder itself. Only an older report that came through a hand-over folder too: a sandboxed
/// agent can read the reports folder, and must not be able to end another session's report sent the usual way by
/// copying its fields; an empty session or file never matches
fn replace_older(reports: &Path, id: &str, meta: &Value) {
    let named = |v: &Value| v.as_str().is_some_and(|s| !s.is_empty());
    if !named(&meta["sessionId"]) || !named(&meta["realSource"]) {
        return;
    }
    let Ok(names) = fs::read_dir(reports) else { return };
    for e in names.flatten() {
        if e.file_name().to_string_lossy() == id {
            continue;
        }
        let Some(m) = read_json(&e.path().join("meta.json")) else { continue };
        if m["handover"] != true
            || m["agent"] != meta["agent"]
            || m["sessionId"] != meta["sessionId"]
            || m["realSource"] != meta["realSource"]
        {
            continue;
        }
        if e.path().join("result.json").exists() {
            continue;
        }
        write_private(&e.path().join("result.json"), &json!({ "status": "replaced" }).to_string()).ok();
    }
}

/// Answers a dropped report's command, so it doesn't wait for ever: `result.json` (first) and a `meta.json` naming its
/// waiter, which the scan reads to delete it once the command has gone
fn refuse(reports: &Path, id: &str, why: &str, waiter: Option<(u32, String)>, now: u64) -> bool {
    let to = reports.join(id);
    if to.exists() || private_fs::make_dir(&to).is_err() {
        return false;
    }
    let result = json!({
        "status": "error",
        "reason": "refused",
        "message": format!("Tomarigi couldn't take the report ({why}). Tell the user so in one line, and write the reply in the conversation."),
    });
    let (pid, started) = waiter.unwrap_or((0, String::new()));
    let ok = write_private(&to.join("result.json"), &result.to_string()).is_ok();
    write_private(&to.join("meta.json"), &json!({ "handover": true, "refusedAt": now, "waiter": { "pid": pid, "startedAt": started } }).to_string()).ok();
    ok
}

/// Takes in what is in one hand-over folder: each report checked, copied into the reports folder with its waiter's start
/// time, and removed from the hand-over folder; what fails or whose command looks gone is removed too, and answered
/// `refused` first, so the command never sees neither and writes it again
pub(crate) fn take_in(
    handover: &Path,
    reports: &Path,
    now: u64,
    alive: &dyn Fn(u32, &str) -> bool,
    start_of: &dyn Fn(u32) -> Option<String>,
) -> Vec<Outcome> {
    let mut out = Vec::new();
    let Ok(entries) = fs::read_dir(handover) else { return out };
    for e in entries.flatten() {
        let path = e.path();
        let id = e.file_name().to_string_lossy().into_owned();
        let Ok(m) = fs::symlink_metadata(&path) else { continue };
        if !crate::reports::is_report_id(&id) || !m.is_dir() {
            private_fs::remove_entry(&path).ok();
            out.push(Outcome::Removed { id, why: "not a report's folder" });
            continue;
        }
        if fs::symlink_metadata(path.join("meta.json")).is_err() {
            let old = m.modified().ok().and_then(|t| t.elapsed().ok()).is_some_and(|age| age > UNSENT_KEEP);
            if old {
                fs::remove_dir_all(&path).ok();
                out.push(Outcome::Removed { id, why: "never sent" });
            }
            continue;
        }
        match check(&path, &id) {
            Ok(v) => {
                // Answered all the same: where the app can't see the command's process, a command that looks gone may
                // still wait, and would write the report again
                if !alive(v.pid, &v.started_at) {
                    let why = "its command is gone".to_string();
                    let refused = refuse(reports, &id, &why, Some((v.pid, v.started_at)), now);
                    fs::remove_dir_all(&path).ok();
                    out.push(Outcome::Dropped { id, why, refused });
                    continue;
                }
                let to = reports.join(&id);
                if to.exists() {
                    fs::remove_dir_all(&path).ok();
                    out.push(Outcome::Dropped { id, why: "already in the reports folder".into(), refused: false });
                    continue;
                }
                let meta = v.meta.clone();
                match copy_in(v, &to, start_of) {
                    Ok(()) => {
                        replace_older(reports, &id, &meta);
                        fs::remove_dir_all(&path).ok();
                        out.push(Outcome::Taken(id));
                    }
                    // Not left to be tried again on every scan (a full disk, say) while its command waits: answered
                    Err(err) => {
                        fs::remove_dir_all(&to).ok();
                        let why = format!("couldn't copy it: {err}");
                        let refused = refuse(reports, &id, &why, waiter_of(&meta), now);
                        fs::remove_dir_all(&path).ok();
                        out.push(Outcome::Dropped { id, why, refused });
                    }
                }
            }
            Err((why, waiter)) => {
                let refused = refuse(reports, &id, &why, waiter, now);
                fs::remove_dir_all(&path).ok();
                out.push(Outcome::Dropped { id, why, refused });
            }
        }
    }
    out
}

/// Whether an answered report that came through a hand-over folder can be deleted: its command can't delete it, so the
/// app does once the command has gone (and, refused, not before a while has passed)
pub(crate) fn answered_and_done(meta: &Value, now: u64, alive: &dyn Fn(u32, &str) -> bool) -> bool {
    if meta["handover"] != true {
        return false;
    }
    // A refused one is kept a while even when its command looks gone: one the app can't see may still be waiting
    let refused_at = meta["refusedAt"].as_u64();
    let kept_long_enough = refused_at.is_none_or(|at| now.saturating_sub(at) > REFUSED_KEEP_MS);
    match waiter_of(meta) {
        Some((pid, started)) => kept_long_enough && !alive(pid, &started),
        None => refused_at.is_some() && kept_long_enough,
    }
}

/// The hand-over folders of this build that pass the check (made when missing). One that doesn't is logged once
pub(crate) fn folders(identifier: &str, logged: &mut std::collections::HashSet<PathBuf>) -> Vec<PathBuf> {
    let mut found = Vec::new();
    for c in report_core::handover::candidates(identifier) {
        match report_core::handover::ready(&c, true) {
            Ok(d) => found.push(d),
            Err(why) => {
                if logged.insert(c.dir.clone()) {
                    crate::append_log(&format!("[reports] hand-over folder {} isn't this user's own: not used ({why})", c.dir.display()));
                }
            }
        }
    }
    found
}

#[cfg(all(test, unix))]
#[path = "report_handover_tests.rs"]
mod tests;
