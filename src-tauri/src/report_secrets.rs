// The secret fields of a report (docs/design/reports.md "Secret fields (#85)"): what each would do to its file, saving
// one, and the marks that say which were saved. The file and the key come from the report as it was taken in, never from
// the page. A secret goes from the save command into the file and nowhere else: not into an answer, a mark or the log
use crate::env_file::{self, Act, Refused};
use crate::git_ignored::{self, Git};
use crate::private_fs::{read_json, write_private};
use crate::secret_write::{self, why_json, Why};
use report_core::secret_marker::{markers, marks_of, saved_in, Marker, MARKER, MARKS_FILE};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

/// A report's fields as they were when it was taken in
#[derive(Debug)]
pub(crate) struct Taken {
    pub markdown: String,
    fields: Vec<Marker>,
    saved: Mutex<Vec<bool>>,
}

impl Taken {
    pub fn any_saved(&self) -> bool {
        self.saved().contains(&true)
    }

    fn saved(&self) -> std::sync::MutexGuard<'_, Vec<bool>> {
        self.saved.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// The marks into the report's folder, where the command reads them once the report is answered
    pub fn write_marks(&self, folder: &Path) -> std::io::Result<()> {
        if !self.any_saved() {
            return Ok(());
        }
        write_private(&folder.join(MARKS_FILE), &marks_of(&self.fields, &self.saved()).to_string())
    }
}

/// The fields of the report in `folder`; None for one without any
pub(crate) fn take_in(folder: &Path) -> Option<Arc<Taken>> {
    let markdown = fs::read_to_string(folder.join("report.md")).ok().filter(|m| m.contains(MARKER))?;
    let fields = markers(&markdown);
    if fields.is_empty() {
        return None;
    }
    let marks = read_json(&folder.join(MARKS_FILE)).unwrap_or(Value::Null);
    let saved = Mutex::new(saved_in(&marks, &fields));
    Some(Arc::new(Taken { markdown, fields, saved }))
}

/// A field as the page shows it
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Look {
    label: String,
    file: String,
    key: String,
    saved: bool,
    /// The real path in full, once it is known
    #[serde(skip_serializing_if = "Option::is_none")]
    path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    act: Option<Act>,
    /// Why it can't be saved: `why`, and for a file that isn't `KEY=value` lines its `line` and `cause`
    #[serde(flatten)]
    why: Value,
    outside: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    git: Option<Git>,
    sh_misreads: bool,
}

fn look(taken: &Taken, cwd: &str, home: Option<&Path>) -> Vec<Look> {
    let saved = taken.saved().clone();
    let mut cautions: HashMap<PathBuf, (bool, Option<Git>)> = HashMap::new();
    let one = |(m, saved): (&Marker, bool)| {
        let (file, key) = m.target.as_ref().map(|t| (t.file.clone(), t.key.clone())).unwrap_or_default();
        let mut l = Look { label: m.label.clone(), file, key, saved, path: None, act: None, why: json!({}), outside: false, git: None, sh_misreads: false };
        if let Some(p) = m.problem(cfg!(windows)) {
            l.why = json!({ "why": p.code() });
            return l;
        }
        l.path = secret_write::real_path(&l.file, home).ok().map(|p| p.to_string_lossy().into_owned());
        match secret_write::plan_save(&l.file, &l.key, home) {
            Ok(t) => {
                let of_file = || (secret_write::is_outside(&t.real, cwd, home), git_ignored::caution(&t.real));
                (l.outside, l.git) = *cautions.entry(t.real.clone()).or_insert_with(of_file);
                l.path = Some(t.real.to_string_lossy().into_owned());
                l.act = Some(t.plan.act);
                l.sh_misreads = t.plan.sh_misreads;
            }
            Err(why) => l.why = why_json(why),
        }
        l
    };
    taken.fields.iter().zip(saved).map(one).collect()
}

