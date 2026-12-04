//! A test's own folder under the temp folder. Every call makes a new one, so a run never sees what another run (or
//! another test) left, and it is deleted when the value is dropped, also when the test panics.
//! The folder lives as long as the value: keep it in a variable (`let dir = TestDir::new("x");`), not `let _ = …`.

use std::ops::Deref;
use std::path::{Path, PathBuf};

pub struct TestDir(tempfile::TempDir);

impl TestDir {
    /// `name` starts the folder's name (`<name>-<random>`), only to tell whose a folder is. Nothing is put before it:
    /// a Unix socket made inside must fit in about 100 bytes of path on macOS, and the temp folder takes half of that
    pub fn new(name: &str) -> Self {
        let dir = tempfile::Builder::new()
            .prefix(&format!("{name}-"))
            .tempdir()
            .unwrap_or_else(|e| panic!("making a test folder for {name}: {e}"));
        TestDir(dir)
    }

    pub fn path(&self) -> &Path {
        self.0.path()
    }

    pub fn to_path_buf(&self) -> PathBuf {
        self.0.path().to_path_buf()
    }
}

impl Deref for TestDir {
    type Target = Path;
    fn deref(&self) -> &Path {
        self.0.path()
    }
}

impl AsRef<Path> for TestDir {
    fn as_ref(&self) -> &Path {
        self.0.path()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_is_new_and_goes_when_dropped() {
        let a = TestDir::new("x");
        let b = TestDir::new("x");
        assert_ne!(a.path(), b.path());
        std::fs::write(a.join("f"), "x").unwrap();
        let kept = a.to_path_buf();
        drop(a);
        assert!(!kept.exists());
    }

    #[test]
    fn goes_when_the_test_panics() {
        let kept = std::sync::Mutex::new(PathBuf::new());
        let r = std::panic::catch_unwind(|| {
            let d = TestDir::new("panics");
            *kept.lock().unwrap() = d.to_path_buf();
            panic!("a failing test");
        });
        assert!(r.is_err());
        let kept = kept.into_inner().unwrap();
        assert!(!kept.as_os_str().is_empty() && !kept.exists());
    }
}
