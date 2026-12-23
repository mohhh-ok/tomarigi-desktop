// The file a secret is saved in, on the disk (docs/design/reports.md "What a save would do", "Saving"): where it really
// is, whether it can be written, and replacing it in one step with everything but its text kept. private_fs's
// write_atomic isn't for this: it opens its temporary file through a link and always leaves the mode 0600
use crate::env_file::{self, Act, Cause, Plan};
use crate::private_fs;
use serde_json::{json, Value};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

const MAX_BYTES: u64 = 1024 * 1024;
/// In the reports folder: a list of the temporary file of the save that runs, with the file it is replacing once that
/// begins, and of those that couldn't be cleared up. Read at the next start, should the app die in a save
const NOTE_FILE: &str = "secret-temp.json";
const TEMP_PREFIX: &str = ".tomarigi-secret-";
const TEMP_SUFFIX: &str = ".tmp";

/// Why a secret can't be saved there. The page has the words; no text of the system's own reaches it
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Why {
    NoHome,
    /// Its real path reads as another one on the screen
    HiddenInPath,
    NoFolder,
    BrokenLink,
    NotFile,
    StartupFile,
    NotKeyValue { line: usize, cause: Cause },
    TooLarge,
    CantRead,
    CantWrite,
    OtherUser,
    HardLink,
    /// What the window showed isn't so any more
    Changed,
    Failed,
}

impl Why {
    pub fn code(self) -> &'static str {
        match self {
            Why::NoHome => "noHome",
            Why::HiddenInPath => "hiddenInPath",
            Why::NoFolder => "noFolder",
            Why::BrokenLink => "brokenLink",
            Why::NotFile => "notFile",
            Why::StartupFile => "startupFile",
            Why::NotKeyValue { .. } => "notKeyValue",
            Why::TooLarge => "tooLarge",
            Why::CantRead => "cantRead",
            Why::CantWrite => "cantWrite",
            Why::OtherUser => "otherUser",
            Why::HardLink => "hardLink",
            Why::Changed => "changed",
            Why::Failed => "failed",
        }
    }
}

/// A shell runs what is in these when it starts
const STARTUP_FILES: [&str; 17] = [
    ".zshenv", ".zshrc", ".zprofile", ".zlogin", ".zlogout", ".bashrc", ".bash_profile", ".bash_login", ".bash_logout",
    ".bash_aliases", ".profile", ".kshrc", ".mkshrc", ".cshrc", ".tcshrc", ".login", ".logout",
];

fn is_startup_file(path: &Path) -> bool {
    path.file_name().is_some_and(|n| STARTUP_FILES.contains(&n.to_string_lossy().to_lowercase().as_str()))
}

/// Windows' `canonicalize` gives `\\?\C:\…`
fn plain(path: PathBuf) -> PathBuf {
    match path.to_str().map(report_core::without_verbatim) {
        Some(rest) if cfg!(windows) && rest.as_bytes().get(1) == Some(&b':') => PathBuf::from(rest),
        _ => path,
    }
}

/// The real path of a marker's file, which may not exist yet, with its folder's links followed then
pub(crate) fn real_path(file: &str, home: Option<&Path>) -> Result<PathBuf, Why> {
    let path = match report_core::after_home(file) {
        Some(rest) => home.ok_or(Why::NoHome)?.join(rest),
        None => PathBuf::from(file),
    };
    if is_startup_file(&path) {
        return Err(Why::StartupFile);
    }
    let real = match fs::canonicalize(&path) {
        Ok(real) => real,
        Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => return Err(Why::CantRead),
        Err(_) if fs::symlink_metadata(&path).is_ok() => return Err(Why::BrokenLink),
        Err(_) => {
            let (Some(folder), Some(name)) = (path.parent(), path.file_name()) else { return Err(Why::NotFile) };
            // `file_name` is also the last part of `/a/b/`, which names a folder
            if file.ends_with(['/', std::path::MAIN_SEPARATOR]) {
                return Err(Why::NoFolder);
            }
            let folder = fs::canonicalize(folder).map_err(|_| Why::NoFolder)?;
            if !folder.is_dir() {
                return Err(Why::NoFolder);
            }
            folder.join(name)
        }
    };
    if is_startup_file(&real) {
        return Err(Why::StartupFile);
    }
    // The marker's own characters were judged as it was read; a link in it can lead to a name with any
    if real.to_str().is_none_or(|p| p.chars().any(report_core::secret_marker::hidden)) { Err(Why::HiddenInPath) } else { Ok(plain(real)) }
}

