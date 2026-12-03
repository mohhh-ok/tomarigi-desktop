// Takes a report's images, audio and video when it is sent (docs/design/reports.md "Images (R13)", "Audio and video
// (R13)"): copies the local ones, downloads the remote ones and decodes `data:` ones into the report's `media/`, so the
// window shows only copies in the report's folder. Files are written as they come, never held whole in memory
use report_core::classify::{classify, decode, Source};
use report_core::media::{limit_of, sniff_image, sniff_media, too_large, Failure, Kind, Limits, Sniffed, HEAD_BYTES};
use report_core::sources::media_sources;
use serde_json::{json, Value};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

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
fn download(url: &str, part: &Path, limits: &Limits, is_image: &AtomicBool) -> Loaded {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_millis(limits.media_download_ms + 5_000)))
        .build()
        .into();
    let Ok(mut res) = agent.get(url).call() else { return Loaded::Failed(Failure::DownloadFailed) };
    if !res.status().is_success() {
        return Loaded::Failed(Failure::DownloadFailed);
    }
    let length: Option<u64> =
        res.headers().get("content-length").and_then(|v| v.to_str().ok()).and_then(|v| v.trim().parse().ok());
    if length.is_some_and(|l| l > limits.media_bytes) {
        return Loaded::Failed(Failure::TooLargeMedia);
    }
    let Ok(mut file) = private_file(part) else { return Loaded::Failed(Failure::DownloadFailed) };
    let mut reader = res.body_mut().with_config().limit(u64::MAX).reader();
    let mut head: Vec<u8> = Vec::new();
    let mut total: u64 = 0;
    let mut kind_known = false;
    let mut buf = vec![0; 64 * 1024];
    loop {
        let n = match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(_) => return Loaded::Failed(Failure::DownloadFailed),
        };
        let chunk = &buf[..n];
        if head.len() < HEAD_BYTES {
            head.extend_from_slice(&chunk[..n.min(HEAD_BYTES - head.len())]);
        }
        if !kind_known && head.len() >= 4096 {
            kind_known = true;
            if sniff_image(&head).is_some() {
                is_image.store(true, Ordering::SeqCst);
            }
        }
        total += n as u64;
        let image = is_image.load(Ordering::SeqCst);
        let limit = if image { limits.image_bytes } else { limits.media_bytes };
        if total > limit || (image && length.is_some_and(|l| l > limits.image_bytes)) {
            return Loaded::Failed(if image { Failure::TooLargeImage } else { Failure::TooLargeMedia });
        }
        if file.write_all(chunk).is_err() {
            return Loaded::Failed(Failure::DownloadFailed);
        }
    }
    let Some(sniffed) = sniff_media(&head) else { return Loaded::Failed(Failure::NotMedia) };
    if total > limit_of(sniffed, limits) {
        return Loaded::Failed(too_large(Some(sniffed)));
    }
    Loaded::Ok { bytes: total, sniffed }
}

struct Started {
    rx: mpsc::Receiver<Loaded>,
    remote: bool,
    is_image: Arc<AtomicBool>,
    at: Instant,
}

fn start(i: usize, src: &str, ctx: &Ctx) -> Started {
    let part = ctx.dir.join(format!("{i}.part"));
    let from = classify(src, &ctx.report_dir, &ctx.home, cfg!(windows));
    let remote = matches!(from, Source::Remote(_));
    let is_image = Arc::new(AtomicBool::new(false));
    let (tx, rx) = mpsc::channel();
    let (limits, allowed, flag) = (ctx.limits, ctx.allowed.clone(), is_image.clone());
    std::thread::spawn(move || {
        let got = match from {
            Source::Local(path) => load_local(&path, &part, &limits, &allowed),
            Source::Data { base64, payload, .. } => load_data(base64, &payload, &part, &limits),
            Source::Remote(url) => download(&url, &part, &limits, &flag),
            Source::Unsupported => Loaded::Failed(Failure::Unsupported),
        };
        tx.send(got).ok();
    });
    Started { rx, remote, is_image, at: Instant::now() }
}

/// Waits for a load; a download is cut at 120 s while its kind isn't known, and at 15 s from its start once the first
/// bytes say image
fn finish(s: &Started, limits: &Limits) -> Loaded {
    loop {
        let image = s.is_image.load(Ordering::SeqCst);
        let ms = if image { limits.image_download_ms } else { limits.media_download_ms };
        let deadline = s.at + Duration::from_millis(ms);
        let now = Instant::now();
        if s.remote && now >= deadline {
            return Loaded::Failed(if image { Failure::TimeoutImage } else { Failure::TimeoutMedia });
        }
        let wait = if s.remote { (deadline - now).min(Duration::from_millis(200)) } else { Duration::from_millis(200) };
        match s.rx.recv_timeout(wait) {
            Ok(got) => return got,
            Err(mpsc::RecvTimeoutError::Timeout) => continue,
            Err(mpsc::RecvTimeoutError::Disconnected) => return Loaded::Failed(Failure::DownloadFailed),
        }
    }
}

struct Ctx {
    dir: PathBuf,
    report_dir: String,
    home: String,
    limits: Limits,
    allowed: Arc<Allowed>,
}

fn failure_name(f: Failure) -> Value {
    serde_json::to_value(f).unwrap_or(Value::Null)
}

/// Takes every `![…](…)` of the Markdown into `<folder>/media/`. Kept in report order: a file is kept only if it and
/// the ones kept before it are within the totals, so which one is dropped doesn't depend on which download ends first
pub fn take_media(
    markdown: &str,
    report_dir: &Path,
    home: &Path,
    folder: &Path,
    limits: Limits,
    on_remote: impl FnOnce(usize),
) -> std::io::Result<Taken> {
    let sources = media_sources(markdown);
    let mut taken = Taken { entries: Vec::new() };
    if sources.is_empty() {
        return Ok(taken);
    }
    let report_dir_s = report_dir.to_string_lossy().into_owned();
    let home_s = home.to_string_lossy().into_owned();
    let remote =
        sources.iter().filter(|s| matches!(classify(s, &report_dir_s, &home_s, cfg!(windows)), Source::Remote(_))).count();
    let dir = folder.join("media");
    make_private_dir(&dir)?;
    if remote > 0 {
        on_remote(remote);
    }
    let ctx = Ctx {
        dir: dir.clone(),
        report_dir: report_dir_s,
        home: home_s,
        limits,
        allowed: Arc::new(Allowed::new(home)),
    };
    let mut started: Vec<Started> = Vec::new();
    let (mut images, mut total, mut kept) = (0u64, 0u64, 0usize);
    for (i, src) in sources.iter().enumerate() {
        while started.len() < (i + limits.downloads).min(sources.len()) {
            let k = started.len();
            started.push(start(k, &sources[k], &ctx));
        }
        let part = dir.join(format!("{i}.part"));
        let drop_part = || {
            fs::remove_file(&part).ok();
        };
        let (bytes, sniffed) = match finish(&started[i], &limits) {
            Loaded::Failed(f) => {
                drop_part();
                taken.entries.push(json!({ "src": src, "failed": failure_name(f) }));
                continue;
            }
            Loaded::Ok { bytes, sniffed, .. } => (bytes, sniffed),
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
