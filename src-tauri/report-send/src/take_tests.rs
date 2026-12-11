// Taking a report's images, audio and video when it is sent (docs/design/reports.md "Images (R13)", "Audio and video
// (R13)"): every case of a local file and a data URL, and that one on the network is left for the app. Limits that
// would take much disk to reach are passed smaller
use super::*;
use std::net::TcpListener;
use test_dir::TestDir;

const MB: u64 = 1024 * 1024;
const PNG: &[u8] = &[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4];
const SVG: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>"#;
const MP4: &[u8] = &[0, 0, 0, 0x18, b'f', b't', b'y', b'p', b'i', b's', b'o', b'm', 0, 0, 0, 0];
const WAV: &[u8] = &[b'R', b'I', b'F', b'F', 0, 0, 0, 0, b'W', b'A', b'V', b'E', b'f', b'm', b't', b' ', 0, 0, 0, 0];
const TEST_LIMITS: Limits = report_core::media::LIMITS;

struct Work {
    _dir: TestDir,
    work: PathBuf,
    home: PathBuf,
}

fn sparse(path: &Path, head: &[u8], size: u64) {
    fs::write(path, head).unwrap();
    fs::OpenOptions::new().write(true).open(path).unwrap().set_len(size).unwrap();
}

// Each test makes its own: one kept in a static for the whole run is never dropped, so it would never be deleted
fn work() -> Work {
    let dir = TestDir::new("report-media");
    let work = dir.to_path_buf();
    let home = work.join("home");
    fs::create_dir_all(work.join("img")).unwrap();
    fs::create_dir_all(home.join("Pictures")).unwrap();
    fs::write(work.join("img/a.png"), PNG).unwrap();
    fs::write(work.join("b.svg"), SVG).unwrap();
    fs::write(work.join("voice.wav"), WAV).unwrap();
    fs::write(home.join("Pictures/c.png"), PNG).unwrap();
    fs::write(work.join("notes.txt"), "not an image").unwrap();
    sparse(&work.join("over.png"), PNG, TEST_LIMITS.media_bytes + 1);
    sparse(&work.join("thirty.png"), PNG, 30 * MB);
    sparse(&work.join("fifteen.mp4"), MP4, 15 * MB);
    sparse(&work.join("over.mp4"), MP4, TEST_LIMITS.media_bytes + 1);
    for i in 1..=6 {
        sparse(&work.join(format!("nine-{i}.png")), PNG, 9 * MB);
    }
    for i in 1..=3 {
        sparse(&work.join(format!("twelve-{i}.mp4")), MP4, 12 * MB);
    }
    Work { _dir: dir, work, home }
}

fn take(w: &Work, markdown: &str, limits: Limits) -> (Vec<Value>, TestDir) {
    let folder = TestDir::new("report-media-folder");
    let got = take_media(markdown, &w.work, Some(&w.home), &folder, limits).unwrap();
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
    let home = TestDir::new("allowed-home");
    let allowed = Allowed::new(Some(&home));
    assert!(!allowed.contains(&fs::canonicalize("/etc").unwrap()));
    assert!(allowed.contains(&fs::canonicalize(&home).unwrap().join("a.png")));
    let dir = tempdir_of(&home, "in-home");
    assert!(allowed.contains(&dir), "a report folder inside the home is still allowed");
}

// A fake `/Volumes` (docs/design/reports.md "Mounted disks"): a start-up disk reached by a link, a disk with macOS on
// it (`Ext`) and its Data volume (`Ext - Data`), a disk of data (`Data`), a Linux root (`Linux`), Time Machine's
// backups and snapshots
#[cfg(unix)]
struct Disks {
    _dir: TestDir,
    volumes: PathBuf,
    home: PathBuf,
}