#[cfg(unix)]
fn may_write(path: &Path) -> bool {
    use std::os::unix::ffi::OsStrExt;
    let Ok(c) = std::ffi::CString::new(path.as_os_str().as_bytes()) else { return false };
    // SAFETY: a NUL-terminated path that lives through the call
    unsafe { libc::access(c.as_ptr(), libc::W_OK) == 0 }
}

#[cfg(not(unix))]
fn may_write(path: &Path) -> bool {
    fs::metadata(path).is_ok_and(|m| m.is_dir() || !m.permissions().readonly())
}

/// Whether replacing the file would change more than its text
#[cfg(unix)]
fn keeps_all(m: &fs::Metadata) -> Result<(), Why> {
    use std::os::unix::fs::MetadataExt;
    // SAFETY: takes nothing and can't fail
    if m.uid() != unsafe { libc::geteuid() } {
        return Err(Why::OtherUser);
    }
    if m.nlink() > 1 { Err(Why::HardLink) } else { Ok(()) }
}

#[cfg(not(unix))]
fn keeps_all(_: &fs::Metadata) -> Result<(), Why> {
    Ok(())
}

/// The file's bytes; None when it doesn't exist
fn read(real: &Path) -> Result<Option<Vec<u8>>, Why> {
    let mut options = fs::OpenOptions::new();
    options.read(true);
    // Opening a FIFO would wait for its writer
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::custom_flags(&mut options, libc::O_NONBLOCK);
    match fs::metadata(real) {
        Ok(m) if !m.is_file() => return Err(Why::NotFile),
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(Why::CantRead),
    }
    let file = options.open(real).map_err(|_| Why::CantRead)?;
    let m = file.metadata().map_err(|_| Why::CantRead)?;
    if !m.is_file() {
        return Err(Why::NotFile);
    }
    keeps_all(&m)?;
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1).read_to_end(&mut bytes).map_err(|_| Why::CantRead)?;
    if bytes.len() as u64 > MAX_BYTES { Err(Why::TooLarge) } else { Ok(Some(bytes)) }
}

/// The file as it is now, and what a save would do to it
pub(crate) struct SavePlan {
    pub real: PathBuf,
    pub plan: Plan,
    now: Option<Vec<u8>>,
}

pub(crate) fn plan_save(file: &str, key: &str, home: Option<&Path>) -> Result<SavePlan, Why> {
    let real = real_path(file, home)?;
    let now = read(&real)?;
    let folder = real.parent().ok_or(Why::NotFile)?;
    if !may_write(folder) || (now.is_some() && !may_write(&real)) {
        return Err(Why::CantWrite);
    }
    let unread = |u: env_file::Unread| Why::NotKeyValue { line: u.line, cause: u.cause };
    let text = env_file::text_of(now.as_deref().unwrap_or_default()).map_err(unread)?;
    let mut plan = env_file::plan(text, key).map_err(unread)?;
    if now.is_none() {
        plan.act = Act::Create;
    }
    Ok(SavePlan { real, plan, now })
}

impl SavePlan {
    /// Puts `written` (env_file::written_as) in the file as the key's value. `reports`: the folder the note of the
    /// temporary file goes to
    pub fn save(&self, key: &str, written: &str, reports: &Path) -> Result<(), Why> {
        self.save_with(key, written, reports, || {}, replace)
    }