/// What the window showed for the field when the user pressed Save
#[derive(Debug, Deserialize)]
pub(crate) struct Seen {
    path: String,
    act: Act,
}

#[derive(Debug, PartialEq)]
enum NotSaved {
    File(Why),
    Value(Refused),
    NoField,
}

impl NotSaved {
    fn code(&self) -> &'static str {
        match self {
            NotSaved::File(w) => w.code(),
            NotSaved::Value(r) => r.code(),
            NotSaved::NoField => Why::Failed.code(),
        }
    }
}

// One save at a time in the whole app, so two for one file can't each write over the other's
static SAVING: Mutex<()> = Mutex::new(());

/// `reports`: the reports folder, where the note of the temporary file goes
fn save(taken: &Taken, field: usize, seen: &Seen, value: &str, home: Option<&Path>, reports: &Path) -> Result<Act, NotSaved> {
    let marker = taken.fields.get(field).filter(|m| m.problem(cfg!(windows)).is_none());
    let asked = marker.and_then(|m| m.target.as_ref()).ok_or(NotSaved::NoField)?;
    let written = env_file::written_as(value).map_err(NotSaved::Value)?;
    let _one = SAVING.lock().unwrap_or_else(|e| e.into_inner());
    // A save that stopped midway may have left this file under another name
    secret_write::remove_left(reports);
    let planned = secret_write::plan_save(&asked.file, &asked.key, home).map_err(NotSaved::File)?;
    if planned.real.to_string_lossy() != seen.path || planned.plan.act != seen.act {
        return Err(NotSaved::File(Why::Changed));
    }
    planned.save(&asked.key, &written, reports).map_err(NotSaved::File)?;
    taken.saved()[field] = true;
    Ok(planned.plan.act)
}

/// No path, key, label or value, as the log is kept
fn log_line(id: &str, field: usize, result: &Result<Act, NotSaved>) -> String {
    match result {
        Ok(act) => format!("[reports] {id} secret field {field} saved ({act:?})"),
        Err(e) => format!("[reports] {id} secret field {field} not saved: {}", e.code()),
    }
}

/// The answer to a save. A `why` about the file is in the new look too; here it is what stopped this save
#[derive(Debug, Serialize)]
pub(crate) struct Saved {
    saved: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    why: Option<&'static str>,
    fields: Vec<Look>,
}

