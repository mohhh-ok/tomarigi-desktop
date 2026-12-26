// The secret fields of a report, `:secret[<label>]{file="<path>" key="<KEY>"}` (docs/design/reports.md "Reading the
// marker"): found as the page's rule finds them (src/lib/report-buttons.ts), kept alike by
// tests/fixtures/reports/secrets.json, and judged here alone
use crate::sources::parser;
use markdown_it::parser::inline::{InlineRule, InlineState};
use markdown_it::plugins::cmark::inline::image::Image;
use markdown_it::{MarkdownIt, Node, NodeValue, Renderer};
use serde_json::{json, Value};
use std::path::Path;

/// `MAX_SCAN` and `MAX_SECRET_ATTRIBUTES` in report-buttons.ts, in UTF-16 units
const MAX_SCAN: usize = 1000;
const MAX_ATTRIBUTES: usize = 2000;
pub const MARKER: &str = ":secret[";
const OPENINGS: [&str; 3] = [MARKER, ":button[", ":input["];
/// The saved marks, beside `draft.json`; written by the app, read by the command
pub const MARKS_FILE: &str = "secrets.json";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Target {
    pub file: String,
    pub key: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Marker {
    pub label: String,
    /// None: the braces are missing or can't be read
    pub target: Option<Target>,
}

/// What is wrong with a marker, whatever is on the disk
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Problem {
    Malformed,
    HiddenCharacter,
    RelativePath,
    BadKey,
}

impl Problem {
    /// For the agent, in the reply JSON
    pub fn text(self) -> &'static str {
        match self {
            Problem::Malformed => "write {file=\"<path>\" key=\"<KEY>\"} right after the ], on the same line, with nothing else in the braces",
            Problem::HiddenCharacter => "the label, the file or the key has a control or text-direction character",
            Problem::RelativePath => "file must be absolute or start with ~/",
            Problem::BadKey => "key must be letters, digits and _, not starting with a digit",
        }
    }

    /// For the page, which has the words
    pub fn code(self) -> &'static str {
        match self {
            Problem::Malformed => "malformed",
            Problem::HiddenCharacter => "hiddenCharacter",
            Problem::RelativePath => "relativePath",
            Problem::BadKey => "badKey",
        }
    }
}

/// A character that isn't seen and can make a path or a key look like another one
pub fn hidden(c: char) -> bool {
    c.is_control()
        || matches!(c, '\u{2028}' | '\u{2029}' | '\u{61C}' | '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}')
}

fn absolute(file: &str, windows: bool) -> bool {
    if windows {
        let b = file.as_bytes();
        return b.len() > 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && matches!(b[2], b'\\' | b'/');
    }
    file.starts_with('/')
}

/// `~/…`. On Windows a rest that begins with a backslash or names a drive would take the home's place when joined to it,
/// and reach a network share (`~/\\host\share`)
fn under_home(file: &str, windows: bool) -> bool {
    crate::after_home(file).is_some_and(|rest| !windows || !(rest.starts_with('\\') || rest.as_bytes().get(1) == Some(&b':')))
}

fn good_key(key: &str) -> bool {
    let mut bytes = key.bytes();
    bytes.next().is_some_and(|b| b.is_ascii_alphabetic() || b == b'_') && bytes.all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

impl Marker {
    pub fn problem(&self, windows: bool) -> Option<Problem> {
        let Some(t) = &self.target else { return Some(Problem::Malformed) };
        if [&self.label, &t.file, &t.key].iter().any(|s| s.chars().any(hidden)) {
            Some(Problem::HiddenCharacter)
        } else if !under_home(&t.file, windows) && !absolute(&t.file, windows) {
            Some(Problem::RelativePath)
        } else if !good_key(&t.key) {
            Some(Problem::BadKey)
        } else {
            None
        }
    }
}

impl NodeValue for Marker {
    fn render(&self, _: &Node, _: &mut dyn Renderer) {}
}

/// `:button[…]` or `:input[…]`: consumed, so a marker inside its words is none, as for the page
#[derive(Debug)]
struct OtherMarker;

impl NodeValue for OtherMarker {
    fn render(&self, _: &Node, _: &mut dyn Renderer) {}
}

/// JavaScript's `\s`
fn js_space(c: char) -> bool {
    c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}')
}

fn folded(words: &str) -> String {
    words.split(js_space).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ")
}

