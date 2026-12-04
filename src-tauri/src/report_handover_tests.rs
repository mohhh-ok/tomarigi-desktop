use super::*;

const ID: &str = "20991231-000000-0badf00d";
const PNG: [u8; 9] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0];

struct Dirs {
    root: PathBuf,
    handover: PathBuf,
    reports: PathBuf,
}

impl Drop for Dirs {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.root).ok();
    }
}

fn dirs(name: &str) -> Dirs {
    let root = std::env::temp_dir().join(format!("tomarigi-handover-app-{name}-{}", std::process::id()));
    fs::remove_dir_all(&root).ok();
    let d = Dirs { handover: root.join("handover"), reports: root.join("reports"), root };
    fs::create_dir_all(&d.handover).unwrap();
    fs::create_dir_all(&d.reports).unwrap();
    d
}

fn meta(id: &str) -> Value {
    json!({
        "v": 1, "id": id, "agent": "codex", "sessionId": "thread-1", "cwd": "/w", "source": "r.md",
        "realSource": "/w/r.md", "title": "R", "sentAt": 1, "waiter": { "pid": 4242 }, "handover": true,
    })
}

/// A report as the command hands it over, with one image
fn put(d: &Dirs, id: &str, meta: &Value) -> PathBuf {
    let f = d.handover.join(id);
    fs::create_dir_all(f.join("media")).unwrap();
    fs::write(f.join("media").join("1.png"), PNG).unwrap();
    let media = json!({ "v": 1, "media": [{ "src": "a.png", "file": "1.png", "kind": "image", "type": "image/png", "bytes": 9 }] });
    fs::write(f.join("media.json"), media.to_string()).unwrap();
    fs::write(f.join("report.md"), "# R\n\n![a](a.png)\n").unwrap();
    fs::write(f.join("meta.json"), meta.to_string()).unwrap();
    f
}

fn run(d: &Dirs, alive: bool) -> Vec<Outcome> {
    take_in(&d.handover, &d.reports, 1_000, &move |_: &Waiter| alive, &|_| Some("started".into()))
}

fn result_of(d: &Dirs, id: &str) -> Option<Value> {
    read_json(&d.reports.join(id).join("result.json"))
}

#[test]
fn a_report_is_taken_in_with_its_waiters_start_time() {
    let d = dirs("taken");
    put(&d, ID, &meta(ID));
    assert_eq!(run(&d, true), vec![Outcome::Taken(ID.into())]);
    let got = read_json(&d.reports.join(ID).join("meta.json")).unwrap();
    assert_eq!(got["waiter"], json!({ "pid": 4242, "startedAt": "started" }));
    assert_eq!(got["handover"], true);
    assert_eq!(fs::read(d.reports.join(ID).join("media").join("1.png")).unwrap(), PNG);
    assert_eq!(fs::read_to_string(d.reports.join(ID).join("report.md")).unwrap(), "# R\n\n![a](a.png)\n");
    assert!(!d.handover.join(ID).exists(), "nothing of it stays in the temp folder");
}

#[test]
fn the_same_file_from_the_same_session_replaces_the_older_handover() {
    let d = dirs("replace");
    let older = "20991231-000000-00000001";
    fs::create_dir_all(d.reports.join(older)).unwrap();
    fs::write(d.reports.join(older).join("meta.json"), meta(older).to_string()).unwrap();
    put(&d, ID, &meta(ID));
    run(&d, true);
    assert_eq!(result_of(&d, older), Some(json!({ "status": "replaced" })));
}

// A sandboxed agent can read the reports folder: copying a usual report's fields must not end it
#[test]
fn a_handover_never_replaces_a_usual_report_nor_matches_an_empty_session() {
    let d = dirs("replace-not");
    let usual = "20991231-000000-00000001";
    fs::create_dir_all(d.reports.join(usual)).unwrap();
    let mut m = meta(usual);
    m.as_object_mut().unwrap().remove("handover");
    fs::write(d.reports.join(usual).join("meta.json"), m.to_string()).unwrap();
    let empty = "20991231-000000-00000003";
    let mut e = meta(empty);
    e["sessionId"] = json!("");
    fs::create_dir_all(d.reports.join(empty)).unwrap();
    fs::write(d.reports.join(empty).join("meta.json"), e.to_string()).unwrap();
    put(&d, ID, &meta(ID));
    run(&d, true);
    assert_eq!(result_of(&d, usual), None);
    let id2 = "20991231-000000-00000004";
    let mut m2 = meta(id2);
    m2["sessionId"] = json!("");
    put(&d, id2, &m2);
    run(&d, true);
    assert_eq!(result_of(&d, empty), None, "an empty session matches nothing");
}

