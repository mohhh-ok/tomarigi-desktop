// A report's images, audio and video on the network, fetched by the app only after the user presses the report window's
// button (docs/design/reports.md "Images on the network, fetched by the app on the button (R13)"). The command never
// fetches and the page loads nothing from the network: this writes copies into the report's folder, which the window
// reads through the tomarigi-report scheme as it reads the local ones
use crate::reports::{is_known, reports_dir, window_label};
use crate::{append_log, private_fs};
use report_core::media::{limit_of, sniff_image, sniff_media, too_large, Failure, Kind, Limits, Sniffed, HEAD_BYTES, LIMITS};
use reqwest::Url;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::future::Future;
use std::io::Write;
use std::net::{IpAddr, SocketAddr, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const MAX_REDIRECTS: usize = 10;
// Some servers refuse a request without one (upload.wikimedia.org answers 403). The app and its version only: nothing
// about the user or the computer
const USER_AGENT: &str = concat!("Tomarigi/", env!("CARGO_PKG_VERSION"));
const RESOLVE_LIMIT: Duration = Duration::from_secs(2);
// How often a fetch waiting on the network looks at its stop flag: deleting a report's folder waits about this long
const STOP_CHECK: Duration = Duration::from_millis(250);
const STOP_WAIT: Duration = Duration::from_secs(3);

// The reports being fetched, each with its stop flag: one fetch per report at a time
static RUNNING: Mutex<BTreeMap<String, Arc<AtomicBool>>> = Mutex::new(BTreeMap::new());

// ---- Where an address is ----

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Place {
    Local,
    Network,
    Public,
    // A name not resolved within RESOLVE_LIMIT when the line was shown: only public addresses are fetched for it
    Unknown,
}

// The place each host was shown with, by report, as reports_remote last told the window: a fetch goes only where the
// line said (R13), so a name that resolves elsewhere by then (DNS changed in between) isn't fetched
static SHOWN: Mutex<BTreeMap<String, HashMap<String, Place>>> = Mutex::new(BTreeMap::new());

pub(crate) fn place_of_ip(ip: IpAddr) -> Place {
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            if v4.is_loopback() || v4.is_unspecified() {
                Place::Local
            } else if v4.is_private() || v4.is_link_local() || (o[0] == 100 && (o[1] & 0xc0) == 64) {
                Place::Network
            } else {
                Place::Public
            }
        }
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return place_of_ip(IpAddr::V4(v4));
            }
            let s = v6.segments();
            if v6.is_loopback() || v6.is_unspecified() {
                Place::Local
            } else if (s[0] & 0xfe00) == 0xfc00 || (s[0] & 0xffc0) == 0xfe80 {
                Place::Network
            } else {
                Place::Public
            }
        }
    }
}

/// What the host alone says, without resolving it: an address, `localhost`, a `.local` name
pub(crate) fn place_by_name(host: &str) -> Option<Place> {
    let bare = host.trim_start_matches('[').trim_end_matches(']');
    if let Ok(ip) = bare.parse::<IpAddr>() {
        return Some(place_of_ip(ip));
    }
    let lower = host.trim_end_matches('.').to_ascii_lowercase();
    if lower == "localhost" || lower.ends_with(".localhost") {
        return Some(Place::Local);
    }
    lower.ends_with(".local").then_some(Place::Network)
}

/// The nearest of a name's addresses: a name that resolves to a loopback address is on this computer, whatever else
/// it resolves to
fn place_of_addrs(ips: impl IntoIterator<Item = IpAddr>) -> Place {
    ips.into_iter().map(place_of_ip).min().unwrap_or(Place::Unknown)
}

/// The addresses a fetch may connect to for a host shown at `shown`: those in that same place (public ones for a host
/// shown as unknown). None left: the name now points elsewhere than the line said
pub(crate) fn pinned_addrs(shown: Place, ips: &[IpAddr]) -> Vec<IpAddr> {
    let want = if shown == Place::Unknown { Place::Public } else { shown };
    ips.iter().copied().filter(|ip| place_of_ip(*ip) == want).collect()
}

fn resolve(host: &str) -> Vec<IpAddr> {
    (host, 443).to_socket_addrs().map(|a| a.map(|s| s.ip()).collect()).unwrap_or_default()
}

