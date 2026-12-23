use super::*;
use std::os::unix::fs::{symlink, MetadataExt, PermissionsExt};
use test_dir::TestDir;

fn dir() -> TestDir {
    TestDir::new("tomarigi-secret-write")
}

fn put(path: &Path, text: &str, mode: u32) {
    fs::write(path, text).unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
}

fn mode(path: &Path) -> u32 {
    fs::metadata(path).unwrap().permissions().mode() & 0o7777
}

fn at(path: &Path) -> Result<SavePlan, Why> {
    plan_save(path.to_str().unwrap(), "KEY", None)
}

fn why(path: &Path) -> Option<Why> {
    at(path).err()
}

/// The names in a folder, so a file left behind shows
fn names(dir: &Path) -> Vec<String> {
    let mut all: Vec<String> = fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
    all.sort();
    all
}

#[test]
fn only_the_text_changes() {
    let d = dir();
    for m in [0o600, 0o640, 0o644, 0o664] {
        let f = d.join(".env");
        put(&f, "A=1\n", m);
        at(&f).unwrap().save("KEY", "x", &d).unwrap();
        assert_eq!((fs::read_to_string(&f).unwrap().as_str(), mode(&f)), ("A=1\nKEY=x\n", m));
    }
    assert_eq!(names(&d), [".env"], "neither the temporary file nor its note");
}

#[test]
fn a_new_file_is_the_users_only() {
    let d = dir();
    let f = d.join(".env.local");
    let t = at(&f).unwrap();
    assert_eq!(t.plan.act, Act::Create);
    t.save("KEY", "x", &d).unwrap();
    assert_eq!((fs::read_to_string(&f).unwrap().as_str(), mode(&f)), ("KEY=x\n", 0o600));
    assert_eq!(fs::metadata(&f).unwrap().nlink(), 1);
    assert_eq!(names(&d), [".env.local"]);
}

#[test]
fn a_link_stays_a_link() {
    let d = dir();
    fs::create_dir(d.join("real")).unwrap();
    put(&d.join("real/env"), "KEY=old\n", 0o644);
    symlink("real/env", d.join(".env")).unwrap();
    let t = at(&d.join(".env")).unwrap();
    assert_eq!(t.real, fs::canonicalize(d.join("real/env")).unwrap());
    t.save("KEY", "x", &d).unwrap();
    assert_eq!(fs::read_link(d.join(".env")).unwrap(), Path::new("real/env"));
    assert_eq!(fs::read_to_string(d.join("real/env")).unwrap(), "KEY=x\n");
    symlink(d.join("real"), d.join("folder")).unwrap();
    assert_eq!(at(&d.join("folder/new")).unwrap().real, fs::canonicalize(d.join("real")).unwrap().join("new"));
}

#[test]
fn what_cannot_take_it() {
    let d = dir();
    assert_eq!(why(&d.join("none/.env")), Some(Why::NoFolder));
    assert_eq!(why(Path::new(&format!("{}/none/", d.display()))), Some(Why::NoFolder));
    assert_eq!(why(&d), Some(Why::NotFile));
    put(&d.join("plain"), "A=1\n", 0o600);
    assert_eq!(why(&d.join("plain/.env")), Some(Why::NoFolder));
    symlink("nothing", d.join("broken")).unwrap();
    assert_eq!(why(&d.join("broken")), Some(Why::BrokenLink));
    let c = std::ffi::CString::new(d.join("fifo").to_str().unwrap()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(c.as_ptr(), 0o600) }, 0);
    assert_eq!(why(&d.join("fifo")), Some(Why::NotFile));
    fs::hard_link(d.join("plain"), d.join("second")).unwrap();
    assert_eq!(why(&d.join("plain")), Some(Why::HardLink));
    put(&d.join("json"), "{}", 0o600);
    assert_eq!(why(&d.join("json")), Some(Why::NotKeyValue { line: 1, cause: Cause::NotAssignment }));
    put(&d.join("large"), &"A=1\n".repeat(300_000), 0o600);
    assert_eq!(why(&d.join("large")), Some(Why::TooLarge));
    assert_eq!(why(Path::new("/etc/hosts")), Some(Why::OtherUser));
    assert_eq!(plan_save("~/x", "KEY", None).err(), Some(Why::NoHome));
}