#[cfg(unix)]
fn disks() -> Disks {
    let dir = TestDir::new("disks");
    let root = fs::canonicalize(dir.to_path_buf()).unwrap();
    let (volumes, startup, home) = (root.join("Volumes"), root.join("startup"), root.join("me"));
    let files = [
        "startup/etc/a.mp4",
        "Volumes/Ext/Movies/a.mp4",
        "Volumes/Ext/a.mp4",
        "Volumes/Ext/tmp/a.mp4",
        "Volumes/Ext/media/a.mp4",
        "Volumes/Ext/mnt/a.mp4",
        "Volumes/Ext/Volumes/Other/a.mp4",
        "Volumes/Ext/System/Library/CoreServices/a.mp4",
        "Volumes/Ext/System/a.mp4",
        "Volumes/Ext - Data/Users/me/Movies/a.mp4",
        "Volumes/Ext - Data/Users/other/a.mp4",
        "Volumes/Ext - Data/Library/a.mp4",
        "Volumes/Ext - Data/private/var/db/a.mp4",
        "Volumes/Data/Movies/a.mp4",
        "Volumes/Data/System/a.mp4",
        "Volumes/Data/Backups.backupdb/Mac/a.mp4",
        "Volumes/Data/dev/project/a.mp4",
        "Volumes/Data/opt/a.mp4",
        "Volumes/Data/Library/a.mp4",
        "Volumes/Data/run/a.mp4",
        "Volumes/Data/Users/other/a.mp4",
        "Volumes/Data/.Trashes/501/a.mp4",
        "Volumes/Linux/etc/a.mp4",
        "Volumes/Linux/usr/a.mp4",
        "Volumes/Linux/root/a.mp4",
        "Volumes/Linux/proc/a.mp4",
        "Volumes/Linux/home/other/a.mp4",
        "Volumes/Linux/home/me/a.mp4",
        "Volumes/Ext/library/a.mp4",
        "Volumes/Ext/private/var/a.mp4",
        "Volumes/Ext/Users/me/Movies/a.mp4",
        "Volumes/Ext/Users/other/Movies/a.mp4",
        "Volumes/Ext/Users/Shared/a.mp4",
        "Volumes/Ext/Program Files/a.mp4",
        "Volumes/Ext/Backups.backupdb/Mac/a.mp4",
        "Volumes/TM/2026-01-01-000000.backup/Macintosh HD/Users/me/a.mp4",
        "Volumes/TM/2026-01-02-000000.inprogress/a.mp4",
        "Volumes/.timemachine/X/2026-01-01-000000.backup/a.mp4",
        "Volumes/com.apple.TimeMachine.localsnapshots/a.mp4",
        "outside/a.mp4",
    ];
    for f in files {
        let path = root.join(f);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, MP4).unwrap();
    }
    fs::create_dir_all(&home).unwrap();
    std::os::unix::fs::symlink(&startup, volumes.join("Macintosh HD")).unwrap();
    std::os::unix::fs::symlink(root.join("outside"), volumes.join("Elsewhere")).unwrap();
    Disks { _dir: dir, volumes, home }
}

#[cfg(unix)]
fn on_disks(d: &Disks) -> Allowed {
    Allowed::with(vec![d.home.clone()], vec![d.volumes.clone()], None, Some("me".into()))
}