/// Each host's place; names are resolved at once, all within RESOLVE_LIMIT, and one not resolved by then is unknown
fn places(hosts: &[String]) -> HashMap<String, Place> {
    let mut out = HashMap::new();
    let (tx, rx) = mpsc::channel();
    let mut asked = 0;
    for h in hosts {
        if h.is_empty() || out.contains_key(h) {
            continue;
        }
        if let Some(p) = place_by_name(h) {
            out.insert(h.clone(), p);
            continue;
        }
        out.insert(h.clone(), Place::Unknown);
        asked += 1;
        let (tx, h) = (tx.clone(), h.clone());
        std::thread::spawn(move || {
            let ips = resolve(&h);
            tx.send((h, place_of_addrs(ips))).ok();
        });
    }
    let deadline = Instant::now() + RESOLVE_LIMIT;
    for _ in 0..asked {
        let Some(left) = deadline.checked_duration_since(Instant::now()) else { break };
        match rx.recv_timeout(left) {
            Ok((h, p)) => {
                out.insert(h, p);
            }
            Err(_) => break,
        }
    }
    out
}

/// A redirect is followed only to https on the host and port the report named, so where the user was shown is where it
/// goes. `port()` is None for the scheme's own port, so `http://a/` to `https://a/` (the usual move to https) is
/// followed, and `https://a/` to `https://a:8443/` (another service on the host) is not
pub(crate) fn redirect_allowed(from: &Url, to: &Url, hops: usize) -> bool {
    hops <= MAX_REDIRECTS
        && to.scheme() == "https"
        && to.host_str().is_some()
        && to.host_str() == from.host_str()
        && to.port() == from.port()
}

// ---- media.json ----

/// Only media.json, not images.json as read_media_entries falls back to: images.json has no media on the network, and
/// reading it here would make a fetch's write-back create a media.json for a report that had none
fn read_media(folder: &Path) -> Option<Vec<Value>> {
    let v = private_fs::read_json(&folder.join("media.json"))?;
    v["media"].as_array().cloned()
}

/// Written whole and renamed over, so the window and a later read see the old list or the new one
fn write_media(folder: &Path, media: &[Value]) -> std::io::Result<()> {
    let body = json!({ "v": 1, "media": media }).to_string();
    private_fs::write_atomic(&folder.join("media.json.tmp"), &folder.join("media.json"), body, private_fs::IfModeFails::Fail)
}

fn is_remote(e: &Value) -> bool {
    e["remote"] == true
}

fn is_waiting(e: &Value) -> bool {
    is_remote(e) && e.get("file").is_none() && e.get("failed").is_none()
}

fn host_of(src: &str) -> String {
    Url::parse(src).ok().and_then(|u| u.host_str().map(str::to_string)).unwrap_or_default()
}

// ---- What the window shows above the report ----

#[derive(Debug, Serialize)]
pub(crate) struct RemoteItem {
    src: String,
    host: String,
    place: Place,
    // waiting (not fetched yet), shown (fetched), failed
    state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    failed: Option<Value>,
    retry: bool,
}

#[derive(Debug, Serialize)]
pub(crate) struct Remote {
    items: Vec<RemoteItem>,
    fetching: bool,
}

fn remote_of(folder: &Path, fetching: bool) -> Remote {
    let media: Vec<Value> = read_media(folder).unwrap_or_default().into_iter().filter(is_remote).collect();
    let hosts: Vec<String> = media.iter().map(|e| host_of(e["src"].as_str().unwrap_or(""))).collect();
    let found = places(&hosts);
    let items = media
        .iter()
        .zip(hosts)
        .map(|(e, host)| RemoteItem {
            src: e["src"].as_str().unwrap_or("").to_string(),
            place: found.get(&host).copied().unwrap_or(Place::Unknown),
            host,
            state: if is_waiting(e) {
                "waiting"
            } else if e.get("file").is_some() {
                "shown"
            } else {
                "failed"
            },
            failed: e.get("failed").cloned(),
            retry: e["retry"] == true,
        })
        .collect();
    Remote { items, fetching }
}

/// The report's sources on the network, as media.json in its folder says: the page never sends an address
#[tauri::command]
pub(crate) async fn reports_remote(id: String) -> Option<Remote> {
    if !is_known(&id) {
        return None;
    }
    let folder = reports_dir().join(&id);
    let fetching = RUNNING.lock().unwrap().contains_key(&id);
    let remote = tauri::async_runtime::spawn_blocking(move || remote_of(&folder, fetching)).await.ok()?;
    let shown = remote.items.iter().map(|i| (i.host.clone(), i.place)).collect();
    SHOWN.lock().unwrap().insert(id, shown);
    Some(remote)
}

