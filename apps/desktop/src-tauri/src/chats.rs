use std::{
    collections::{HashMap, HashSet},
    ffi::{c_char, c_int},
    fs::{self, File},
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::LazyLock,
    time::{Duration, SystemTime},
};

use chrono::{DateTime, SecondsFormat, Utc};
use regex::Regex;
use reqwest::blocking::Client;
use rusqlite::{ffi, Connection, OpenFlags};
use serde::Serialize;
use serde_json::Value;
use url::Url;

const MAX_SIGNALS: usize = 100;
const MAX_SESSION_FILE: u64 = 4 * 1024 * 1024;
const TRANSCRIPT_TAIL: u64 = 1024 * 1024;

#[derive(Serialize)]
pub struct Signal {
    pub key: String,
    title: String,
    detail: String,
    pub at: String,
}

static SENSITIVE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
    r#"(?ix)
      -----BEGIN\ [^-\r\n]*PRIVATE\ KEY-----[\s\S]*?(?:-----END\ [^-\r\n]*PRIVATE\ KEY-----|\z)
    | \b(?:[\w.-]*[_-])?(?:password|passwd|passphrase|pwd|secret|token|key|authorization|
        api[_-]?key|access[_-]?token|client[_-]?secret|session[_-]?token|private[_-]?key)\b["']?\s*[:=]\s*
        (?:"[^"\r\n]*"|'[^'\r\n]*'|[^\r\n,;]+)
    | \b(?:password|passphrase|passcode|setup\ code)\s+(?:is\s+)?[^\r\n,;]+
    | \bbearer\s+[\w.+/=~-]+
    | \b(?:sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|AIza|AKIA|ASIA|ya29\.)[A-Za-z0-9_./=-]{8,}
    | \beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+
    | https?://[^\s/@]+:[^\s/@]+@
    | \b[A-Za-z0-9_+/-]{40,}={0,2}\b
    "#,
).expect("credential patterns are valid")
});

fn clipped(text: &str, limit: usize) -> String {
    let safe = SENSITIVE.replace_all(text, "[redacted]");
    let mut length = 0;
    safe.trim()
        .chars()
        .take_while(|c| {
            length += c.len_utf16();
            length <= limit
        })
        .collect()
}

fn timestamp(value: Option<&Value>) -> Option<DateTime<Utc>> {
    let value = value?;
    if let Some(number) = value.as_i64() {
        return DateTime::from_timestamp_millis(number);
    }
    DateTime::parse_from_rfc3339(value.as_str()?)
        .ok()
        .map(|date| date.to_utc())
}

fn is_set(value: Option<&Value>) -> bool {
    value.is_some_and(|value| {
        !value.is_null() && value.as_bool() != Some(false) && value.as_str() != Some("")
    })
}

fn signal(source: &str, id: &str, row: &Value, at: DateTime<Utc>, answer: &str) -> Option<Signal> {
    if id.is_empty() || id.len() > 400 {
        return None;
    }
    let title = clipped(row["title"].as_str().unwrap_or("Untitled chat"), 200);
    Some(Signal {
        key: format!("{source}:{id}"),
        title: if title.is_empty() {
            "Untitled chat".into()
        } else {
            title
        },
        detail: clipped(answer, 600),
        at: at.to_rfc3339_opts(SecondsFormat::Millis, true),
    })
}

fn file_stamp(path: &Path) -> Option<(u64, SystemTime)> {
    let info = path.metadata().ok()?;
    Some((info.len(), info.modified().ok()?))
}

fn sqlite_stamp(path: &Path) -> Option<((u64, SystemTime), Vec<u8>)> {
    let stamp = file_stamp(path)?;
    let mut header = Vec::with_capacity(100);
    File::open(path)
        .ok()?
        .take(100)
        .read_to_end(&mut header)
        .ok()?;
    Some((stamp, header))
}

const CHAT_VFS: &str = "thirdeye-readonly";
static CHAT_VFS_READY: LazyLock<bool> = LazyLock::new(|| {
    // SQLite's Windows no-lock VFS can use its private in-memory WAL index. Override
    // open and delete because SQLite normally opens the WAL with write access.
    unsafe {
        let source = ffi::sqlite3_vfs_find(c"win32-none".as_ptr());
        if source.is_null() {
            return false;
        }
        let mut vfs = Box::new(std::ptr::read(source));
        vfs.zName = c"thirdeye-readonly".as_ptr();
        vfs.pNext = std::ptr::null_mut();
        vfs.xOpen = Some(open_read_only);
        vfs.xDelete = Some(deny_delete);
        let vfs = Box::into_raw(vfs);
        if ffi::sqlite3_vfs_register(vfs, 0) == ffi::SQLITE_OK {
            true
        } else {
            drop(Box::from_raw(vfs));
            false
        }
    }
});