// Files and Git are read off the main thread, as they can wait (a network disk, macOS asking for permission)
#[tauri::command]
pub(crate) async fn reports_secrets_look(id: String) -> Vec<Look> {
    tauri::async_runtime::spawn_blocking(move || match crate::reports::secrets_of(&id) {
        Some((taken, cwd)) => look(&taken, &cwd, report_core::home().as_deref()),
        None => Vec::new(),
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
pub(crate) async fn reports_secret_save(app: tauri::AppHandle, id: String, field: usize, seen: Seen, value: String) -> Saved {
    let failed = || Saved { saved: false, why: Some(Why::Failed.code()), fields: Vec::new() };
    let work = move || {
        let Some((taken, cwd)) = crate::reports::secrets_of(&id).filter(|_| !crate::reports::is_ending(&id)) else { return failed() };
        let reports = crate::reports::reports_dir();
        let home = report_core::home();
        let result = save(&taken, field, &seen, &value, home.as_deref(), &reports);
        crate::append_log(&log_line(&id, field, &result));
        if result.is_ok() {
            // Written again before the report is answered; a report whose folder has gone has no command to read it
            taken.write_marks(&reports.join(&id)).ok();
            crate::reports::secret_was_saved(&app, &id);
        }
        Saved { saved: result.is_ok(), why: result.err().map(|e| e.code()), fields: look(&taken, &cwd, home.as_deref()) }
    };
    tauri::async_runtime::spawn_blocking(work).await.unwrap_or_else(|_| failed())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    const SECRET: &str = "made-up $ecret 'x'";

    struct Setup {
        dir: test_dir::TestDir,
        taken: Arc<Taken>,
    }

    fn setup(env: Option<&str>, fields: &str) -> Setup {
        let dir = test_dir::TestDir::new("tomarigi-secrets");
        fs::create_dir_all(dir.join("app")).unwrap();
        fs::create_dir_all(dir.join("reports/r")).unwrap();
        if let Some(text) = env {
            fs::write(dir.join("app/.env"), text).unwrap();
        }
        fs::write(dir.join("reports/r/report.md"), fields).unwrap();
        let taken = take_in(&dir.join("reports/r")).unwrap();
        Setup { dir, taken }
    }

    impl Setup {
        fn looks(&self) -> Vec<Look> {
            look(&self.taken, self.dir.join("app").to_str().unwrap(), Some(&self.dir))
        }
        fn save(&self, field: usize, value: &str) -> Result<Act, NotSaved> {
            let l = self.looks().swap_remove(field.min(self.taken.fields.len() - 1));
            let seen = Seen { path: l.path.unwrap_or_default(), act: l.act.unwrap_or(Act::Add) };
            save(&self.taken, field, &seen, value, Some(&self.dir), &self.dir.join("reports"))
        }
        fn env(&self) -> String {
            fs::read_to_string(self.dir.join("app/.env")).unwrap()
        }
    }

    const ONE: &str = "# r\n\n:secret[The key]{file=\"~/app/.env\" key=\"KEY\"}\n";

    #[test]
    fn a_look_says_what_a_save_would_do_and_never_the_value() {
        let s = setup(Some("KEY=now-there\n"), ONE);
        let l = s.looks().remove(0);
        assert_eq!((l.act, l.saved, l.outside, l.git), (Some(Act::Replace), false, false, None));
        assert_eq!(l.path.as_deref(), Some(fs::canonicalize(s.dir.join("app/.env")).unwrap().to_str().unwrap()));
        let text = serde_json::to_string(&s.looks()).unwrap();
        assert!(!text.contains("now-there") && !text.contains("why"), "{text}");
        assert!(look(&s.taken, "/usr", Some(&s.dir))[0].outside);
    }

    #[test]
    fn a_file_that_cannot_take_it_says_why() {
        let s = setup(Some("A=1\nMSG=don't\n"), ONE);
        let v = serde_json::to_value(s.looks()).unwrap();
        assert_eq!((&v[0]["why"], &v[0]["line"], &v[0]["cause"]), (&json!("notKeyValue"), &json!(2), &json!("quote")));
        assert!(v[0]["path"].is_string() && v[0]["act"].is_null());
        assert_eq!(s.save(0, "x"), Err(NotSaved::File(Why::NotKeyValue { line: 2, cause: env_file::Cause::Quote })));
        let v = serde_json::to_value(setup(None, ":secret[k]{file=\".env\" key=\"K\"}").looks()).unwrap();
        assert_eq!(v[0]["why"], "relativePath");
    }

    #[test]
    fn a_save_marks_its_field_and_the_marks_outlive_the_app() {
        let s = setup(None, &format!("{ONE}\n:secret[Other]{{file=\"~/app/.env\" key=\"OTHER\"}}\n"));
        assert_eq!(s.save(0, "one"), Ok(Act::Create));
        assert_eq!(s.save(1, "two words"), Ok(Act::Add));
        assert_eq!(s.env(), "KEY=one\nOTHER='two words'\n");
        // Entered wrong: saved again
        assert_eq!(s.save(0, "three"), Ok(Act::Replace));
        assert_eq!(s.env(), "KEY=three\nOTHER='two words'\n");
        let folder = s.dir.join("reports/r");
        s.taken.write_marks(&folder).unwrap();
        assert_eq!(*take_in(&folder).unwrap().saved(), [true, true]);
        let marks = fs::read_to_string(folder.join(MARKS_FILE)).unwrap();
        assert!(!marks.contains("three") && !marks.contains("two words"));
    }

    #[test]
    fn nothing_is_written_when_the_window_showed_something_else() {
        let s = setup(Some("A=1\n"), ONE);
        let path = s.looks()[0].path.clone().unwrap();
        fs::write(s.dir.join("app/.env"), "A=1\nKEY=came\n").unwrap();
        let seen = |path: &str, act| Seen { path: path.into(), act };
        let go = |seen: Seen| save(&s.taken, 0, &seen, "x", Some(&s.dir), &s.dir.join("reports"));
        assert_eq!(go(seen(&path, Act::Add)), Err(NotSaved::File(Why::Changed)));
        assert_eq!(go(seen("/elsewhere", Act::Replace)), Err(NotSaved::File(Why::Changed)));
        assert_eq!(s.env(), "A=1\nKEY=came\n");
        assert!(!s.taken.any_saved());
        assert_eq!(go(seen(&path, Act::Replace)), Ok(Act::Replace));
    }

    #[test]
    fn only_what_the_report_asked_for_when_it_came() {
        let s = setup(Some("A=1\n"), ONE);
        fs::write(s.dir.join("reports/r/report.md"), ":secret[k]{file=\"~/app/other\" key=\"KEY\"}").unwrap();
        assert_eq!(s.save(1, "x"), Err(NotSaved::NoField));
        assert_eq!(s.save(0, "x"), Ok(Act::Add));
        assert!(!s.dir.join("app/other").exists());
    }

    #[test]
    fn an_answer_has_no_secret_in_it() {
        let s = setup(Some("A=1\n"), ONE);
        let refused = s.save(0, SECRET).unwrap_err();
        assert_eq!(refused, NotSaved::Value(Refused::NoCommonForm));
        assert!(!format!("{refused:?}{}", refused.code()).contains("made-up"));
        s.save(0, "made-up").unwrap();
        let answer = Saved { saved: true, why: None, fields: s.looks() };
        assert!(!serde_json::to_string(&answer).unwrap().contains("made-up"));
    }

    #[test]
    fn the_log_has_only_the_report_the_field_and_what_came_of_it() {
        let logged = |env: Option<&str>, fields: &str, value: &str| {
            let line = log_line("r-1", 0, &setup(env, fields).save(0, value));
            for private in ["made-up", "The key", ".env", "app", "KEY"] {
                assert!(!line.contains(private), "{line}");
            }
            line
        };
        assert_eq!(logged(None, ONE, "made-up"), "[reports] r-1 secret field 0 saved (Create)");
        assert_eq!(logged(Some("KEY=x\n"), ONE, "made-up"), "[reports] r-1 secret field 0 saved (Replace)");
        assert_eq!(logged(Some("A=1\n"), ONE, SECRET), "[reports] r-1 secret field 0 not saved: noCommonForm");
        assert_eq!(logged(Some("made-up don't\n"), ONE, "x"), "[reports] r-1 secret field 0 not saved: notKeyValue");
        assert_eq!(logged(None, ":secret[The key]{file=\"app/.env\" key=\"KEY\"}", "made-up"), "[reports] r-1 secret field 0 not saved: failed");
    }

    #[test]
    fn many_at_once_for_one_file_are_all_there() {
        let keys: Vec<String> = (0..10).map(|i| format!("K{i}")).collect();
        let fields: String = keys.iter().map(|k| format!(":secret[{k}]{{file=\"~/app/.env\" key=\"{k}\"}}\n\n")).collect();
        let s = setup(Some("A=1\n"), &fields);
        std::thread::scope(|t| {
            for i in 0..10 {
                let s = &s;
                t.spawn(move || s.save(i, &format!("v{i}")).unwrap());
            }
        });
        let env = s.env();
        for i in 0..10 {
            assert!(env.contains(&format!("\nK{i}=v{i}\n")), "{env}");
        }
        assert_eq!(env.lines().count(), 11);
    }
}