/// Where a fetch may connect for each host of the entries to fetch: the addresses in the place the line showed. A host
/// whose name no longer resolves there fails with `place-changed`, one that doesn't resolve at all as a fetch failing
fn pins(urls: &[Option<Url>], shown: &HashMap<String, Place>) -> HashMap<String, Result<Vec<IpAddr>, (Failure, bool)>> {
    let mut out = HashMap::new();
    for host in urls.iter().flatten().filter_map(|u| u.host_str()) {
        if out.contains_key(host) {
            continue;
        }
        let bare = host.trim_start_matches('[').trim_end_matches(']');
        let ips = match bare.parse::<IpAddr>() {
            Ok(ip) => vec![ip],
            Err(_) => resolve(host),
        };
        let expected = shown.get(host).copied().or_else(|| place_by_name(host)).unwrap_or(Place::Unknown);
        let pinned = pinned_addrs(expected, &ips);
        let got = if ips.is_empty() {
            Err((Failure::DownloadFailed, true))
        } else if pinned.is_empty() {
            Err((Failure::PlaceChanged, false))
        } else {
            Ok(pinned)
        };
        out.insert(host.to_string(), got);
    }
    out
}

// ---- Fetching ----

// A failure carries, for the log only, what happened beyond its reason (the HTTP status, the error), never the address
enum Got {
    Ok { bytes: u64, sniffed: Sniffed },
    Failed(Failure, bool, String),
    Stopped,
}

fn failed(f: Failure, retry: bool) -> Got {
    Got::Failed(f, retry, String::new())
}

/// A network error for the log: its kind and the errors under it. reqwest's own text has the whole address, so it isn't used
fn error_text(e: &reqwest::Error) -> String {
    let kind = if e.is_timeout() {
        "timeout"
    } else if e.is_connect() {
        "connect"
    } else if e.is_body() || e.is_decode() {
        "body"
    } else if e.is_request() {
        "request"
    } else {
        "error"
    };
    let mut parts = vec![kind.to_string()];
    let mut under = std::error::Error::source(e);
    while let Some(s) = under {
        parts.push(s.to_string());
        under = s.source();
    }
    parts.join(": ")
}

enum Halt {
    Stopped,
    Late,
}

/// Waits for `fut` until the deadline, looking at the stop flag every STOP_CHECK
async fn wait_for<F: Future>(fut: F, deadline: Instant, stop: &AtomicBool) -> Result<F::Output, Halt> {
    let mut fut = std::pin::pin!(fut);
    loop {
        if stop.load(Ordering::SeqCst) {
            return Err(Halt::Stopped);
        }
        let Some(left) = deadline.checked_duration_since(Instant::now()).filter(|d| !d.is_zero()) else {
            return Err(Halt::Late);
        };
        if let Ok(v) = tokio::time::timeout(left.min(STOP_CHECK), &mut fut).await {
            return Ok(v);
        }
    }
}

/// No user and password from the address: nothing that signs in is sent
fn without_credentials(mut url: Url) -> Url {
    url.set_username("").ok();
    url.set_password(None).ok();
    url
}

/// No cookie store (reqwest's `cookies` feature is off), no redirects of its own (fetch_one follows them, to the same
/// host only), and each name connected only to the addresses checked for it (`pins`): reqwest doesn't resolve it
/// again. No proxy (the environment's or the system's): a proxy resolves the name itself, past the pins. None when it
/// can't be built: then nothing is fetched, rather than a client without the pins
fn client(pins: &HashMap<String, Result<Vec<IpAddr>, (Failure, bool)>>) -> Option<reqwest::Client> {
    let mut b =
        reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none()).user_agent(USER_AGENT);
    for (host, got) in pins {
        if let Ok(ips) = got {
            // The port here is ignored: the address's own port is used
            let addrs: Vec<SocketAddr> = ips.iter().map(|ip| SocketAddr::new(*ip, 0)).collect();
            b = b.resolve_to_addrs(host, &addrs);
        }
    }
    b.build().ok()
}

