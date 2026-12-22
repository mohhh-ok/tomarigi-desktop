// Fetching a report's sources on the network on the window's button (docs/design/reports.md "Images on the network,
// fetched by the app on the button (R13)"), against a fake server on 127.0.0.1 started here (never the network). Times
// and limits that would take long to reach are passed smaller
use super::*;
use std::io::{BufRead, BufReader};
use std::net::TcpListener;
use std::sync::OnceLock;

const MB: u64 = 1024 * 1024;
const PNG: &[u8] = &[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4];
const SVG: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>"#;
const MP4: &[u8] = &[0, 0, 0, 0x18, b'f', b't', b'y', b'p', b'i', b's', b'o', b'm', 0, 0, 0, 0];
const TEST_LIMITS: Limits = Limits { download_ms: 1_500, ..LIMITS };

fn sized(head: &[u8], size: usize) -> Vec<u8> {
    let mut b = vec![0; size];
    b[..head.len()].copy_from_slice(head);
    b
}

struct Seen {
    // How many times each path was asked for, and whether any request carried an Authorization or a Cookie
    asked: HashMap<String, usize>,
    credentials: bool,
    // The User-Agent each path was asked with
    agents: HashMap<String, String>,
}

fn seen() -> &'static Mutex<Seen> {
    static SEEN: OnceLock<Mutex<Seen>> = OnceLock::new();
    SEEN.get_or_init(|| Mutex::new(Seen { asked: HashMap::new(), credentials: false, agents: HashMap::new() }))
}

fn asked(path: &str) -> usize {
    seen().lock().unwrap().asked.get(path).copied().unwrap_or(0)
}

fn respond(stream: &mut std::net::TcpStream, path: &str, base: &str) {
    let ok = |s: &mut std::net::TcpStream, body: &[u8], extra: &str| {
        let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n{extra}Connection: close\r\n\r\n", body.len());
        s.write_all(head.as_bytes()).ok();
        s.write_all(body).ok();
    };
    let status = |s: &mut std::net::TcpStream, line: &str, extra: &str| {
        let head = format!("HTTP/1.1 {line}\r\n{extra}Content-Length: 0\r\nConnection: close\r\n\r\n");
        s.write_all(head.as_bytes()).ok();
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
        "/ok.png" | "/ok-2.png" | "/agent.png" => ok(stream, PNG, ""),
        "/forbidden-logged.png" => status(stream, "403 Forbidden", ""),
        "/missing-logged.png" => status(stream, "404 Not Found", ""),
        "/ok.svg" => ok(stream, SVG.as_bytes(), "Content-Type: text/plain\r\n"),
        "/ok.mp4" => ok(stream, &sized(MP4, 64 * 1024), ""),
        // The test server is plain http, so a redirect to it is refused like any redirect off https
        "/moved.png" => status(stream, "302 Found", &format!("Location: {base}/ok.png\r\n")),
        "/away.png" => status(stream, "302 Found", "Location: https://elsewhere.invalid/ok.png\r\n"),
        "/login.png" | "/login-again.png" => status(stream, "401 Unauthorized", ""),
        "/forbidden.png" => status(stream, "403 Forbidden", ""),
        "/broken.png" | "/broken-again.png" => status(stream, "503 Service Unavailable", ""),
        "/text.png" => ok(stream, b"<html>not found</html>", "Content-Type: image/png\r\n"),
        "/slow-answer" => {
            std::thread::sleep(Duration::from_millis(3_000));
            ok(stream, PNG, "");
        }
        "/slow-image.png" => streamed(stream, &sized(PNG, 5_000), 10, 3_000),
        "/late-video.mp4" => streamed(stream, &sized(MP4, 5_000), 10, 600),
        "/big-length.png" => ok(stream, &sized(PNG, (MB + 1) as usize), ""),
        "/big-stream.png" => streamed(stream, &sized(PNG, 5_000), 2 * MB, 0),
        "/twelve.png" => ok(stream, &sized(PNG, (12 * MB) as usize), ""),
        "/big-stream.mp4" => streamed(stream, &sized(MP4, 5_000), 2 * MB, 0),
        "/big-length.mp4" => ok(stream, &sized(MP4, (2 * MB) as usize), ""),
        "/nine.png" => ok(stream, &sized(PNG, (9 * MB) as usize), ""),
        _ => status(stream, "404 Not Found", ""),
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
                    let (mut credentials, mut agent) = (false, String::new());
                    loop {
                        let mut h = String::new();
                        if reader.read_line(&mut h).unwrap_or(0) == 0 || h == "\r\n" {
                            break;
                        }
                        let lower = h.to_ascii_lowercase();
                        credentials |= lower.starts_with("authorization:") || lower.starts_with("cookie:");
                        if lower.starts_with("user-agent:") {
                            agent = h["user-agent:".len()..].trim().to_string();
                        }
                    }
                    let path = line.split_whitespace().nth(1).unwrap_or("/").to_string();
                    {
                        let mut s = seen().lock().unwrap();
                        *s.asked.entry(path.clone()).or_default() += 1;
                        s.credentials |= credentials;
                        s.agents.insert(path.clone(), agent);
                    }
                    respond(&mut stream, &path, &b);
                });
            }
        });
        base
    })
}

