// Taking a report's images, audio and video when it is sent (docs/design/reports.md "Images (R13)", "Audio and video
// (R13)"): every case of a local file, a download and a data URL, against a fake server on 127.0.0.1 started here (never
// the network). Limits that would take long or much disk to reach are passed smaller
use super::*;
use std::io::{BufRead, BufReader};
use std::net::TcpListener;
use std::sync::OnceLock;

const MB: u64 = 1024 * 1024;
const PNG: &[u8] = &[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4];
const SVG: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>"#;
const MP4: &[u8] = &[0, 0, 0, 0x18, b'f', b't', b'y', b'p', b'i', b's', b'o', b'm', 0, 0, 0, 0];
const WAV: &[u8] = &[b'R', b'I', b'F', b'F', 0, 0, 0, 0, b'W', b'A', b'V', b'E', b'f', b'm', b't', b' ', 0, 0, 0, 0];
// Short times for the test; the command uses LIMITS (15 s for an image, 120 s otherwise)
const TEST_LIMITS: Limits = Limits { image_download_ms: 300, media_download_ms: 1_500, ..report_core::media::LIMITS };

fn sized(head: &[u8], size: usize) -> Vec<u8> {
    let mut b = vec![0; size];
    b[..head.len()].copy_from_slice(head);
    b
}

/// A response: its status line and headers, then the body in pieces with a pause after the first
fn respond(stream: &mut std::net::TcpStream, path: &str, base: &str) {
    let ok = |s: &mut std::net::TcpStream, body: &[u8], extra: &str| {
        let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n{extra}Connection: close\r\n\r\n", body.len());
        s.write_all(head.as_bytes()).ok();
        s.write_all(body).ok();
    };
    let streamed = |s: &mut std::net::TcpStream, first: &[u8], rest: u64, wait_ms: u64| {
        s.write_all(b"HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n").ok();
        s.write_all(first).ok();
        std::thread::sleep(Duration::from_millis(wait_ms));
        let piece = vec![0u8; MB as usize];
        let mut sent = 0;
        while sent < rest {
            let n = (rest - sent).min(MB) as usize;
            if s.write_all(&piece[..n]).is_err() {
                return;
            }
            sent += n as u64;
        }
    };
    match path {
        "/ok.png" => ok(stream, PNG, ""),
        "/ok.svg" => ok(stream, SVG.as_bytes(), "Content-Type: text/plain\r\n"),
        "/ok.mp4" => ok(stream, &sized(MP4, 64 * 1024), ""),
        "/moved.png" => {
            let head = format!("HTTP/1.1 302 Found\r\nLocation: {base}/ok.png\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
            stream.write_all(head.as_bytes()).ok();
        }
        "/text.png" => ok(stream, b"<html>not found</html>", "Content-Type: image/png\r\n"),
        "/slow-answer" => {
            std::thread::sleep(Duration::from_millis(3_000));
            ok(stream, PNG, "");
        }
        // The first bytes say image, then the rest is late: cut at the image time
        "/slow-image.png" => streamed(stream, &sized(PNG, 5_000), 10, 3_000),
        // The first bytes say video, then the rest is late, but within the video time
        "/late-video.mp4" => streamed(stream, &sized(MP4, 5_000), 10, 600),
        "/big-length.png" => ok(stream, &sized(PNG, (TEST_LIMITS.image_bytes + 1) as usize), ""),
        "/big-stream.png" => streamed(stream, &sized(PNG, 5_000), TEST_LIMITS.image_bytes, 0),
        "/big-stream.mp4" => streamed(stream, &sized(MP4, 5_000), 2 * MB, 0),
        "/big-length.mp4" => ok(stream, &sized(MP4, (2 * MB) as usize), ""),
        _ => {
            stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 2\r\nConnection: close\r\n\r\nno").ok();
        }
    }
}

fn server() -> &'static str {
    static BASE: OnceLock<String> = OnceLock::new();
    BASE.get_or_init(|| {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let b = base.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let b = b.clone();
                std::thread::spawn(move || {
                    let mut stream = stream;
                    let mut line = String::new();
                    let mut reader = BufReader::new(stream.try_clone().unwrap());
                    reader.read_line(&mut line).ok();
                    loop {
                        let mut h = String::new();
                        if reader.read_line(&mut h).unwrap_or(0) == 0 || h == "\r\n" {
                            break;
                        }
                    }
                    let path = line.split_whitespace().nth(1).unwrap_or("/").to_string();
                    respond(&mut stream, &path, &b);
                });
            }
        });
        base
    })
}

struct Work {
    work: PathBuf,
    home: PathBuf,
}

fn sparse(path: &Path, head: &[u8], size: u64) {
    fs::write(path, head).unwrap();
    fs::OpenOptions::new().write(true).open(path).unwrap().set_len(size).unwrap();
}

