// Takes a report's images, audio and video when it is sent (docs/design/reports.md "Images (R13)", "Audio and video
// (R13)"): copies the local ones and decodes `data:` ones into the report's `media/`, so the window shows only copies
// in the report's folder; one on the network is left for the app to fetch on the user's button. Files are written as they come, never held whole in memory
use report_core::classify::{classify, decode, Source};
use report_core::media::{limit_of, sniff_media, too_large, Failure, Kind, Limits, Sniffed, HEAD_BYTES};
use report_core::sources::media_sources;
use serde_json::{json, Value};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

pub struct Taken {
    pub entries: Vec<Value>,
}

enum Loaded {
    Ok { bytes: u64, sniffed: Sniffed },
    Failed(Failure),
}

/// Where local files may come from (RB13): the user's home and the system's temporary folders, each by its real path.
/// The report's folder only as it is inside one of them: the agent chooses where the report is, so a report put in
/// `/` or `/etc` must not widen what is taken (the feature's security review)
pub struct Allowed(Vec<PathBuf>);

impl Allowed {
    pub fn new(home: &Path) -> Self {
        let mut roots: Vec<PathBuf> = vec![home.to_path_buf(), std::env::temp_dir()];
        if cfg!(unix) {
            roots.push(PathBuf::from("/tmp"));
        }
        for var in ["TMPDIR", "TEMP", "TMP"] {
            if let Some(v) = std::env::var_os(var) {
                roots.push(PathBuf::from(v));
            }
        }
        Allowed(roots.into_iter().filter_map(|r| fs::canonicalize(r).ok()).collect())
    }

    pub fn contains(&self, real: &Path) -> bool {
        self.0.iter().any(|r| real.starts_with(r))
    }
}

fn private_file(path: &Path) -> std::io::Result<fs::File> {
    let mut o = fs::OpenOptions::new();
    o.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
    o.open(path)
}

fn read_head(path: &Path) -> std::io::Result<Vec<u8>> {
    let mut f = fs::File::open(path)?;
    let mut buf = vec![0; HEAD_BYTES];
    let mut n = 0;
    while n < HEAD_BYTES {
        let got = f.read(&mut buf[n..])?;
        if got == 0 {
            break;
        }
        n += got;
    }
    buf.truncate(n);
    Ok(buf)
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
    let Ok(head) = read_head(&real) else { return Loaded::Failed(Failure::Missing) };
    let Some(sniffed) = sniff_media(&head) else { return Loaded::Failed(Failure::NotMedia) };
    if meta.len() > limit_of(sniffed, limits) {
        return Loaded::Failed(too_large(Some(sniffed)));
    }
    let copied = fs::File::open(&real).and_then(|mut from| {
        let mut to = private_file(part)?;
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
    let Some(sniffed) = sniff_media(&bytes[..bytes.len().min(HEAD_BYTES)]) else { return Loaded::Failed(Failure::NotMedia) };
    if bytes.len() as u64 > limit_of(sniffed, limits) {
        return Loaded::Failed(too_large(Some(sniffed)));
    }
    match private_file(part).and_then(|mut f| f.write_all(&bytes)) {
        Ok(()) => Loaded::Ok { bytes: bytes.len() as u64, sniffed },
        Err(_) => Loaded::Failed(Failure::Missing),
    }
}

/// Downloads into `part`, cut past the size limits. `is_image` is set once the first bytes say image, so the caller
/// cuts it at the image time instead of the audio and video time
fn load(src: &str, i: usize, ctx: &Ctx) -> Loaded {
    let part = ctx.dir.join(format!("{i}.part"));
    match classify(src, &ctx.report_dir, &ctx.home, cfg!(windows)) {
        Source::Local(path) => load_local(&path, &part, &ctx.limits, &ctx.allowed),
        Source::Data { base64, payload, .. } => load_data(base64, &payload, &part, &ctx.limits),
        Source::Remote(_) | Source::Unsupported => Loaded::Failed(Failure::Unsupported),
    }
}

struct Ctx {
    dir: PathBuf,
    report_dir: String,
    home: String,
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
pub fn take_media(markdown: &str, report_dir: &Path, home: &Path, folder: &Path, limits: Limits) -> std::io::Result<Taken> {
    let sources = media_sources(markdown);
    let mut taken = Taken { entries: Vec::new() };
    if sources.is_empty() {
        return Ok(taken);
    }
    let report_dir_s = report_dir.to_string_lossy().into_owned();
    let home_s = home.to_string_lossy().into_owned();
    let dir = folder.join("media");
    make_private_dir(&dir)?;
    let ctx = Ctx { dir: dir.clone(), report_dir: report_dir_s, home: home_s, limits, allowed: Allowed::new(home) };
    let (mut images, mut total, mut kept) = (0u64, 0u64, 0usize);
    for (i, src) in sources.iter().enumerate() {
        if matches!(classify(src, &ctx.report_dir, &ctx.home, cfg!(windows)), Source::Remote(_)) {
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
        let image = sniffed.kind == Kind::Image;
        let over = if image && images + bytes > limits.images_total_bytes {
            Some(Failure::TotalImages)
        } else if total + bytes > limits.total_bytes {
            Some(Failure::Total)
        } else {
            None
        };
        if let Some(f) = over {
            drop_part();
            taken.entries.push(json!({ "src": src, "failed": failure_name(f) }));
            continue;
        }
        if image {
            images += bytes;
        }
        total += bytes;
        kept += 1;
        let file = format!("{kept}.{}", sniffed.ext);
        fs::rename(&part, dir.join(&file))?;
        taken.entries.push(json!({ "src": src, "file": file, "kind": sniffed.kind, "type": sniffed.mime, "bytes": bytes }));
    }
    Ok(taken)
}

pub fn make_private_dir(dir: &Path) -> std::io::Result<()> {
    let mut b = fs::DirBuilder::new();
    b.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut b, 0o700);
    b.create(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(dir, fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

#[cfg(test)]
#[path = "take_tests.rs"]
mod tests;
