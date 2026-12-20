// A report's media dragged out of its window to another app (docs/design/reports.md "Out of the window (issue #47)").
// The page drags inside the window; when its drag leaves the window, the OS's file drag takes over from here with a
// copy kept beside the attachments, so the file outlives the report. Off on Linux: `drag` 2.1.1 never drops there or
// delivers no file (drag-rs #103, #84)
use crate::private_fs::{self, set_mode, FILE_MODE};
use crate::report_attach::KEEP_COPIES_MS;
use crate::{append_log, now_ms};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, DragDropEvent, WebviewWindow};

pub(crate) const SUPPORTED: bool = cfg!(any(target_os = "macos", target_os = "windows"));

// A drop on a report window arrives after the drag has ended on Windows (drag-rs #77), so the drag is still known a while
const OUT_AFTER_END: Duration = Duration::from_secs(5);
const PREPARED_LIFE: Duration = Duration::from_secs(60 * 60);
#[cfg(any(target_os = "macos", target_os = "windows"))]
const IMAGE_PX: u32 = 96;
#[cfg(any(target_os = "macos", target_os = "windows"))]
const DECODE_MAX: u64 = 64 * 1024 * 1024;

struct Prepared {
    label: String,
    path: PathBuf,
    icon: Vec<u8>,
    file: String,
    alt: String,
    at: Instant,
}

struct Out {
    label: String,
    path: PathBuf,
    file: String,
    alt: String,
    ended: Option<Instant>,
}

static PREPARED: Mutex<Option<HashMap<String, Prepared>>> = Mutex::new(None);
static OUT: Mutex<Option<Out>> = Mutex::new(None);
// What each report window's native drag was found to be at its Enter, kept until its Leave or Drop
static SEEN: Mutex<Option<HashMap<String, Own>>> = Mutex::new(None);

pub(crate) fn dir() -> PathBuf {
    crate::report_attach::attachments_dir().with_file_name("dragged-out")
}

fn token() -> String {
    format!("{}-{:016x}", now_ms(), report_core::random_part(std::time::SystemTime::now()))
}

/// The time a `dragged-out/` folder was made, from its name `<ms>-<16 hex>`; None for any other name
pub(crate) fn token_ms(name: &str) -> Option<u64> {
    let (ms, hex) = name.split_once('-')?;
    (hex.len() == 16 && hex.bytes().all(|b| b.is_ascii_hexdigit()) && !ms.is_empty() && ms.bytes().all(|b| b.is_ascii_digit()))
        .then(|| ms.parse().ok())
        .flatten()
}

/// Deletes copies dragged out over 7 days ago, and anything in `dragged-out/` not named as one
pub(crate) fn clean(dir: &Path, now: u64) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        let keep = e.file_type().is_ok_and(|t| t.is_dir())
            && token_ms(&name).is_some_and(|ms| now.saturating_sub(ms) <= KEEP_COPIES_MS);
        if !keep && private_fs::remove_entry(&e.path()).is_ok() {
            append_log(&format!("[reports] removed the dragged-out copy {name}"));
        }
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) enum Own {
    /// The window that started it: the page treats it as its own drag
    Same,
    /// Another report window: nothing happens
    Other,
    /// Not a drag out: a file drop as R14 says
    No,
}

/// Whether a native drag entering or dropped on the window `label` is the running drag out (`out`: the window it
/// started in and its file), by its paths. The OS may hand the path back in another spelling (macOS's /var as
/// /private/var, Windows's case or `\\?\`), so both sides are compared as the file system resolves them
pub(crate) fn own_drag(out: Option<(&str, &Path)>, label: &str, paths: &[PathBuf]) -> Own {
    let resolved = |p: &Path| fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    match out {
        Some((from, path)) if paths.len() == 1 && (paths[0] == path || resolved(&paths[0]) == resolved(path)) => {
            if from == label {
                Own::Same
            } else {
                Own::Other
            }
        }
        _ => Own::No,
    }
}

pub(crate) enum Route {
    Files,
    Media { file: String, alt: String },
    Ignore,
}

fn running_out<T>(f: impl FnOnce(Option<&Out>) -> T) -> T {
    let mut out = OUT.lock().unwrap();
    if out.as_ref().and_then(|o| o.ended).is_some_and(|t| t.elapsed() > OUT_AFTER_END) {
        *out = None;
    }
    f(out.as_ref())
}