fn dropped_and_refused(d: &Dirs, why_has: &str) {
    let out = run(d, true);
    match &out[..] {
        [Outcome::Dropped { id, why, refused: true }] => {
            assert_eq!(id, ID);
            assert!(why.contains(why_has), "{why}");
        }
        other => panic!("{other:?}"),
    }
    assert!(!d.handover.join(ID).exists());
    let r = result_of(d, ID).unwrap();
    assert_eq!((r["status"].as_str(), r["reason"].as_str()), (Some("error"), Some("refused")));
    assert!(!d.reports.join(ID).join("report.md").exists(), "nothing of it is shown");
}

#[test]
fn a_linked_report_is_refused() {
    let d = dirs("link-md");
    let f = put(&d, ID, &meta(ID));
    fs::remove_file(f.join("report.md")).unwrap();
    fs::write(d.root.join("secret"), "secret").unwrap();
    std::os::unix::fs::symlink(d.root.join("secret"), f.join("report.md")).unwrap();
    dropped_and_refused(&d, "isn't a plain file");
}

#[test]
fn a_fifo_in_place_of_a_file_is_refused_without_blocking_the_scan() {
    let d = dirs("fifo");
    let f = put(&d, ID, &meta(ID));
    fs::remove_file(f.join("report.md")).unwrap();
    let c = std::ffi::CString::new(f.join("report.md").to_string_lossy().as_bytes()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(c.as_ptr(), 0o600) }, 0);
    let (tx, rx) = std::sync::mpsc::channel();
    let (h, r) = (d.handover.clone(), d.reports.clone());
    std::thread::spawn(move || tx.send(take_in(&h, &r, 1_000, &|_: &Waiter| true, &|_| None)).ok());
    let out = rx.recv_timeout(Duration::from_secs(5)).expect("the scan isn't blocked");
    assert!(matches!(&out[..], [Outcome::Dropped { refused: true, .. }]), "{out:?}");
}

// A file rewritten between its check and its copy: the copy is checked again
#[test]
fn a_file_changed_after_its_check_isnt_copied() {
    let d = dirs("changed");
    let f = put(&d, ID, &meta(ID));
    let valid = check(&f, ID).map_err(|e| e.0).unwrap();
    fs::write(f.join("media").join("1.png"), [0xff, 0xd8, 0xff, 0]).unwrap();
    let err = copy_in(valid, &d.reports.join(ID), &|_| None).unwrap_err();
    assert!(err.to_string().contains("changed after it was checked"), "{err}");
}

// A copy that fails (a full disk, say) isn't tried again on every scan while its command waits: it is answered
#[test]
fn a_copy_that_fails_is_answered_and_not_tried_again() {
    let d = dirs("copy-fails");
    put(&d, ID, &meta(ID));
    let to = d.reports.join(ID);
    // Asked for the waiter's start time just before meta.json is written: a folder in its place makes that write fail
    let sabotage = move |_: u32| {
        fs::create_dir_all(to.join("meta.json")).ok();
        None
    };
    let out = take_in(&d.handover, &d.reports, 1_000, &|_: &Waiter| true, &sabotage);
    assert!(matches!(&out[..], [Outcome::Dropped { refused: true, .. }]), "{out:?}");
    assert!(!d.handover.join(ID).exists(), "not tried again");
    assert_eq!(result_of(&d, ID).unwrap()["reason"], "refused");
}

#[test]
fn a_media_name_the_command_doesnt_write_is_refused() {
    let d = dirs("name");
    let f = put(&d, ID, &meta(ID));
    let media = json!({ "v": 1, "media": [{ "src": "a", "file": "../../secret.png", "type": "image/png" }] });
    fs::write(f.join("media.json"), media.to_string()).unwrap();
    dropped_and_refused(&d, "isn't a name the command writes");
}

#[test]
fn a_file_that_isnt_what_its_name_says_is_refused() {
    let d = dirs("sniff");
    let f = put(&d, ID, &meta(ID));
    fs::write(f.join("media").join("1.png"), [0xff, 0xd8, 0xff, 0]).unwrap();
    dropped_and_refused(&d, "isn't what its name says");
}