/// Fetches one address into `part`, cut past the size limits and times: 120 s from the start, 15 s once the first
/// bytes say image
async fn fetch_one(client: &reqwest::Client, original: &Url, part: &Path, limits: &Limits, stop: &AtomicBool) -> Got {
    let started = Instant::now();
    let media_deadline = started + Duration::from_millis(limits.media_download_ms);
    let image_deadline = started + Duration::from_millis(limits.image_download_ms);
    let late = |image: bool| failed(if image { Failure::TimeoutImage } else { Failure::TimeoutMedia }, true);
    let mut url = original.clone();
    let mut hops = 0;
    let mut res = loop {
        let sent = match wait_for(client.get(url.clone()).send(), media_deadline, stop).await {
            Err(Halt::Stopped) => return Got::Stopped,
            Err(Halt::Late) => return late(false),
            Ok(Err(e)) => return Got::Failed(Failure::DownloadFailed, true, error_text(&e)),
            Ok(Ok(r)) => r,
        };
        let status = sent.status();
        if status.is_redirection() {
            hops += 1;
            let location = sent.headers().get(reqwest::header::LOCATION).and_then(|v| v.to_str().ok());
            match location.and_then(|l| url.join(l).ok()) {
                Some(next) if redirect_allowed(original, &next, hops) => {
                    url = without_credentials(next);
                    continue;
                }
                Some(_) => return Got::Failed(Failure::Redirect, false, format!("HTTP {}", status.as_u16())),
                None => return Got::Failed(Failure::DownloadFailed, false, format!("HTTP {} without a place to go", status.as_u16())),
            }
        }
        if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
            return Got::Failed(Failure::SignIn, false, format!("HTTP {}", status.as_u16()));
        }
        if !status.is_success() {
            return Got::Failed(Failure::DownloadFailed, status.is_server_error(), format!("HTTP {}", status.as_u16()));
        }
        break sent;
    };
    let length = res.content_length();
    if length.is_some_and(|l| l > limits.media_bytes) {
        return failed(Failure::TooLargeMedia, false);
    }
    let mut file = match private_fs::create_options().write(true).truncate(true).open(part) {
        Ok(f) => f,
        Err(e) => return Got::Failed(Failure::DownloadFailed, false, format!("the copy's file: {e}")),
    };
    let (mut head, mut total, mut image, mut kind_known) = (Vec::new(), 0u64, false, false);
    loop {
        let deadline = if image { image_deadline } else { media_deadline };
        let chunk = match wait_for(res.chunk(), deadline, stop).await {
            Err(Halt::Stopped) => return Got::Stopped,
            Err(Halt::Late) => return late(image),
            Ok(Err(e)) => return Got::Failed(Failure::DownloadFailed, true, error_text(&e)),
            Ok(Ok(None)) => break,
            Ok(Ok(Some(c))) => c,
        };
        if head.len() < HEAD_BYTES {
            head.extend_from_slice(&chunk[..chunk.len().min(HEAD_BYTES - head.len())]);
        }
        if !kind_known && head.len() >= 4096 {
            kind_known = true;
            image = sniff_image(&head).is_some();
        }
        total += chunk.len() as u64;
        let limit = if image { limits.image_bytes } else { limits.media_bytes };
        if total > limit || (image && length.is_some_and(|l| l > limits.image_bytes)) {
            return failed(if image { Failure::TooLargeImage } else { Failure::TooLargeMedia }, false);
        }
        if let Err(e) = file.write_all(&chunk) {
            return Got::Failed(Failure::DownloadFailed, false, format!("the copy's file: {e}"));
        }
    }
    let Some(sniffed) = sniff_media(&head) else { return failed(Failure::NotMedia, false) };
    if total > limit_of(sniffed, limits) {
        return failed(too_large(Some(sniffed)), false);
    }
    Got::Ok { bytes: total, sniffed }
}

fn failed_entry(src: &Value, f: Failure, retry: bool) -> Value {
    let mut e = json!({ "src": src, "remote": true, "failed": f });
    if retry {
        e["retry"] = json!(true);
    }
    e
}

/// What one entry ended as, for the log: its host and size, or its reason and what happened (the HTTP status, the
/// error), never the whole address (it can carry what the agent put in it)
fn log_line(entry: &Value, detail: &str) -> String {
    let host = host_of(entry["src"].as_str().unwrap_or(""));
    match entry.get("failed") {
        Some(f) if detail.is_empty() => format!("{host}: {}", f.as_str().unwrap_or("failed")),
        Some(f) => format!("{host}: {} ({detail})", f.as_str().unwrap_or("failed")),
        None => format!("{host}: {} bytes", entry["bytes"]),
    }
}