#[test]
fn a_shells_startup_file_by_either_name() {
    let d = dir();
    put(&d.join(".zshrc"), "A=1\n", 0o600);
    symlink(".zshrc", d.join("settings.env")).unwrap();
    symlink("app.env", d.join(".Profile")).unwrap();
    put(&d.join("app.env"), "A=1\n", 0o600);
    for f in [".zshrc", "settings.env", ".Profile", ".bashrc"] {
        assert_eq!(why(&d.join(f)), Some(Why::StartupFile), "{f}");
    }
    assert_eq!(why(&d.join("app.env")), None);
}

#[test]
fn a_file_or_a_folder_that_cannot_be_written() {
    let d = dir();
    put(&d.join("ro"), "A=1\n", 0o400);
    put(&d.join("hidden"), "A=1\n", 0o200);
    assert_eq!((why(&d.join("ro")), why(&d.join("hidden"))), (Some(Why::CantWrite), Some(Why::CantRead)));
    fs::create_dir(d.join("f")).unwrap();
    put(&d.join("f/.env"), "A=1\n", 0o600);
    fs::set_permissions(d.join("f"), fs::Permissions::from_mode(0o500)).unwrap();
    assert_eq!((why(&d.join("f/.env")), why(&d.join("f/new"))), (Some(Why::CantWrite), Some(Why::CantWrite)));
    fs::set_permissions(d.join("f"), fs::Permissions::from_mode(0o700)).unwrap();
}

#[test]
fn a_change_right_before_the_swap_is_seen() {
    let d = dir();
    let f = d.join(".env");
    put(&f, "A=1\n", 0o600);
    let edited = at(&f).unwrap().save_with("KEY", "x", &d, || put(&f, "A=2\n", 0o600), replace);
    assert_eq!((edited, fs::read_to_string(&f).unwrap().as_str()), (Err(Why::Changed), "A=2\n"));
    let g = d.join("new");
    let made = at(&g).unwrap().save_with("KEY", "x", &d, || put(&g, "B=1\n", 0o600), replace);
    assert_eq!((made, fs::read_to_string(&g).unwrap().as_str()), (Err(Why::Changed), "B=1\n"));
    assert_eq!(names(&d), [".env", "new"]);
}

#[test]
fn a_folder_gone_in_the_middle_of_a_save_stays_noted() {
    let d = dir();
    for name in ["there", "new"] {
        let disk = d.join(name);
        fs::create_dir(&disk).unwrap();
        let f = disk.join(".env");
        if name == "there" {
            put(&f, "A=1\n", 0o600);
        }
        // As a disk that comes off: what is on it is out of reach, not deleted
        assert!(at(&f).unwrap().save_with("KEY", "x", &d, || fs::rename(&disk, d.join("off")).unwrap(), replace).is_err());
        assert_eq!(notes(&d.join(NOTE_FILE)).len(), 1, "{name}");
        fs::rename(d.join("off"), &disk).unwrap();
        clear_left(&d);
        assert!(names(&disk).iter().all(|n| n == ".env"), "{name}");
        assert_eq!(notes(&d.join(NOTE_FILE)).len(), 0, "{name}");
    }
}

#[test]
fn a_planted_link_under_the_temporary_name_is_not_followed() {
    let d = dir();
    put(&d.join("victim"), "mine", 0o644);
    let temp = d.join(format!("{TEMP_PREFIX}x{TEMP_SUFFIX}"));
    symlink("victim", &temp).unwrap();
    let t = at(&d.join(".env")).unwrap();
    assert_eq!(t.make(&temp, b"KEY=x\n"), Err(Why::CantWrite));
    assert_eq!((fs::read_to_string(d.join("victim")).unwrap().as_str(), mode(&d.join("victim"))), ("mine", 0o644));
}

#[test]
fn the_new_file_is_never_open_to_others_while_it_is_made() {
    let d = dir();
    let seen = |d: &Path| names(d).iter().filter(|n| n.starts_with(TEMP_PREFIX)).map(|n| mode(&d.join(n))).collect::<Vec<_>>();
    let mut modes = Vec::new();
    at(&d.join("new")).unwrap().save_with("KEY", "x", &d, || modes = seen(&d), replace).unwrap();
    assert_eq!(modes, [0o600]);
}

