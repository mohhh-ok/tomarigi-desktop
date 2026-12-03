// What a report's file is, by its bytes alone (neither a file's extension nor a server's Content-Type is trusted), and
// the limits for taking it (docs/design/reports.md "Images (R13)", "Audio and video (R13)")

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Image,
    Audio,
    Video,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Sniffed {
    pub kind: Kind,
    pub mime: &'static str,
    pub ext: &'static str,
}

/// Every extension the command writes a copy under, with its MIME type: the window's scheme serves only these
pub const MEDIA_TYPES: &[(&str, &str)] = &[
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("gif", "image/gif"),
    ("webp", "image/webp"),
    ("svg", "image/svg+xml"),
    ("mp4", "video/mp4"),
    ("mov", "video/quicktime"),
    ("webm", "video/webm"),
    ("weba", "audio/webm"),
    ("m4a", "audio/mp4"),
    ("mp3", "audio/mpeg"),
    ("aac", "audio/aac"),
    ("wav", "audio/wav"),
    ("flac", "audio/flac"),
    ("ogg", "audio/ogg"),
];

fn of(kind: Kind, ext: &'static str) -> Sniffed {
    let mime = MEDIA_TYPES.iter().find(|(e, _)| *e == ext).map(|(_, m)| *m).expect("a listed extension");
    Sniffed { kind, mime, ext }
}

#[derive(Debug, Clone, Copy)]
pub struct Limits {
    pub image_bytes: u64,
    pub media_bytes: u64,
    pub images_total_bytes: u64,
    pub total_bytes: u64,
    pub image_download_ms: u64,
    pub media_download_ms: u64,
    pub downloads: usize,
}

pub const LIMITS: Limits = Limits {
    image_bytes: 10 * 1024 * 1024,
    media_bytes: 200 * 1024 * 1024,
    images_total_bytes: 50 * 1024 * 1024,
    total_bytes: 500 * 1024 * 1024,
    image_download_ms: 15_000,
    media_download_ms: 120_000,
    downloads: 4,
};

/// How much of a file is read to tell what it is
pub const HEAD_BYTES: usize = 64 * 1024;

/// Why a file wasn't taken, as `media.json` and the window name it (`MediaFailure` in report-media.ts)
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Failure {
    Missing,
    NotMedia,
    TooLargeImage,
    TooLargeMedia,
    TotalImages,
    Total,
    DownloadFailed,
    TimeoutImage,
    TimeoutMedia,
    Unsupported,
    Outside,
    // Only the app's fetch on the window's button gives these: a redirect away from the report's host or off https,
    // and a 401 or 403 (no cookies or sign-in are sent)
    Redirect,
    SignIn,
    // The name pointed elsewhere (this computer, the local network, the internet) than the line had shown it
    PlaceChanged,
}

pub fn too_large(s: Option<Sniffed>) -> Failure {
    if s.is_some_and(|s| s.kind == Kind::Image) {
        Failure::TooLargeImage
    } else {
        Failure::TooLargeMedia
    }
}

pub fn limit_of(s: Sniffed, limits: &Limits) -> u64 {
    if s.kind == Kind::Image {
        limits.image_bytes
    } else {
        limits.media_bytes
    }
}

fn at(bytes: &[u8], offset: usize, sig: &[u8]) -> bool {
    bytes.get(offset..offset + sig.len()) == Some(sig)
}

fn strip_prefix_ci<'a>(text: &'a str, prefix: &str) -> Option<&'a str> {
    let head = text.get(..prefix.len())?;
    head.eq_ignore_ascii_case(prefix).then(|| &text[prefix.len()..])
}

