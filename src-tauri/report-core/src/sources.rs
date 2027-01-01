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

// The protocols whose host markdown-it.js turns into punycode (RECODE_HOSTNAME_FOR), compared as it does, with case
const RECODE_HOSTNAME_FOR: [&str; 3] = ["http:", "https:", "mailto:"];

fn encode(part: &str) -> String {
    mdurl::urlencode::encode(part, mdurl::urlencode::ENCODE_DEFAULT_CHARS, true).into()
}

/// markdown-it.js's normalizeLink, step for step: parse with mdurl, the host to punycode, each part encoded, and
/// formatted back, which puts an IPv6 host (one with `:`) back in its brackets
fn normalize(url: &str) -> String {
    let mut parsed = mdurl::parse_url(url);
    let recode = parsed.protocol.as_deref().is_none_or(|p| RECODE_HOSTNAME_FOR.contains(&p));
    if recode {
        parsed.hostname = parsed.hostname.map(|h| host_to_ascii(&h));
    }
    for part in [&mut parsed.auth, &mut parsed.hostname, &mut parsed.pathname, &mut parsed.search, &mut parsed.hash] {
        *part = part.as_deref().map(encode);
    }
    // mdurl.js's format leaves out an empty auth with its `@` (`http://@a` → `http://a`); the Rust port's keeps it
    parsed.auth = parsed.auth.filter(|auth| !auth.is_empty());
    parsed.to_string()
}

impl LinkFormatter for ReportLinks {
    fn validate_link(&self, url: &str) -> Option<()> {
        let lower = url.trim_matches(mdurl::is_js_trimmed).to_ascii_lowercase();
        (!bad_proto(&lower) || good_data(&lower)).then_some(())
    }

    fn normalize_link(&self, url: &str) -> String {
        normalize(url)
    }

    fn normalize_link_text(&self, url: &str) -> String {
        url.to_owned()
    }
}

/// Don't read a node's `srcmap`: markdown-it 0.6.1 gets it wrong around emphasis (`[profile.dev.package.markdown-it]` in
/// src-tauri/Cargo.toml)
pub(crate) fn parser() -> MarkdownIt {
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
