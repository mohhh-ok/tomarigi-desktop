// Reading another agent's SQLite session database (OpenCode, Sakana Code) without getting in its way: opened
// read-only so the agent's own writes are never blocked, and a scan result that tells the frontend whether the
// database is there and whether this read can be trusted (an unreadable database must not make every bird vanish)
use rusqlite::{Connection, OpenFlags};
use serde::Serialize;

use crate::expand;

pub(crate) fn open_read_only(db_path: &str) -> rusqlite::Result<Connection> {
    let conn = Connection::open_with_flags(
        expand(db_path),
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX | OpenFlags::SQLITE_OPEN_URI,
    )?;
    conn.busy_timeout(std::time::Duration::from_millis(500))?;
    Ok(conn)
}

/// Codex's own state database, in its folder
pub(crate) fn open_codex_state(root: &str) -> Option<Connection> {
    open_read_only(expand(root).join("state_5.sqlite").to_str()?).ok()
}

#[derive(Serialize)]
pub(crate) struct SessionScan<T> {
    /// Whether the database file exists
    pub(crate) present: bool,
    pub(crate) sessions: Vec<T>,
    pub(crate) reliable: bool,
}

pub(crate) async fn scan<T: Send + 'static>(
    log_tag: &'static str,
    db_path: String,
    read: fn(&Connection) -> rusqlite::Result<Vec<T>>,
) -> SessionScan<T> {
    tauri::async_runtime::spawn_blocking(move || scan_blocking(log_tag, &db_path, read))
        .await
        .unwrap_or(SessionScan { present: true, sessions: Vec::new(), reliable: false })
}

pub(crate) fn scan_blocking<T>(
    log_tag: &str,
    db_path: &str,
    read: fn(&Connection) -> rusqlite::Result<Vec<T>>,
) -> SessionScan<T> {
    if !expand(db_path).is_file() {
        return SessionScan { present: false, sessions: Vec::new(), reliable: true };
    }
    match open_read_only(db_path).and_then(|conn| read(&conn)) {
        Ok(sessions) => SessionScan { present: true, sessions, reliable: true },
        Err(e) => {
            crate::append_log(&format!("[{log_tag}] sessions failed: {e}"));
            SessionScan { present: true, sessions: Vec::new(), reliable: false }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ids(conn: &Connection) -> rusqlite::Result<Vec<String>> {
        let mut stmt = conn.prepare("SELECT id FROM t")?;
        let rows = stmt.query_map([], |row| row.get(0))?;
        rows.collect()
    }

    #[test]
    fn missing_unreadable_and_readable_databases_are_distinguished() {
        let missing = scan_blocking("test", "/nonexistent/tomarigi-session-db/x.db", ids);
        assert!(!missing.present && missing.reliable && missing.sessions.is_empty());

        let dir = test_dir::TestDir::new("tomarigi-session-db");
        let broken = dir.join("broken.db");
        std::fs::write(&broken, "not sqlite").unwrap();
        let scan = scan_blocking("test", broken.to_str().unwrap(), ids);
        assert!(scan.present && !scan.reliable && scan.sessions.is_empty());

        let ok = dir.join("ok.db");
        Connection::open(&ok).unwrap().execute_batch("CREATE TABLE t (id TEXT); INSERT INTO t VALUES ('a');").unwrap();
        let scan = scan_blocking("test", ok.to_str().unwrap(), ids);
        assert!(scan.present && scan.reliable);
        assert_eq!(scan.sessions, vec!["a".to_string()]);

        let conn = open_read_only(ok.to_str().unwrap()).unwrap();
        assert!(conn.execute("DELETE FROM t", []).is_err());
    }
}