/// What the report window `label` does with a native drag event: a file drop, the page's own media, or nothing
pub(crate) fn route(label: &str, event: &DragDropEvent) -> Route {
    let judge = |paths: &[PathBuf]| {
        running_out(|o| {
            let own = own_drag(o.map(|o| (o.label.as_str(), o.path.as_path())), label, paths);
            (own, o.map(|o| (o.file.clone(), o.alt.clone())))
        })
    };
    let as_route = |own: Own, media: Option<(String, String)>| match (own, media) {
        (Own::Same, Some((file, alt))) => Route::Media { file, alt },
        (Own::Other, _) => Route::Ignore,
        _ => Route::Files,
    };
    let mut seen = SEEN.lock().unwrap();
    let seen = seen.get_or_insert_with(HashMap::new);
    match event {
        DragDropEvent::Enter { paths, .. } => {
            let (own, media) = judge(paths);
            seen.insert(label.to_string(), own);
            as_route(own, media)
        }
        DragDropEvent::Over { .. } => {
            let own = seen.get(label).copied().unwrap_or(Own::No);
            as_route(own, running_out(|o| o.map(|o| (o.file.clone(), o.alt.clone()))))
        }
        DragDropEvent::Drop { paths, .. } => {
            seen.remove(label);
            let (own, media) = judge(paths);
            as_route(own, media)
        }
        _ => {
            seen.remove(label);
            Route::Files
        }
    }
}

// ---- The drag image ----

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn kind_icon(file: &str) -> &'static [u8] {
    match crate::mime::of_name(file).unwrap_or("") {
        t if t.starts_with("video/") => include_bytes!("../icons/drag/movie.png"),
        t if t.starts_with("audio/") => include_bytes!("../icons/drag/music_note.png"),
        _ => include_bytes!("../icons/drag/image.png"),
    }
}

/// A picture at most 96 px on its longer side for an image that decodes, else the kind's icon
#[cfg(any(target_os = "macos", target_os = "windows"))]
pub(crate) fn drag_image(path: &Path, file: &str) -> Vec<u8> {
    let picture = || -> Option<Vec<u8>> {
        if !crate::mime::of_name(file)?.starts_with("image/") || fs::metadata(path).ok()?.len() > DECODE_MAX {
            return None;
        }
        let img = image::ImageReader::open(path).ok()?.with_guessed_format().ok()?.decode().ok()?;
        let small = img.thumbnail(IMAGE_PX, IMAGE_PX);
        let mut png = std::io::Cursor::new(Vec::new());
        small.write_to(&mut png, image::ImageFormat::Png).ok()?;
        Some(png.into_inner())
    };
    picture().unwrap_or_else(|| kind_icon(file).to_vec())
}

// ---- Commands ----

fn forget_folder(path: &Path) {
    if let Some(folder) = path.parent() {
        private_fs::remove_entry(folder).ok();
    }
}

/// Drops the copies prepared over `life` ago that no drag took, with their folders
fn drop_stale(map: &mut HashMap<String, Prepared>, life: Duration) {
    map.retain(|_, p| {
        let keep = p.at.elapsed() < life;
        if !keep {
            forget_folder(&p.path);
        }
        keep
    });
}

