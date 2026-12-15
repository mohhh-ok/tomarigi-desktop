// Sakana Code's global session index (sessions.db), read-only. The transcript stays in each workspace at
// <project>/.sakana/sessions/<id>.jsonl; the frontend reads those append-only records into the shared TailInfo.
use rusqlite::Connection;
use serde::Serialize;

use crate::session_db::{self, SessionScan};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SakanaSession {
    id: String,
    project: String,
}

#[tauri::command]
pub(crate) async fn sakana_sessions(db_path: String) -> SessionScan<SakanaSession> {
    session_db::scan("sakana", db_path, read_sessions).await
}

#[cfg(test)]
fn sakana_sessions_blocking(db_path: &str) -> SessionScan<SakanaSession> {
    session_db::scan_blocking("sakana", db_path, read_sessions)
}

fn read_sessions(conn: &Connection) -> rusqlite::Result<Vec<SakanaSession>> {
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
}