unsafe extern "C" fn open_read_only(
    _: *mut ffi::sqlite3_vfs,
    path: *const c_char,
    file: *mut ffi::sqlite3_file,
    flags: c_int,
    out: *mut c_int,
) -> c_int {
    if path.is_null() || flags & ffi::SQLITE_OPEN_DELETEONCLOSE != 0 {
        return ffi::SQLITE_READONLY;
    }
    let source = ffi::sqlite3_vfs_find(c"win32-none".as_ptr());
    if source.is_null() {
        return ffi::SQLITE_CANTOPEN;
    }
    let flags = (flags
        & !(ffi::SQLITE_OPEN_READWRITE | ffi::SQLITE_OPEN_CREATE | ffi::SQLITE_OPEN_EXCLUSIVE))
        | ffi::SQLITE_OPEN_READONLY;
    match (*source).xOpen {
        Some(open) => open(source, path, file, flags, out),
        None => ffi::SQLITE_CANTOPEN,
    }
}

unsafe extern "C" fn deny_delete(_: *mut ffi::sqlite3_vfs, _: *const c_char, _: c_int) -> c_int {
    ffi::SQLITE_READONLY
}

fn t3_snapshot(filename: &Path) -> rusqlite::Result<Vec<Signal>> {
    if !*CHAT_VFS_READY {
        return Ok(Vec::new());
    }
    let db =
        Connection::open_with_flags_and_vfs(filename, OpenFlags::SQLITE_OPEN_READ_ONLY, CHAT_VFS)?;
    // SQLite takes no operating-system locks with this VFS.
    db.execute_batch(
        "PRAGMA locking_mode=EXCLUSIVE; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY;",
    )?;
    db.busy_timeout(Duration::from_millis(150))?;
    let mut threads = db.prepare(
        "SELECT t.thread_id, t.payload_json
         FROM orchestration_v2_projection_threads t
         WHERE t.archived_at IS NULL AND t.deleted_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_subagents s WHERE s.child_thread_id = t.thread_id)
         ORDER BY t.updated_at DESC LIMIT 600"
    )?;
    let mut answer = db.prepare(
        "SELECT m.payload_json FROM orchestration_v2_projection_messages m
         WHERE m.thread_id = ?1 AND m.role = 'assistant' AND m.streaming = 0
           AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_nodes n WHERE n.node_id = m.node_id AND n.parent_node_id IS NOT NULL)
         ORDER BY m.updated_at DESC LIMIT 10"
    ).ok();
    let mut signals = Vec::new();
    for row in threads.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })? {
        let Ok((id, data)) = row else { continue };
        let Ok(row) = serde_json::from_str::<Value>(&data) else {
            continue;
        };
        let (Some(at), Some(visited)) = (
            timestamp(row.get("updatedAt")),
            timestamp(row.get("lastVisitedAt")),
        ) else {
            continue;
        };
        let settled = timestamp(row.get("settledAt")).is_some_and(|settled| {
            timestamp(row.get("unsettledAt")).is_none_or(|unsettled| unsettled <= settled)
        });
        if at <= visited || settled || is_set(row.get("archivedAt")) || is_set(row.get("deletedAt"))
        {
            continue;
        }
        let answer = answer
            .as_mut()
            .and_then(|statement| {
                statement
                    .query_map([&id], |row| row.get::<_, String>(0))
                    .ok()?
                    .flatten()
                    .filter_map(|json| serde_json::from_str::<Value>(&json).ok())
                    .find_map(|message| {
                        message["text"]
                            .as_str()
                            .filter(|text| !text.trim().is_empty())
                            .map(str::to_owned)
                    })
            })
            .unwrap_or_default();
        signals.extend(signal("t3", &id, &row, at, &answer));
        if signals.len() >= MAX_SIGNALS {
            break;
        }
    }
    Ok(signals)
}