fn work() -> &'static Work {
    static WORK: OnceLock<Work> = OnceLock::new();
    WORK.get_or_init(|| {
        let work = std::env::temp_dir().join(format!("report-media-{}", std::process::id()));
        let home = work.join("home");
        fs::create_dir_all(work.join("img")).unwrap();
        fs::create_dir_all(home.join("Pictures")).unwrap();
        fs::write(work.join("img/a.png"), PNG).unwrap();
        fs::write(work.join("b.svg"), SVG).unwrap();
        fs::write(work.join("voice.wav"), WAV).unwrap();
        fs::write(home.join("Pictures/c.png"), PNG).unwrap();
        fs::write(work.join("notes.txt"), "not an image").unwrap();
        sparse(&work.join("over.png"), PNG, TEST_LIMITS.image_bytes + 1);
        sparse(&work.join("fifteen.mp4"), MP4, 15 * MB);
        sparse(&work.join("over.mp4"), MP4, TEST_LIMITS.media_bytes + 1);
        for i in 1..=6 {
            sparse(&work.join(format!("nine-{i}.png")), PNG, 9 * MB);
        }
        for i in 1..=3 {
            sparse(&work.join(format!("twelve-{i}.mp4")), MP4, 12 * MB);
        }
        Work { work, home }
    })
}

fn new_folder() -> PathBuf {
    static N: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let n = N.fetch_add(1, Ordering::SeqCst);
    let f = std::env::temp_dir().join(format!("report-media-folder-{}-{n}", std::process::id()));
    fs::create_dir_all(&f).unwrap();
    f
}

fn take(markdown: &str, limits: Limits) -> (Vec<Value>, PathBuf) {
    let w = work();
    let folder = new_folder();
    let got = take_media(markdown, &w.work, &w.home, &folder, limits, |_| {}).unwrap();
    (got.entries, folder)
}

fn base64(bytes: &[u8]) -> String {
    const A: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for c in bytes.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            out.push(if i <= c.len() { A[(n >> (18 - 6 * i) & 63) as usize] as char } else { '=' });
        }
    }
    out
}

// A report in a system folder doesn't make that folder a place files are taken from
#[cfg(unix)]
#[test]
fn the_report_folder_widens_nothing() {
    let home = std::env::temp_dir().join(format!("allowed-home-{}", std::process::id()));
    fs::create_dir_all(&home).unwrap();
    let allowed = Allowed::new(&home);
    assert!(!allowed.contains(&fs::canonicalize("/etc").unwrap()));
    assert!(allowed.contains(&fs::canonicalize(&home).unwrap().join("a.png")));
    let dir = tempdir_of(&home, "in-home");
    assert!(allowed.contains(&dir), "a report folder inside the home is still allowed");
    fs::remove_dir_all(&home).ok();
}

fn tempdir_of(home: &Path, name: &str) -> PathBuf {
    let dir = home.join(name);
    fs::create_dir_all(&dir).unwrap();
    fs::canonicalize(dir).unwrap()
}