/// The words from `text` up to the `]` that closes them, and how many bytes they and the `]` take
fn words_of(text: &str) -> Option<(String, usize)> {
    let mut words = String::new();
    let (mut units, mut depth) = (0, 1);
    let mut chars = text.char_indices().peekable();
    while let Some((at, c)) = chars.next() {
        if units >= MAX_SCAN {
            return None;
        }
        units += c.len_utf16();
        if c == '\\' {
            if let Some((_, next)) = chars.next_if(|(_, n)| n.is_ascii_punctuation()) {
                words.push(next);
                units += 1;
                continue;
            }
        }
        match c {
            '[' => depth += 1,
            ']' => {
                depth -= 1;
                if depth == 0 {
                    return Some((folded(&words), at + 1)).filter(|(w, _)| !w.is_empty());
                }
            }
            _ => {}
        }
        words.push(c);
    }
    None
}

/// The part of `text` in which braces must close: its first line, at most `max` UTF-16 units
fn brace_window(text: &str, max: usize) -> &str {
    let mut units = 0;
    let end = text
        .char_indices()
        .find(|(_, c)| {
            units += c.len_utf16();
            *c == '\n' || units > max
        })
        .map_or(text.len(), |(at, _)| at);
    &text[..end]
}

/// `{file="…" key="…"}` at the start of `text`, and how many bytes it takes
fn target_of(text: &str) -> Option<(Target, usize)> {
    let spaces = |s: &str| s.len() - s.trim_start_matches([' ', '\t']).len();
    let (mut file, mut key) = (None, None);
    let mut at = 1;
    text.strip_prefix('{')?;
    loop {
        let gap = spaces(&text[at..]);
        at += gap;
        let rest = &text[at..];
        if rest.starts_with('}') {
            return Some((Target { file: file?, key: key? }, at + 1));
        }
        // Between the two, and not needed before the first
        if gap == 0 && at > 1 {
            return None;
        }
        let (slot, name) = if rest.starts_with("file=\"") { (&mut file, 6) } else if rest.starts_with("key=\"") { (&mut key, 5) } else { return None };
        let value = &rest[name..];
        let len = value.find('"')?;
        if slot.replace(value[..len].to_string()).is_some() {
            return None;
        }
        at += name + len + 1;
    }
}

struct ReportMarkers;

impl InlineRule for ReportMarkers {
    const MARKER: char = ':';

    fn run(state: &mut InlineState) -> Option<(Node, usize)> {
        if state.link_level > 0 {
            return None;
        }
        let src = &state.src[state.pos..state.pos_max];
        let open = OPENINGS.into_iter().find(|m| src.starts_with(m))?;
        let (label, len) = words_of(&src[open.len()..])?;
        let end = open.len() + len;
        if open != MARKER {
            return Some((Node::new(OtherMarker), end));
        }
        let braces = brace_window(&src[end..], MAX_ATTRIBUTES);
        if let Some((target, len)) = target_of(braces) {
            return Some((Node::new(Marker { label, target: Some(target) }), end + len));
        }
        let left = if braces.starts_with('{') { braces.find('}').map_or(0, |at| at + 1) } else { 0 };
        Some((Node::new(Marker { label, target: None }), end + left))
    }
}

fn marker_parser() -> MarkdownIt {
    let mut md = parser();
    md.inline.add_rule::<ReportMarkers>();
    md
}

/// Each node of the report in order. The words of an image are its alt text, laid out as text, so a marker there is none
fn each_node(markdown: &str, mut visit: impl FnMut(&Node)) {
    let root = marker_parser().parse(markdown);
    let mut left = vec![&root];
    while let Some(node) = left.pop() {
        visit(node);
        if node.cast::<Image>().is_none() {
            left.extend(node.children.iter().rev());
        }
    }
}

/// The report's secret fields in the order the page numbers them
pub fn markers(markdown: &str) -> Vec<Marker> {
    let mut out = Vec::new();
    if markdown.contains(MARKER) {
        each_node(markdown, |node| out.extend(node.cast::<Marker>().cloned()));
    }
    out
}

/// Whether the report has a button, an answer field or a secret field for the user
pub fn asks(markdown: &str) -> bool {
    let mut any = false;
    if OPENINGS.iter().any(|m| markdown.contains(m)) {
        each_node(markdown, |node| any |= node.cast::<Marker>().is_some() || node.cast::<OtherMarker>().is_some());
    }
    any
}

/// Which fields `marks` (the content of `MARKS_FILE`) says were saved: a mark counts only for the same file and key
pub fn saved_in(marks: &Value, fields: &[Marker]) -> Vec<bool> {
    let list = marks["saved"].as_array().map(Vec::as_slice).unwrap_or_default();
    let is_saved = |(i, m): (usize, &Marker)| {
        m.target.as_ref().is_some_and(|t| list.iter().any(|s| s["field"] == json!(i) && s["file"] == t.file.as_str() && s["key"] == t.key.as_str()))
    };
    fields.iter().enumerate().map(is_saved).collect()
}