/// Copies the report's media `file` to `dragged-out/<token>/<its name>` and makes its drag image, when the page's drag
/// starts, so the drag out can begin at once when it leaves the window. The token, or None when refused
#[tauri::command]
pub(crate) async fn reports_drag_out_prepare(window: WebviewWindow, id: String, file: String, alt: String) -> Option<String> {
    // Only a report on the window's list, as every report command takes (docs/design/reports.md "Step 2: one window")
    if !SUPPORTED || !crate::reports::is_known(&id) {
        return None;
    }
    let report = crate::reports::reports_dir().join(&id);
    let label = window.label().to_string();
    let made = tauri::async_runtime::spawn_blocking(move || -> Option<(String, Prepared)> {
        let Some((source, entry)) = crate::report_attach::report_media(&report, &file) else {
            append_log(&format!("[reports] {id}: the report's media {file:?} is not one of its copies, not dragged out"));
            return None;
        };
        let ext = file.rsplit('.').next().unwrap_or("");
        let name = crate::report_attach::media_name(entry["src"].as_str().unwrap_or(""), &alt, ext);
        let token = token();
        let folder = dir().join(&token);
        private_fs::make_dir(&dir()).ok()?;
        private_fs::make_dir(&folder).ok()?;
        let path = folder.join(&name);
        if let Err(e) = fs::copy(&source, &path) {
            append_log(&format!("[reports] {id}: copying {file} to drag it out failed: {e}"));
            private_fs::remove_entry(&folder).ok();
            return None;
        }
        set_mode(&path, FILE_MODE).ok();
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        let icon = drag_image(&path, &file);
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        let icon = Vec::new();
        Some((token, Prepared { label, path, icon, file, alt, at: Instant::now() }))
    })
    .await
    .ok()
    .flatten()?;
    let (token, prepared) = made;
    let mut map = PREPARED.lock().unwrap();
    let map = map.get_or_insert_with(HashMap::new);
    drop_stale(map, PREPARED_LIFE);
    map.insert(token.clone(), prepared);
    Some(token)
}

/// The page's drag ended inside the window: its copy goes
#[tauri::command]
pub(crate) fn reports_drag_out_forget(token: String) {
    let prepared = PREPARED.lock().unwrap().as_mut().and_then(|m| m.remove(&token));
    if let Some(p) = prepared {
        forget_folder(&p.path);
    }
}

/// The report window `label` is hidden to be used for another report: what was kept by its label would take that
/// report's drags for the old one's. The copy of a drag already out stays, as the app it went to may still read it
pub(crate) fn forget_window(label: &str) {
    let mut prepared = PREPARED.lock().unwrap();
    if let Some(map) = prepared.as_mut() {
        map.retain(|_, p| {
            let keep = p.label != label;
            if !keep {
                forget_folder(&p.path);
            }
            keep
        });
    }
    drop(prepared);
    let mut out = OUT.lock().unwrap();
    if out.as_ref().is_some_and(|o| o.label == label) {
        *out = None;
    }
    drop(out);
    if let Some(seen) = SEEN.lock().unwrap().as_mut() {
        seen.remove(label);
    }
}

