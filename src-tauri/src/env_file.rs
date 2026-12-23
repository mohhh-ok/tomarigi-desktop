// A file of `KEY=value` lines, as text: what saving a value for a key would do to it, and the new text (docs/design/
// reports.md "Splitting a file", "Quoting"). Read strictly: where `sh`, dotenv, Bun and python-dotenv could see
// different entries, the file is refused rather than guessed at. Checked against those programs' own reading by
// tools/env-readers-check.ts
use serde::{Deserialize, Serialize};
use std::ops::Range;

const BOM: char = '\u{feff}';

/// What a save does to the file
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Act {
    Add,
    /// The key is there with nothing after `=`
    Fill,
    Replace,
    Create,
}

/// Why a file isn't sure to be `KEY=value` lines
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Cause {
    NotAssignment,
    Quote,
    Backslash,
    SharesLine,
    Characters,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Unread {
    pub line: usize,
    pub cause: Cause,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Refused {
    Empty,
    LineBreak,
    ControlCharacter,
    EndsInBackslash,
    NoCommonForm,
}

impl Refused {
    pub fn code(self) -> &'static str {
        match self {
            Refused::Empty => "empty",
            Refused::LineBreak => "lineBreak",
            Refused::ControlCharacter => "controlCharacter",
            Refused::EndsInBackslash => "endsInBackslash",
            Refused::NoCommonForm => "noCommonForm",
        }
    }
}

struct Entry<'a> {
    key: &'a str,
    /// The value as written, quotes included, without the spaces and the comment after it
    value: Range<usize>,
    /// `sh` reads this line wrongly whatever the value is
    sh_misreads: bool,
}

/// What a save would do, for one key of one text
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Plan {
    pub act: Act,
    pub sh_misreads: bool,
    /// Where the value goes; None: a line is added at the end
    span: Option<Range<usize>>,
}

/// The text of a file, or the line where it stops being text
pub(crate) fn text_of(bytes: &[u8]) -> Result<&str, Unread> {
    std::str::from_utf8(bytes).map_err(|e| {
        let line = bytes[..e.valid_up_to()].iter().filter(|b| **b == b'\n').count() + 1;
        Unread { line, cause: Cause::Characters }
    })
}

fn is_blank(c: char) -> bool {
    c == ' ' || c == '\t'
}

/// Where the quote that opens at `open` closes, looking no further than `end`. Err when it doesn't, or closes at a
/// place only some of the readers see
fn close_of(text: &str, open: usize, end: usize) -> Result<usize, Cause> {
    let bytes = text.as_bytes();
    let quote = bytes[open];
    let mut backslashes = 0;
    for (at, b) in bytes.iter().enumerate().take(end).skip(open + 1) {
        match *b {
            b'\\' => backslashes += 1,
            b if b == quote => {
                match (backslashes, quote) {
                    (0, _) => return Ok(at),
                    // Escaped for all of them
                    (n, b'"') if n % 2 == 1 => {}
                    _ => return Err(Cause::Quote),
                }
                backslashes = 0;
            }
            _ => backslashes = 0,
        }
    }
    Err(Cause::Quote)
}

fn starts_key(text: &str, key: &str) -> bool {
    text.strip_prefix(key).is_some_and(|rest| rest.starts_with('='))
}

/// The end of the value from `start` on a line that ends at `end`: before a comment and the spaces around it.
/// `after_blank`: a space stands right before `start`
fn end_on_line(text: &str, start: usize, end: usize, after_blank: bool, key: &str) -> Result<usize, Cause> {
    let bytes = text.as_bytes();
    let mut at = start;
    let mut blank = after_blank;
    let mut stop = end;
    while at < end {
        let b = bytes[at];
        if blank && b == b'#' {
            stop = at;
            break;
        }
        let separated = blank || (at > start && matches!(bytes[at - 1], b';' | b'&' | b'|'));
        if at > start && separated && starts_key(&text[at..end], key) {
            return Err(Cause::SharesLine);
        }
        blank = matches!(b, b' ' | b'\t');
        at = match b {
            b'\'' | b'"' | b'`' => close_of(text, at, end)? + 1,
            b'\\' if at + 1 == end => return Err(Cause::Backslash),
            // The character after a backslash is plain, a quote too
            b'\\' => at + 1 + text[at + 1..].chars().next().map_or(0, char::len_utf8),
            _ => at + text[at..].chars().next().map_or(1, char::len_utf8),
        };
    }
    Ok(start + text[start..stop].trim_end_matches(is_blank).len())
}

