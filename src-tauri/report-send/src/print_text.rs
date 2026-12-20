// `send --print-text ja|en [--skill-dir <folder>]`: prints R19's text from the skill's folder, for the Codex hook the
// user pastes (R27 in docs/design/reports.md, "The command's option"). What a SessionStart hook prints goes to the
// model, so nothing else is printed on stdout, and a run that must not send reports (R23) gets nothing
use std::path::{Path, PathBuf};

pub(crate) const OPTION: &str = "--print-text";

pub(crate) enum Outcome {
    /// Print this and exit 0
    Text(String),
    /// Print nothing and exit 0
    Nothing,
    /// A line for stderr and the exit code
    Fail(String, i32),
}

/// `args` are the arguments after `--print-text`
pub(crate) fn run(args: &[String], no_report: bool, own_folder: Option<PathBuf>) -> Outcome {
    if no_report {
        return Outcome::Nothing;
    }
    let lang = match args.first().map(String::as_str) {
        Some(l @ ("ja" | "en")) => l,
        _ => return Outcome::Fail("Usage: send --print-text ja|en [--skill-dir <folder>]".into(), 2),
    };
    let folder = match args.get(1).map(String::as_str) {
        Some("--skill-dir") => match args.get(2) {
            Some(dir) => PathBuf::from(dir),
            None => return Outcome::Fail("Usage: send --print-text ja|en [--skill-dir <folder>]".into(), 2),
        },
        Some(_) => return Outcome::Fail("Usage: send --print-text ja|en [--skill-dir <folder>]".into(), 2),
        None => match own_folder {
            Some(f) => f,
            None => return Outcome::Fail("tomarigi-report: couldn't tell which folder this program is in".into(), 1),
        },
    };
    read(&folder, lang)
}

fn read(folder: &Path, lang: &str) -> Outcome {
    let file = folder.join(format!("reply-as-report.{lang}.md"));
    match std::fs::read_to_string(&file) {
        Ok(text) => Outcome::Text(text),
        Err(e) => Outcome::Fail(format!("tomarigi-report: couldn't read {}: {e}", file.display()), 1),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use test_dir::TestDir;

    fn args(a: &[&str]) -> Vec<String> {
        a.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn prints_the_language_asked_from_the_folder_given_or_its_own() {
        let dir = TestDir::new("print-text");
        std::fs::write(dir.join("reply-as-report.ja.md"), "## 日本語\n").unwrap();
        std::fs::write(dir.join("reply-as-report.en.md"), "## English\n").unwrap();
        let given = run(&args(&["ja", "--skill-dir", dir.path().to_str().unwrap()]), false, None);
        assert!(matches!(given, Outcome::Text(t) if t == "## 日本語\n"));
        let own = run(&args(&["en"]), false, Some(dir.to_path_buf()));
        assert!(matches!(own, Outcome::Text(t) if t == "## English\n"));
    }

    #[test]
    fn prints_nothing_when_the_run_must_not_send_reports() {
        assert!(matches!(run(&args(&["ja"]), true, None), Outcome::Nothing));
        assert!(matches!(run(&args(&["xx"]), true, None), Outcome::Nothing));
    }

    #[test]
    fn a_wrong_language_or_a_missing_file_fails() {
        assert!(matches!(run(&args(&["fr"]), false, None), Outcome::Fail(_, 2)));
        assert!(matches!(run(&args(&[]), false, None), Outcome::Fail(_, 2)));
        assert!(matches!(run(&args(&["ja", "--skill-dir"]), false, None), Outcome::Fail(_, 2)));
        let empty = TestDir::new("print-text-none");
        assert!(matches!(run(&args(&["ja", "--skill-dir", empty.path().to_str().unwrap()]), false, None), Outcome::Fail(_, 1)));
    }
}
