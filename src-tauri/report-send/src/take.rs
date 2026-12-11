// Takes a report's images, audio and video when it is sent (docs/design/reports.md "Images (R13)", "Audio and video
// (R13)"): copies the local ones and decodes `data:` ones into the report's `media/`, so the window shows only copies
// in the report's folder; one on the network is left for the app to fetch on the user's button. Files are written as they come, never held whole in memory
use crate::places;
use report_core::classify::{classify, decode, Source};
use report_core::media::{check_one, read_head, Failure, Limits, Sniffed, Totals, HEAD_BYTES};
use report_core::private_fs::{create_private, make_dir};
use report_core::sources::media_sources;
use serde_json::{json, Value};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

pub struct Taken {
    pub entries: Vec<Value>,
}

/// How much of a source the command prints when it says it wasn't taken
const SRC_CHARS: usize = 300;

impl Taken {
    /// The sources not taken and why, in report order (docs/design/reports.md "Mounted disks"): the entries with
    /// `failed`, so one on the network, left for the app, isn't here. A source is text from the report, cut to a length
    pub fn not_taken(&self) -> Vec<Value> {
        self.entries
            .iter()
            .filter(|e| e.get("failed").is_some())
            .map(|e| {
                let src = e["src"].as_str().unwrap_or("");
                let src = match src.char_indices().nth(SRC_CHARS) {
                    Some((at, _)) => format!("{}…", &src[..at]),
                    None => src.to_string(),
                };
                json!({ "src": src, "reason": e["failed"] })
            })
            .collect()
    }
}

enum Loaded {
    Ok { bytes: u64, sniffed: Sniffed },
    Failed(Failure),
}

/// Where local files may come from (RB13): the user's home and the system's temporary folders, each by its real path,
/// and mounted disks outside their system folders, other users' homes and backups (docs/design/reports.md "Mounted
/// disks"). The report's folder only as it is inside one of them: the agent chooses where the report is, so a report
/// put in `/` or `/etc` must not widen what is taken (the feature's security review)
pub struct Allowed {
    roots: Vec<PathBuf>,
    disk_parents: Vec<PathBuf>,
    system_drive: Option<String>,
    /// This computer's name (`COMPUTERNAME`, Windows), so a share on it isn't a disk
    computer: Option<String>,
    user: Option<String>,
}

impl Allowed {
    /// Without a home (HOME unset), only the temporary folders and the disks, with no home of the user's on them
    pub fn new(home: Option<&Path>) -> Self {
        let mut roots: Vec<PathBuf> = home.map(Path::to_path_buf).into_iter().chain([std::env::temp_dir()]).collect();
        if cfg!(unix) {
            roots.push(PathBuf::from("/tmp"));
        }
        for var in ["TMPDIR", "TEMP", "TMP"] {
            if let Some(v) = std::env::var_os(var) {
                roots.push(PathBuf::from(v));
            }
        }
        let user = home.and_then(Path::file_name).map(|n| n.to_string_lossy().into_owned());
        let disk_parents = places::disk_parents(user.as_deref());
        let computer = if cfg!(windows) { std::env::var("COMPUTERNAME").ok().filter(|s| !s.is_empty()) } else { None };
        Allowed { computer, ..Self::with(roots, disk_parents, places::system_drive(), user) }
    }

    /// `roots` are canonicalized here; `disk_parents` must be real paths already
    pub fn with(roots: Vec<PathBuf>, disk_parents: Vec<PathBuf>, system_drive: Option<String>, user: Option<String>) -> Self {
        let roots = roots.into_iter().filter_map(|r| fs::canonicalize(r).ok()).collect();
        Allowed { roots, disk_parents, system_drive, computer: None, user }
    }

    pub fn contains(&self, real: &Path) -> bool {
        if self.roots.iter().any(|r| real.starts_with(r)) {
            return true;
        }
        let on_disk = if cfg!(windows) {
            places::below_windows_disk(&real.to_string_lossy(), self.system_drive.as_deref(), self.computer.as_deref()).map(|(d, b)| (PathBuf::from(d), b))
        } else {
            places::below_disk(real, &self.disk_parents)
        };
        on_disk.is_some_and(|(disk, below)| !places::kept_out(&below, self.user.as_deref(), places::has_os(&disk)))
    }
}

fn load_local(path: &str, part: &Path, limits: &Limits, allowed: &Allowed) -> Loaded {
    let Ok(real) = fs::canonicalize(path) else { return Loaded::Failed(Failure::Missing) };
    if !allowed.contains(&real) {
        return Loaded::Failed(Failure::Outside);
    }
    let Ok(meta) = fs::metadata(&real) else { return Loaded::Failed(Failure::Missing) };
    if !meta.is_file() {
        return Loaded::Failed(Failure::Missing);
    }
    let Ok(head) = fs::File::open(&real).and_then(|mut f| read_head(&mut f)) else { return Loaded::Failed(Failure::Missing) };
    let sniffed = match check_one(&head, meta.len(), limits) {
        Ok(s) => s,
        Err(f) => return Loaded::Failed(f),
    };
    let copied = fs::File::open(&real).and_then(|mut from| {
        let mut to = create_private(part)?;
        std::io::copy(&mut from, &mut to)
    });
    match copied {
        Ok(bytes) => Loaded::Ok { bytes, sniffed },
        Err(_) => Loaded::Failed(Failure::Missing),
    }
}