/// `[export ]NAME [=] …` at the start of a line: the name and where the text after `=` begins
fn name_and_value(line: &str) -> Option<(&str, usize, bool)> {
    let indent = line.len() - line.trim_start_matches(is_blank).len();
    let mut start = indent;
    if let Some(rest) = line[indent..].strip_prefix("export") {
        let after = rest.trim_start_matches(is_blank);
        if after.len() < rest.len() && !after.starts_with('=') {
            start = line.len() - after.len();
        }
    }
    let rest = &line[start..];
    let len = rest.find(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'))).unwrap_or(rest.len());
    if !rest.starts_with(|c: char| c.is_ascii_alphabetic() || c == '_') {
        return None;
    }
    let after = rest[len..].trim_start_matches(is_blank);
    let value = after.strip_prefix('=')?;
    let spaced = after.len() < rest.len() - len;
    Some((&rest[..len], line.len() - value.len(), spaced))
}

fn entries<'a>(text: &'a str, key: &str) -> Result<Vec<Entry<'a>>, Unread> {
    let mut out = Vec::new();
    let first = if text.starts_with(BOM) { BOM.len_utf8() } else { 0 };
    let (mut at, mut line) = (first, 1);
    while at < text.len() {
        let fail = |cause| Unread { line, cause };
        // The end of the line that `from` is on, without its CR, and where the next one begins
        let ends = |from: usize| {
            let next = text[from..].find('\n').map_or(text.len(), |n| from + n + 1);
            let end = text[from..next].strip_suffix('\n').map_or(next, |l| from + l.strip_suffix('\r').unwrap_or(l).len());
            (end, next)
        };
        let (mut end, mut next) = ends(at);
        let whole = &text[at..end];
        if whole.contains(['\r', '\0']) {
            return Err(fail(Cause::Characters));
        }
        let shown = whole.trim_start_matches(is_blank);
        if shown.is_empty() || shown.starts_with('#') {
            (at, line) = (next, line + 1);
            continue;
        }
        let (name, after, mut spaced) = name_and_value(whole).ok_or(fail(Cause::NotAssignment))?;
        let after = at + after;
        let start = after + (end - after - text[after..end].trim_start_matches(is_blank).len());
        let blank = start > after;
        let mut value = None;
        if text[start..end].starts_with(['\'', '"']) {
            let close = close_of(text, start, text.len()).map_err(fail)?;
            let over_lines = close > end;
            if over_lines {
                (end, next) = ends(close);
                if text[start..end].contains('\0') {
                    return Err(fail(Cause::Characters));
                }
            }
            let rest = &text[close + 1..end];
            let left = rest.trim_start_matches(is_blank);
            if left.is_empty() || (left.len() < rest.len() && left.starts_with('#')) {
                value = Some(start..close + 1);
            } else if over_lines {
                return Err(fail(Cause::Quote));
            }
        }
        let mut value = match value {
            Some(v) => v,
            None => start..end_on_line(text, start, end, blank, key).map_err(fail)?,
        };
        if value.is_empty() {
            value = after..after;
        } else {
            spaced |= blank;
        }
        out.push(Entry { key: name, value, sh_misreads: spaced || text[end..next].starts_with('\r') || (at == first && first > 0) });
        line += text[at..next].matches('\n').count();
        at = next;
    }
    Ok(out)
}

/// What saving a value for `key` does to `text`. The last one counts when the key is there more than once, as all the
/// readers take it
pub(crate) fn plan(text: &str, key: &str) -> Result<Plan, Unread> {
    let all = entries(text, key)?;
    let Some(e) = all.iter().rev().find(|e| e.key == key) else {
        let only_bom = text.chars().eq([BOM]);
        return Ok(Plan { act: Act::Add, sh_misreads: line_ending(text) == "\r\n" || only_bom, span: None });
    };
    let now = &text[e.value.clone()];
    let act = if matches!(now, "" | "''" | "\"\"") { Act::Fill } else { Act::Replace };
    Ok(Plan { act, sh_misreads: e.sh_misreads, span: Some(e.value.clone()) })
}

fn line_ending(text: &str) -> &'static str {
    match text.rfind('\n') {
        Some(at) if text[..at].ends_with('\r') => "\r\n",
        _ => "\n",
    }
}

/// The new text with `written` (from `written_as`) as the key's value. None when reading it back doesn't give the same
/// entries but for this one, which would be a mistake here: nothing is written then
pub(crate) fn apply(text: &str, key: &str, plan: &Plan, written: &str) -> Option<String> {
    let new = match &plan.span {
        Some(span) => format!("{}{written}{}", &text[..span.start], &text[span.end..]),
        None => {
            let ending = line_ending(text);
            let joined = text.is_empty() || text.ends_with('\n') || text.chars().eq([BOM]);
            format!("{text}{}{key}={written}{ending}", if joined { "" } else { ending })
        }
    };
    let before = entries(text, key).ok()?;
    let after = entries(&new, key).ok()?;
    let at = before.iter().rposition(|e| e.key == key).unwrap_or(before.len());
    let same = after.len() == before.len().max(at + 1)
        && after.iter().enumerate().all(|(i, e)| {
            let value = &new[e.value.clone()];
            if i == at { e.key == key && value == written } else { e.key == before[i].key && value == &text[before[i].value.clone()] }
        });
    same.then_some(new)
}

