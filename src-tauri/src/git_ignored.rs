// Whether Git could include a file in a commit (docs/design/reports.md "Git"). The repository is wherever the agent
// named a file, so nothing its configuration names may run, and macOS's prompt to install the developer tools, which
// /usr/bin/git brings up without them, must not come
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const WAIT: Duration = Duration::from_secs(2);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Git {
    Could,
    Unknown,
}

/// The top folder of the repository `folder` is in: the nearest one up with a `.git` (a file in a worktree)
pub(crate) fn repository_of(folder: &Path) -> Option<&Path> {
    folder.ancestors().find(|f| std::fs::symlink_metadata(f.join(".git")).is_ok())
}

#[cfg(target_os = "macos")]
fn program() -> Option<PathBuf> {
    let installed = ["/opt/homebrew/bin/git", "/usr/local/bin/git"].into_iter().map(PathBuf::from).find(|p| p.is_file());
    installed.or_else(|| {
        // Prints the folder of the developer tools, or fails without asking anything when there are none
        let out = Command::new("/usr/bin/xcode-select").arg("-p").stdin(Stdio::null()).output().ok()?;
        let folder = String::from_utf8(out.stdout).ok().filter(|_| out.status.success())?;
        Some(Path::new(folder.trim_end()).join("usr/bin/git")).filter(|p| p.is_file())
    })
}

#[cfg(not(target_os = "macos"))]
fn program() -> Option<PathBuf> {
    // Looked up in PATH here, not by the OS, which on Windows also looks in the current folder
    let name = if cfg!(windows) { "git.exe" } else { "git" };
    std::env::split_paths(&std::env::var_os("PATH")?).filter(|d| d.is_absolute()).map(|d| d.join(name)).find(|p| p.is_file())
}

/// The exit code of `git <args> -- <file>`, None when it couldn't run or took too long
fn run(git: &Path, folder: &Path, args: &[&str], file: &Path) -> Option<i32> {
    let mut command = Command::new(git);
    for (name, _) in std::env::vars_os().filter(|(n, _)| n.to_string_lossy().starts_with("GIT_")) {
        command.env_remove(name);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = command
        .args(["-c", "core.fsmonitor=false", "-c", "protocol.allow=never", "-C"])
        .arg(folder)
        .args(args)
        .arg("--")
        .arg(file)
        .env("GIT_NO_LAZY_FETCH", "1")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return status.code(),
            Ok(None) if started.elapsed() < WAIT => std::thread::sleep(Duration::from_millis(5)),
            _ => {
                child.kill().ok();
                child.wait().ok();
                return None;
            }
        }
    }
}

