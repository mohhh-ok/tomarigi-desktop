// Which mounted disk a file is on, and what on a disk is kept out (docs/design/reports.md "Mounted disks", RB13
// "External disks"). Disks are never listed: a disconnected network share can block a stat on it for a long time, so
// only the disk of a file being taken is looked at
use std::path::{Component, Path, PathBuf};

/// The folders disks are mounted in, by real path; one that doesn't exist is left out
pub fn disk_parents(user: Option<&str>) -> Vec<PathBuf> {
    let mut parents: Vec<PathBuf> = Vec::new();
    if cfg!(target_os = "macos") {
        parents.push("/Volumes".into());
    } else if cfg!(unix) {
        if let Some(user) = user {
            parents.push(Path::new("/media").join(user));
            parents.push(Path::new("/run/media").join(user));
        }
        parents.push("/mnt".into());
    }
    parents.into_iter().filter_map(|p| std::fs::canonicalize(p).ok()).collect()
}

/// The system drive's root by real path (`\\?\C:\`, Windows); None elsewhere
pub fn system_drive() -> Option<String> {
    if !cfg!(windows) {
        return None;
    }
    let drive = std::env::var("SystemDrive").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "C:".into());
    std::fs::canonicalize(format!("{drive}\\")).ok().map(|p| p.to_string_lossy().into_owned())
}

/// Names in a disks' folder that aren't disks: macOS mounts Time Machine's snapshots there
const NOT_DISKS: &[&str] = &[".", "com.apple.TimeMachine."];

/// The disk `real` is on and the components of `real` below it, when it is on one: `<parent>/<name>` for one of
/// `parents`, an entry that isn't a link and whose name isn't in NOT_DISKS
pub fn below_disk(real: &Path, parents: &[PathBuf]) -> Option<(PathBuf, Vec<String>)> {
    parents.iter().find_map(|parent| {
        let mut rest = real.strip_prefix(parent).ok()?.components();
        let Some(Component::Normal(name)) = rest.next() else { return None };
        if NOT_DISKS.iter().any(|n| name.to_string_lossy().starts_with(n)) {
            return None;
        }
        let disk = parent.join(name);
        let meta = std::fs::symlink_metadata(&disk).ok()?;
        if meta.file_type().is_symlink() {
            return None;
        }
        let below = rest.filter(|c| matches!(c, Component::Normal(_))).map(|c| c.as_os_str().to_string_lossy().into_owned());
        Some((disk, below.collect()))
    })
}

/// What at a disk's top tells that an operating system is on it, each a set of paths that must all be there: macOS,
/// macOS's Data volume (`<name> - Data`, which has no `System/Library/CoreServices`), Windows, a Linux root
const HAS_OS: &[&[&str]] = &[
    &["System/Library/CoreServices"],
    &["private/var/db"],
    &["Library/Preferences/SystemConfiguration"],
    &["Windows/System32"],
    &["etc", "usr"],
];

/// Whether an operating system is on the disk at `disk`: then only the user's own home on it is taken, and a disk of
/// data keeps folders such as `dev/`, `opt/`, `Library/` as the user's own
pub fn has_os(disk: &Path) -> bool {
    HAS_OS.iter().any(|all| all.iter().all(|p| disk.join(p).is_dir()))
}

/// Whether a UNC server is this computer, where a share would reach the system drive another way: `localhost`, this
/// computer's name (`this`), or a loopback address (`127.0.0.0/8`, `::1`, also as `[…]` and as UNC writes IPv6,
/// `<address with - for :>.ipv6-literal.net`). Compared case-insensitively, without a trailing dot. A name of digits
/// and dots that isn't a plain IPv4 address (`127.1`, `2130706433`, which Windows may read as loopback) is taken as
/// this computer too. Its other addresses aren't known here (not looked up)
pub fn is_this_computer(server: &str, this: Option<&str>) -> bool {
    use std::net::{IpAddr, Ipv6Addr};
    let s = server.trim_end_matches('.').to_ascii_lowercase();
    if s == "localhost" || this.is_some_and(|t| t.trim_end_matches('.').eq_ignore_ascii_case(&s)) {
        return true;
    }
    let ip = if let Some(v6) = s.strip_prefix('[').and_then(|v| v.strip_suffix(']')) {
        v6.parse::<Ipv6Addr>().ok().map(IpAddr::V6)
    } else if let Some(lit) = s.strip_suffix(".ipv6-literal.net") {
        let without_zone = lit.split('s').next().unwrap_or("");
        without_zone.replace('-', ":").parse::<Ipv6Addr>().ok().map(IpAddr::V6)
    } else {
        s.parse::<IpAddr>().ok()
    };
    match ip {
        Some(IpAddr::V4(v4)) => v4.is_loopback(),
        Some(IpAddr::V6(v6)) => v6.is_loopback() || v6.to_ipv4_mapped().is_some_and(|v4| v4.is_loopback()),
        None => !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit() || b == b'.'),
    }
}