#[test]
fn what_a_crash_left_goes_at_the_next_start() {
    let d = dir();
    let left = d.join(format!("{TEMP_PREFIX}{}{TEMP_SUFFIX}", "0a".repeat(16)));
    let note = |path: &Path| fs::write(d.join(NOTE_FILE), json!([{ "path": path }]).to_string()).unwrap();
    put(&left, "KEY=x\n", 0o600);
    note(&left);
    assert_eq!(remove_left(&d), [Cleared::Removed]);
    assert_eq!(names(&d), Vec::<String>::new());
    // A note that names something else deletes nothing
    put(&d.join("mine"), "A=1\n", 0o600);
    note(&d.join("mine"));
    assert_eq!(remove_left(&d), []);
    assert_eq!(names(&d), ["mine"]);
    assert_eq!(remove_left(&d), []);
}

// What Windows says ReplaceFileW can leave when it fails, by its error
#[test]
fn a_replacing_that_fails_midway_leaves_the_old_file_or_the_new_one() {
    fn failed() -> std::io::Result<()> {
        Err(std::io::Error::other("made up"))
    }
    let cases: [(&str, Replace, Result<(), Why>, &str); 4] = [
        ("1175, and most others", |_, _| failed(), Err(Why::CantWrite), "A=1\n"),
        ("1177: the old file has only its other name", |f, old| fs::rename(&f.real, old).and(failed()), Err(Why::CantWrite), "A=1\n"),
        ("1176 without another name: only the new file is left", |f, _| fs::remove_file(&f.real).and(failed()), Ok(()), "A=1\nKEY=x\n"),
        ("done, with the old file under its other name", |f, old| fs::rename(&f.real, old).and_then(|()| fs::rename(&f.temp, &f.real)), Ok(()), "A=1\nKEY=x\n"),
    ];
    for (what, replace, saved, text) in cases {
        let d = dir();
        let f = d.join(".env");
        put(&f, "A=1\n", 0o600);
        assert_eq!(at(&f).unwrap().save_with("KEY", "x", &d, || {}, replace), saved, "{what}");
        assert_eq!((fs::read_to_string(&f).unwrap().as_str(), names(&d)), (text, vec![".env".to_string()]), "{what}");
    }
}

#[test]
fn a_crash_midway_through_a_replacing_loses_nothing() {
    let hex = "0a".repeat(16);
    let (temp, old) = (format!("{TEMP_PREFIX}{hex}{TEMP_SUFFIX}"), format!("{TEMP_PREFIX}{hex}.old"));
    // The files there at the start, by name, and what is there after it
    let after = |there: &[(&str, &str)]| {
        let d = dir();
        there.iter().for_each(|(name, text)| put(&d.join(name), text, 0o600));
        fs::write(d.join(NOTE_FILE), json!([{ "path": d.join(&temp), "real": d.join(".env") }]).to_string()).unwrap();
        let cleared = remove_left(&d);
        (cleared, names(&d).into_iter().map(|n| (n.clone(), fs::read_to_string(d.join(n)).unwrap())).collect::<Vec<_>>())
    };
    let file = |name: &str, text: &str| (name.to_string(), text.to_string());
    assert_eq!(after(&[(".env", "was"), (&temp, "new")]), (vec![Cleared::Removed], vec![file(".env", "was")]));
    assert_eq!(after(&[(&old, "was"), (&temp, "new")]), (vec![Cleared::Removed], vec![file(".env", "was")]));
    assert_eq!(after(&[(&temp, "new")]), (vec![Cleared::Removed], vec![file(".env", "new")]));
    assert_eq!(after(&[(".env", "new"), (&old, "was")]), (vec![Cleared::Removed], vec![file(".env", "new")]));
    assert_eq!(after(&[(".env", "made since"), (&old, "was"), (&temp, "new")]), (vec![Cleared::KeptOld], vec![file(".env", "made since"), file(&old, "was")]));
    assert_eq!(after(&[(".env", "new")]), (vec![], vec![file(".env", "new")]));
}

#[test]
fn the_log_says_that_an_old_file_was_kept() {
    assert!(Cleared::KeptOld.log_line().contains("kept") && !Cleared::KeptOld.log_line().contains("removed"));
}