/// Fetches every entry of the report's media.json still waiting (with `retry`, the failures that can pass first), at
/// most `limits.downloads` at a time, kept in report order with the copies already there counted in the totals.
/// media.json is rewritten after each entry. Stopped: the entries not fetched stay waiting, with no `.part` left
pub(crate) async fn run(
    folder: PathBuf,
    limits: Limits,
    stop: Arc<AtomicBool>,
    retry: bool,
    shown: HashMap<String, Place>,
    on_start: impl FnOnce(usize),
    mut on_entry: impl FnMut(usize, usize, &Value, &str),
) -> std::io::Result<()> {
    let Some(mut media) = read_media(&folder) else { return Ok(()) };
    if retry {
        for e in media.iter_mut().filter(|e| is_remote(e) && e["retry"] == true && e.get("failed").is_some()) {
            *e = json!({ "src": e["src"], "remote": true });
        }
        write_media(&folder, &media)?;
    }
    let todo: Vec<usize> = (0..media.len()).filter(|&i| is_waiting(&media[i])).collect();
    on_start(todo.len());
    if todo.is_empty() {
        return Ok(());
    }
    let dir = folder.join("media");
    private_fs::make_dir(&dir)?;
    let kept = media.iter().filter(|e| e.get("file").is_some());
    let (mut images, mut all) = (0u64, 0u64);
    let mut next = 1;
    for e in kept {
        let bytes = e["bytes"].as_u64().unwrap_or(0);
        if e["kind"].as_str().unwrap_or("image") == "image" {
            images += bytes;
        }
        all += bytes;
        let n = e["file"].as_str().and_then(|f| f.split('.').next()).and_then(|n| n.parse::<usize>().ok()).unwrap_or(0);
        next = next.max(n + 1);
    }
    let urls: Vec<Option<Url>> = todo
        .iter()
        .map(|&i| {
            let url = Url::parse(media[i]["src"].as_str().unwrap_or("")).ok().map(without_credentials);
            url.filter(|u| (u.scheme() == "https" || u.scheme() == "http") && u.host_str().is_some())
        })
        .collect();
    let pins = {
        let urls = urls.clone();
        Arc::new(tauri::async_runtime::spawn_blocking(move || pins(&urls, &shown)).await.unwrap_or_default())
    };
    let client = client(&pins);
    let permits = Arc::new(tokio::sync::Semaphore::new(limits.downloads.max(1)));
    let part_of = |i: usize| dir.join(format!("fetch-{i}.part"));
    let handles: Vec<_> = todo
        .iter()
        .zip(urls)
        .map(|(&i, url)| {
            let (client, pins, permits, stop, part) = (client.clone(), pins.clone(), permits.clone(), stop.clone(), part_of(i));
            tauri::async_runtime::spawn(async move {
                let Some(url) = url else { return failed(Failure::Unsupported, false) };
                match pins.get(url.host_str().unwrap_or("")) {
                    Some(Ok(_)) => {}
                    Some(Err((Failure::PlaceChanged, retry))) => {
                        return Got::Failed(Failure::PlaceChanged, *retry, "the name resolves elsewhere now".into())
                    }
                    Some(Err((f, retry))) => return Got::Failed(*f, *retry, "the name didn't resolve".into()),
                    None => return Got::Failed(Failure::DownloadFailed, true, "the name wasn't looked up".into()),
                }
                let Some(client) = client else {
                    return Got::Failed(Failure::DownloadFailed, false, "the client couldn't be made".into());
                };
                let Ok(_permit) = permits.acquire().await else { return Got::Stopped };
                if stop.load(Ordering::SeqCst) {
                    return Got::Stopped;
                }
                fetch_one(&client, &url, &part, &limits, &stop).await
            })
        })
        .collect();
    let (total, mut done, mut broken) = (todo.len(), 0, None);
    for (&i, handle) in todo.iter().zip(handles) {
        let got = handle.await.unwrap_or_else(|e| Got::Failed(Failure::DownloadFailed, true, format!("the fetch ended: {e}")));
        let part = part_of(i);
        if broken.is_some() {
            fs::remove_file(&part).ok();
            continue;
        }
        let src = media[i]["src"].clone();
        let mut detail = String::new();
        let entry = match got {
            Got::Stopped => {
                fs::remove_file(&part).ok();
                continue;
            }
            Got::Failed(f, r, why) => {
                fs::remove_file(&part).ok();
                detail = why;
                failed_entry(&src, f, r)
            }
            Got::Ok { bytes, sniffed } => {
                let image = sniffed.kind == Kind::Image;
                if image && images + bytes > limits.images_total_bytes {
                    fs::remove_file(&part).ok();
                    failed_entry(&src, Failure::TotalImages, false)
                } else if all + bytes > limits.total_bytes {
                    fs::remove_file(&part).ok();
                    failed_entry(&src, Failure::Total, false)
                } else {
                    let file = format!("{next}.{}", sniffed.ext);
                    match fs::rename(&part, dir.join(&file)) {
                        Ok(()) => {
                            next += 1;
                            if image {
                                images += bytes;
                            }
                            all += bytes;
                            json!({ "src": src, "file": file, "kind": sniffed.kind, "type": sniffed.mime, "bytes": bytes, "remote": true })
                        }
                        Err(e) => {
                            detail = format!("the copy's file: {e}");
                            failed_entry(&src, Failure::DownloadFailed, true)
                        }
                    }
                }
            }
        };
        media[i] = entry;
        if let Err(e) = write_media(&folder, &media) {
            // The folder went (the report was deleted): the rest is stopped and nothing more is written
            stop.store(true, Ordering::SeqCst);
            broken = Some(e);
            continue;
        }
        done += 1;
        on_entry(done, total, &media[i], &detail);
    }
    broken.map_or(Ok(()), Err)
}