    fn save_with(&self, key: &str, written: &str, reports: &Path, before_swap: impl FnOnce(), replace: Replace) -> Result<(), Why> {
        let text = env_file::text_of(self.now.as_deref().unwrap_or_default()).map_err(|_| Why::Failed)?;
        let new = env_file::apply(text, key, &self.plan, written).ok_or(Why::Failed)?;
        let folder = self.real.parent().ok_or(Why::Failed)?;
        let now = std::time::SystemTime::now();
        let name = format!("{TEMP_PREFIX}{:016x}{:016x}{TEMP_SUFFIX}", report_core::random_part(now), report_core::random_part(now));
        let files = Files { real: self.real.clone(), temp: folder.join(name) };
        let note = reports.join(NOTE_FILE);
        let others = notes(&note);
        let keep_note = |own: Option<Value>| keep_notes(&note, &others.iter().cloned().chain(own).collect::<Vec<_>>()).map_err(|_| Why::Failed);
        // Without the note a crash would leave the secret in a file nobody knows of
        keep_note(Some(json!({ "path": files.temp })))?;
        let ready = self.make(&files.temp, new.as_bytes()).and_then(|()| {
            before_swap();
            if read(&self.real)? == self.now { Ok(()) } else { Err(Why::Changed) }
        });
        let (saved, cleaned) = match ready {
            Ok(()) if self.now.is_some() => {
                // `real` in the note says that from here on the file may be missing under its own name
                match keep_note(Some(json!({ "path": files.temp, "real": files.real }))) {
                    Ok(()) => files.swap(replace),
                    Err(why) => (Err(why), remove(&files.temp).is_ok()),
                }
            }
            ready => {
                let saved = ready.and_then(|()| put_new(&files.temp, &files.real));
                (saved, saved.is_ok() || remove(&files.temp).is_ok())
            }
        };
        // With the folder gone (a disk that came off) the files only look removed
        if cleaned && matches!(is_there(folder), Ok(true)) {
            keep_note(None).ok();
        }
        saved
    }

    /// Writes the new file beside the real one
    fn make(&self, temp: &Path, new: &[u8]) -> Result<(), Why> {
        let mut options = private_fs::create_options();
        // `create_new` neither follows a link nor opens what is there
        let mut file = options.write(true).create_new(true).open(temp).map_err(|_| Why::CantWrite)?;
        file.write_all(new).and_then(|()| file.sync_all()).map_err(|_| Why::Failed)?;
        if self.now.is_some() {
            like(&self.real, &file).map_err(|_| Why::CantWrite)?;
        }
        Ok(())
    }
}

/// The names a save uses, all in one folder
struct Files {
    real: PathBuf,
    /// The new file until it is put in place
    temp: PathBuf,
}

/// Puts `temp` in the place of `real`; on Windows `old` is `real`'s name meanwhile
type Replace = fn(files: &Files, old: &Path) -> std::io::Result<()>;

impl Files {
    fn old(&self) -> PathBuf {
        self.temp.with_extension("old")
    }

    /// Whether the new file is in place, and whether nothing is left beside it
    fn swap(&self, replace: Replace) -> (Result<(), Why>, bool) {
        let replaced = replace(self, &self.old()).is_ok();
        let settled = self.settle();
        if matches!(&settled, Ok(s) if s.kept_old) {
            crate::append_log(Cleared::KeptOld.log_line());
        }
        let in_place = replaced || matches!(&settled, Ok(s) if s.put_the_new);
        (if in_place { Ok(()) } else { Err(Why::CantWrite) }, settled.is_ok())
    }

    /// After a replacing, also one that failed or that the app died in: when `real` is gone, puts the old file back
    /// there, or else the new one, and only then deletes what is left
    fn settle(&self) -> std::io::Result<Settled> {
        let old = self.old();
        let lost = !is_there(&self.real)? && (is_there(&old)? || is_there(&self.temp)?);
        let put_the_new = lost && put_new(&old, &self.real).is_err();
        if put_the_new {
            put_new(&self.temp, &self.real).map_err(|why| std::io::Error::other(why.code()))?;
        }
        // With both here, `real` was made by someone after it went away, and `old` is the only copy of what was there
        let kept_old = !lost && is_there(&old)? && is_there(&self.temp)?;
        if !kept_old {
            remove(&old)?;
        }
        remove(&self.temp)?;
        Ok(Settled { put_the_new, kept_old })
    }
}

struct Settled {
    put_the_new: bool,
    kept_old: bool,
}

fn is_there(path: &Path) -> std::io::Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
    }
}