fn new_folder(media: Value) -> test_dir::TestDir {
    let f = test_dir::TestDir::new("report-fetch");
    fs::create_dir_all(f.join("media")).unwrap();
    fs::write(f.join("media.json"), json!({ "v": 1, "media": media }).to_string()).unwrap();
    f
}

fn remote(src: &str) -> Value {
    json!({ "src": src, "remote": true })
}

fn fetch_in(folder: &Path, limits: Limits, retry: bool, stop: Arc<AtomicBool>) -> Vec<Value> {
    fetch_shown(folder, limits, retry, stop, HashMap::new())
}

fn fetch_shown(folder: &Path, limits: Limits, retry: bool, stop: Arc<AtomicBool>, shown: HashMap<String, Place>) -> Vec<Value> {
    let mut events = Vec::new();
    tauri::async_runtime::block_on(run(folder.to_path_buf(), limits, stop, retry, shown, |_| {}, |d, t, e, _| events.push(json!([d, t, e]))))
        .unwrap();
    read_media(folder).unwrap()
}

// The fetch goes only to the place the line showed: `localhost` resolves to this computer, so shown there it is
// fetched (connected to the checked address, on the address's own port), shown as public or unknown it isn't
#[test]
fn a_name_is_fetched_only_where_the_line_showed_it() {
    let port = server().rsplit(':').next().unwrap().to_string();
    let src = format!("http://localhost:{port}/ok.png");
    let with = |place: Place| {
        let folder = new_folder(json!([remote(&src)]));
        let shown = HashMap::from([("localhost".to_string(), place)]);
        fetch_shown(&folder, TEST_LIMITS, false, Arc::new(AtomicBool::new(false)), shown).remove(0)
    };
    assert_eq!(with(Place::Local)["type"], "image/png");
    assert_eq!(with(Place::Public)["failed"], "place-changed");
    assert_eq!(with(Place::Unknown)["failed"], "place-changed");
    assert_eq!(with(Place::Network)["failed"], "place-changed");
}

#[test]
fn the_addresses_kept_for_a_place() {
    let ips: Vec<IpAddr> = ["8.8.8.8", "127.0.0.1", "192.168.1.2", "::1"].iter().map(|s| s.parse().unwrap()).collect();
    let as_text = |v: Vec<IpAddr>| v.iter().map(|i| i.to_string()).collect::<Vec<_>>();
    assert_eq!(as_text(pinned_addrs(Place::Public, &ips)), ["8.8.8.8"]);
    assert_eq!(as_text(pinned_addrs(Place::Unknown, &ips)), ["8.8.8.8"]);
    assert_eq!(as_text(pinned_addrs(Place::Local, &ips)), ["127.0.0.1", "::1"]);
    assert_eq!(as_text(pinned_addrs(Place::Network, &ips)), ["192.168.1.2"]);
    assert!(pinned_addrs(Place::Public, &ips[1..2]).is_empty());
}