fn t3_chats(filename: &Path) -> Vec<Signal> {
    let wal = filename.with_extension("sqlite-wal");
    let before = (sqlite_stamp(filename), sqlite_stamp(&wal));
    if before.0.is_none() {
        return Vec::new();
    }
    let signals = t3_snapshot(filename).unwrap_or_default();
    if before == (sqlite_stamp(filename), sqlite_stamp(&wal)) {
        signals
    } else {
        Vec::new()
    }
}

fn visit_files(root: &Path, depth: usize, visit: &mut impl FnMut(&Path)) {
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_file() {
            visit(&entry.path());
        } else if kind.is_dir() && depth > 0 {
            visit_files(&entry.path(), depth - 1, visit);
        }
    }
}

fn last_answer(path: &Path) -> Option<String> {
    let mut file = File::open(path).ok()?;
    let start = file.metadata().ok()?.len().saturating_sub(TRANSCRIPT_TAIL);
    file.seek(SeekFrom::Start(start)).ok()?;
    let mut bytes = Vec::new();
    file.take(TRANSCRIPT_TAIL).read_to_end(&mut bytes).ok()?;
    bytes.rsplit(|byte| *byte == b'\n').find_map(|line| {
        let event = serde_json::from_slice::<Value>(line).ok()?;
        if event["type"] != "assistant" || is_set(event.get("isSidechain")) {
            return None;
        }
        let content = &event["message"]["content"];
        if let Some(text) = content.as_str() {
            return (!text.trim().is_empty()).then(|| text.to_owned());
        }
        let text = content
            .as_array()?
            .iter()
            .filter(|part| part["type"] == "text")
            .filter_map(|part| part["text"].as_str())
            .collect::<Vec<_>>()
            .join("\n");
        (!text.trim().is_empty()).then_some(text)
    })
}

fn claude_chats(sessions: &Path, transcripts: &[PathBuf]) -> Vec<Signal> {
    let mut unread = Vec::new();
    visit_files(sessions, 5, &mut |file| {
        if file.extension().and_then(|ext| ext.to_str()) != Some("json") {
            return;
        }
        let Ok(file) = File::open(file) else { return };
        if !file
            .metadata()
            .is_ok_and(|info| info.len() <= MAX_SESSION_FILE)
        {
            return;
        }
        let Ok(row) = serde_json::from_reader::<_, Value>(file.take(MAX_SESSION_FILE + 1)) else {
            return;
        };
        let (Some(at), Some(focused)) = (
            timestamp(row.get("lastActivityAt")),
            timestamp(row.get("lastFocusedAt")),
        ) else {
            return;
        };
        if at <= focused || is_set(row.get("isArchived")) || is_set(row.get("archivedAt")) {
            return;
        }
        if let Some(id) = row["sessionId"].as_str() {
            unread.push((at, id.to_owned(), row));
        }
    });
    unread.sort_unstable_by_key(|(at, _, _)| std::cmp::Reverse(*at));
    unread.truncate(MAX_SIGNALS);
    let wanted: HashSet<_> = unread
        .iter()
        .flat_map(|(_, _, row)| {
            ["lastAssistantCliSessionId", "cliSessionId"]
                .into_iter()
                .filter_map(|key| row[key].as_str())
        })
        .collect();
    let mut files = HashMap::new();
    if !wanted.is_empty() {
        for root in transcripts {
            visit_files(root, 7, &mut |path| {
                if let Some(id) = path.file_stem().and_then(|stem| stem.to_str()) {
                    if path.extension().and_then(|ext| ext.to_str()) == Some("jsonl")
                        && wanted.contains(id)
                    {
                        let modified = file_stamp(path).map(|(_, modified)| modified);
                        let entry = files
                            .entry(id.to_owned())
                            .or_insert_with(|| (modified, path.to_owned()));
                        if modified > entry.0 {
                            *entry = (modified, path.to_owned());
                        }
                    }
                }
            });
        }
    }
    unread
        .into_iter()
        .filter_map(|(at, id, row)| {
            let detail = ["lastAssistantCliSessionId", "cliSessionId"]
                .iter()
                .filter_map(|key| files.get(row[*key].as_str()?))
                .find_map(|(_, file)| last_answer(file))
                .unwrap_or_default();
            signal("claude", &id, &row, at, &detail)
        })
        .collect()
}

pub fn collect(home: &Path, app_data: &Path) -> Vec<Signal> {
    let claude = app_data.join("Claude");
    let mut items = t3_chats(&home.join(".t3/userdata/statev2.sqlite"));
    items.extend(claude_chats(
        &claude.join("claude-code-sessions"),
        &[
            claude.join("local-agent-mode-sessions"),
            home.join(".claude/projects"),
        ],
    ));
    items.sort_unstable_by(|a, b| b.at.cmp(&a.at));
    items.truncate(MAX_SIGNALS);
    items
}