pub fn marks_of(fields: &[Marker], saved: &[bool]) -> Value {
    let list: Vec<Value> = fields
        .iter()
        .zip(saved)
        .enumerate()
        .filter(|(_, (_, saved))| **saved)
        .filter_map(|(i, (m, _))| m.target.as_ref().map(|t| json!({ "field": i, "file": t.file, "key": t.key })))
        .collect();
    json!({ "v": 1, "saved": list })
}

/// `secrets` of the reply JSON: None for a report without a secret field
pub fn reply(markdown: &str, folder: &Path) -> Option<Value> {
    let fields = markers(markdown);
    if fields.is_empty() {
        return None;
    }
    let marks = crate::private_fs::read_json(&folder.join(MARKS_FILE)).unwrap_or(Value::Null);
    let saved = saved_in(&marks, &fields);
    let list = fields.iter().zip(saved).map(|(m, saved)| {
        let (file, key) = m.target.as_ref().map_or(("", ""), |t| (&t.file, &t.key));
        let mut v = json!({ "label": m.label, "file": file, "key": key, "saved": saved });
        if let Some(p) = m.problem(cfg!(windows)) {
            v["problem"] = json!(p.text());
        }
        v
    });
    Some(Value::Array(list.collect()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn one(file: &str, key: &str) -> Marker {
        Marker { label: "k".into(), target: Some(Target { file: file.into(), key: key.into() }) }
    }

    #[test]
    fn the_path_and_the_key_are_judged() {
        assert_eq!(one("/a/.env", "_K1").problem(false), None);
        assert_eq!(one("~/a/.env", "K").problem(true), None);
        for file in [".env", "./.env", "~", "~u/.env", "", "C:\\a\\.env", "a/.env"] {
            assert_eq!(one(file, "K").problem(false), Some(Problem::RelativePath), "{file}");
        }
        for file in ["C:\\a\\.env", "c:/a/.env"] {
            assert_eq!(one(file, "K").problem(true), None, "{file}");
        }
        for file in ["/a/.env", "\\\\host\\share\\.env", "C:.env", "C:\\", "~/\\\\host\\share\\.env", "~//\\\\host\\x", "~/\\x", "~/D:\\x", "~/D:x"] {
            assert_eq!(one(file, "K").problem(true), Some(Problem::RelativePath), "{file}");
        }
        for key in ["", "1K", "A-B", "A.B", "A B", "É", "K="] {
            assert_eq!(one("/a", key).problem(false), Some(Problem::BadKey), "{key}");
        }
        for file in ["/a\u{202e}vne.", "/a\u{7}", "/a\u{2028}", "/a\u{85}"] {
            assert_eq!(one(file, "K").problem(false), Some(Problem::HiddenCharacter), "{file:?}");
        }
        assert_eq!(Marker { label: "k".into(), target: None }.problem(false), Some(Problem::Malformed));
    }

    #[test]
    fn the_lengths_are_counted_as_the_page_counts_them() {
        let label = |n: usize| markers(&format!(":secret[{}]{{file=\"/a\" key=\"K\"}}", "𠮷".repeat(n))).len();
        assert_eq!((label(499), label(500)), (1, 0));
        let read = |n: usize| markers(&format!(":secret[k]{{file=\"/{}\" key=\"K\"}}", "a".repeat(n)))[0].target.is_some();
        assert_eq!((read(1982), read(1983)), (true, false));
    }

    #[test]
    fn a_mark_counts_for_the_same_file_and_key_only() {
        let was = [one("/a", "K"), one("/a", "L")];
        let marks = marks_of(&was, &[true, false]);
        assert_eq!(saved_in(&marks, &was), [true, false]);
        assert_eq!(saved_in(&marks, &[one("/b", "K"), one("/a", "K")]), [false, false]);
        assert_eq!(saved_in(&Value::Null, &was), [false, false]);
    }

    #[test]
    fn the_reply_names_each_field_and_whether_it_was_saved() {
        let dir = test_dir::TestDir::new("tomarigi-secret-reply");
        let md = ":secret[a]{file=\"~/.env\" key=\"A\"} :secret[b]{file=\".env\" key=\"B\"} :secret[c]";
        std::fs::write(dir.join(MARKS_FILE), marks_of(&markers(md), &[true, false, false]).to_string()).unwrap();
        assert_eq!(
            reply(md, &dir),
            Some(json!([
                { "label": "a", "file": "~/.env", "key": "A", "saved": true },
                { "label": "b", "file": ".env", "key": "B", "saved": false, "problem": Problem::RelativePath.text() },
                { "label": "c", "file": "", "key": "", "saved": false, "problem": Problem::Malformed.text() },
            ]))
        );
        assert_eq!(reply("no field", &dir), None);
    }
}