/// None: in no repository, or ignored there
pub(crate) fn caution(real: &Path) -> Option<Git> {
    let folder = real.parent()?;
    repository_of(folder)?;
    // `./`, so a name beginning with `:` isn't taken for one of Git's patterns
    let name = Path::new(".").join(real.file_name()?);
    let Some(git) = program() else { return Some(Git::Unknown) };
    // A file already in Git is committed whether it is ignored or not. check-ignore
    // refuses --literal-pathspecs, and takes a name as a pattern only where it looks in the index
    match run(&git, folder, &["--literal-pathspecs", "ls-files", "--error-unmatch"], &name) {
        Some(0) => return Some(Git::Could),
        Some(1) => {}
        _ => return Some(Git::Unknown),
    }
    match run(&git, folder, &["check-ignore", "-q", "--no-index"], &name) {
        Some(0) => None,
        Some(1) => Some(Git::Could),
        _ => Some(Git::Unknown),
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::fs;

    fn git(dir: &Path, args: &[&str]) {
        let out = Command::new(program().unwrap())
            .current_dir(dir)
            .args(["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false"])
            .args(args)
            .output()
            .unwrap();
        assert!(out.status.success(), "{args:?}: {}", String::from_utf8_lossy(&out.stderr));
    }

    fn repo(name: &str) -> test_dir::TestDir {
        let dir = test_dir::TestDir::new(&format!("tomarigi-git-{name}"));
        git(&dir, &["init", "-q"]);
        dir
    }

    #[test]
    fn ignored_not_ignored_and_tracked_though_ignored() {
        let dir = repo("plain");
        fs::create_dir(dir.join("sub")).unwrap();
        fs::write(dir.join(".gitignore"), ".env*\n").unwrap();
        assert_eq!(caution(&dir.join(".env")), None, "a file that isn't there yet too");
        assert_eq!(caution(&dir.join("sub/.env.local")), None);
        assert_eq!(caution(&dir.join("sub/app.conf")), Some(Git::Could));
        assert_eq!(caution(&dir.join(".git/x")), Some(Git::Unknown));
        fs::write(dir.join(".env"), "A=1\n").unwrap();
        git(&dir, &["add", "-f", ".env"]);
        assert_eq!(caution(&dir.join(".env")), Some(Git::Could));
    }

    #[test]
    fn a_name_is_taken_as_it_is_not_as_a_pattern() {
        let dir = repo("pattern");
        fs::write(dir.join("a.env"), "A=1\n").unwrap();
        git(&dir, &["add", "a.env"]);
        fs::write(dir.join(".gitignore"), "\\*.env\n").unwrap();
        assert_eq!(caution(&dir.join("*.env")), None);
        assert_eq!(caution(&dir.join(":(top)x")), Some(Git::Could));
    }

    #[test]
    fn in_a_worktree_and_in_no_repository() {
        let dir = repo("worktree");
        fs::write(dir.join(".gitignore"), ".env\n").unwrap();
        git(&dir, &["add", "."]);
        git(&dir, &["commit", "-qm", "x"]);
        git(&dir, &["worktree", "add", "-q", "wt"]);
        assert_eq!(caution(&dir.join("wt/.env")), None);
        assert_eq!(caution(&dir.join("wt/other")), Some(Git::Could));
        let none = test_dir::TestDir::new("tomarigi-git-none");
        assert_eq!(caution(&none.join(".env")), None);
        fs::write(none.join(".git"), "not a repository").unwrap();
        assert_eq!(caution(&none.join(".env")), Some(Git::Unknown));
    }

    // Every place in a repository's configuration that names a program, and its hooks: none may run
    #[test]
    fn nothing_the_repository_names_runs() {
        use std::os::unix::fs::PermissionsExt;
        let dir = repo("programs");
        fs::write(dir.join("a.conf"), "A=1\n").unwrap();
        fs::write(dir.join(".gitattributes"), "* filter=x diff=x\n").unwrap();
        git(&dir, &["add", "."]);
        let ran = dir.join("ran");
        let program = dir.join("program.sh");
        fs::write(&program, format!("#!/bin/sh\necho \"$0 $*\" >> '{}'\ncat\n", ran.display())).unwrap();
        fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).unwrap();
        let p = program.to_str().unwrap();
        for key in [
            "core.fsmonitor", "core.pager", "core.editor", "core.sshCommand", "core.askPass", "core.gitProxy", "core.alternateRefsCommand",
            "filter.x.clean", "filter.x.smudge", "filter.x.process", "diff.x.textconv", "diff.x.command", "diff.external",
            "credential.helper", "gpg.program", "pager.ls-files", "pager.check-ignore", "uploadpack.packObjectsHook",
        ] {
            git(&dir, &["config", key, p]);
        }
        for key in ["alias.ls-files", "alias.check-ignore"] {
            git(&dir, &["config", key, &format!("!{p}")]);
        }
        let hooks = dir.join("hooks");
        fs::create_dir(&hooks).unwrap();
        for hook in ["post-index-change", "fsmonitor-watchman", "query-watchman", "post-checkout", "reference-transaction"] {
            fs::copy(&program, hooks.join(hook)).unwrap();
        }
        git(&dir, &["config", "core.hooksPath", hooks.to_str().unwrap()]);
        // Newer than the index says, as after an edit: a refresh would read it through the filter
        fs::write(dir.join("a.conf"), "A=2\n").unwrap();
        fs::remove_file(&ran).ok();
        assert_eq!(caution(&dir.join("a.conf")), Some(Git::Could));
        assert_eq!(caution(&dir.join("b.conf")), Some(Git::Could));
        assert_eq!(fs::read_to_string(&ran).ok(), None);
        // The programs do run when Git is asked for something that uses them, so the check above means something
        Command::new(super::program().unwrap()).current_dir(&*dir).args(["status"]).output().unwrap();
        assert!(ran.exists());
    }
}