/// Whether a file is there, not a link nor a folder
fn is_file(path: &Path) -> std::io::Result<bool> {
    Ok(is_there(path)? && fs::symlink_metadata(path)?.is_file())
}

/// Fine when there is none
fn remove(path: &Path) -> std::io::Result<()> {
    fs::remove_file(path).or_else(|e| if e.kind() == std::io::ErrorKind::NotFound { Ok(()) } else { Err(e) })
}

/// Puts the finished file where there is none. A link, not a rename, as that would replace one made meanwhile
fn put_new(temp: &Path, real: &Path) -> Result<(), Why> {
    match fs::hard_link(temp, real) {
        Ok(()) => {
            fs::remove_file(temp).ok();
            Ok(())
        }
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Err(Why::Changed),
        // A disk without hard links (FAT, some shares)
        Err(_) if fs::symlink_metadata(real).is_ok() => Err(Why::Changed),
        Err(_) => fs::rename(temp, real).map_err(|_| Why::CantWrite),
    }
}

#[cfg(not(windows))]
fn replace(files: &Files, _old: &Path) -> std::io::Result<()> {
    fs::rename(&files.temp, &files.real)
}

/// Keeps the permissions of the file it replaces, which a rename wouldn't. It isn't one step: without a name for the
/// old file it deletes that one before the new one is in place (its error 1176), and with one it can stop when the old
/// file has only that name (1177)
#[cfg(windows)]
fn replace(files: &Files, old: &Path) -> std::io::Result<()> {
    use windows::core::HSTRING;
    use windows::Win32::Storage::FileSystem::{ReplaceFileW, REPLACE_FILE_FLAGS};
    let (real, temp, old) = (HSTRING::from(files.real.as_path()), HSTRING::from(files.temp.as_path()), HSTRING::from(old));
    // SAFETY: the strings live through the call, and the reserved pointers are none
    unsafe { ReplaceFileW(&real, &temp, &old, REPLACE_FILE_FLAGS(0), None, None) }.map_err(Into::into)
}

/// Gives the new file the group, access list, extended attributes and mode of the one it will replace
#[cfg(unix)]
fn like(real: &Path, new: &fs::File) -> std::io::Result<()> {
    use std::os::fd::AsRawFd;
    use std::os::unix::fs::{MetadataExt, PermissionsExt};
    let old = fs::File::open(real)?;
    let (was, is) = (old.metadata()?, new.metadata()?);
    if was.gid() != is.gid() {
        std::os::unix::fs::fchown(new, None, Some(was.gid()))?;
    }
    copy_access_list(old.as_raw_fd(), new.as_raw_fd())?;
    new.set_permissions(fs::Permissions::from_mode(was.mode() & 0o7777))
}

#[cfg(not(unix))]
fn like(_: &Path, _: &fs::File) -> std::io::Result<()> {
    Ok(())
}

#[cfg(target_os = "macos")]
fn copy_access_list(old: i32, new: i32) -> std::io::Result<()> {
    // SAFETY: both descriptors are open, and a null state asks for none to be kept
    let done = unsafe { libc::fcopyfile(old, new, std::ptr::null_mut(), libc::COPYFILE_ACL | libc::COPYFILE_XATTR) };
    if done < 0 { Err(std::io::Error::last_os_error()) } else { Ok(()) }
}

#[cfg(all(unix, not(target_os = "macos")))]
fn copy_access_list(old: i32, new: i32) -> std::io::Result<()> {
    let name = c"system.posix_acl_access".as_ptr();
    // The most a value of an extended attribute can be on Linux
    let mut list = vec![0u8; 64 * 1024];
    // SAFETY: the descriptors are open and the buffer is as long as said
    let len = unsafe { libc::fgetxattr(old, name, list.as_mut_ptr().cast(), list.len()) };
    if len < 0 {
        let e = std::io::Error::last_os_error();
        return if matches!(e.raw_os_error(), Some(libc::ENODATA | libc::EOPNOTSUPP)) { Ok(()) } else { Err(e) };
    }
    // SAFETY: as above, with the length just read
    let done = unsafe { libc::fsetxattr(new, name, list.as_ptr().cast(), len as usize, 0) };
    if done < 0 { Err(std::io::Error::last_os_error()) } else { Ok(()) }
}