#[test]
fn a_file_over_its_limit_is_refused() {
    let d = dirs("big");
    let f = put(&d, ID, &meta(ID));
    let file = fs::OpenOptions::new().write(true).open(f.join("media").join("1.png")).unwrap();
    file.set_len(LIMITS.image_bytes + 1).unwrap();
    dropped_and_refused(&d, "over");
}

#[test]
fn a_meta_for_another_folder_is_refused() {
    let d = dirs("id");
    put(&d, ID, &meta("20991231-000000-00000002"));
    dropped_and_refused(&d, "meta.json");
}

#[test]
fn a_linked_folder_or_a_file_is_removed_without_following_it() {
    let d = dirs("link-dir");
    let real = d.root.join("real");
    fs::create_dir_all(&real).unwrap();
    fs::write(real.join("keep"), "x").unwrap();
    std::os::unix::fs::symlink(&real, d.handover.join(ID)).unwrap();
    fs::write(d.handover.join("x"), "x").unwrap();
    let out = run(&d, true);
    assert_eq!(out.len(), 2);
    assert!(out.iter().all(|o| matches!(o, Outcome::Removed { why: "not a report's folder", .. })));
    assert!(real.join("keep").exists(), "what the link points to is left");
    assert_eq!(fs::read_dir(&d.handover).unwrap().count(), 0);
    assert!(!d.reports.join(ID).exists());
}

// A command that looks gone is answered all the same: where the app can't see its process (another PID namespace) it
// still waits, and with neither its folder nor an answer it would write the report again, over and over
#[test]
fn a_report_whose_command_looks_gone_is_removed_and_answered() {
    let d = dirs("left");
    put(&d, ID, &meta(ID));
    let out = run(&d, false);
    assert!(matches!(&out[..], [Outcome::Dropped { why, refused: true, .. }] if why == "its command is gone"), "{out:?}");
    assert!(!d.handover.join(ID).exists());
    assert_eq!(result_of(&d, ID).unwrap()["reason"], "refused");
    assert!(!d.reports.join(ID).join("report.md").exists(), "nothing of it is shown");
    let m = read_json(&d.reports.join(ID).join("meta.json")).unwrap();
    assert_eq!(m["waiter"]["pid"], 4242);
    assert!(!answered_and_done(&m, 1_000 + REFUSED_KEEP_MS, &|_: &Waiter| false), "kept a while for the command to read");

    fs::remove_dir_all(d.reports.join(ID)).unwrap();
    put(&d, ID, &meta(ID));
    assert_eq!(run(&d, true), vec![Outcome::Taken(ID.into())]);
}

#[test]
fn a_bad_report_whose_command_looks_gone_is_answered_too() {
    let d = dirs("bad-gone");
    put(&d, ID, &meta("20991231-000000-00000002"));
    let out = run(&d, false);
    assert!(matches!(&out[..], [Outcome::Dropped { refused: true, .. }]), "{out:?}");
    assert_eq!(result_of(&d, ID).unwrap()["reason"], "refused");
}

#[test]
fn one_still_being_written_is_left() {
    let d = dirs("unsent");
    fs::create_dir_all(d.handover.join(ID)).unwrap();
    assert_eq!(run(&d, true), vec![]);
    assert!(d.handover.join(ID).exists());
}

#[test]
fn an_answered_handover_report_is_deleted_once_its_command_is_gone() {
    let live = |_: &Waiter| true;
    let dead = |_: &Waiter| false;
    let m = json!({ "handover": true, "waiter": { "pid": 4242, "startedAt": "s" } });
    assert!(!answered_and_done(&m, 0, &live));
    assert!(answered_and_done(&m, 0, &dead));
    assert!(!answered_and_done(&json!({ "waiter": { "pid": 4242 } }), 0, &dead), "a usual one is its command's");
    let refused = json!({ "handover": true, "refusedAt": 1_000, "waiter": { "pid": 0, "startedAt": "" } });
    assert!(!answered_and_done(&refused, 1_000 + REFUSED_KEEP_MS, &dead));
    assert!(answered_and_done(&refused, 1_001 + REFUSED_KEEP_MS, &dead));
    let refused_known = json!({ "handover": true, "refusedAt": 1_000, "waiter": { "pid": 4242, "startedAt": "s" } });
    assert!(!answered_and_done(&refused_known, 1_000 + REFUSED_KEEP_MS, &dead), "kept a while, the command may be unseen");
    assert!(answered_and_done(&refused_known, 1_001 + REFUSED_KEEP_MS, &dead));
    assert!(!answered_and_done(&refused_known, 1_001 + REFUSED_KEEP_MS, &live));
}
