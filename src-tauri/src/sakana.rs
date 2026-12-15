// Sakana Code's global session index (sessions.db), read-only. The transcript stays in each workspace at
// <project>/.sakana/sessions/<id>.jsonl; the frontend reads those append-only records into the shared TailInfo.
use rusqlite::{Connection, OpenFlags};
use serde::Serialize;

use crate::expand;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SakanaSession {
    id: String,
    project: String,
}

#[derive(Serialize)]
pub(crate) struct SakanaScan {
    present: bool,
    sessions: Vec<SakanaSession>,
    reliable: bool,
}

#[tauri::command]
pub(crate) async fn sakana_sessions(db_path: String) -> SakanaScan {
    tauri::async_runtime::spawn_blocking(move || sakana_sessions_blocking(&db_path))
        .await
        .unwrap_or(SakanaScan {
            present: true,
            sessions: Vec::new(),
            reliable: false,
        })
}

fn sakana_sessions_blocking(db_path: &str) -> SakanaScan {
    let path = expand(db_path);
    if !path.is_file() {
        return SakanaScan {
            present: false,
            sessions: Vec::new(),
            reliable: true,
        };
    }

    match read_sessions(&path) {
        Ok(sessions) => SakanaScan {
            present: true,
            sessions,
            reliable: true,
        },
        Err(e) => {
            crate::append_log(&format!("[sakana] sessions failed: {e}"));
            SakanaScan {
                present: true,
                sessions: Vec::new(),
                reliable: false,
            }
        }
    }
}

fn read_sessions(path: &std::path::Path) -> rusqlite::Result<Vec<SakanaSession>> {
    let conn = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY
            | OpenFlags::SQLITE_OPEN_NO_MUTEX
            | OpenFlags::SQLITE_OPEN_URI,
    )?;
    conn.busy_timeout(std::time::Duration::from_millis(500))?;
    let mut stmt = conn.prepare("SELECT id, project FROM sessions")?;
    let rows = stmt.query_map([], |row| {
        Ok(SakanaSession {
            id: row.get(0)?,
            project: row.get(1)?,
        })
    })?;
    rows.collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    #[test]
    fn reads_the_index_without_changing_it() {
        let dir = test_dir::TestDir::new("tomarigi-sakana");
        let db = dir.join("sessions.db");
        let conn = Connection::open(&db).unwrap();
        conn.execute_batch(
            "CREATE TABLE sessions (
                id TEXT PRIMARY KEY,
                project TEXT NOT NULL,
                ui_kind TEXT,
                title TEXT NOT NULL DEFAULT '',
                name TEXT,
                model TEXT NOT NULL DEFAULT '',
                reasoning_effort TEXT NOT NULL DEFAULT '',
                turns INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                name_is_manual INTEGER NOT NULL DEFAULT 0
            );
            INSERT INTO sessions (id, project, created_at, updated_at)
              VALUES ('s-1', '/work/repo', 10, 20);",
        )
        .unwrap();
        drop(conn);

        let scan = sakana_sessions_blocking(db.to_str().unwrap());
        assert!(scan.present);
        assert!(scan.reliable);
        assert_eq!(scan.sessions.len(), 1);
        assert_eq!(scan.sessions[0].id, "s-1");
        assert_eq!(scan.sessions[0].project, "/work/repo");

        let conn = Connection::open(&db).unwrap();
        let updated: i64 = conn
            .query_row(
                "SELECT updated_at FROM sessions WHERE id = 's-1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(updated, 20);
    }

    #[test]
    fn missing_or_unreadable_indexes_are_distinguished() {
        let missing = sakana_sessions_blocking("/nonexistent/tomarigi-sakana/sessions.db");
        assert!(!missing.present);
        assert!(missing.reliable);

        let dir = test_dir::TestDir::new("tomarigi-sakana-invalid");
        let db = dir.join("sessions.db");
        std::fs::write(&db, "not sqlite").unwrap();
        let broken = sakana_sessions_blocking(db.to_str().unwrap());
        assert!(broken.present);
        assert!(!broken.reliable);
    }
}