// What on a mounted disk is taken: on a disk with macOS, only the user's own home; on a disk of data, anything but
// other users' homes and backups; the start-up disk's link and Time Machine's snapshots are no disks
#[cfg(unix)]
#[test]
fn on_a_mounted_disk_only_the_users_own_files() {
    let d = disks();
    let allowed = on_disks(&d);
    let real = |p: &str| fs::canonicalize(d.volumes.join(p)).unwrap();
    for taken in ["Ext/Users/me/Movies/a.mp4", "Data/Movies/a.mp4", "Data/System/a.mp4"] {
        assert!(allowed.contains(&real(taken)), "{taken} should be taken");
    }
    for out in [
        "Macintosh HD/etc/a.mp4",
        "Elsewhere/a.mp4",
        "Ext/Movies/a.mp4",
        "Ext/System/a.mp4",
        "Ext/library/a.mp4",
        "Ext/private/var/a.mp4",
        "Ext/Users/other/Movies/a.mp4",
        "Ext/Users/Shared/a.mp4",
        "Ext/Program Files/a.mp4",
        "Ext/Backups.backupdb/Mac/a.mp4",
        "Data/Backups.backupdb/Mac/a.mp4",
        "TM/2026-01-01-000000.backup/Macintosh HD/Users/me/a.mp4",
        "TM/2026-01-02-000000.inprogress/a.mp4",
        ".timemachine/X/2026-01-01-000000.backup/a.mp4",
        "com.apple.TimeMachine.localsnapshots/a.mp4",
    ] {
        assert!(!allowed.contains(&real(out)), "{out} should be outside");
    }
    for system in ["/etc", "/System", "/usr"] {
        if let Ok(p) = fs::canonicalize(system) {
            assert!(!allowed.contains(&p.join("a.mp4")), "{system}");
        }
    }
}

// A video under `<disk>/<folder>/` goes into the report as one from the home does; one in a disk's system folder
// fails as `outside`
#[cfg(unix)]
#[test]
fn a_video_on_a_mounted_disk_is_taken() {
    let d = disks();
    let folder = TestDir::new("disks-folder");
    let (data, ext) = (d.volumes.join("Data"), d.volumes.join("Ext"));
    let md = format!("![v]({}) ![s]({})", data.join("Movies/a.mp4").display(), ext.join("System/a.mp4").display());
    let got = take_media_from(&md, &d.home, Some(&d.home), &folder, TEST_LIMITS, on_disks(&d)).unwrap();
    assert_eq!(got.entries[0]["type"], "video/mp4", "{}", got.entries[0]);
    assert_eq!(got.entries[1]["failed"], "outside", "{}", got.entries[1]);
}