fn fetch(media: Value, limits: Limits) -> (Vec<Value>, test_dir::TestDir) {
    let folder = new_folder(media);
    let got = fetch_in(&folder, limits, false, Arc::new(AtomicBool::new(false)));
    (got, folder)
}

fn parts_left(folder: &Path) -> bool {
    fs::read_dir(folder.join("media")).unwrap().any(|e| e.unwrap().file_name().to_string_lossy().ends_with(".part"))
}

#[test]
fn fetching_one_address() {
    let base = server();
    let small = Limits { media_bytes: MB, ..TEST_LIMITS };
    let cases: Vec<(&str, String, Value, Limits)> = vec![
        ("an image", format!("{base}/ok.png"), json!({ "kind": "image", "type": "image/png", "file": "1.png", "remote": true }), TEST_LIMITS),
        ("an SVG served as text", format!("{base}/ok.svg"), json!({ "type": "image/svg+xml" }), TEST_LIMITS),
        ("a video", format!("{base}/ok.mp4"), json!({ "kind": "video", "type": "video/mp4" }), TEST_LIMITS),
        ("a redirect to http", format!("{base}/moved.png"), json!({ "failed": "redirect", "retry": null }), TEST_LIMITS),
        ("a redirect to another host", format!("{base}/away.png"), json!({ "failed": "redirect" }), TEST_LIMITS),
        ("a 401", format!("{base}/login.png"), json!({ "failed": "sign-in", "retry": null }), TEST_LIMITS),
        ("a 403", format!("{base}/forbidden.png"), json!({ "failed": "sign-in" }), TEST_LIMITS),
        ("a 404, not tried again", format!("{base}/missing.png"), json!({ "failed": "download-failed", "retry": null }), TEST_LIMITS),
        ("a 503, tried again", format!("{base}/broken.png"), json!({ "failed": "download-failed", "retry": true }), TEST_LIMITS),
        ("nothing listening", "http://127.0.0.1:9/a.png".into(), json!({ "failed": "download-failed", "retry": true }), TEST_LIMITS),
        ("a body that isn't media", format!("{base}/text.png"), json!({ "failed": "not-media", "retry": null }), TEST_LIMITS),
        ("no answer within the video time", format!("{base}/slow-answer"), json!({ "failed": "timeout-media", "retry": true }), TEST_LIMITS),
        ("an image too slow to end, at the one time for every kind", format!("{base}/slow-image.png"), json!({ "failed": "timeout-media", "retry": true }), TEST_LIMITS),
        ("an image over the old 10 MB", format!("{base}/twelve.png"), json!({ "kind": "image", "type": "image/png", "bytes": 12 * MB }), TEST_LIMITS),
        ("a video late but within its time", format!("{base}/late-video.mp4"), json!({ "kind": "video" }), TEST_LIMITS),
        ("an image over the limit by Content-Length", format!("{base}/big-length.png"), json!({ "failed": "too-large-media" }), small),
        ("an image over the limit without Content-Length", format!("{base}/big-stream.png"), json!({ "failed": "too-large-media" }), small),
        ("a video over its limit by Content-Length", format!("{base}/big-length.mp4"), json!({ "failed": "too-large-media" }), small),
        ("a video over its limit without Content-Length", format!("{base}/big-stream.mp4"), json!({ "failed": "too-large-media" }), small),
    ];
    let wrong: Vec<String> = std::thread::scope(|s| {
        let runs: Vec<_> = cases
            .iter()
            .map(|(name, src, want, limits)| {
                s.spawn(move || {
                    let (got, folder) = fetch(json!([remote(src)]), *limits);
                    let got = &got[0];
                    let fits = want.as_object().unwrap().iter().all(|(k, v)| &got[k] == v) && !parts_left(&folder);
                    (!fits).then(|| format!("{name}: got {got}, want {want}"))
                })
            })
            .collect();
        runs.into_iter().filter_map(|r| r.join().unwrap()).collect()
    });
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

// Some servers refuse a request without a User-Agent (upload.wikimedia.org answers 403)
#[test]
fn the_app_and_its_version_are_sent_as_the_user_agent() {
    let base = server();
    let (got, _) = fetch(json!([remote(&format!("{base}/agent.png"))]), TEST_LIMITS);
    assert_eq!(got[0]["type"], "image/png");
    let agent = seen().lock().unwrap().agents.get("/agent.png").cloned();
    assert_eq!(agent.as_deref(), Some(concat!("Tomarigi/", env!("CARGO_PKG_VERSION"))));
}

// The log says what the server answered or what failed, beside the reason, and the host only
#[test]
fn the_log_says_the_status_or_the_error() {
    let base = server();
    let line = |src: String| {
        let folder = new_folder(json!([remote(&src)]));
        let mut lines = Vec::new();
        let stop = Arc::new(AtomicBool::new(false));
        tauri::async_runtime::block_on(run(folder.to_path_buf(), TEST_LIMITS, stop, false, HashMap::new(), |_| {}, |_, _, e, w| {
            lines.push(log_line(e, w))
        }))
        .unwrap();
        lines.remove(0)
    };
    assert_eq!(line(format!("{base}/forbidden-logged.png")), "127.0.0.1: sign-in (HTTP 403)");
    assert_eq!(line(format!("{base}/missing-logged.png")), "127.0.0.1: download-failed (HTTP 404)");
    assert_eq!(line(format!("{base}/ok.png")), "127.0.0.1: 12 bytes");
    let refused = line("http://127.0.0.1:9/a.png".into());
    assert!(refused.starts_with("127.0.0.1: download-failed (connect: "), "{refused}");
    assert!(!refused.contains("a.png"), "{refused}");
}

// A proxy would resolve the name itself, past the pinned addresses, so none is used: the variables are set in a child
// run of this test binary (setting them here would race the other tests reading the environment)
const PROXY_CHILD: &str = "TOMARIGI_TEST_PROXY_CHILD";

#[test]
fn no_proxy_is_used_even_when_one_is_set() {
    let proxy = TcpListener::bind("127.0.0.1:0").unwrap();
    let proxy_url = format!("http://{}", proxy.local_addr().unwrap());
    let used = Arc::new(AtomicBool::new(false));
    let u = used.clone();
    std::thread::spawn(move || {
        for s in proxy.incoming().flatten() {
            u.store(true, Ordering::SeqCst);
            drop(s);
        }
    });
    let mut child = std::process::Command::new(std::env::current_exe().unwrap());
    child.args(["--ignored", "--exact", "report_fetch::tests::proxy_child_fetches"]).env(PROXY_CHILD, "1");
    for name in ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"] {
        child.env(name, &proxy_url);
    }
    child.env_remove("NO_PROXY").env_remove("no_proxy");
    let out = child.output().unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stdout));
    assert!(String::from_utf8_lossy(&out.stdout).contains("1 passed"), "{}", String::from_utf8_lossy(&out.stdout));
    assert!(!used.load(Ordering::SeqCst), "the proxy was connected to");
}