/// The value as it goes after `KEY=`: the first of plain, single quotes and double quotes that `sh`, zsh and dotenv all
/// read as it is (tests/fixtures/reports/secret-values.json, read by the page's test too)
pub(crate) fn written_as(value: &str) -> Result<String, Refused> {
    if value.is_empty() {
        return Err(Refused::Empty);
    }
    if value.contains(['\n', '\r']) {
        return Err(Refused::LineBreak);
    }
    if value.chars().any(|c| c.is_control() && c != '\t') {
        return Err(Refused::ControlCharacter);
    }
    // `'end\'` is right for sh and dotenv, but Bun and python-dotenv take the next line for a part of it
    if value.ends_with('\\') {
        return Err(Refused::EndsInBackslash);
    }
    let plain = |b: u8| b.is_ascii_alphanumeric() || b"_-./:@%+=,".contains(&b);
    if value.bytes().all(plain) && !value.starts_with('=') && !value.contains(":=") {
        return Ok(value.to_string());
    }
    if !value.contains('\'') {
        return Ok(format!("'{value}'"));
    }
    let followed = |mark: char, by: fn(char) -> bool| value.match_indices(mark).any(|(at, m)| value[at + m.len()..].starts_with(by));
    let expands = followed('$', |c| c != ' ');
    let escapes = followed('\\', |c| matches!(c, 'n' | 'r' | '$' | '\\' | '"' | '`'));
    if value.contains(['"', '`']) || expands || escapes {
        return Err(Refused::NoCommonForm);
    }
    Ok(format!("\"{value}\""))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn table(name: &str) -> Vec<Value> {
        let path = format!("{}/../tests/fixtures/reports/{name}", env!("CARGO_MANIFEST_DIR"));
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    #[test]
    fn files_become_what_the_table_says() {
        let written = written_as("n w").unwrap();
        for row in table("env-files.json") {
            let before = row["before"].as_str().unwrap();
            let got = match plan(before, "KEY") {
                Ok(p) => {
                    let mut v = json!({ "act": p.act, "after": apply(before, "KEY", &p, &written) });
                    if p.sh_misreads {
                        v["shMisreads"] = json!(true);
                    }
                    v
                }
                Err(e) => json!({ "why": "notKeyValue", "cause": e.cause, "line": e.line }),
            };
            let mut want = row.clone();
            for k in ["name", "before"] {
                want.as_object_mut().unwrap().remove(k);
            }
            assert_eq!(got, want, "{}", row["name"]);
        }
    }

    #[test]
    fn values_are_written_as_the_table_says() {
        for row in table("secret-values.json") {
            let got = match written_as(row["value"].as_str().unwrap()) {
                Ok(w) => json!({ "written": w }),
                Err(r) => json!({ "refused": r.code() }),
            };
            let key = got.as_object().unwrap().keys().next().unwrap().clone();
            assert_eq!(got[&key], row[&key], "{}", row["value"]);
        }
    }

    #[test]
    #[ignore = "run by tools/env-readers-check.ts, which names the files: values in, how each is written out"]
    fn values_for_the_real_readers() {
        let of = |name: &str| std::env::var(name).unwrap();
        let values: Vec<String> = serde_json::from_str(&std::fs::read_to_string(of("ENV_READERS_IN")).unwrap()).unwrap();
        let written: Vec<Option<String>> = values.iter().map(|v| written_as(v).ok()).collect();
        std::fs::write(of("ENV_READERS_OUT"), serde_json::to_string(&written).unwrap()).unwrap();
    }

    #[test]
    fn a_file_that_is_no_text_names_its_line() {
        assert_eq!(text_of(b"A=1\nB=\xff\n"), Err(Unread { line: 2, cause: Cause::Characters }));
    }

    // Whatever the bytes, it answers: a panic would end the app
    #[test]
    fn odd_texts_are_answered() {
        const BITS: [&str; 16] = ["KEY=", "KEY", "=", "'", "\"", "\\", "\n", "\r\n", " ", "#", "日", "`", "export ", "A=", ";", "\u{feff}"];
        for n in 0..BITS.len().pow(4) {
            let text: String = (0..4).map(|i| BITS[n / BITS.len().pow(i) % BITS.len()]).collect();
            if let Ok(p) = plan(&text, "KEY") {
                assert!(apply(&text, "KEY", &p, "'n w'").is_some(), "{text:?}");
            }
        }
    }
}