/// Marks the report as being fetched; None when a fetch for it already runs
pub(crate) fn begin(id: &str) -> Option<Arc<AtomicBool>> {
    let mut running = RUNNING.lock().unwrap();
    if running.contains_key(id) {
        return None;
    }
    let stop = Arc::new(AtomicBool::new(false));
    running.insert(id.to_string(), stop.clone());
    Some(stop)
}

pub(crate) fn end(id: &str) {
    RUNNING.lock().unwrap().remove(id);
}

#[cfg(test)]
pub(crate) fn is_running(id: &str) -> bool {
    RUNNING.lock().unwrap().contains_key(id)
}

/// Starts fetching the report's entries on the network, at the user's press of the window's button. Returns at once:
/// `report-fetch` events to the report's window tell each entry as it ends, then `{ id, finished: true }`.
/// "started", "busy" (a fetch for it runs) or "unknown" (also while the report is being sent or closed: its folder is
/// about to be answered or deleted)
#[tauri::command]
pub(crate) fn reports_fetch(app: AppHandle, id: String, retry: bool) -> &'static str {
    if !is_known(&id) {
        return "unknown";
    }
    let Some(stop) = begin(&id) else { return "busy" };
    // Looked at after the fetch is marked running: a send or close that began earlier has its mark up by now, and one
    // that begins later stops this fetch and waits for it
    if crate::reports::is_ending(&id) {
        end(&id);
        return "unknown";
    }
    let folder = reports_dir().join(&id);
    let shown = SHOWN.lock().unwrap().get(&id).cloned().unwrap_or_default();
    tauri::async_runtime::spawn(async move {
        let label = window_label(&id);
        let log_id = id.clone();
        let result = run(
            folder,
            LIMITS,
            stop,
            retry,
            shown,
            |n| append_log(&format!("[reports] {log_id}: fetching {n} from the network")),
            |done, total, entry, detail| {
                append_log(&format!("[reports] {id}: {}", log_line(entry, detail)));
                let mut entry = entry.clone();
                crate::report_attach::with_name(&mut entry);
                app.emit_to(label.as_str(), "report-fetch", json!({ "id": id, "done": done, "total": total, "entry": entry })).ok();
            },
        )
        .await;
        if let Err(e) = result {
            append_log(&format!("[reports] {id}: fetch ended: {e}"));
        }
        end(&id);
        app.emit_to(label.as_str(), "report-fetch", json!({ "id": id, "finished": true })).ok();
    });
    "started"
}

/// Stops the report's fetch: the entries not fetched yet stay waiting, the fetched ones stay
#[tauri::command]
pub(crate) fn reports_fetch_stop(id: String) {
    if is_known(&id) {
        stop(&id);
    }
}

pub(crate) fn stop(id: &str) {
    if let Some(flag) = RUNNING.lock().unwrap().get(id) {
        flag.store(true, Ordering::SeqCst);
    }
}

/// Stops the report's fetch and waits for it to end, before its folder is deleted or answered, so no file is written
/// into a folder that is gone
pub(crate) fn stop_and_wait(id: &str) {
    stop(id);
    let until = Instant::now() + STOP_WAIT;
    while RUNNING.lock().unwrap().contains_key(id) && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(20));
    }
    SHOWN.lock().unwrap().remove(id);
}

#[cfg(test)]
#[path = "report_fetch_tests.rs"]
mod tests;
