// Files and folders only the user can read: the settings, the log, reports and their attachments hold text others
// shouldn't see (docs/design/other.md). Used by the app and the report command alike
use serde_json::Value;
use std::fs;
use std::io::Write;
use std::path::Path;

pub const DIR_MODE: u32 = 0o700;
pub const FILE_MODE: u32 = 0o600;

#[cfg(unix)]
pub fn set_mode(path: &Path, mode: u32) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(mode))
}

// Windows: the files live in the user's own profile, which others can't read already
#[cfg(not(unix))]
pub fn set_mode(_path: &Path, _mode: u32) -> std::io::Result<()> {
    Ok(())
}

/// A folder builder that creates folders with the user-only mode; an existing folder is left as it is
pub fn dir_builder() -> fs::DirBuilder {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, DIR_MODE);
    builder
}

/// Makes the folder and the ones above it that are missing user-only, and the folder itself user-only if it was there
pub fn make_dir(dir: &Path) -> std::io::Result<()> {
    dir_builder().create(dir)?;
    set_mode(dir, DIR_MODE)
}

/// Options that create a file with the user-only mode from the start, so it is never readable by others for a moment
pub fn create_options() -> fs::OpenOptions {
    let mut options = fs::OpenOptions::new();
    options.create(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, FILE_MODE);
    options
}

/// Opens a file for writing from its start, made user-only when it is new
pub fn create_private(path: &Path) -> std::io::Result<fs::File> {
    create_options().write(true).truncate(true).open(path)
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum IfModeFails {
    Fail,
    // A file system without modes (FAT, some network mounts) refuses chmod; the settings must still be written there
    Write,
}

/// Writes tmp, then renames it over path, so a reader never sees a half-written file (rename replaces on Windows too).
/// tmp is created user-only; one left from before gets the mode set
pub fn write_atomic(tmp: &Path, path: &Path, contents: impl AsRef<[u8]>, if_mode_fails: IfModeFails) -> std::io::Result<()> {
    create_private(tmp)?.write_all(contents.as_ref())?;
    if let Err(e) = set_mode(tmp, FILE_MODE) {
        if if_mode_fails == IfModeFails::Fail {
            fs::remove_file(tmp).ok();
            return Err(e);
        }
    }
    fs::rename(tmp, path)
}

/// A report's file, through `<name>.tmp` beside it
pub fn write_private(path: &Path, text: &str) -> std::io::Result<()> {
    write_atomic(&path.with_extension("tmp"), path, text, IfModeFails::Fail)
}

/// Deletes a file, a link (never what it points to) or a folder with all in it
pub fn remove_entry(path: &Path) -> std::io::Result<()> {
    if fs::symlink_metadata(path)?.is_dir() {
        fs::remove_dir_all(path)
    } else {
        // A link to a directory on Windows is removed as a directory
        fs::remove_file(path).or_else(|e| if cfg!(windows) { fs::remove_dir(path) } else { Err(e) })
    }
}

/// A JSON file; None when it is missing or not JSON
pub fn read_json(path: &Path) -> Option<Value> {
    serde_json::from_str(&fs::read_to_string(path).ok()?).ok()
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn mode(p: &Path) -> u32 {
        fs::metadata(p).unwrap().permissions().mode() & 0o777
    }

    #[test]
    fn makes_dirs_and_files_the_users_only() {
        let root = std::env::temp_dir().join(format!("tomarigi-private-fs-{}", std::process::id()));
        let dir = root.join("a").join("b");
        make_dir(&dir).unwrap();
        assert_eq!((mode(&root.join("a")), mode(&dir)), (DIR_MODE, DIR_MODE));
        let path = dir.join("x.json");
        write_atomic(&dir.join("x.tmp"), &path, "{}", IfModeFails::Fail).unwrap();
        assert_eq!((fs::read_to_string(&path).unwrap().as_str(), mode(&path)), ("{}", FILE_MODE));
        assert!(!dir.join("x.tmp").exists());
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn an_existing_folder_and_tmp_become_the_users_only() {
        let dir = std::env::temp_dir().join(format!("tomarigi-private-fs-old-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        set_mode(&dir, 0o755).unwrap();
        make_dir(&dir).unwrap();
        assert_eq!(mode(&dir), DIR_MODE);
        let tmp = dir.join("x.tmp");
        fs::write(&tmp, "old and longer").unwrap();
        set_mode(&tmp, 0o644).unwrap();
        write_private(&dir.join("x.json"), "{}").unwrap();
        assert_eq!((read_json(&dir.join("x.json")), mode(&dir.join("x.json"))), (Some(serde_json::json!({})), FILE_MODE));
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_missing_folder_is_an_error() {
        let gone = std::env::temp_dir().join(format!("tomarigi-private-fs-gone-{}", std::process::id()));
        assert!(write_atomic(&gone.join("x.tmp"), &gone.join("x.json"), "{}", IfModeFails::Write).is_err());
        assert!(set_mode(&gone, DIR_MODE).is_err());
        assert_eq!(read_json(&gone.join("x.json")), None);
    }
}