fn base64_decode(text: &str) -> Option<Vec<u8>> {
    let val = |c: u8| match c {
        b'A'..=b'Z' => Some(c - b'A'),
        b'a'..=b'z' => Some(c - b'a' + 26),
        b'0'..=b'9' => Some(c - b'0' + 52),
        b'+' | b'-' => Some(62),
        b'/' | b'_' => Some(63),
        _ => None,
    };
    let mut out = Vec::with_capacity(text.len() * 3 / 4);
    let (mut acc, mut bits) = (0u32, 0);
    for c in text.bytes().filter(|c| !c.is_ascii_whitespace() && *c != b'=') {
        acc = (acc << 6) | val(c)? as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
    }
    Some(out)
}

fn strict_percent_decode(text: &str) -> Option<Vec<u8>> {
    let decoded = decode(text);
    // decode() leaves the text as it is when an escape is malformed; decodeURIComponent would have thrown
    if decoded == text && text.contains('%') {
        return None;
    }
    Some(decoded.into_bytes())
}

fn load_data(base64: bool, payload: &str, part: &Path, limits: &Limits) -> Loaded {
    let bytes = if base64 { base64_decode(payload) } else { strict_percent_decode(payload) };
    let Some(bytes) = bytes else { return Loaded::Failed(Failure::NotMedia) };
    let sniffed = match check_one(&bytes[..bytes.len().min(HEAD_BYTES)], bytes.len() as u64, limits) {
        Ok(s) => s,
        Err(f) => return Loaded::Failed(f),
    };
    match create_private(part).and_then(|mut f| f.write_all(&bytes)) {
        Ok(()) => Loaded::Ok { bytes: bytes.len() as u64, sniffed },
        Err(_) => Loaded::Failed(Failure::Missing),
    }
}

/// Copies a local or `data:` source into `part`, within the size limits; one on the network isn't taken
fn load(src: &str, i: usize, ctx: &Ctx) -> Loaded {
    let part = ctx.dir.join(format!("{i}.part"));
    match classify(src, &ctx.report_dir, ctx.home.as_deref(), cfg!(windows)) {
        Source::Local(path) => load_local(&path, &part, &ctx.limits, &ctx.allowed),
        Source::Data { base64, payload, .. } => load_data(base64, &payload, &part, &ctx.limits),
        Source::Remote(_) | Source::Unsupported => Loaded::Failed(Failure::Unsupported),
    }
}

struct Ctx {
    dir: PathBuf,
    report_dir: String,
    home: Option<String>,
    limits: Limits,
    allowed: Allowed,
}

fn failure_name(f: Failure) -> Value {
    serde_json::to_value(f).unwrap_or(Value::Null)
}

/// Takes every `![…](…)` of the Markdown into `<folder>/media/`, in report order: a file is kept only if it and the
/// ones kept before it are within the totals. One on the network is not fetched: its entry is `{ src, remote: true }`,
/// and the app fetches it when the user presses the window's button (docs/design/reports.md "Images on the network,
/// fetched by the app on the button (R13)"). The command is allowed as a whole, never per address, so a fetch here
/// would let a report's text send data to any address without the user seeing it
pub fn take_media(markdown: &str, report_dir: &Path, home: Option<&Path>, folder: &Path, limits: Limits) -> std::io::Result<Taken> {
    take_media_from(markdown, report_dir, home, folder, limits, Allowed::new(home))
}

/// `take_media` with the places files may come from given (the tests' fake disks)
pub fn take_media_from(
    markdown: &str,
    report_dir: &Path,
    home: Option<&Path>,
    folder: &Path,
    limits: Limits,
    allowed: Allowed,
) -> std::io::Result<Taken> {
    let sources = media_sources(markdown);
    let mut taken = Taken { entries: Vec::new() };
    if sources.is_empty() {
        return Ok(taken);
    }
    let report_dir_s = report_dir.to_string_lossy().into_owned();
    let home_s = home.map(|h| h.to_string_lossy().into_owned());
    let dir = folder.join("media");
    make_dir(&dir)?;
    let ctx = Ctx { dir: dir.clone(), report_dir: report_dir_s, home: home_s, limits, allowed };
    let (mut totals, mut kept) = (Totals::default(), 0usize);
    for (i, src) in sources.iter().enumerate() {
        if matches!(classify(src, &ctx.report_dir, ctx.home.as_deref(), cfg!(windows)), Source::Remote(_)) {
            taken.entries.push(json!({ "src": src, "remote": true }));
            continue;
        }
        let part = dir.join(format!("{i}.part"));
        let drop_part = || {
            fs::remove_file(&part).ok();
        };
        let (bytes, sniffed) = match load(src, i, &ctx) {
            Loaded::Failed(f) => {
                drop_part();
                taken.entries.push(json!({ "src": src, "failed": failure_name(f) }));
                continue;
            }
            Loaded::Ok { bytes, sniffed } => (bytes, sniffed),
        };
        if let Err(f) = totals.take(bytes, &limits) {
            drop_part();
            taken.entries.push(json!({ "src": src, "failed": failure_name(f) }));
            continue;
        }
        kept += 1;
        let file = format!("{kept}.{}", sniffed.ext);
        fs::rename(&part, dir.join(&file))?;
        taken.entries.push(json!({ "src": src, "file": file, "kind": sniffed.kind, "type": sniffed.mime, "bytes": bytes }));
    }
    Ok(taken)
}

#[cfg(test)]
#[path = "take_tests.rs"]
mod tests;
