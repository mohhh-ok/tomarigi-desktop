// The hand-over folders: where the command writes a report when Codex's sandbox can't write the reports folder, and
// the app takes it in from (docs/design/reports.md "Sending from inside Codex's sandbox (the hand-over folder)")
use std::fs;
use std::path::{Path, PathBuf};

/// A hand-over folder. Every folder from `top` down to `dir` must be the user's own; what holds `top` (the temp
/// folder) is the OS's
#[derive(Debug, Clone, PartialEq)]
pub struct Candidate {
    pub top: PathBuf,
    pub dir: PathBuf,
}

/// The hand-over folders of a build, in the order the command tries them. `TOMARIGI_HANDOVER_DIRS` (paths joined by
/// the platform's separator, each a `top`) sets them in a debug build (the tests); an empty value means none
pub fn candidates(identifier: &str) -> Vec<Candidate> {
    if cfg!(debug_assertions) {
        if let Some(v) = std::env::var_os("TOMARIGI_HANDOVER_DIRS") {
            return std::env::split_paths(&v)
                .filter(|p| !p.as_os_str().is_empty())
                .map(|top| Candidate { dir: top.join(identifier), top })
                .collect();
        }
    }
    platform_tops().into_iter().map(|top| Candidate { dir: top.join(identifier), top }).collect()
}

#[cfg(target_os = "macos")]
fn platform_tops() -> Vec<PathBuf> {
    // The per-user temp folder asked of the OS, not $TMPDIR: the app may be started with another TMPDIR
    let mut buf = vec![0u8; 1024];
    // SAFETY: buf is writable for its length, and confstr writes at most that many bytes
    let n = unsafe { libc::confstr(libc::_CS_DARWIN_USER_TEMP_DIR, buf.as_mut_ptr().cast(), buf.len()) };
    if n == 0 || n > buf.len() {
        return Vec::new();
    }
    let s = String::from_utf8_lossy(&buf[..n - 1]).into_owned();
    if s.is_empty() {
        return Vec::new();
    }
    vec![PathBuf::from(s).join("tomarigi-reports")]
}

#[cfg(all(unix, not(target_os = "macos")))]
fn platform_tops() -> Vec<PathBuf> {
    let uid = unsafe { libc::getuid() };
    let mut tops = Vec::new();
    let runtime = std::env::var_os("XDG_RUNTIME_DIR")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| Some(PathBuf::from(format!("/run/user/{uid}"))).filter(|p| p.is_dir()));
    if let Some(r) = runtime {
        tops.push(r.join("tomarigi-reports"));
    }
    tops.push(PathBuf::from(format!("/tmp/tomarigi-reports-{uid}")));
    tops
}

#[cfg(not(unix))]
fn platform_tops() -> Vec<PathBuf> {
    Vec::new()
}

/// Whether a folder is the user's own: not a link, a directory, owned by this process's user, no group or other bits
#[cfg(unix)]
pub fn own_dir(path: &Path) -> Result<(), String> {
    use std::os::unix::fs::{MetadataExt, PermissionsExt};
    let m = fs::symlink_metadata(path).map_err(|e| format!("{}: {e}", path.display()))?;
    if m.file_type().is_symlink() {
        return Err(format!("{} is a link", path.display()));
    }
    if !m.is_dir() {
        return Err(format!("{} isn't a folder", path.display()));
    }
    if m.uid() != unsafe { libc::getuid() } {
        return Err(format!("{} isn't this user's", path.display()));
    }
    if m.permissions().mode() & 0o077 != 0 {
        return Err(format!("{} can be read by others", path.display()));
    }
    Ok(())
}

#[cfg(not(unix))]
pub fn own_dir(path: &Path) -> Result<(), String> {
    Err(format!("{}: no hand-over folder on this platform", path.display()))
}

#[cfg(unix)]
fn make_one(path: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::DirBuilderExt;
    // Not recursive: a link put in its place by someone else is never followed to make folders elsewhere
    fs::DirBuilder::new().mode(0o700).create(path)
}

#[cfg(not(unix))]
fn make_one(path: &Path) -> std::io::Result<()> {
    fs::create_dir(path)
}

/// Checks every folder from `top` down to `dir`, making a missing one (0700) when `make`, and checking it again. The
/// folder is never chmod'ed or taken over: one that fails is not used
pub fn ready(c: &Candidate, make: bool) -> Result<PathBuf, String> {
    let rest = c.dir.strip_prefix(&c.top).map_err(|_| format!("{} isn't under {}", c.dir.display(), c.top.display()))?;
    let mut path = c.top.clone();
    let mut steps = vec![path.clone()];
    for part in rest.components() {
        path.push(part);
        steps.push(path.clone());
    }
    for p in steps {
        if make && matches!(fs::symlink_metadata(&p), Err(ref e) if e.kind() == std::io::ErrorKind::NotFound) {
            if let Err(e) = make_one(&p) {
                if e.kind() != std::io::ErrorKind::AlreadyExists {
                    return Err(format!("{}: {e}", p.display()));
                }
            }
        }
        own_dir(&p)?;
    }
    Ok(c.dir.clone())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn root(name: &str) -> PathBuf {
        let r = std::env::temp_dir().join(format!("tomarigi-handover-{name}-{}", std::process::id()));
        fs::remove_dir_all(&r).ok();
        fs::create_dir_all(&r).unwrap();
        r
    }

    fn cand(r: &Path) -> Candidate {
        let top = r.join("tomarigi-reports");
        Candidate { dir: top.join("id.dev"), top }
    }

    #[test]
    fn missing_folders_are_made_the_users_only_and_made_again() {
        let r = root("make");
        let c = cand(&r);
        assert_eq!(ready(&c, true), Ok(c.dir.clone()));
        let mode = fs::metadata(&c.dir).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o700);
        fs::remove_dir_all(&c.top).unwrap();
        assert!(ready(&c, false).is_err());
        assert_eq!(ready(&c, true), Ok(c.dir.clone()));
        fs::remove_dir_all(&r).ok();
    }

    #[test]
    fn a_link_is_not_used() {
        let r = root("link");
        let c = cand(&r);
        let elsewhere = r.join("elsewhere");
        fs::create_dir(&elsewhere).unwrap();
        fs::set_permissions(&elsewhere, fs::Permissions::from_mode(0o700)).unwrap();
        std::os::unix::fs::symlink(&elsewhere, &c.top).unwrap();
        assert!(ready(&c, true).unwrap_err().contains("is a link"));
        assert!(!elsewhere.join("id.dev").exists());
        fs::remove_dir_all(&r).ok();
    }

    #[test]
    fn a_folder_others_can_read_is_not_used_nor_changed() {
        let r = root("mode");
        let c = cand(&r);
        fs::create_dir(&c.top).unwrap();
        fs::set_permissions(&c.top, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(ready(&c, true).unwrap_err().contains("read by others"));
        assert_eq!(fs::metadata(&c.top).unwrap().permissions().mode() & 0o777, 0o755);
        fs::remove_dir_all(&r).ok();
    }

    #[test]
    fn a_file_in_its_place_is_not_used() {
        let r = root("file");
        let c = cand(&r);
        fs::write(&c.top, "x").unwrap();
        assert!(ready(&c, true).unwrap_err().contains("isn't a folder"));
        fs::remove_dir_all(&r).ok();
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_asks_the_os_for_the_temp_folder() {
        let tops = platform_tops();
        assert_eq!(tops.len(), 1);
        assert!(tops[0].ends_with("tomarigi-reports"));
        assert!(tops[0].parent().unwrap().is_dir());
    }
}