#[test]
fn taking_one_file() {
    let w = work();
    let base = server();
    let a = w.work.join("img/a.png").to_string_lossy().into_owned();
    let small = Limits { media_bytes: MB, ..TEST_LIMITS };
    let cases: Vec<(&str, String, Value, Limits)> = vec![
        ("a local relative PNG", "img/a.png".into(), json!({ "kind": "image", "type": "image/png" }), TEST_LIMITS),
        ("a local SVG", "b.svg".into(), json!({ "kind": "image", "type": "image/svg+xml" }), TEST_LIMITS),
        ("a local WAV", "voice.wav".into(), json!({ "kind": "audio", "type": "audio/wav" }), TEST_LIMITS),
        ("a video over the image limit", "fifteen.mp4".into(), json!({ "kind": "video", "bytes": 15 * MB }), TEST_LIMITS),
        ("absolute", a.clone(), json!({ "type": "image/png" }), TEST_LIMITS),
        ("home", "~/Pictures/c.png".into(), json!({ "type": "image/png" }), TEST_LIMITS),
        ("file://", format!("file://{a}"), json!({ "type": "image/png" }), TEST_LIMITS),
        ("missing", "nope.png".into(), json!({ "failed": "missing" }), TEST_LIMITS),
        ("a folder", "img".into(), json!({ "failed": "missing" }), TEST_LIMITS),
        ("not an image, audio or video", "notes.txt".into(), json!({ "failed": "not-media" }), TEST_LIMITS),
        ("an image over 10 MB", "over.png".into(), json!({ "failed": "too-large-image" }), TEST_LIMITS),
        ("a video over 200 MB", "over.mp4".into(), json!({ "failed": "too-large-media" }), TEST_LIMITS),
        ("outside the allowed folders", "/etc/hosts".into(), json!({ "failed": "outside" }), TEST_LIMITS),
        ("a download", format!("{base}/ok.png"), json!({ "type": "image/png" }), TEST_LIMITS),
        ("an SVG served as text", format!("{base}/ok.svg"), json!({ "type": "image/svg+xml" }), TEST_LIMITS),
        ("a video download", format!("{base}/ok.mp4"), json!({ "kind": "video", "type": "video/mp4" }), TEST_LIMITS),
        ("a redirect", format!("{base}/moved.png"), json!({ "type": "image/png" }), TEST_LIMITS),
        ("a 404", format!("{base}/missing.png"), json!({ "failed": "download-failed" }), TEST_LIMITS),
        ("nothing listening", "http://127.0.0.1:9/a.png".into(), json!({ "failed": "download-failed" }), TEST_LIMITS),
        ("a body that isn't media", format!("{base}/text.png"), json!({ "failed": "not-media" }), TEST_LIMITS),
        ("no answer within the video time", format!("{base}/slow-answer"), json!({ "failed": "timeout-media" }), TEST_LIMITS),
        ("an image too slow to end: the image time", format!("{base}/slow-image.png"), json!({ "failed": "timeout-image" }), TEST_LIMITS),
        ("a video late but within its time", format!("{base}/late-video.mp4"), json!({ "kind": "video" }), TEST_LIMITS),
        ("an image over 10 MB by Content-Length", format!("{base}/big-length.png"), json!({ "failed": "too-large-image" }), TEST_LIMITS),
        ("an image over 10 MB without Content-Length", format!("{base}/big-stream.png"), json!({ "failed": "too-large-image" }), TEST_LIMITS),
        ("a video over its limit by Content-Length", format!("{base}/big-length.mp4"), json!({ "failed": "too-large-media" }), small),
        ("a video over its limit without Content-Length", format!("{base}/big-stream.mp4"), json!({ "failed": "too-large-media" }), small),
        ("an SVG data URL", format!("data:image/svg+xml;base64,{}", base64(SVG.as_bytes())), json!({ "type": "image/svg+xml" }), TEST_LIMITS),
        ("a WAV data URL", format!("data:audio/wav;base64,{}", base64(WAV)), json!({ "kind": "audio" }), TEST_LIMITS),
        ("ftp", "ftp://127.0.0.1/a.png".into(), json!({ "failed": "unsupported" }), TEST_LIMITS),
    ];
    let wrong: Vec<String> = std::thread::scope(|s| {
        let runs: Vec<_> = cases
            .iter()
            .map(|(name, src, want, limits)| {
                s.spawn(move || {
                    let (entries, _) = take(&format!("![x]({src})"), *limits);
                    let got = &entries[0];
                    let fits = want.as_object().unwrap().iter().all(|(k, v)| &got[k] == v);
                    (!fits).then(|| format!("{name}: got {got}, want {want}"))
                })
            })
            .collect();
        runs.into_iter().filter_map(|r| r.join().unwrap()).collect()
    });
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

#[test]
fn files_are_numbered_in_report_order_each_once_nothing_half_written() {
    let (entries, folder) = take("![a](img/a.png) ![v](voice.wav) ![m](nope.png) ![a again](img/a.png)", TEST_LIMITS);
    assert_eq!(
        Value::Array(entries),
        json!([
            { "src": "img/a.png", "file": "1.png", "kind": "image", "type": "image/png", "bytes": PNG.len() },
            { "src": "voice.wav", "file": "2.wav", "kind": "audio", "type": "audio/wav", "bytes": WAV.len() },
            { "src": "nope.png", "failed": "missing" },
        ])
    );
    let mut names: Vec<String> =
        fs::read_dir(folder.join("media")).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
    names.sort();
    assert_eq!(names, ["1.png", "2.wav"]);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(fs::metadata(folder.join("media/1.png")).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(fs::metadata(folder.join("media")).unwrap().permissions().mode() & 0o777, 0o700);
    }
}

#[test]
fn nothing_to_take_no_media_folder() {
    let (entries, folder) = take("# Just text", TEST_LIMITS);
    assert!(entries.is_empty());
    assert!(!folder.join("media").exists());
}

fn outcomes(entries: &[Value]) -> Vec<String> {
    entries.iter().map(|e| e["failed"].as_str().unwrap_or("kept").to_string()).collect()
}

#[test]
fn past_50_mb_of_images_in_report_order_a_video_still_fits() {
    let markdown = (1..=6).map(|i| format!("![n{i}](nine-{i}.png)")).collect::<Vec<_>>().join("\n\n")
        + "\n\n![small](img/a.png)\n\n![v](fifteen.mp4)";
    let (entries, folder) = take(&markdown, TEST_LIMITS);
    assert_eq!(outcomes(&entries), ["kept", "kept", "kept", "kept", "kept", "total-images", "kept", "kept"]);
    assert!(!fs::read_dir(folder.join("media")).unwrap().any(|e| e.unwrap().file_name().to_string_lossy().ends_with(".part")));
}

#[test]
fn past_the_total_for_everything_in_report_order() {
    let (entries, _) =
        take("![a](twelve-1.mp4) ![b](twelve-2.mp4) ![c](twelve-3.mp4) ![d](img/a.png)", Limits { total_bytes: 30 * MB, ..TEST_LIMITS });
    assert_eq!(outcomes(&entries), ["kept", "kept", "total", "kept"]);
}

#[test]
fn the_downloads_are_counted_for_the_message() {
    let base = server();
    let w = work();
    let mut said = 0;
    let md = format!("![a]({base}/ok.png) ![b](img/a.png) ![c]({base}/missing.png)");
    take_media(&md, &w.work, &w.home, &new_folder(), TEST_LIMITS, |n| said = n).unwrap();
    assert_eq!(said, 2);
}
