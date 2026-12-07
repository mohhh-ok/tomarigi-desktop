// media_sources runs in report-send, built with `panic = "abort"`: a panic on one report's text ends the command and
// the report isn't sent. mdurl's parse_url sliced the input at byte offsets that fell inside a character when a host
// had non-ASCII letters next to `:`, `.`, `@` or brackets, and emptying a long IPv6 host could slice an empty string
// (src-tauri/vendor/README.md), so hosts made of those, under every way a src or link reaches it, must parse
use report_core::sources::media_sources;
use std::panic::catch_unwind;

const PIECES: [&str; 12] = ["😀", "日本", "é", "e\u{301}", "a", "1", ":", "::", ".", "@", "[", "]"];
const SCHEMES: [&str; 5] = ["x:", "mailto:", "http://", "//", "x://"];
const ENDS: [&str; 8] = ["", "?", "/p", "#f", ":8", ":", "::?", "\u{a0}"];

/// Each host whose report (`markdown` gives it) panics in media_sources, gathered rather than stopping at the first
fn assert_none_panics(hosts: impl IntoIterator<Item = String>, markdown: impl Fn(&str) -> String) {
    std::panic::set_hook(Box::new(|_| {}));
    let mut panicked = Vec::new();
    for host in hosts {
        let text = markdown(&host);
        if catch_unwind(|| media_sources(&text)).is_err() {
            panicked.push(host);
        }
    }
    let _ = std::panic::take_hook();
    assert!(panicked.is_empty(), "{} hosts panicked, e.g. {:?}", panicked.len(), &panicked[..panicked.len().min(5)]);
}

#[test]
fn media_sources_never_panics_on_odd_hosts() {
    let hosts = PIECES.iter().flat_map(|a| PIECES.iter().flat_map(move |b| PIECES.iter().map(move |c| format!("{a}{b}{c}"))));
    assert_none_panics(hosts, |host| {
        let mut markdown = String::new();
        for scheme in SCHEMES {
            for end in ENDS {
                let url = format!("{scheme}{host}{end}");
                markdown.push_str(&format!("![i](<{url}>) [l](<{url}>) <{url}>\n\n"));
            }
        }
        markdown
    });
}

// A host over 255 (in UTF-16 units) is emptied, an IPv6 one included, before its brackets come off. The dotted ones are
// valid labels, so they reach that check at every length
#[test]
fn media_sources_never_panics_on_long_hosts() {
    let pieces = ["a", "😀", "日", "1:", ":", "a.", "ab.", "😀."];
    let hosts = pieces.iter().flat_map(|piece| {
        (120..=260).flat_map(move |n| {
            let host = piece.repeat(n);
            [format!("[{host}]"), format!("[{host}"), host]
        })
    });
    assert_none_panics(hosts, |host| format!("![i](<http://{host}/p>) ![i](<x:{host}:>) ![i](<//{host}>)"));
}