#[test]
#[ignore = "run by no_proxy_is_used_even_when_one_is_set"]
fn proxy_child_fetches() {
    assert!(std::env::var_os(PROXY_CHILD).is_some());
    let (got, _) = fetch(json!([remote(&format!("{}/ok.png", server()))]), TEST_LIMITS);
    assert_eq!(got[0]["type"], "image/png", "{}", got[0]);
}

#[test]
fn nothing_that_signs_in_is_sent() {
    let base = server();
    let with_user = base.replace("http://", "http://someone:secret@");
    let (got, _) = fetch(json!([remote(&format!("{with_user}/ok-2.png"))]), TEST_LIMITS);
    assert_eq!(got[0]["type"], "image/png");
    assert!(!seen().lock().unwrap().credentials, "no Authorization or Cookie header");
}

#[test]
fn the_others_are_kept_and_numbering_continues_after_the_local_copies() {
    let base = server();
    let media = json!([
        { "src": "a.png", "file": "1.png", "kind": "image", "type": "image/png", "bytes": 12 },
        remote(&format!("{base}/ok.mp4")),
        { "src": "gone.png", "failed": "missing" },
        { "src": "v.mp4", "file": "2.mp4", "kind": "video", "type": "video/mp4", "bytes": 16 },
        remote(&format!("{base}/ok.png")),
    ]);
    let (got, folder) = fetch(media.clone(), TEST_LIMITS);
    assert_eq!(got[0], media[0]);
    assert_eq!(got[2], media[2]);
    assert_eq!(got[3], media[3]);
    assert_eq!(got[1]["file"], "3.mp4");
    assert_eq!(got[4]["file"], "4.png");
    assert!(folder.join("media/4.png").is_file());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(fs::metadata(folder.join("media/4.png")).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(fs::metadata(folder.join("media.json")).unwrap().permissions().mode() & 0o777, 0o600);
    }
}

