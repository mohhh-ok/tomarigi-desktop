// markdown-it 0.6.1 takes an emphasis's position in the report for its position in the paragraph. In a paragraph whose
// later lines are indented (a list item's second line) that gives a wrong length, and subtracting it goes below zero: a
// panic unless its checks are off (`[profile.dev.package.markdown-it]` in src-tauri/Cargo.toml). Whether it does depends
// on how much text comes before, so each shape is tried after every length of text, and what the command reads from the
// report must be right too
use report_core::secret_marker::markers;
use report_core::sources::media_sources;
use std::panic::catch_unwind;

const EMPHASES: [&str; 9] = [
    "**Done.**",
    "*Done.*",
    "_Done._",
    "~~Done.~~",
    "***Done.***",
    "***Done.* Now**",
    "**Done. *Now***",
    "**Done\nNow**",
    "*Done **Now\nThen***",
];
// What starts the paragraph, and what each later line of it starts with
const BLOCKS: [(&str, &str); 5] = [("- ", "  "), ("10. ", "    "), ("> ", "> "), ("- > ", "  > "), ("", "   ")];

#[test]
fn emphasis_before_an_indented_line_is_read() {
    std::panic::set_hook(Box::new(|_| {}));
    let mut wrong = Vec::new();
    for emphasis in EMPHASES {
        for (first, later) in BLOCKS {
            for before in 0..120 {
                let item = format!("{emphasis} See ![a](a.png) and\n:secret[k]{{file=\"/a\" key=\"K\"}} *and* **![b](b.png)**\nthe end");
                let text = format!("{}\n\n{first}{}", "x".repeat(before), item.replace('\n', &format!("\n{later}")));
                let read = catch_unwind(|| (media_sources(&text), markers(&text).len()));
                if read.ok() != Some((vec!["a.png".to_string(), "b.png".to_string()], 1)) {
                    wrong.push(text);
                }
            }
        }
    }
    let _ = std::panic::take_hook();
    assert!(wrong.is_empty(), "{} reports were misread, e.g. {:?}", wrong.len(), &wrong[..wrong.len().min(3)]);
}