// Windows real paths, as text: the system drive is out, another drive and a network share are disks, with the same
// folders kept out below them
#[test]
fn windows_disks_by_the_real_path() {
    let sys = Some(r"\\?\C:\");
    let below = |p: &str| places::below_windows_disk(p, sys, None);
    let on =|d: &str, v: &[&str]| Some((d.to_string(), v.iter().map(|s| s.to_string()).collect::<Vec<_>>()));
    assert_eq!(below(r"\\?\C:\Users\me\a.mp4"), None);
    assert_eq!(below(r"\\?\c:\a.mp4"), None, "the drive compared without case");
    assert_eq!(below(r"\\?\D:\Movies\a.mp4"), on(r"\\?\D:\", &["Movies", "a.mp4"]));
    assert_eq!(below(r"\\?\UNC\nas\share\Movies\a.mp4"), on(r"\\?\UNC\nas\share\", &["Movies", "a.mp4"]));
    assert_eq!(below(r"\\?\UNC\nas"), None, "a server without a share");
    assert_eq!(below(r"\\?\Volume{x}\a.mp4"), None);
    // On a drive or share with Windows on it (`has_os` looks at the disk itself; tested on fake disks), only the home
    let with_os = |p: &str| places::kept_out(&below(p).unwrap().1, Some("me"), true);
    assert!(with_os(r"\\?\D:\Windows\a.mp4"));
    assert!(with_os(r"\\?\D:\Users\other\a.mp4"));
    assert!(with_os(r"\\?\D:\Movies\a.mp4"));
    assert!(!with_os(r"\\?\D:\Users\ME\a.mp4"));
    assert!(with_os(r"\\?\UNC\nas\share\ProgramData\a.mp4"));
    // On one of data, what KEPT_OUT names
    let data = |p: &str| places::kept_out(&below(p).unwrap().1, Some("me"), false);
    assert!(data(r"\\?\D:\Users\other\a.mp4"));
    assert!(data(r"\\?\D:\$Recycle.Bin\a.mp4"));
    assert!(!data(r"\\?\UNC\nas\share\Movies\a.mp4"));
    assert!(!data(r"\\?\D:\Windows\a.mp4"), "a folder of that name on a disk of data");
}

// A disk tells it has an operating system by what is at its top: on a disk of data the system folders' names are
// the user's own, on a disk with an operating system only the user's home is taken
#[cfg(unix)]
#[test]
fn on_a_disk_with_an_os_only_the_users_home() {
    let d = disks();
    let allowed = on_disks(&d);
    let real = |p: &str| fs::canonicalize(d.volumes.join(p)).unwrap();
    assert!(places::has_os(&d.volumes.join("Ext")), "macOS");
    assert!(places::has_os(&d.volumes.join("Ext - Data")), "macOS's Data volume");
    assert!(places::has_os(&d.volumes.join("Linux")), "a Linux root");
    assert!(!places::has_os(&d.volumes.join("Data")));
    let taken = [
        "Data/dev/project/a.mp4",
        "Data/opt/a.mp4",
        "Data/Library/a.mp4",
        "Data/run/a.mp4",
        "Linux/home/me/a.mp4",
        "Ext/Users/me/Movies/a.mp4",
        "Ext - Data/Users/me/Movies/a.mp4",
    ];
    for t in taken {
        assert!(allowed.contains(&real(t)), "{t} should be taken");
    }
    for out in [
        "Data/Users/other/a.mp4",
        "Data/.Trashes/501/a.mp4",
        "Ext/a.mp4",
        "Ext/tmp/a.mp4",
        "Ext/media/a.mp4",
        "Ext/mnt/a.mp4",
        "Ext/Volumes/Other/a.mp4",
        "Ext/Users/Shared/a.mp4",
        "Ext - Data/Users/other/a.mp4",
        "Ext - Data/Library/a.mp4",
        "Ext - Data/private/var/db/a.mp4",
        "Linux/etc/a.mp4",
        "Linux/usr/a.mp4",
        "Linux/root/a.mp4",
        "Linux/proc/a.mp4",
        "Linux/home/other/a.mp4",
    ] {
        assert!(!allowed.contains(&real(out)), "{out} should be outside");
    }
}

// A UNC server that is this computer, however it is written, isn't a disk: its shares reach the system drive
#[test]
fn every_way_of_naming_this_computer() {
    for this in [
        "localhost",
        "LOCALHOST.",
        "127.0.0.1",
        "127.0.0.2",
        "127.255.255.254",
        "::1",
        "[::1]",
        "::ffff:127.0.0.1",
        "0--1.ipv6-literal.net",
        "0--1s4.ipv6-literal.net",
        "127.1",
        "2130706433",
        "MYPC",
        "mypc.",
    ] {
        assert!(places::is_this_computer(this, Some("MyPC")), "{this}");
    }
    for other in ["nas", "192.168.1.10", "fd00--1.ipv6-literal.net", "mypc2"] {
        assert!(!places::is_this_computer(other, Some("MyPC")), "{other}");
    }
    assert_eq!(places::below_windows_disk(r"\\?\UNC\MyPC\share\a.mp4", Some(r"\\?\C:\"), Some("MyPC")), None);
}

fn below(v: &[&str]) -> Vec<String> {
    v.iter().map(|s| s.to_string()).collect()
}

// Hidden and `$` folders at a disk's top are kept out: each user's trash (`.Trashes/<uid>`, `$Recycle.Bin\<SID>`)
// holds other users' files
#[test]
fn a_disks_hidden_and_dollar_folders_are_kept_out() {
    for out in [&[".Trashes", "501", "a.mp4"][..], &["$Recycle.Bin", "S-1-5-21", "a.mp4"], &[".Spotlight-V100", "a.mp4"]] {
        assert!(places::kept_out(&below(out), Some("me"), false), "{out:?} on any disk");
    }
    assert!(!places::kept_out(&below(&["Movies", ".hidden.mp4"]), Some("me"), false), "only at the disk's top");
}

// On a disk with an operating system, everything outside the user's own home is kept out, whatever its name (an old
// Windows, a Linux root's folders, a `tmp` anyone writes, the mounts in `media`, `mnt`, `Volumes`); on a disk of data
// the same names are the user's
#[test]
fn on_a_disk_with_an_os_names_dont_matter() {
    let names = ["Windows.old", "Documents and Settings", "root", "boot", "srv", "lib", "proc", "dev", "tmp", "media", "mnt", "Volumes"];
    for name in names {
        assert!(places::kept_out(&below(&[name, "a.mp4"]), Some("me"), true), "{name}");
        assert!(!places::kept_out(&below(&[name, "a.mp4"]), Some("me"), false), "{name} on a disk of data");
    }
    assert!(places::kept_out(&below(&["Windows.old", "Users", "me", "a.mp4"]), Some("me"), true), "a home inside a whole old system");
    assert!(places::kept_out(&below(&["a.mp4"]), Some("me"), true), "a file at the top");
    assert!(places::kept_out(&below(&["Users", "me"]), Some("me"), true), "the home folder itself names no file in it");
    assert!(places::kept_out(&below(&["Users", "me", "a.mp4"]), None, true), "no user, no home of theirs");
    assert!(!places::kept_out(&below(&["home", "me", "a.mp4"]), Some("me"), true));
}

// WSL mounts the Windows system drive at /mnt/c: its system folders and other users' homes are kept out there too
#[cfg(unix)]
#[test]
fn the_windows_drive_under_mnt_keeps_its_system_out() {
    let dir = TestDir::new("mnt");
    let mnt = fs::canonicalize(dir.to_path_buf()).unwrap();
    for f in ["c/Windows/System32/a.mp4", "c/Windows/a.mp4", "c/Users/other/a.mp4", "c/$Recycle.Bin/a.mp4", "c/Users/me/a.mp4"] {
        let p = mnt.join(f);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, MP4).unwrap();
    }
    let allowed = Allowed::with(vec![], vec![mnt.clone()], None, Some("me".into()));
    assert!(!allowed.contains(&mnt.join("c/Windows/a.mp4")));
    assert!(!allowed.contains(&mnt.join("c/Users/other/a.mp4")));
    assert!(!allowed.contains(&mnt.join("c/$Recycle.Bin/a.mp4")));
    assert!(allowed.contains(&mnt.join("c/Users/me/a.mp4")));
}

// When the system drive can't be found, no drive is a disk: which one holds the system can't be told
#[test]
fn without_a_system_drive_no_drive_is_a_disk() {
    assert_eq!(places::below_windows_disk(r"\\?\D:\Movies\a.mp4", None, None), None);
    assert_eq!(places::below_windows_disk(r"\\?\C:\Movies\a.mp4", None, None), None);
    assert!(places::below_windows_disk(r"\\?\UNC\nas\share\a.mp4", None, None).is_some(), "a share is not a drive");
}

// A share that is administrative or hidden (`C$`, `ADMIN$`, `x$`), or on this computer, would reach the system drive
// another way
#[test]
fn administrative_shares_and_this_computer_are_no_disks() {
    let sys = Some(r"\\?\C:\");
    for out in [
        r"\\?\UNC\nas\C$\Users\other\a.mp4",
        r"\\?\UNC\nas\ADMIN$\a.mp4",
        r"\\?\UNC\nas\hidden$\a.mp4",
        r"\\?\UNC\localhost\share\a.mp4",
        r"\\?\UNC\LOCALHOST\share\a.mp4",
        r"\\?\UNC\127.0.0.1\share\a.mp4",
        r"\\?\UNC\::1\share\a.mp4",
        r"\\?\UNC\0--1.ipv6-literal.net\share\a.mp4",
    ] {
        assert_eq!(places::below_windows_disk(out, sys, None), None, "{out}");
    }
    assert!(places::below_windows_disk(r"\\?\UNC\nas\media\a.mp4", sys, None).is_some());
}

// Every file not taken is named with its reason; one on the network, left for the app, isn't; a long source is cut
#[test]
fn the_files_not_taken_and_why() {
    let w = work();
    // `/` on Windows too: `src` is the link as Markdown normalizes it, which writes `\` as `%5C`
    let outside = if cfg!(windows) { "C:/Windows/System32/drivers/etc/hosts" } else { "/etc/hosts" };
    let long = format!("{}.png", "x".repeat(400));
    let md = format!(
        "![a]({outside}) ![b](nope.png) ![c](over.mp4) ![d](notes.txt) ![e](https://example.com/a.png) ![f](img/a.png) ![g]({long})"
    );
    let (entries, _) = take(&w, &md, TEST_LIMITS);
    let got = Taken { entries }.not_taken();
    let reasons: Vec<&str> = got.iter().map(|n| n["reason"].as_str().unwrap()).collect();
    assert_eq!(reasons, ["outside", "missing", "too-large-media", "not-media", "missing"]);
    assert_eq!(got[0]["src"], outside);
    let cut = got[4]["src"].as_str().unwrap();
    assert_eq!(cut.chars().count(), 301);
    assert!(cut.ends_with('…'));
}

// Without HOME only the temporary folders are roots: `/` is never one, and `~/…` names no file
#[cfg(unix)]
#[test]
fn without_a_home_only_the_temporary_folders() {
    let allowed = Allowed::new(None);
    assert!(!allowed.contains(Path::new("/")));
    assert!(!allowed.contains(&fs::canonicalize("/etc").unwrap().join("hosts")));
    assert!(!allowed.contains(&fs::canonicalize("/usr").unwrap()));
    assert!(allowed.contains(&fs::canonicalize(std::env::temp_dir()).unwrap().join("a.png")));
    let w = work();
    let folder = w.work.join("out");
    fs::create_dir_all(&folder).unwrap();
    let got = take_media("![a](~/Pictures/c.png) ![b](img/a.png)", &w.work, None, &folder, TEST_LIMITS).unwrap();
    assert_eq!(got.entries[0]["failed"], "unsupported", "{}", got.entries[0]);
    assert_eq!(got.entries[1]["type"], "image/png", "{}", got.entries[1]);
}

fn tempdir_of(home: &Path, name: &str) -> PathBuf {
    let dir = home.join(name);
    fs::create_dir_all(&dir).unwrap();
    fs::canonicalize(dir).unwrap()
}

#[test]
fn taking_one_file() {
    let w = &work();
    let a = w.work.join("img/a.png").to_string_lossy().into_owned();
    let file_url = if cfg!(windows) { format!("file:///{}", a.replace('\\', "/")) } else { format!("file://{a}") };
    // Exists, and is neither in the home nor a temporary folder
    let outside = if cfg!(windows) { r"C:\Windows\System32\drivers\etc\hosts" } else { "/etc/hosts" };
    let mut cases: Vec<(&str, String, Value, Limits)> = vec![
        ("a local relative PNG", "img/a.png".into(), json!({ "kind": "image", "type": "image/png" }), TEST_LIMITS),
        ("a local SVG", "b.svg".into(), json!({ "kind": "image", "type": "image/svg+xml" }), TEST_LIMITS),
        ("a local WAV", "voice.wav".into(), json!({ "kind": "audio", "type": "audio/wav" }), TEST_LIMITS),
        ("a video of 15 MB", "fifteen.mp4".into(), json!({ "kind": "video", "bytes": 15 * MB }), TEST_LIMITS),
        ("absolute", a.clone(), json!({ "type": "image/png" }), TEST_LIMITS),
        ("home", "~/Pictures/c.png".into(), json!({ "type": "image/png" }), TEST_LIMITS),
        ("file://", file_url, json!({ "type": "image/png" }), TEST_LIMITS),
        ("missing", "nope.png".into(), json!({ "failed": "missing" }), TEST_LIMITS),
        ("a folder", "img".into(), json!({ "failed": "missing" }), TEST_LIMITS),
        ("not an image, audio or video", "notes.txt".into(), json!({ "failed": "not-media" }), TEST_LIMITS),
        ("an image of 30 MB", "thirty.png".into(), json!({ "kind": "image", "type": "image/png", "bytes": 30 * MB }), TEST_LIMITS),
        ("an image over 200 MB", "over.png".into(), json!({ "failed": "too-large-media" }), TEST_LIMITS),
        ("a video over 200 MB", "over.mp4".into(), json!({ "failed": "too-large-media" }), TEST_LIMITS),
        ("outside the allowed folders", outside.into(), json!({ "failed": "outside" }), TEST_LIMITS),
        ("an SVG data URL", format!("data:image/svg+xml;base64,{}", base64(SVG.as_bytes())), json!({ "type": "image/svg+xml" }), TEST_LIMITS),
        ("a WAV data URL", format!("data:audio/wav;base64,{}", base64(WAV)), json!({ "kind": "audio" }), TEST_LIMITS),
        ("ftp", "ftp://127.0.0.1/a.png".into(), json!({ "failed": "unsupported" }), TEST_LIMITS),
        ("on the network: left for the app", "https://example.com/a.png".into(), json!({ "remote": true }), TEST_LIMITS),
        ("on the network over http", "http://localhost:5173/a.png".into(), json!({ "remote": true }), TEST_LIMITS),
    ];
    if cfg!(windows) {
        cases.push(("file:// put before a Windows path", format!("file://{a}"), json!({ "type": "image/png" }), TEST_LIMITS));
    }
    let wrong: Vec<String> = std::thread::scope(|s| {
        let runs: Vec<_> = cases
            .iter()
            .map(|(name, src, want, limits)| {
                s.spawn(move || {
                    let (entries, _) = take(w, &format!("![x]({src})"), *limits);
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
    let (entries, folder) = take(&work(), "![a](img/a.png) ![v](voice.wav) ![m](nope.png) ![a again](img/a.png)", TEST_LIMITS);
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
    let (entries, folder) = take(&work(), "# Just text", TEST_LIMITS);
    assert!(entries.is_empty());
    assert!(!folder.join("media").exists());
}

fn outcomes(entries: &[Value]) -> Vec<String> {
    entries.iter().map(|e| e["failed"].as_str().unwrap_or("kept").to_string()).collect()
}

#[test]
fn images_and_video_share_one_total_in_report_order() {
    let markdown = (1..=6).map(|i| format!("![n{i}](nine-{i}.png)")).collect::<Vec<_>>().join("\n\n")
        + "\n\n![small](img/a.png)\n\n![v](fifteen.mp4)";
    let (entries, folder) = take(&work(), &markdown, Limits { total_bytes: 50 * MB, ..TEST_LIMITS });
    assert_eq!(outcomes(&entries), ["kept", "kept", "kept", "kept", "kept", "total", "kept", "total"]);
    assert!(!fs::read_dir(folder.join("media")).unwrap().any(|e| e.unwrap().file_name().to_string_lossy().ends_with(".part")));
}

#[test]
fn past_the_total_for_everything_in_report_order() {
    let (entries, _) =
        take(&work(), "![a](twelve-1.mp4) ![b](twelve-2.mp4) ![c](twelve-3.mp4) ![d](img/a.png)", Limits { total_bytes: 30 * MB, ..TEST_LIMITS });
    assert_eq!(outcomes(&entries), ["kept", "kept", "total", "kept"]);
}

// The command never fetches: a report's addresses would otherwise be sent wherever its text says, with no one seeing
// them (R13). A server on this computer gets no request, and its entry is left for the app
#[test]
fn nothing_is_fetched_from_the_network() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let (entries, _) = take(&work(), &format!("![a]({base}/a.png) ![b](img/a.png)"), TEST_LIMITS);
    assert_eq!(entries[0], json!({ "src": format!("{base}/a.png"), "remote": true }));
    assert_eq!(entries[1]["file"], "1.png", "the local one is numbered first");
    assert!(listener.accept().is_err(), "the command connected to the server");
}