pub fn send(client: &Client, base: &Url, cookie: &str, items: &[Signal]) -> bool {
    let Ok(body) = serde_json::to_vec(&serde_json::json!({ "source": "chats", "items": items }))
    else {
        return false;
    };
    client
        .post(base.join("/api/proxy/signals").unwrap())
        .header("content-type", "application/json")
        .header("origin", base.origin().ascii_serialization())
        .header("cookie", cookie)
        .body(body)
        .send()
        .is_ok_and(|response| response.status().is_success())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn secrets_are_removed_before_clipping() {
        let input =
            "Done. api_key=\"secret value\" and https://user:pass@example.test. ghp_123456789ABCDE";
        let result = clipped(input, 600);
        for secret in ["secret value", "user:pass", "123456789ABCDE"] {
            assert!(!result.contains(secret));
        }
        assert!(result.contains("Done."));
        assert_eq!(clipped(&"🙂".repeat(400), 600).encode_utf16().count(), 600);
    }

    #[test]
    fn claude_skips_archived_and_unknown_and_reads_only_the_last_answer() {
        let root = std::env::temp_dir().join(format!("thirdeye-chats-{}", std::process::id()));
        let sessions = root.join("sessions/nested");
        let transcripts = root.join("transcripts");
        fs::create_dir_all(&sessions).unwrap();
        fs::create_dir_all(&transcripts).unwrap();
        for (id, focused, archived) in [
            ("new", Some(1000), false),
            ("seen", Some(3000), false),
            ("unknown", None, false),
            ("archived", Some(1000), true),
        ] {
            fs::write(
                sessions.join(format!("{id}.json")),
                serde_json::json!({
                    "sessionId": id, "title": "Fixture", "cliSessionId": id, "lastActivityAt": 2000,
                    "lastFocusedAt": focused, "isArchived": archived,
                })
                .to_string(),
            )
            .unwrap();
        }
        let mut transcript = File::create(transcripts.join("new.jsonl")).unwrap();
        for (kind, text) in [
            ("assistant", "older"),
            ("assistant", "last answer"),
            ("user", "unshared"),
        ] {
            writeln!(
                transcript,
                "{}",
                serde_json::json!({
                    "type": kind, "message": { "content": [{ "type": "text", "text": text }] },
                })
            )
            .unwrap();
        }
        let rows = claude_chats(&root.join("sessions"), &[transcripts]);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].key, "claude:new");
        assert_eq!(rows[0].detail, "last answer");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn t3_reads_active_wal_and_skips_children_and_settled_threads() {
        let root = std::env::temp_dir().join(format!("thirdeye-sqlite-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let file = root.join("fixture.sqlite");
        let db = Connection::open(&file).unwrap();
        db.execute_batch(
            "PRAGMA journal_mode=WAL;
             CREATE TABLE orchestration_v2_projection_threads(thread_id, payload_json, updated_at, archived_at, deleted_at);
             CREATE TABLE orchestration_v2_projection_subagents(child_thread_id);
             CREATE TABLE orchestration_v2_projection_nodes(node_id, parent_node_id);
             CREATE TABLE orchestration_v2_projection_messages(thread_id, payload_json, node_id, role, streaming, updated_at);
             INSERT INTO orchestration_v2_projection_subagents VALUES ('child');"
        ).unwrap();
        for id in ["main", "child", "seen", "done"] {
            let row = serde_json::json!({
                "title": "Fixture", "updatedAt": 2000, "lastVisitedAt": if id == "seen" {3000} else {1000},
                "settledAt": if id == "done" {Some(2000)} else {None},
            });
            db.execute(
                "INSERT INTO orchestration_v2_projection_threads VALUES (?1, ?2, 2000, NULL, NULL)",
                (id, row.to_string()),
            )
            .unwrap();
        }
        db.execute("INSERT INTO orchestration_v2_projection_messages VALUES ('main', ?1, NULL, 'assistant', 0, 2000)", [
            serde_json::json!({"text":"A test answer"}).to_string()
        ]).unwrap();
        let rows = t3_chats(&file);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].detail, "A test answer");
        drop(db);
        let _ = fs::remove_dir_all(root);
    }
}