/// After an optional BOM, XML declaration, comments and doctype, whether the first element is `<svg`
fn is_svg(bytes: &[u8]) -> bool {
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(4096)]);
    let mut rest: &str = head.strip_prefix('\u{feff}').unwrap_or(&head);
    let t = rest.trim_start();
    if t.starts_with("<?xml") {
        match t.find("?>") {
            Some(end) => rest = &t[end + 2..],
            None => return false,
        }
    }
    loop {
        let t = rest.trim_start();
        if t.starts_with("<!--") {
            match t.find("-->") {
                Some(end) => rest = &t[end + 3..],
                None => return false,
            }
        } else if let Some(after) = strip_prefix_ci(t, "<!DOCTYPE") {
            // A doctype may hold an internal subset in [ … ]
            let close = match (after.find('['), after.find('>')) {
                (Some(b), Some(g)) if b < g => after[b..].find(']').and_then(|e| after[b + e..].find('>').map(|g2| b + e + g2)),
                (_, g) => g,
            };
            match close {
                Some(end) => rest = &after[end + 1..],
                None => return false,
            }
        } else {
            rest = t;
            break;
        }
    }
    strip_prefix_ci(rest, "<svg").is_some_and(|r| r.starts_with(|c: char| c.is_whitespace() || c == '>' || c == '/'))
}

pub fn sniff_image(bytes: &[u8]) -> Option<Sniffed> {
    if at(bytes, 0, &[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) {
        return Some(of(Kind::Image, "png"));
    }
    if at(bytes, 0, &[0xff, 0xd8, 0xff]) {
        return Some(of(Kind::Image, "jpg"));
    }
    if at(bytes, 0, b"GIF8") {
        return Some(of(Kind::Image, "gif"));
    }
    if at(bytes, 0, b"RIFF") && at(bytes, 8, b"WEBP") {
        return Some(of(Kind::Image, "webp"));
    }
    is_svg(bytes).then(|| of(Kind::Image, "svg"))
}

// WebM: a TrackType element (id 0x83, a one-byte size 0x81) of 1 is a video track. The tracks come early in the file;
// none found is taken as video
fn webm_has_video(bytes: &[u8]) -> bool {
    let mut audio = false;
    for w in bytes.windows(3) {
        if w[0] != 0x83 || w[1] != 0x81 {
            continue;
        }
        if w[2] == 1 {
            return true;
        }
        if w[2] == 2 {
            audio = true;
        }
    }
    !audio
}

/// An image, audio or video the window can show, from the first bytes (HEAD_BYTES are enough); None otherwise
pub fn sniff_media(bytes: &[u8]) -> Option<Sniffed> {
    if let Some(image) = sniff_image(bytes) {
        return Some(image);
    }
    if at(bytes, 4, b"ftyp") {
        return Some(match bytes.get(8..12) {
            Some(b"qt  ") => of(Kind::Video, "mov"),
            Some(b"M4A ") | Some(b"M4B ") => of(Kind::Audio, "m4a"),
            _ => of(Kind::Video, "mp4"),
        });
    }
    if at(bytes, 0, &[0x1a, 0x45, 0xdf, 0xa3]) {
        let head = &bytes[..bytes.len().min(64)];
        if !head.windows(4).any(|w| w == b"webm") {
            return None;
        }
        return Some(if webm_has_video(bytes) { of(Kind::Video, "webm") } else { of(Kind::Audio, "weba") });
    }
    if at(bytes, 0, b"OggS") {
        return Some(of(Kind::Audio, "ogg"));
    }
    if at(bytes, 0, b"RIFF") && at(bytes, 8, b"WAVE") {
        return Some(of(Kind::Audio, "wav"));
    }
    if at(bytes, 0, b"fLaC") {
        return Some(of(Kind::Audio, "flac"));
    }
    if at(bytes, 0, b"ID3") {
        return Some(of(Kind::Audio, "mp3"));
    }
    if bytes.first() == Some(&0xff) && bytes.len() > 1 {
        // ADTS AAC has layer bits 00; MPEG audio (MP3) has them set
        if bytes[1] & 0xf6 == 0xf0 {
            return Some(of(Kind::Audio, "aac"));
        }
        if bytes[1] & 0xe0 == 0xe0 && bytes[1] & 0x06 != 0 {
            return Some(of(Kind::Audio, "mp3"));
        }
    }
    None
}

/// The MIME type of a name the command writes a copy under (`<n>.<ext>`); None for any other name, so nothing outside
/// the report's own folder can be named
pub fn of_copy_name(name: &str) -> Option<&'static str> {
    let (n, ext) = name.split_once('.')?;
    if n.is_empty() || !n.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    MEDIA_TYPES.iter().find(|(e, _)| *e == ext).map(|(_, m)| *m)
}