fn notes(file: &Path) -> Vec<Value> {
    private_fs::read_json(file).and_then(|v| v.as_array().cloned()).unwrap_or_default()
}

fn keep_notes(file: &Path, notes: &[Value]) -> std::io::Result<()> {
    if notes.is_empty() { remove(file) } else { private_fs::write_private(file, &json!(notes).to_string()) }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Cleared {
    /// It can't be yet, or can't be told: its disk may not be there now
    NotYet,
    Removed,
    KeptOld,
}

impl Cleared {
    /// No path, as the log is kept
    fn log_line(self) -> &'static str {
        match self {
            Cleared::NotYet => "[reports] a file of a save that was cut off can't be cleared up yet",
            Cleared::Removed => "[reports] removed the temporary file of a save that was cut off",
            Cleared::KeptOld => {
                "[reports] a save was cut off while it replaced a file, and that file was made anew since: the one it had been was kept beside it, as .tomarigi-secret-<hex>.old"
            }
        }
    }
}

/// Clears up after the saves that the app died in or that couldn't clear up themselves, with the file one was replacing
/// put back if that is gone, and logs what was done
pub(crate) fn clear_left(reports: &Path) {
    for cleared in remove_left(reports) {
        crate::append_log(cleared.log_line());
    }
}

/// What can't be cleared yet stays noted, for the next save or start
fn remove_left(reports: &Path) -> Vec<Cleared> {
    let file = reports.join(NOTE_FILE);
    let noted = notes(&file);
    let done: Vec<Option<Cleared>> = noted.iter().map(clear).collect();
    let left: Vec<Value> = noted.iter().zip(&done).filter(|(_, done)| **done == Some(Cleared::NotYet)).map(|(n, _)| n.clone()).collect();
    if left.len() < noted.len() {
        keep_notes(&file, &left).ok();
    }
    done.into_iter().flatten().collect()
}

/// None when nothing of what a note names is there any more, or it isn't a save's
fn clear(note: &Value) -> Option<Cleared> {
    let temp = PathBuf::from(note["path"].as_str()?);
    let random = temp.file_name()?.to_str()?.strip_prefix(TEMP_PREFIX)?.strip_suffix(TEMP_SUFFIX)?;
    if random.len() != 32 || !random.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    // Without its folder nothing is told of the file: a disk not connected looks the same as a deleted folder
    if !matches!(is_there(temp.parent()?), Ok(true)) {
        return Some(Cleared::NotYet);
    }
    match (is_file(&temp), is_file(&temp.with_extension("old"))) {
        (Ok(false), Ok(false)) => return None,
        (Ok(_), Ok(_)) => {}
        _ => return Some(Cleared::NotYet),
    }
    let real = note["real"].as_str().map(PathBuf::from).filter(|r| r.parent() == temp.parent());
    let settled = match real {
        Some(real) => Files { real, temp }.settle().map(|s| s.kept_old),
        None => remove(&temp).map(|()| false),
    };
    Some(settled.map_or(Cleared::NotYet, |kept_old| if kept_old { Cleared::KeptOld } else { Cleared::Removed }))
}

/// Whether `real` is under the folder the report was sent from, or under the top of the repository that folder is in,
/// unless that is the home itself
pub(crate) fn is_outside(real: &Path, cwd: &str, home: Option<&Path>) -> bool {
    let Ok(cwd) = fs::canonicalize(cwd).map(plain) else { return true };
    let home = home.and_then(|h| fs::canonicalize(h).ok()).map(plain);
    let top = crate::git_ignored::repository_of(&cwd).filter(|top| Some(*top) != home.as_deref()).unwrap_or(&cwd);
    !real.starts_with(top)
}

/// For the page: the fields of `Why` it needs
pub(crate) fn why_json(why: Why) -> Value {
    match why {
        Why::NotKeyValue { line, cause } => json!({ "why": why.code(), "line": line, "cause": cause }),
        _ => json!({ "why": why.code() }),
    }
}

#[cfg(all(test, unix))]
#[path = "secret_write_tests.rs"]
mod tests;