#[test]
fn the_totals_count_the_local_copies_first_in_report_order() {
    let base = server();
    let media = json!([
        { "src": "a.png", "file": "1.png", "kind": "image", "type": "image/png", "bytes": 30 * MB },
        { "src": "b.mp4", "file": "2.mp4", "kind": "video", "type": "video/mp4", "bytes": 12 * MB },
        remote(&format!("{base}/nine.png")),
        remote(&format!("{base}/ok.png")),
    ]);
    let (got, _) = fetch(media, Limits { total_bytes: 50 * MB, ..TEST_LIMITS });
    assert_eq!(got[2]["failed"], "total", "images and video count in one total");
    assert_eq!(got[3]["type"], "image/png");
}

#[test]
fn stopping_leaves_the_rest_waiting_and_no_part() {
    let base = server();
    let folder = new_folder(json!([remote(&format!("{base}/ok.png")), remote(&format!("{base}/slow-answer"))]));
    let stop = Arc::new(AtomicBool::new(false));
    let flag = stop.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(400));
        flag.store(true, Ordering::SeqCst);
    });
    let started = Instant::now();
    let got = fetch_in(&folder, TEST_LIMITS, false, stop);
    assert!(started.elapsed() < Duration::from_millis(1_200), "stopped within a stop check, not at the time limit");
    assert_eq!(got[0]["type"], "image/png", "a fetched entry stays");
    assert_eq!(got[1], remote(&format!("{base}/slow-answer")));
    assert!(!parts_left(&folder));
}

#[test]
fn trying_again_fetches_only_what_can_pass() {
    let base = server();
    let broken = format!("{base}/broken-again.png");
    let login = format!("{base}/login-again.png");
    let folder = new_folder(json!([
        { "src": broken, "remote": true, "failed": "download-failed", "retry": true },
        { "src": login, "remote": true, "failed": "sign-in" },
    ]));
    let (b, l) = (asked("/broken-again.png"), asked("/login-again.png"));
    let got = fetch_in(&folder, TEST_LIMITS, true, Arc::new(AtomicBool::new(false)));
    assert_eq!(asked("/broken-again.png"), b + 1);
    assert_eq!(asked("/login-again.png"), l);
    assert_eq!(got[1]["failed"], "sign-in");
    // Without retry, a failure isn't fetched again
    fetch_in(&folder, TEST_LIMITS, false, Arc::new(AtomicBool::new(false)));
    assert_eq!(asked("/broken-again.png"), b + 1);
}

#[test]
fn one_fetch_per_report() {
    let id = "20261203-120000-0000beef";
    let first = begin(id);
    assert!(first.is_some());
    assert!(begin(id).is_none(), "a second press while one runs starts nothing");
    end(id);
    assert!(begin(id).is_some(), "after it ends, the button fetches again");
    end(id);
}

#[test]
fn stop_and_wait_returns_once_the_fetch_ends() {
    let id = "20261203-120000-0000cafe";
    let stop = begin(id).unwrap();
    std::thread::spawn(move || {
        while !stop.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(5));
        }
        std::thread::sleep(Duration::from_millis(50));
        end("20261203-120000-0000cafe");
    });
    let started = Instant::now();
    stop_and_wait(id);
    assert!(!RUNNING.lock().unwrap().contains_key(id));
    assert!(started.elapsed() < Duration::from_secs(1));
}

