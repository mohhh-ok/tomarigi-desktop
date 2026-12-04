// Where a report's file comes from (docs/design/reports.md "Images (R13)", and "In every build" for Windows paths). Pure:
// `windows` picks the path rules, so every row of tests/fixtures/reports/classify.json runs on every platform

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Source {
    Local(String),
    Remote(String),
    Data { mime: String, base64: bool, payload: String },
    Unsupported,
}

/// decodeURIComponent: the whole text decoded, or left as it is when an escape is malformed or not UTF-8
pub fn decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    let hex = |b: u8| (b as char).to_digit(16).map(|d| d as u8);
    while i < bytes.len() {
        if bytes[i] == b'%' {
            match (bytes.get(i + 1).and_then(|b| hex(*b)), bytes.get(i + 2).and_then(|b| hex(*b))) {
                (Some(h), Some(l)) => {
                    out.push(h * 16 + l);
                    i += 3;
                    continue;
                }
                _ => return text.to_string(),
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| text.to_string())
}

fn scheme(src: &str) -> Option<String> {
    let colon = src.find(':')?;
    let s = &src[..colon];
    let mut chars = s.chars();
    let first = chars.next()?;
    (first.is_ascii_alphabetic() && chars.all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c))).then(|| s.to_ascii_lowercase())
}

fn before_query(src: &str) -> &str {
    src.split(['?', '#']).next().unwrap_or("")
}

/// A drive (`C:`) at the start of a Windows path
fn drive(path: &str) -> Option<&str> {
    let b = path.as_bytes();
    (b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':').then(|| &path[..2])
}

/// `C:\…`, `C:/…` or `C:` alone: a whole path from a drive's root. `C:x` is relative to that drive's current
/// folder, which the app doesn't know
fn drive_root(path: &str) -> bool {
    drive(path).is_some() && (path.len() == 2 || path[2..].starts_with(['/', '\\']))
}

/// Joins `rel` to `dir` and drops `.` and `..`, the way a path is read: `/a/b` on Unix, `C:\a\b` on Windows
fn join(dir: &str, rel: &str, windows: bool) -> String {
    let (prefix, dir) = if windows {
        match drive(dir) {
            Some(d) => (d.to_string(), &dir[2..]),
            None => (String::new(), dir),
        }
    } else {
        (String::new(), dir)
    };
    let seps: &[char] = if windows { &['/', '\\'] } else { &['/'] };
    let mut out: Vec<&str> = Vec::new();
    for p in dir.split(seps).chain(rel.split(seps)) {
        match p {
            "" | "." => {}
            ".." => {
                out.pop();
            }
            _ => out.push(p),
        }
    }
    if windows {
        format!("{prefix}\\{}", out.join("\\"))
    } else {
        format!("/{}", out.join("/"))
    }
}

/// A `file:` URL on Windows, read as the WHATWG URL parser does: `\` is `/`, and a drive after `file:`, `file:/`,
/// `file://` or `file:///` is the start of the path, so `file://C:/a.png` and `file:C:\a.png` are `file:///C:/a.png`.
/// Anything without a drive (a host, `file:///tmp/…`) is `Unsupported`
fn windows_file_url(src: &str) -> Source {
    let rest = decode(before_query(&src[5..]));
    let is_sep = |c: char| c == '/' || c == '\\';
    let mut path = rest.as_str();
    if path.starts_with("//") || path.starts_with("\\\\") || path.starts_with("/\\") || path.starts_with("\\/") {
        path = &path[2..];
        let host_end = path.find(is_sep).unwrap_or(path.len());
        if path[..host_end].eq_ignore_ascii_case("localhost") {
            path = &path[host_end..];
        }
    }
    let path = path.trim_start_matches(is_sep);
    if drive_root(path) {
        Source::Local(join(path, "", true))
    } else {
        Source::Unsupported
    }
}

/// What kind of address a `src` is, by its scheme alone: the first step of `classify`, for those that need only that
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SourceKind {
    Network,
    Data,
    Other,
}

pub fn source_kind(src: &str) -> SourceKind {
    match scheme(src).as_deref() {
        Some("http") | Some("https") => SourceKind::Network,
        Some("data") => SourceKind::Data,
        _ => SourceKind::Other,
    }
}

/// Where a file comes from. `report_dir` is the folder of the report file as given, `home` the user's home; without
/// one, `~/…` names no file and is `Unsupported`
pub fn classify(src: &str, report_dir: &str, home: Option<&str>, windows: bool) -> Source {
    match source_kind(src) {
        SourceKind::Network => return Source::Remote(src.to_string()),
        SourceKind::Data => {
            let rest = &src[5..];
            let Some(comma) = rest.find(',') else { return Source::Unsupported };
            let (head, payload) = (&rest[..comma], &rest[comma + 1..]);
            let mime = head.split(';').next().unwrap_or("");
            if mime.is_empty() {
                return Source::Unsupported;
            }
            let base64 = head[mime.len()..].to_ascii_lowercase().contains(";base64");
            return Source::Data { mime: mime.to_ascii_lowercase(), base64, payload: payload.to_string() };
        }
        SourceKind::Other => {}
    }
    match scheme(src).as_deref() {
        Some("file") if windows => return windows_file_url(src),
        Some("file") => {
            let lower = src.to_ascii_lowercase();
            let skip = if lower.starts_with("file://localhost") {
                16
            } else if lower.starts_with("file://") {
                7
            } else {
                return Source::Unsupported;
            };
            let path = decode(before_query(&src[skip..]));
            if !path.starts_with('/') {
                return Source::Unsupported;
            }
            return Source::Local(path);
        }
        // A Windows drive letter reads as a one-letter scheme
        Some(s) if s.len() > 1 => return Source::Unsupported,
        _ => {}
    }
    let path = decode(before_query(src));
    if windows {
        if path.starts_with("\\\\") || path.starts_with("//") {
            return Source::Unsupported;
        }
        if drive(&path).is_some() {
            return if drive_root(&path) { Source::Local(join(&path, "", true)) } else { Source::Unsupported };
        }
        if path.starts_with(['/', '\\']) {
            return Source::Unsupported;
        }
        if path == "~" || path.starts_with("~/") || path.starts_with("~\\") {
            return home.map_or(Source::Unsupported, |h| Source::Local(join(h, &path[1..], true)));
        }
        return Source::Local(join(report_dir, &path, true));
    }
    if path.starts_with('/') {
        return Source::Local(join("/", &path, false));
    }
    if path == "~" || path.starts_with("~/") {
        return home.map_or(Source::Unsupported, |h| Source::Local(join(h, &path[1..], false)));
    }
    Source::Local(join(report_dir, &path, false))
}