/// A Windows path without the `\\?\` that `canonicalize` puts before it
pub fn without_verbatim(path: &str) -> &str {
    path.strip_prefix(r"\\?\").unwrap_or(path)
}

/// The same for a Windows real path, as text so it is tested on every platform: the disk is the drive root
/// (`\\?\X:\`) unless it is `system`, or `\\?\UNC\<server>\<share>` for a share reached through a mapped drive or a
/// link (a `\\server\…` written in a report is `unsupported` and never gets here), unless the share is an
/// administrative or hidden one (`…$`) or the server is this computer (`this` its name). Without a system drive no
/// drive is a disk, as it can't be told which one holds the system. Gives the disk's root as written in `real`
/// (`\\?\D:\`, `\\?\UNC\<server>\<share>\`) and the components below it
pub fn below_windows_disk(real: &str, system: Option<&str>, this: Option<&str>) -> Option<(String, Vec<String>)> {
    let parts = |rest: &str| rest.split('\\').filter(|p| !p.is_empty()).map(str::to_string).collect::<Vec<_>>();
    let verbatim = without_verbatim(real);
    let prefix = &real[..real.len() - verbatim.len()];
    if let Some(unc) = verbatim.strip_prefix(r"UNC\") {
        let mut it = unc.splitn(3, '\\');
        let (server, share) = (it.next()?, it.next()?);
        if server.is_empty() || share.is_empty() || share.ends_with('$') {
            return None;
        }
        if is_this_computer(server, this) {
            return None;
        }
        return Some((format!(r"{prefix}UNC\{server}\{share}\"), parts(it.next().unwrap_or(""))));
    }
    let b = verbatim.as_bytes();
    if b.len() < 3 || !b[0].is_ascii_alphabetic() || b[1] != b':' || b[2] != b'\\' {
        return None;
    }
    let drive = &verbatim[..2];
    let system_drive = without_verbatim(system?).get(..2)?;
    if system_drive.eq_ignore_ascii_case(drive) {
        return None;
    }
    Some((format!(r"{prefix}{drive}\"), parts(&verbatim[3..])))
}

/// What on a disk is kept out, by the components just below the disk, compared ASCII case-insensitively
enum KeptOut {
    /// A folder of this name
    Name(&'static str),
    /// A folder whose name ends so
    Ending(&'static str),
    /// A folder whose name starts so
    Starting(&'static str),
    /// `<this>/<name>`, a home, unless `<name>` is the user's
    Home(&'static str),
}

/// The folders that hold homes, `<this>/<name>`: on a disk with an operating system, only the user's own is taken
const HOMES: &[&str] = &["Users", "home"];

/// Kept out on a disk of data (no operating system on it)
const KEPT_OUT: &[KeptOut] = &[
    // Hidden and system folders: the trash of every user (`.Trashes`, `$Recycle.Bin`), Spotlight, versions
    KeptOut::Starting("."),
    KeptOut::Starting("$"),
    // Time Machine on HFS+
    KeptOut::Name("Backups.backupdb"),
    // Time Machine on APFS: each backup is `YYYY-MM-DD-HHMMSS.backup` at the backup volume's top
    KeptOut::Ending(".backup"),
    KeptOut::Ending(".previous"),
    KeptOut::Ending(".inprogress"),
    KeptOut::Home("Users"),
    KeptOut::Home("home"),
];

/// Whether a path below a disk (its components) is kept out. On a disk with an operating system, everything but the
/// user's own home (`Users/<user>/…`, `home/<user>/…`): outside a home there is only the system and other people's
/// files, and a list of what to keep out would miss what each system has (the parent's decision). On a disk of data,
/// what KEPT_OUT names; a home there needs its name: `Users` itself holds no file of anyone's
pub fn kept_out(below: &[String], user: Option<&str>, with_an_os: bool) -> bool {
    let Some(first) = below.first().map(|s| s.to_ascii_lowercase()) else { return false };
    let second = below.get(1).map(|s| s.to_ascii_lowercase());
    let user = user.map(str::to_ascii_lowercase);
    if with_an_os {
        let in_own_home = HOMES.iter().any(|h| first == h.to_ascii_lowercase())
            && user.is_some()
            && second == user
            && below.len() > 2;
        return !in_own_home;
    }
    KEPT_OUT.iter().any(|k| match k {
        KeptOut::Name(n) => first == n.to_ascii_lowercase(),
        KeptOut::Ending(e) => first.ends_with(e),
        KeptOut::Starting(s) => first.starts_with(s),
        KeptOut::Home(h) => first == h.to_ascii_lowercase() && second.as_ref().is_some_and(|s| Some(s) != user.as_ref()),
    })
}