#[test]
fn where_an_address_is() {
    let cases = [
        ("localhost", Some(Place::Local)),
        ("app.localhost", Some(Place::Local)),
        ("127.0.0.1", Some(Place::Local)),
        ("127.8.0.1", Some(Place::Local)),
        ("[::1]", Some(Place::Local)),
        ("0.0.0.0", Some(Place::Local)),
        ("[::ffff:127.0.0.1]", Some(Place::Local)),
        ("10.0.0.5", Some(Place::Network)),
        ("172.16.3.4", Some(Place::Network)),
        ("172.32.0.1", Some(Place::Public)),
        ("192.168.1.10", Some(Place::Network)),
        ("169.254.0.1", Some(Place::Network)),
        ("100.64.0.1", Some(Place::Network)),
        ("100.128.0.1", Some(Place::Public)),
        ("[fd00::1]", Some(Place::Network)),
        ("[fe80::1]", Some(Place::Network)),
        ("printer.local", Some(Place::Network)),
        ("8.8.8.8", Some(Place::Public)),
        ("[2001:db8::1]", Some(Place::Public)),
        ("example.com", None),
    ];
    for (host, want) in cases {
        assert_eq!(place_by_name(host), want, "{host}");
    }
    assert_eq!(place_of_addrs(["8.8.8.8".parse().unwrap(), "127.0.0.1".parse().unwrap()]), Place::Local);
    assert_eq!(place_of_addrs([]), Place::Unknown);
}

#[test]
fn which_redirects_are_followed() {
    let u = |s: &str| Url::parse(s).unwrap();
    let from = u("https://img.example.com/a.png");
    let cases = [
        ("https://img.example.com/b.png", 1, true),
        ("https://img.example.com:8443/b.png", 1, false),
        ("https://img.example.com:443/b.png", 1, true),
        ("https://img.example.com/b.png", 10, true),
        ("https://img.example.com/b.png", 11, false),
        ("http://img.example.com/b.png", 1, false),
        ("https://cdn.example.com/b.png", 1, false),
        ("https://example.com/b.png", 1, false),
    ];
    for (to, hops, want) in cases {
        assert_eq!(redirect_allowed(&from, &u(to), hops), want, "{to} after {hops}");
    }
    assert!(redirect_allowed(&u("http://img.example.com/a.png"), &u("https://img.example.com/a.png"), 1));
    assert!(!redirect_allowed(&u("http://localhost:5173/a.png"), &u("https://localhost/a.png"), 1));
    assert!(redirect_allowed(&u("http://localhost:5173/a.png"), &u("https://localhost:5173/b.png"), 1));
}

#[test]
fn the_window_is_told_each_entry_and_its_state() {
    let base = server();
    let folder = new_folder(json!([
        { "src": "a.png", "file": "1.png", "kind": "image", "type": "image/png", "bytes": 12 },
        remote(&format!("{base}/ok.png")),
        remote("http://localhost:5173/shot.png"),
        { "src": format!("{base}/login.png"), "remote": true, "failed": "sign-in" },
    ]));
    let r = remote_of(&folder, false);
    let got: Vec<(String, Place, &str)> = r.items.iter().map(|i| (i.host.clone(), i.place, i.state)).collect();
    assert_eq!(
        got,
        [
            ("127.0.0.1".to_string(), Place::Local, "waiting"),
            ("localhost".to_string(), Place::Local, "waiting"),
            ("127.0.0.1".to_string(), Place::Local, "failed"),
        ]
    );
    assert_eq!(r.items[2].failed, Some(json!("sign-in")));
}

// The window closed with reports left waiting (its page never listened, or another run took them): every fetch stops,
// the one of a report not shown too
#[test]
fn a_closed_window_stops_every_reports_fetch() {
    let (a, b) = ("20991231-000000-0c105ed0", "20991231-000000-0c105ed1");
    let (stop_a, stop_b) = (begin(a).unwrap(), begin(b).unwrap());
    stop_all();
    assert!(stop_a.load(Ordering::SeqCst) && stop_b.load(Ordering::SeqCst));
    end(a);
    end(b);
    let again = begin(a).unwrap();
    assert!(!again.load(Ordering::SeqCst), "a fetch started after it runs");
    end(a);
}