#[test]
fn what_cannot_be_cleared_yet_stays_noted_through_other_saves() {
    let d = dir();
    fs::create_dir(d.join("f")).unwrap();
    let left = d.join("f").join(format!("{TEMP_PREFIX}{}{TEMP_SUFFIX}", "0a".repeat(16)));
    put(&left, "KEY=x\n", 0o600);
    fs::write(d.join(NOTE_FILE), json!([{ "path": left }]).to_string()).unwrap();
    fs::set_permissions(d.join("f"), fs::Permissions::from_mode(0o500)).unwrap();
    assert_eq!(remove_left(&d), [Cleared::NotYet]);
    at(&d.join(".env")).unwrap().save("KEY", "x", &d).unwrap();
    fs::set_permissions(d.join("f"), fs::Permissions::from_mode(0o700)).unwrap();
    assert_eq!(remove_left(&d), [Cleared::Removed]);
    assert_eq!((names(&d.join("f")), names(&d)), (vec![], vec![".env".to_string(), "f".to_string()]));
}

#[test]
fn what_is_on_a_disk_that_is_not_there_stays_noted() {
    let d = dir();
    fs::create_dir(d.join("disk")).unwrap();
    let left = d.join("disk").join(format!("{TEMP_PREFIX}{}{TEMP_SUFFIX}", "0a".repeat(16)));
    put(&left, "KEY=x\n", 0o600);
    fs::write(d.join(NOTE_FILE), json!([{ "path": left }]).to_string()).unwrap();
    fs::rename(d.join("disk"), d.join("unplugged")).unwrap();
    assert_eq!(remove_left(&d), [Cleared::NotYet]);
    fs::rename(d.join("unplugged"), d.join("disk")).unwrap();
    // There, and what is in it can't be told
    fs::set_permissions(d.join("disk"), fs::Permissions::from_mode(0o000)).unwrap();
    let unknown = remove_left(&d);
    fs::set_permissions(d.join("disk"), fs::Permissions::from_mode(0o700)).unwrap();
    assert_eq!(unknown, [Cleared::NotYet]);
    assert_eq!(remove_left(&d), [Cleared::Removed]);
    assert_eq!((names(&d.join("disk")), names(&d)), (vec![], vec!["disk".to_string()]));
}

#[test]
fn a_real_path_that_would_read_as_another_is_refused() {
    let d = dir();
    fs::create_dir(d.join("a\u{202e}b")).unwrap();
    put(&d.join("a\u{202e}b/.env"), "A=1\n", 0o600);
    symlink("a\u{202e}b", d.join("app")).unwrap();
    assert_eq!(why(&d.join("app/.env")), Some(Why::HiddenInPath));
    assert_eq!(why(&d.join("app/new")), Some(Why::HiddenInPath));
}

#[test]
fn outside_is_outside_the_repository_the_report_came_from() {
    let d = dir();
    let root = fs::canonicalize(&*d).unwrap();
    fs::create_dir_all(root.join("app/.git")).unwrap();
    fs::create_dir_all(root.join("app/sub")).unwrap();
    fs::create_dir_all(root.join("app2")).unwrap();
    let cwd = root.join("app/sub");
    let outside = |file: &str, home: Option<&Path>| is_outside(&root.join(file), cwd.to_str().unwrap(), home);
    assert_eq!((outside("app/.env", None), outside("app/sub/.env", None), outside("app2/.env", None)), (false, false, true));
    // A home that is itself a repository doesn't make everything in it inside
    assert!(outside("app/.env", Some(&root.join("app"))));
    assert!(is_outside(&root.join("x"), "", None));
}

// The access list is what a mode doesn't show
#[cfg(target_os = "macos")]
#[test]
fn the_access_list_and_the_attributes_stay() {
    let d = dir();
    let f = d.join(".env");
    put(&f, "KEY=old\n", 0o600);
    let run = |program: &str, args: &[&str]| {
        let out = std::process::Command::new(program).args(args).arg(&f).output().unwrap();
        assert!(out.status.success(), "{program}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8(out.stdout).unwrap()
    };
    run("/bin/chmod", &["+a", "everyone deny execute"]);
    run("/usr/bin/xattr", &["-w", "com.example.note", "kept"]);
    let list = run("/bin/ls", &["-le"]);
    assert!(list.contains("everyone deny execute"), "{list}");
    at(&f).unwrap().save("KEY", "x", &d).unwrap();
    assert_eq!(fs::read_to_string(&f).unwrap(), "KEY=x\n");
    assert!(run("/bin/ls", &["-le"]).contains("everyone deny execute"));
    assert_eq!(run("/usr/bin/xattr", &["-p", "com.example.note"]).trim(), "kept");
}
