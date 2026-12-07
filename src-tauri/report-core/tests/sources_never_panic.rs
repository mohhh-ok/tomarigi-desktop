// media_sources runs in report-send, built with `panic = "abort"`: a panic on one report's text ends the command and
// the report isn't sent. mdurl's parse_url sliced the input at byte offsets that fell inside a character when a host
// had non-ASCII letters next to `:`, `.`, `@` or brackets (src-tauri/vendor/README.md), so hosts made of those, under
// every way a src or link reaches it, must parse
use report_core::sources::media_sources;
use std::panic::catch_unwind;

const PIECES: [&str; 12] = ["😀", "日本", "é", "e\u{301}", "a", "1", ":", "::", ".", "@", "[", "]"];
const SCHEMES: [&str; 5] = ["x:", "mailto:", "http://", "//", "x://"];
const ENDS: [&str; 8] = ["", "?", "/p", "#f", ":8", ":", "::?", "\u{a0}"];

#[test]
fn media_sources_never_panics_on_odd_hosts() {
    std::panic::set_hook(Box::new(|_| {}));
    let mut panicked = Vec::new();
    for a in PIECES {
        for b in PIECES {
            for c in PIECES {
                let host = format!("{a}{b}{c}");
                let mut markdown = String::new();
                for scheme in SCHEMES {
                    for end in ENDS {
                        let url = format!("{scheme}{host}{end}");
                        markdown.push_str(&format!("![i](<{url}>) [l](<{url}>) <{url}>\n\n"));
                    }
                }
                if catch_unwind(|| media_sources(&markdown)).is_err() {
                    panicked.push(host);
                }
            }
        }
    }
    let _ = std::panic::take_hook();
    assert!(panicked.is_empty(), "{} hosts panicked, e.g. {:?}", panicked.len(), &panicked[..panicked.len().min(20)]);
}

// A host over 255 (in UTF-16 units) is emptied, an IPv6 one included, before its brackets come off
#[test]
fn media_sources_never_panics_on_long_hosts() {
    std::panic::set_hook(Box::new(|_| {}));
    let mut panicked = Vec::new();
    for piece in ["a", "😀", "日", "1:", ":"] {
        for n in 120..=260 {
            for host in [piece.repeat(n), format!("[{}]", piece.repeat(n)), format!("[{}", piece.repeat(n))] {
                let markdown = format!("![i](<http://{host}/p>) ![i](<x:{host}:>) ![i](<//{host}>)");
                if catch_unwind(|| media_sources(&markdown)).is_err() {
                    panicked.push(host);
                }
            }
        }
    }
    let _ = std::panic::take_hook();
    assert!(panicked.is_empty(), "{} hosts panicked, e.g. {:?}", panicked.len(), &panicked[..panicked.len().min(5)]);
}