/// The page's drag left the window: the OS's file drag starts with the prepared copy, if the button is still held
#[tauri::command]
pub(crate) async fn reports_drag_out_start(app: AppHandle, window: WebviewWindow, token: String) -> bool {
    let Some(p) = PREPARED.lock().unwrap().as_mut().and_then(|m| m.remove(&token)) else { return false };
    if p.label != window.label() {
        forget_folder(&p.path);
        return false;
    }
    crate::report_attach::on_main(&app, move || start_on_main(&window, p)).await.unwrap_or(false)
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn start_on_main(window: &WebviewWindow, p: Prepared) -> bool {
    if !crate::mouse::any_button_held() {
        append_log(&format!("[reports] drag out of {}: let go before it started, nothing done", p.file));
        forget_folder(&p.path);
        return false;
    }
    *OUT.lock().unwrap() = Some(Out { label: p.label.clone(), path: p.path.clone(), file: p.file.clone(), alt: p.alt, ended: None });
    let name = p.file.clone();
    let on_end = move |result: drag::DragResult, _: drag::CursorPosition| {
        if let Some(o) = OUT.lock().unwrap().as_mut() {
            o.ended = Some(Instant::now());
        }
        append_log(&format!("[reports] drag out of {name}: {result:?}"));
    };
    #[cfg(target_os = "windows")]
    let watchdog = watchdog::start();
    let started = drag::start_drag(
        window,
        drag::DragItem::Files(vec![p.path.clone()]),
        drag::Image::Raw(p.icon),
        on_end,
        drag::Options { skip_animatation_on_cancel_or_failure: false, mode: drag::DragMode::Copy },
    );
    #[cfg(target_os = "windows")]
    watchdog.stop();
    match started {
        Ok(()) => true,
        Err(e) => {
            append_log(&format!("[reports] drag out of {}: could not start: {e}", p.file));
            *OUT.lock().unwrap() = None;
            false
        }
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn start_on_main(_window: &WebviewWindow, p: Prepared) -> bool {
    forget_folder(&p.path);
    false
}

/// drag-rs #94: on Windows `DoDragDrop` may never see the release and spin, holding the main thread and with it the
/// whole app. The state was measured there (OLE's `CLIPBRDWNDCLASS` window holds the capture, no button is down), and
/// an Escape posted to that window ends the drag through its own cancel. 5 s, as a slow drop target holds the capture
/// with the button up for a while legitimately (the reporter's grace; drag-rs PR #95 is the same in the crate)
#[cfg(target_os = "windows")]
mod watchdog {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::time::{Duration, Instant};
    use windows::Win32::Foundation::{LPARAM, WPARAM};
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::Input::KeyboardAndMouse::VK_ESCAPE;
    use windows::Win32::UI::WindowsAndMessaging::{GetClassNameW, GetGUIThreadInfo, PostMessageW, GUITHREADINFO, WM_KEYDOWN, WM_KEYUP};

    const EVERY: Duration = Duration::from_millis(250);
    const GRACE: Duration = Duration::from_secs(5);

    pub(super) struct Watchdog(Arc<AtomicBool>);

    impl Watchdog {
        pub(super) fn stop(self) {
            self.0.store(true, Ordering::Relaxed);
        }
    }

    /// Called on the thread that runs the drag
    pub(super) fn start() -> Watchdog {
        let stop = Arc::new(AtomicBool::new(false));
        let thread = unsafe { GetCurrentThreadId() };
        let seen = stop.clone();
        std::thread::spawn(move || {
            let mut since: Option<Instant> = None;
            while !seen.load(Ordering::Relaxed) {
                std::thread::sleep(EVERY);
                if seen.load(Ordering::Relaxed) {
                    break;
                }
                let stuck = !crate::mouse::any_button_held() && ole_capture(thread);
                since = if stuck { since.or(Some(Instant::now())) } else { None };
                if since.is_some_and(|t| t.elapsed() >= GRACE) {
                    cancel(thread);
                    crate::append_log("[reports] drag out: stuck with no button down, cancelled with Escape (drag-rs #94)");
                    since = None;
                }
            }
        });
        Watchdog(stop)
    }

    fn capture(thread: u32) -> Option<windows::Win32::Foundation::HWND> {
        let mut info = GUITHREADINFO { cbSize: std::mem::size_of::<GUITHREADINFO>() as u32, ..Default::default() };
        unsafe { GetGUIThreadInfo(thread, &mut info) }.ok()?;
        let hwnd = info.hwndCapture;
        if hwnd.is_invalid() {
            return None;
        }
        let mut class = [0u16; 64];
        let n = unsafe { GetClassNameW(hwnd, &mut class) };
        (n > 0 && String::from_utf16_lossy(&class[..n as usize]) == "CLIPBRDWNDCLASS").then_some(hwnd)
    }

    fn ole_capture(thread: u32) -> bool {
        capture(thread).is_some()
    }

    fn cancel(thread: u32) {
        if let Some(hwnd) = capture(thread) {
            unsafe {
                PostMessageW(Some(hwnd), WM_KEYDOWN, WPARAM(VK_ESCAPE.0 as usize), LPARAM(0)).ok();
                PostMessageW(Some(hwnd), WM_KEYUP, WPARAM(VK_ESCAPE.0 as usize), LPARAM(0xC000_0001u32 as isize)).ok();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn own_drag_by_window_and_path() {
        let path = PathBuf::from("/x/dragged-out/1-0000000000000000/a.png");
        let out = Some(("report-a", path.as_path()));
        assert_eq!(own_drag(out, "report-a", &[path.clone()]), Own::Same);
        assert_eq!(own_drag(out, "report-b", &[path.clone()]), Own::Other);
        assert_eq!(own_drag(out, "report-a", &[PathBuf::from("/x/other.png")]), Own::No);
        assert_eq!(own_drag(out, "report-a", &[path.clone(), PathBuf::from("/x/other.png")]), Own::No);
        assert_eq!(own_drag(out, "report-a", &[]), Own::No);
        assert_eq!(own_drag(None, "report-a", &[path]), Own::No);
    }

    #[test]
    fn own_drag_by_the_file_whatever_the_spelling() {
        let base = test_dir::TestDir::new("tomarigi-own-drag");
        fs::create_dir_all(base.join("t")).unwrap();
        let path = base.join("t").join("a.png");
        fs::write(&path, b"x").unwrap();
        fs::write(base.join("b.png"), b"x").unwrap();
        let real = fs::canonicalize(&path).unwrap();
        let roundabout = base.join("t").join("..").join("t").join("a.png");
        for (given, out) in [(&real, &path), (&path, &real), (&roundabout, &path)] {
            assert_eq!(own_drag(Some(("report-a", out.as_path())), "report-a", &[given.clone()]), Own::Same, "{given:?} for {out:?}");
        }
        assert_eq!(own_drag(Some(("report-a", path.as_path())), "report-a", &[base.join("b.png")]), Own::No);
        assert_eq!(own_drag(Some(("report-a", path.as_path())), "report-a", &[base.join("missing.png")]), Own::No);
    }

    fn prepared(path: PathBuf, age: Duration) -> Prepared {
        let at = Instant::now().checked_sub(age).unwrap();
        Prepared { label: "report-a".into(), path, icon: Vec::new(), file: "1.png".into(), alt: String::new(), at }
    }

    #[test]
    fn stale_prepared_copies_go_with_their_folders() {
        let base = test_dir::TestDir::new("tomarigi-drag-prepared");
        let mut map = HashMap::new();
        for (token, age) in [("old", PREPARED_LIFE + Duration::from_secs(1)), ("new", Duration::ZERO)] {
            fs::create_dir_all(base.join(token)).unwrap();
            fs::write(base.join(token).join("a.png"), b"x").unwrap();
            map.insert(token.to_string(), prepared(base.join(token).join("a.png"), age));
        }
        drop_stale(&mut map, PREPARED_LIFE);
        assert_eq!(map.keys().collect::<Vec<_>>(), ["new"]);
        assert!(!base.join("old").exists());
        assert!(base.join("new").join("a.png").is_file());
    }

    #[test]
    fn token_names() {
        assert_eq!(token_ms("1700000000000-0123456789abcdef"), Some(1_700_000_000_000));
        assert_eq!(token_ms(&token()).is_some(), true);
        assert_eq!(token_ms("1700000000000-0123"), None);
        assert_eq!(token_ms("x-0123456789abcdef"), None);
        assert_eq!(token_ms("-0123456789abcdef"), None);
        assert_eq!(token_ms("a.png"), None);
    }

    #[test]
    fn clean_keeps_7_days() {
        let base = test_dir::TestDir::new("tomarigi-dragged-out");
        let now = 10 * KEEP_COPIES_MS;
        let fresh = base.join(format!("{}-0123456789abcdef", now - KEEP_COPIES_MS));
        let old = base.join(format!("{}-0123456789abcdef", now - KEEP_COPIES_MS - 1));
        let odd = base.join("not-a-token");
        let stray = base.join("stray.png");
        for d in [&fresh, &old, &odd] {
            fs::create_dir_all(d).unwrap();
            fs::write(d.join("a.png"), b"x").unwrap();
        }
        fs::write(&stray, b"x").unwrap();
        clean(&base, now);
        assert!(fresh.join("a.png").is_file());
        assert!(!old.exists());
        assert!(!odd.exists());
        assert!(!stray.exists());
    }

    #[cfg(any(target_os = "macos", target_os = "windows"))]
    #[test]
    fn drag_image_small_or_icon() {
        let base = test_dir::TestDir::new("tomarigi-drag-image");
        let big = base.join("big.png");
        image::RgbaImage::new(400, 200).save(&big).unwrap();
        let pic = image::load_from_memory(&drag_image(&big, "1.png")).unwrap();
        assert_eq!((pic.width(), pic.height()), (96, 48));
        let broken = base.join("broken.png");
        fs::write(&broken, b"not a png").unwrap();
        assert_eq!(drag_image(&broken, "2.png"), include_bytes!("../icons/drag/image.png"));
        assert_eq!(drag_image(&broken, "3.mp4"), include_bytes!("../icons/drag/movie.png"));
        assert_eq!(drag_image(&broken, "4.mp3"), include_bytes!("../icons/drag/music_note.png"));
    }
}
