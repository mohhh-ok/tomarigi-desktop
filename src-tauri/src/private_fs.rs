// Files and folders only the user can read: the settings, the log, reports and their attachments hold text others
// shouldn't see (docs/design/other.md)
use std::fs;
use std::path::Path;

pub(crate) const DIR_MODE: u32 = 0o700;
pub(crate) const FILE_MODE: u32 = 0o600;

#[cfg(unix)]
pub(crate) fn set_mode(path: &Path, mode: u32) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(mode))
}

// Windows: the files live in the user's own profile, which others can't read already
#[cfg(not(unix))]
pub(crate) fn set_mode(_path: &Path, _mode: u32) -> std::io::Result<()> {
    Ok(())
}

pub(crate) fn make_dir(dir: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dir)?;
    set_mode(dir, DIR_MODE)
}

#[derive(Clone, Copy, PartialEq)]
pub(crate) enum IfModeFails {
    Fail,
    // A file system without modes (FAT, some network mounts) refuses chmod; the settings must still be written there
    Write,
}

/// Writes tmp, then renames it over path, so a reader never sees a half-written file (rename replaces on Windows too)
pub(crate) fn write_atomic(tmp: &Path, path: &Path, contents: impl AsRef<[u8]>, if_mode_fails: IfModeFails) -> std::io::Result<()> {
    fs::write(tmp, contents)?;
    if let Err(e) = set_mode(tmp, FILE_MODE) {
        if if_mode_fails == IfModeFails::Fail {
            fs::remove_file(tmp).ok();
            return Err(e);
        }
    }
    fs::rename(tmp, path)
}

/// Options that create a file with the user-only mode from the start, so it is never readable by others for a moment
pub(crate) fn create_options() -> fs::OpenOptions {
    let mut options = fs::OpenOptions::new();
    options.create(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, FILE_MODE);
    options
}

/// A folder builder that creates folders with the user-only mode; an existing folder is left as it is
pub(crate) fn dir_builder() -> fs::DirBuilder {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, DIR_MODE);
    builder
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
        assert_eq!(mode(&dir), DIR_MODE);
        let path = dir.join("x.json");
        write_atomic(&dir.join("x.tmp"), &path, "{}", IfModeFails::Fail).unwrap();
        assert_eq!((fs::read_to_string(&path).unwrap().as_str(), mode(&path)), ("{}", FILE_MODE));
        assert!(!dir.join("x.tmp").exists());
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn a_missing_folder_is_an_error() {
        let gone = std::env::temp_dir().join(format!("tomarigi-private-fs-gone-{}", std::process::id()));
        assert!(write_atomic(&gone.join("x.tmp"), &gone.join("x.json"), "{}", IfModeFails::Write).is_err());
        assert!(set_mode(&gone, DIR_MODE).is_err());
    }
}
