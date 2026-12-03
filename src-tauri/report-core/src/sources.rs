// The images, audio and video of a report, as `![…](…)`: each `src` exactly as the report window's markdown-it.js gives
// it (`reportMarkdown()` and `mediaSources()` in src/lib/report-media.ts), since the window looks the copies up by it.
// Kept equal by tests/fixtures/reports/sources.json, which a bun test and this crate's test both read
use markdown_it::parser::linkfmt::LinkFormatter;
use markdown_it::plugins::cmark::inline::image::Image;
use markdown_it::MarkdownIt;

#[derive(Debug)]
struct ReportLinks;

fn bad_proto(lower: &str) -> bool {
    ["vbscript:", "javascript:", "data:"].iter().any(|p| lower.starts_with(p))
}

// `data:` of an image kind, or of any audio or video type, followed by `;` or `,` (GOOD_DATA_RE in report-media.ts)
fn good_data(lower: &str) -> bool {
    let Some(rest) = lower.strip_prefix("data:") else { return false };
    let ends = |t: &str| rest.strip_prefix(t).is_some_and(|r| r.starts_with([';', ',']));
    if ["image/gif", "image/png", "image/jpeg", "image/webp", "image/svg+xml"].iter().any(|t| ends(t)) {
        return true;
    }
    for kind in ["audio/", "video/"] {
        if let Some(sub) = rest.strip_prefix(kind) {
            let n = sub.bytes().take_while(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b".+-".contains(b)).count();
            if n > 0 && sub[n..].starts_with([';', ',']) {
                return true;
            }
        }
    }
    false
}

/// markdown-it.js's `punycode.toASCII` on a host: each label with a non-ASCII character becomes `xn--…`
fn host_to_ascii(host: &str) -> String {
    host.split(['.', '\u{3002}', '\u{FF0E}', '\u{FF61}'])
        .map(|label| {
            if label.is_ascii() {
                label.to_string()
            } else {
                idna::punycode::encode_str(label).map(|p| format!("xn--{p}")).unwrap_or_else(|| label.to_string())
            }
        })
        .collect::<Vec<_>>()
        .join(".")
}

/// The host of `http(s)://…`, `mailto:…@host` or `//…` turned into punycode as markdown-it.js's normalizeLink does;
/// anything else as it is
fn recode_host(url: &str) -> String {
    let lower = url.to_ascii_lowercase();
    let start = if lower.starts_with("http://") {
        7
    } else if lower.starts_with("https://") {
        8
    } else if url.starts_with("//") {
        2
    } else {
        return url.to_string();
    };
    let rest = &url[start..];
    let end = rest.find(['/', '?', '#', '\\']).unwrap_or(rest.len());
    let authority = &rest[..end];
    if authority.is_ascii() {
        return url.to_string();
    }
    let (user, hostport) = match authority.rfind('@') {
        Some(at) => (&authority[..=at], &authority[at + 1..]),
        None => ("", authority),
    };
    let (host, port) = match hostport.rfind(':') {
        Some(c) if hostport[c + 1..].bytes().all(|b| b.is_ascii_digit()) => (&hostport[..c], &hostport[c..]),
        _ => (hostport, ""),
    };
    format!("{}{user}{}{port}{}", &url[..start], host_to_ascii(host), &rest[end..])
}

impl LinkFormatter for ReportLinks {
    fn validate_link(&self, url: &str) -> Option<()> {
        let lower = url.trim().to_ascii_lowercase();
        (!bad_proto(&lower) || good_data(&lower)).then_some(())
    }

    fn normalize_link(&self, url: &str) -> String {
        mdurl::urlencode::encode(&recode_host(url), mdurl::urlencode::ENCODE_DEFAULT_CHARS, true).into()
    }

    fn normalize_link_text(&self, url: &str) -> String {
        url.to_owned()
    }
}

fn parser() -> MarkdownIt {
    let mut md = MarkdownIt::new();
    markdown_it::plugins::cmark::add(&mut md);
    markdown_it::plugins::extra::tables::add(&mut md);
    markdown_it::plugins::extra::strikethrough::add(&mut md);
    md.link_formatter = Box::new(ReportLinks);
    md
}

/// Each `![…](…)`'s `src`, once each, in report order
pub fn media_sources(markdown: &str) -> Vec<String> {
    let root = parser().parse(markdown);
    let mut out: Vec<String> = Vec::new();
    root.walk(|node, _| {
        if let Some(image) = node.cast::<Image>() {
            if !image.url.is_empty() && !out.contains(&image.url) {
                out.push(image.url.clone());
            }
        }
    });
    out
}
