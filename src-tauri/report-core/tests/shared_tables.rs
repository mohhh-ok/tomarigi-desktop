// The tables in tests/fixtures/reports/, read by this test and by the bun tests, so the command (Rust) and the report
// window (markdown-it.js) give the same results (docs/design/reports.md "Tests that keep the command and the window
// giving the same results")
use report_core::classify::{classify, Source};
use report_core::media::sniff_media;
use report_core::sources::media_sources;
use serde_json::Value;

fn table(name: &str) -> Value {
    let path = format!("{}/../../tests/fixtures/reports/{name}", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"))).unwrap()
}

#[test]
fn sources_are_the_ones_markdown_it_gives() {
    let mut wrong = Vec::new();
    for row in table("sources.json").as_array().unwrap() {
        let want: Vec<String> = row["srcs"].as_array().unwrap().iter().map(|s| s.as_str().unwrap().to_string()).collect();
        let got = media_sources(row["markdown"].as_str().unwrap());
        if got != want {
            wrong.push(format!("{}: got {got:?}, want {want:?}", row["name"]));
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

#[test]
fn secret_fields_are_the_ones_the_page_shows() {
    let mut wrong = Vec::new();
    for row in table("secrets.json").as_array().unwrap() {
        let got: Vec<Value> = report_core::secret_marker::markers(row["markdown"].as_str().unwrap())
            .into_iter()
            .map(|m| match m.target {
                Some(t) => serde_json::json!({ "label": m.label, "file": t.file, "key": t.key }),
                None => serde_json::json!({ "label": m.label, "malformed": true }),
            })
            .collect();
        if row["fields"] != Value::Array(got.clone()) {
            wrong.push(format!("{}: got {got:?}", row["name"]));
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

#[test]
fn a_report_asks_the_user_when_the_page_shows_a_control() {
    for row in table("asks.json").as_array().unwrap() {
        assert_eq!(report_core::secret_marker::asks(row["markdown"].as_str().unwrap()), row["asks"] == true, "{}", row["name"]);
    }
}

fn as_json(s: &Source) -> Value {
    match s {
        Source::Local(path) => serde_json::json!({ "kind": "local", "path": path }),
        Source::Remote(url) => serde_json::json!({ "kind": "remote", "url": url }),
        Source::Data { mime, base64, payload } => {
            serde_json::json!({ "kind": "data", "mime": mime, "base64": base64, "payload": payload })
        }
        Source::Unsupported => serde_json::json!({ "kind": "unsupported" }),
    }
}

#[test]
fn sources_are_classified() {
    let t = table("classify.json");
    let mut wrong = Vec::new();
    for row in t["rows"].as_array().unwrap() {
        let os = row["os"].as_str().unwrap();
        for (windows, folders) in [(false, &t["unix"]), (true, &t["windows"])] {
            if (os == "unix" && windows) || (os == "windows" && !windows) {
                continue;
            }
            let src = row["src"].as_str().unwrap();
            let got = as_json(&classify(src, folders["reportDir"].as_str().unwrap(), folders["home"].as_str(), windows));
            if got != row["expect"] {
                wrong.push(format!("{} (windows: {windows}): got {got}, want {}", row["name"], row["expect"]));
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

fn head_bytes(head: &Value) -> Vec<u8> {
    let hex = head["hex"].as_str().unwrap_or("");
    let mut out: Vec<u8> = (0..hex.len()).step_by(2).map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap()).collect();
    out.extend_from_slice(head["text"].as_str().unwrap_or("").as_bytes());
    out
}

#[test]
fn files_are_told_by_their_bytes() {
    let mut wrong = Vec::new();
    for row in table("sniff.json").as_array().unwrap() {
        let got = sniff_media(&head_bytes(&row["head"])).map(|s| {
            let kind = serde_json::to_value(s.kind).unwrap();
            format!("{} {} {}", kind.as_str().unwrap(), s.mime, s.ext)
        });
        if got.as_deref() != row["expect"].as_str() {
            wrong.push(format!("{}: got {got:?}, want {}", row["name"], row["expect"]));
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}
