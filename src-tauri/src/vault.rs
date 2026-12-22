//! The encrypted snippet database (SQLCipher). Everything is inside it, including the search index,
//! the version history and the settings.

use std::{
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

use rusqlite::{
    params, params_from_iter, types::Value, Connection, OpenFlags, OptionalExtension, Result, Row,
};
use serde::{Deserialize, Serialize};

use crate::key::Key;

/// Each entry upgrades the database by one version. Never edit one that has shipped; add another.
const MIGRATIONS: &[&str] = &[
    "
CREATE TABLE folders (
    id INTEGER PRIMARY KEY,
    parent_id INTEGER REFERENCES folders(id) ON DELETE CASCADE,
    name TEXT NOT NULL
);
CREATE INDEX folders_parent ON folders(parent_id);

CREATE TABLE snippets (
    id INTEGER PRIMARY KEY,
    folder_id INTEGER REFERENCES folders(id) ON DELETE SET NULL,
    title TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    favourite INTEGER NOT NULL DEFAULT 0,
    secret INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    used_at INTEGER,
    deleted_at INTEGER
);
CREATE INDEX snippets_folder ON snippets(folder_id);

CREATE TABLE snippet_tags (
    snippet_id INTEGER NOT NULL REFERENCES snippets(id) ON DELETE CASCADE,
    tag TEXT NOT NULL COLLATE NOCASE,
    PRIMARY KEY (snippet_id, tag)
) WITHOUT ROWID;
CREATE INDEX snippet_tags_tag ON snippet_tags(tag);

CREATE TABLE versions (
    id INTEGER PRIMARY KEY,
    snippet_id INTEGER NOT NULL REFERENCES snippets(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    language TEXT NOT NULL,
    body TEXT NOT NULL,
    saved_at INTEGER NOT NULL
);
CREATE INDEX versions_snippet ON versions(snippet_id, id);

CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;

CREATE VIRTUAL TABLE snippets_fts USING fts5(
    title, body, content='snippets', content_rowid='id', tokenize='trigram'
);
CREATE TRIGGER snippets_fts_insert AFTER INSERT ON snippets BEGIN
    INSERT INTO snippets_fts(rowid, title, body) VALUES (new.id, new.title, new.body);
END;
CREATE TRIGGER snippets_fts_delete AFTER DELETE ON snippets BEGIN
    INSERT INTO snippets_fts(snippets_fts, rowid, title, body)
    VALUES ('delete', old.id, old.title, old.body);
END;
CREATE TRIGGER snippets_fts_update AFTER UPDATE OF title, body ON snippets BEGIN
    INSERT INTO snippets_fts(snippets_fts, rowid, title, body)
    VALUES ('delete', old.id, old.title, old.body);
    INSERT INTO snippets_fts(rowid, title, body) VALUES (new.id, new.title, new.body);
END;
",
    "
-- Everything a list shows, so that listing doesn't have to decrypt the text of every snippet.
ALTER TABLE snippets ADD COLUMN start TEXT
    GENERATED ALWAYS AS (substr(ltrim(body, char(9, 10, 13, 32)), 1, 160)) VIRTUAL;
CREATE INDEX snippets_list ON snippets(
    updated_at, id, folder_id, title, language, favourite, secret, used_at, deleted_at, start
);
CREATE INDEX snippets_trash ON snippets(deleted_at) WHERE deleted_at IS NOT NULL;
",
    "
-- What a snippet is for, and how much it is used (see `rank_after_use`).
ALTER TABLE snippets ADD COLUMN notes TEXT NOT NULL DEFAULT '';
ALTER TABLE snippets ADD COLUMN use_rank REAL NOT NULL DEFAULT 0;
UPDATE snippets SET use_rank = used_at / 2592000000.0 WHERE used_at IS NOT NULL;
DROP INDEX snippets_list;
CREATE INDEX snippets_list ON snippets(
    updated_at, id, folder_id, title, language, favourite, secret, used_at, deleted_at, start,
    notes, use_rank
);

DROP TRIGGER snippets_fts_insert;
DROP TRIGGER snippets_fts_delete;
DROP TRIGGER snippets_fts_update;
DROP TABLE snippets_fts;
CREATE VIRTUAL TABLE snippets_fts USING fts5(
    title, body, notes, content='snippets', content_rowid='id', tokenize='trigram'
);
INSERT INTO snippets_fts(snippets_fts) VALUES ('rebuild');
CREATE TRIGGER snippets_fts_insert AFTER INSERT ON snippets BEGIN
    INSERT INTO snippets_fts(rowid, title, body, notes)
    VALUES (new.id, new.title, new.body, new.notes);
END;
CREATE TRIGGER snippets_fts_delete AFTER DELETE ON snippets BEGIN
    INSERT INTO snippets_fts(snippets_fts, rowid, title, body, notes)
    VALUES ('delete', old.id, old.title, old.body, old.notes);
END;
CREATE TRIGGER snippets_fts_update AFTER UPDATE OF title, body, notes ON snippets BEGIN
    INSERT INTO snippets_fts(snippets_fts, rowid, title, body, notes)
    VALUES ('delete', old.id, old.title, old.body, old.notes);
    INSERT INTO snippets_fts(rowid, title, body, notes)
    VALUES (new.id, new.title, new.body, new.notes);
END;
",
];

/// Editing again after a pause this long keeps what was there before as a version.
const PAUSE_MS: i64 = 2 * 60 * 1000;

/// A use counts for half as much every 30 days.
const HALF_LIFE_MS: f64 = 30.0 * 24.0 * 60.0 * 60.0 * 1000.0;

/// A folder and everything below it.
const SUBTREE: &str = "WITH RECURSIVE tree(id) AS (
    SELECT ?1 UNION SELECT f.id FROM folders f JOIN tree ON f.parent_id = tree.id
)";

const ROW: &str = "s.id, s.folder_id, s.title, s.language, s.favourite, s.secret, s.updated_at,
    s.used_at, s.deleted_at, s.start, s.notes,
    (SELECT group_concat(tag, char(31))
     FROM (SELECT tag FROM snippet_tags WHERE snippet_id = s.id ORDER BY tag))";

pub struct Vault {
    conn: Connection,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    pub id: i64,
    pub parent_id: Option<i64>,
    pub name: String,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SnippetRow {
    pub id: i64,
    pub folder_id: Option<i64>,
    pub title: String,
    pub language: String,
    pub favourite: bool,
    pub secret: bool,
    pub updated_at: i64,
    pub used_at: Option<i64>,
    pub deleted_at: Option<i64>,
    /// The first line with text. Empty for a secret snippet.
    pub preview: String,
    pub notes: String,
    pub tags: Vec<String>,
}

#[derive(Serialize, Debug)]
pub struct Snippet {
    #[serde(flatten)]
    pub row: SnippetRow,
    pub body: String,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    pub id: i64,
    pub title: String,
    pub language: String,
    pub body: String,
    pub saved_at: i64,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Tag {
    pub name: String,
    pub count: i64,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Filter {
    All,
    Favourites,
    Recent,
    Trash,
    Folder { id: i64 },
    Tag { name: String },
}

/// What to change; anything left out stays as it is.
#[derive(Deserialize, Debug, Default)]
pub struct Patch {
    pub title: Option<String>,
    pub language: Option<String>,
    pub body: Option<String>,
    pub notes: Option<String>,
    pub favourite: Option<bool>,
    pub secret: Option<bool>,
    pub tags: Option<Vec<String>>,
}

/// Something to do to several snippets at once.
#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Change {
    Move {
        folder: Option<i64>,
    },
    Favourite {
        on: bool,
    },
    Tag {
        name: String,
    },
    Trash,
    Restore,
    /// Permanently deletes the ones that are in the trash.
    Purge,
}

pub fn now() -> i64 {
    let since = SystemTime::now().duration_since(UNIX_EPOCH);
    since.map_or(0, |time| time.as_millis() as i64)
}

fn unlock(conn: &Connection, key: &Key) -> Result<()> {
    let hex: String = key.iter().map(|b| format!("{b:02x}")).collect();
    conn.execute_batch(&format!("PRAGMA key = \"x'{hex}'\";"))?;
    // SQLCipher only notices a wrong key on the first real read.
    conn.query_row("SELECT count(*) FROM sqlite_master", [], |_| Ok(()))
}

impl Vault {
    /// Creates the file if needed. Fails if `key` is not the key it was created with.
    pub fn open(path: &Path, key: &Key) -> Result<Self> {
        let conn = Connection::open(path)?;
        unlock(&conn, key)?;
        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")?;
        let mut vault = Self { conn };
        vault.migrate()?;
        Ok(vault)
    }

    /// Whether `path` is an undamaged vault that `key` opens. Changes nothing.
    pub fn check(path: &Path, key: &Key) -> bool {
        let test = || -> Result<bool> {
            let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
            unlock(&conn, key)?;
            let verdict: String = conn.query_row("PRAGMA quick_check(1)", [], |row| row.get(0))?;
            Ok(verdict == "ok")
        };
        test().unwrap_or(false)
    }

    fn migrate(&mut self) -> Result<()> {
        let version: u32 = self
            .conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))?;
        let version = version as usize;
        if version > MIGRATIONS.len() {
            // Made by a newer version of the app; writing to it could lose data.
            return Err(rusqlite::Error::InvalidQuery);
        }
        for (index, migration) in MIGRATIONS.iter().enumerate().skip(version) {
            let tx = self.conn.transaction()?;
            tx.execute_batch(migration)?;
            tx.pragma_update(None, "user_version", index as u32 + 1)?;
            tx.commit()?;
        }
        Ok(())
    }

    /// Moves everything into the main file, so that copying that one file copies the whole vault.
    pub fn flush(&self) -> Result<()> {
        let busy: i64 = self
            .conn
            .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |row| row.get(0))?;
        if busy == 0 {
            Ok(())
        } else {
            Err(rusqlite::Error::InvalidQuery)
        }
    }

    /// Today's date on this PC, as 2026-12-31.
    pub fn today(&self) -> Result<String> {
        self.conn
            .query_row("SELECT date('now', 'localtime')", [], |row| row.get(0))
    }

    // Settings

    pub fn setting(&self, name: &str) -> Result<Option<String>> {
        self.conn
            .query_row(
                "SELECT value FROM settings WHERE name = ?1",
                [name],
                |row| row.get(0),
            )
            .optional()
    }

    pub fn set_setting(&self, name: &str, value: &str) -> Result<()> {
        self.conn.execute(
            "INSERT INTO settings (name, value) VALUES (?1, ?2)
             ON CONFLICT (name) DO UPDATE SET value = excluded.value",
            [name, value],
        )?;
        Ok(())
    }

    // Folders

    pub fn folders(&self) -> Result<Vec<Folder>> {
        let mut list = self.conn.prepare_cached(
            "SELECT id, parent_id, name FROM folders ORDER BY name COLLATE NOCASE, id",
        )?;
        let folders = list.query_map([], |row| {
            Ok(Folder {
                id: row.get(0)?,
                parent_id: row.get(1)?,
                name: row.get(2)?,
            })
        })?;
        folders.collect()
    }

    pub fn create_folder(&self, parent_id: Option<i64>, name: &str) -> Result<i64> {
        self.conn.execute(
            "INSERT INTO folders (parent_id, name) VALUES (?1, ?2)",
            params![parent_id, name],
        )?;
        Ok(self.conn.last_insert_rowid())
    }

    pub fn rename_folder(&self, id: i64, name: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE folders SET name = ?2 WHERE id = ?1",
            params![id, name],
        )?;
        Ok(())
    }

    /// Does nothing if `parent_id` is the folder itself or inside it.
    pub fn move_folder(&self, id: i64, parent_id: Option<i64>) -> Result<()> {
        self.conn.execute(
            &format!(
                "{SUBTREE} UPDATE folders SET parent_id = ?2
                 WHERE id = ?1 AND (?2 IS NULL OR ?2 NOT IN (SELECT id FROM tree))"
            ),
            params![id, parent_id],
        )?;
        Ok(())
    }

    /// Removes the folder and its subfolders. Their snippets go to the trash.
    pub fn delete_folder(&mut self, id: i64) -> Result<()> {
        let tx = self.conn.transaction()?;
        tx.execute(
            &format!(
                "{SUBTREE} UPDATE snippets SET deleted_at = coalesce(deleted_at, ?2)
                 WHERE folder_id IN (SELECT id FROM tree)"
            ),
            params![id, now()],
        )?;
        tx.execute("DELETE FROM folders WHERE id = ?1", [id])?;
        tx.commit()
    }

    // Snippets

    pub fn create(&self, folder_id: Option<i64>) -> Result<i64> {
        self.conn.execute(
            "INSERT INTO snippets (folder_id, updated_at) VALUES (?1, ?2)",
            params![folder_id, now()],
        )?;
        Ok(self.conn.last_insert_rowid())
    }

    pub fn duplicate(&mut self, id: i64) -> Result<i64> {
        let tx = self.conn.transaction()?;
        tx.execute(
            "INSERT INTO snippets (folder_id, title, language, body, notes, secret, updated_at)
             SELECT folder_id, trim(title || ' copy'), language, body, notes, secret, ?2
             FROM snippets WHERE id = ?1",
            params![id, now()],
        )?;
        let copy = tx.last_insert_rowid();
        tx.execute(
            "INSERT INTO snippet_tags SELECT ?2, tag FROM snippet_tags WHERE snippet_id = ?1",
            [id, copy],
        )?;
        tx.commit()?;
        Ok(copy)
    }

    pub fn snippet(&self, id: i64) -> Result<Snippet> {
        self.conn.query_row(
            &format!("SELECT {ROW}, s.body FROM snippets s WHERE s.id = ?1"),
            [id],
            |row| {
                Ok(Snippet {
                    row: to_row(row)?,
                    body: row.get(12)?,
                })
            },
        )
    }

    pub fn update(&mut self, id: i64, patch: &Patch) -> Result<()> {
        self.update_at(id, patch, now())
    }

    fn update_at(&mut self, id: i64, patch: &Patch, now: i64) -> Result<()> {
        let tx = self.conn.transaction()?;
        if patch.title.is_some() || patch.language.is_some() || patch.body.is_some() {
            let edited: i64 =
                tx.query_row("SELECT updated_at FROM snippets WHERE id = ?1", [id], |r| {
                    r.get(0)
                })?;
            if now - edited > PAUSE_MS {
                save_version(&tx, id)?;
            }
            tx.execute(
                "UPDATE snippets SET title = coalesce(?2, title), language = coalesce(?3, language),
                    body = coalesce(?4, body), updated_at = ?5 WHERE id = ?1",
                params![id, patch.title, patch.language, patch.body, now],
            )?;
        }
        tx.execute(
            "UPDATE snippets SET favourite = coalesce(?2, favourite), secret = coalesce(?3, secret)
             WHERE id = ?1",
            params![id, patch.favourite, patch.secret],
        )?;
        if let Some(notes) = &patch.notes {
            tx.execute(
                "UPDATE snippets SET notes = ?2 WHERE id = ?1",
                params![id, notes],
            )?;
        }
        if let Some(tags) = &patch.tags {
            tx.execute("DELETE FROM snippet_tags WHERE snippet_id = ?1", [id])?;
            for tag in tags.iter().map(|tag| tag.trim()).filter(|t| !t.is_empty()) {
                tx.execute(
                    "INSERT OR IGNORE INTO snippet_tags VALUES (?1, ?2)",
                    params![id, tag],
                )?;
            }
        }
        tx.commit()
    }

    /// Does the same thing to every snippet in `ids`, or to none if that fails.
    pub fn change(&mut self, ids: &[i64], change: &Change) -> Result<()> {
        let tx = self.conn.transaction()?;
        for id in ids {
            match change {
                Change::Move { folder } => tx.execute(
                    "UPDATE snippets SET folder_id = ?2 WHERE id = ?1",
                    params![id, folder],
                )?,
                Change::Favourite { on } => tx.execute(
                    "UPDATE snippets SET favourite = ?2 WHERE id = ?1",
                    params![id, on],
                )?,
                Change::Tag { name } => tx.execute(
                    "INSERT OR IGNORE INTO snippet_tags VALUES (?1, ?2)",
                    params![id, name.trim()],
                )?,
                Change::Trash => tx.execute(
                    "UPDATE snippets SET deleted_at = ?2 WHERE id = ?1",
                    params![id, now()],
                )?,
                Change::Restore => {
                    tx.execute("UPDATE snippets SET deleted_at = NULL WHERE id = ?1", [id])?
                }
                Change::Purge => tx.execute(
                    "DELETE FROM snippets WHERE deleted_at IS NOT NULL AND id = ?1",
                    [id],
                )?,
            };
        }
        tx.commit()
    }

    pub fn empty_trash(&self) -> Result<()> {
        self.conn
            .execute("DELETE FROM snippets WHERE deleted_at IS NOT NULL", [])?;
        Ok(())
    }

    pub fn mark_used(&self, id: i64) -> Result<()> {
        self.mark_used_at(id, now())
    }

    fn mark_used_at(&self, id: i64, now: i64) -> Result<()> {
        let query = "SELECT use_rank FROM snippets WHERE id = ?1";
        let rank: f64 = self.conn.query_row(query, [id], |row| row.get(0))?;
        self.conn.execute(
            "UPDATE snippets SET used_at = ?2, use_rank = ?3 WHERE id = ?1",
            params![id, now, rank_after_use(rank, now)],
        )?;
        Ok(())
    }

    pub fn tags(&self) -> Result<Vec<Tag>> {
        let mut list = self.conn.prepare_cached(
            "SELECT tag, count(*) FROM snippet_tags
             WHERE snippet_id NOT IN (SELECT id FROM snippets WHERE deleted_at IS NOT NULL)
             GROUP BY tag ORDER BY tag",
        )?;
        let tags = list.query_map([], |row| {
            Ok(Tag {
                name: row.get(0)?,
                count: row.get(1)?,
            })
        })?;
        tags.collect()
    }

    /// Snippets in `filter` that match every word of `query`. A word can be anywhere in the title,
    /// notes or body, or start a tag or language; `#word` matches only tags.
    pub fn find(&self, filter: &Filter, query: &str, limit: u32) -> Result<Vec<SnippetRow>> {
        let mut values: Vec<Value> = Vec::new();
        let mut add = |value: Value| {
            values.push(value);
            format!("?{}", values.len())
        };

        let mut wheres = vec![match filter {
            Filter::Trash => "s.deleted_at IS NOT NULL".to_string(),
            _ => "s.deleted_at IS NULL".to_string(),
        }];
        match filter {
            Filter::Favourites => wheres.push("s.favourite".into()),
            Filter::Folder { id } => {
                // SUBTREE uses ?1, and this is the first value.
                add(Value::Integer(*id));
                wheres.push(format!("s.folder_id IN ({SUBTREE} SELECT id FROM tree)"));
            }
            Filter::Tag { name } => {
                let name = add(Value::Text(name.clone()));
                wheres.push(format!(
                    "s.id IN (SELECT snippet_id FROM snippet_tags WHERE tag = {name})"
                ));
            }
            Filter::All | Filter::Recent | Filter::Trash => {}
        }

        for word in query.split_whitespace() {
            if let Some(tag) = word.strip_prefix('#') {
                let tag = add(Value::Text(format!("{}%", escape_like(tag))));
                wheres.push(tag_starts_with(&tag));
                continue;
            }
            let starts = add(Value::Text(format!("{}%", escape_like(word))));
            // The index holds runs of three characters, so shorter words only search titles.
            let contains = if word.chars().count() >= 3 {
                let phrase = add(Value::Text(format!("\"{}\"", word.replace('"', "\"\""))));
                format!(
                    "s.id IN (SELECT rowid FROM snippets_fts WHERE snippets_fts MATCH {phrase})"
                )
            } else {
                let anywhere = add(Value::Text(format!("%{}%", escape_like(word))));
                format!("s.title LIKE {anywhere} ESCAPE '\\'")
            };
            wheres.push(format!(
                "({contains} OR s.language LIKE {starts} ESCAPE '\\' OR {})",
                tag_starts_with(&starts)
            ));
        }

        let recent = "max(coalesce(s.used_at, 0), s.updated_at) DESC";
        let order = if !query.trim().is_empty() {
            let title = escape_like(query.trim());
            let starts = add(Value::Text(format!("{title}%")));
            let anywhere = add(Value::Text(format!("%{title}%")));
            // An edit counts like one use, so that a new snippet isn't below everything else.
            format!(
                "s.title LIKE {starts} ESCAPE '\\' DESC, s.title LIKE {anywhere} ESCAPE '\\' DESC,
                 s.favourite DESC, max(s.use_rank, s.updated_at / {HALF_LIFE_MS:.1}) DESC"
            )
        } else {
            match filter {
                Filter::Recent => recent.to_string(),
                Filter::Trash => "s.deleted_at DESC".to_string(),
                _ => "s.updated_at DESC".to_string(),
            }
        };

        let limit = add(Value::Integer(limit.into()));
        // Left to choose, SQLite reads whole snippets for most of these, which is far slower.
        let mut find = self.conn.prepare_cached(&format!(
            "SELECT {ROW} FROM snippets s INDEXED BY snippets_list
             WHERE {} ORDER BY {order}, s.id DESC LIMIT {limit}",
            wheres.join(" AND ")
        ))?;
        let rows = find.query_map(params_from_iter(values), to_row)?;
        rows.collect()
    }

    // History

    /// Keeps the snippet as it is now, unless the newest version is already the same.
    pub fn checkpoint(&self, id: i64) -> Result<()> {
        save_version(&self.conn, id)
    }

    /// Newest first.
    pub fn versions(&self, snippet_id: i64) -> Result<Vec<Version>> {
        let mut list = self.conn.prepare_cached(
            "SELECT id, title, language, body, saved_at FROM versions
             WHERE snippet_id = ?1 ORDER BY id DESC",
        )?;
        let versions = list.query_map([snippet_id], |row| {
            Ok(Version {
                id: row.get(0)?,
                title: row.get(1)?,
                language: row.get(2)?,
                body: row.get(3)?,
                saved_at: row.get(4)?,
            })
        })?;
        versions.collect()
    }

    /// Puts an old version back. What it replaces is kept as a version too.
    pub fn restore_version(&mut self, version_id: i64) -> Result<()> {
        let tx = self.conn.transaction()?;
        let id: i64 = tx.query_row(
            "SELECT snippet_id FROM versions WHERE id = ?1",
            [version_id],
            |row| row.get(0),
        )?;
        save_version(&tx, id)?;
        tx.execute(
            "UPDATE snippets SET (title, language, body, updated_at) =
                (SELECT title, language, body, ?2 FROM versions WHERE id = ?1)
             WHERE id = (SELECT snippet_id FROM versions WHERE id = ?1)",
            params![version_id, now()],
        )?;
        save_version(&tx, id)?;
        tx.commit()
    }

    pub fn clear_history(&self, snippet_id: i64) -> Result<()> {
        self.conn
            .execute("DELETE FROM versions WHERE snippet_id = ?1", [snippet_id])?;
        Ok(())
    }
}

/// How much a snippet is used, as one number that only changes when it is used. It is the base-2
/// logarithm of all its uses added up, each worth twice as much as one a half-life earlier. So the
/// order between two snippets stays right as time goes by, without updating either.
fn rank_after_use(rank: f64, now: i64) -> f64 {
    let now = now as f64 / HALF_LIFE_MS;
    now + (rank - now).exp2().ln_1p() / std::f64::consts::LN_2
}

fn save_version(conn: &Connection, id: i64) -> Result<()> {
    conn.execute(
        "INSERT INTO versions (snippet_id, title, language, body, saved_at)
         SELECT s.id, s.title, s.language, s.body, s.updated_at FROM snippets s
         WHERE s.id = ?1 AND s.body <> '' AND NOT EXISTS (
            SELECT 1 FROM versions v
            WHERE v.id = (SELECT max(id) FROM versions WHERE snippet_id = s.id)
              AND v.title = s.title AND v.language = s.language AND v.body = s.body
         )",
        [id],
    )?;
    Ok(())
}

fn to_row(row: &Row) -> Result<SnippetRow> {
    let secret = row.get(5)?;
    let start: String = row.get(9)?;
    let first_line = start.lines().next().map(str::trim);
    let tags: Option<String> = row.get(11)?;
    Ok(SnippetRow {
        id: row.get(0)?,
        folder_id: row.get(1)?,
        title: row.get(2)?,
        language: row.get(3)?,
        favourite: row.get(4)?,
        secret,
        updated_at: row.get(6)?,
        used_at: row.get(7)?,
        deleted_at: row.get(8)?,
        preview: first_line.filter(|_| !secret).unwrap_or_default().into(),
        notes: row.get(10)?,
        tags: tags.map_or_else(Vec::new, |t| t.split('\u{1f}').map(Into::into).collect()),
    })
}

fn tag_starts_with(value: &str) -> String {
    format!(
        "EXISTS (SELECT 1 FROM snippet_tags t WHERE t.snippet_id = s.id
                 AND t.tag LIKE {value} ESCAPE '\\')"
    )
}

fn escape_like(text: &str) -> String {
    text.replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_")
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::{fs, path::PathBuf, time::Instant};

    pub const KEY: Key = [7; 32];
    const SECRET: &str = "sk_test_do_not_leak_me";

    pub fn fresh_dir(name: &str) -> PathBuf {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target/test-vaults")
            .join(name);
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn vault(name: &str) -> Vault {
        Vault::open(&fresh_dir(name).join("vault.db"), &KEY).unwrap()
    }

    pub fn add(vault: &mut Vault, folder: Option<i64>, title: &str, body: &str) -> i64 {
        let id = vault.create(folder).unwrap();
        vault.update(id, &text(title, body)).unwrap();
        id
    }

    /// Adds `count` ordinary-looking snippets in folders, with tags. They are the same every time.
    pub fn fill(vault: &mut Vault, count: u32) {
        const WORDS: &str = "const return await fetch response user index value handler timeout \
            config server request token buffer stream parse render select update insert where join \
            order group class public static void string number boolean array object promise async \
            import export default function component state effect context reducer cache retry queue \
            worker thread mutex channel socket header cookie session route query schema migrate";
        const LANGUAGES: [&str; 7] = ["TypeScript", "Python", "Rust", "SQL", "Shell", "CSS", ""];
        let words: Vec<&str> = WORDS.split_whitespace().collect();
        let mut seed = 1u32;
        let mut pick = |below: u32| {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (seed >> 8) % below
        };
        // Saving each one safely to the disk would take minutes, and this data doesn't matter.
        vault
            .conn
            .execute_batch("PRAGMA synchronous = OFF;")
            .unwrap();

        let mut folders = Vec::new();
        for number in 0..40u32 {
            let parent = (number >= 10).then(|| folders[pick(10) as usize]);
            folders.push(
                vault
                    .create_folder(parent, &format!("Folder {number}"))
                    .unwrap(),
            );
        }
        for number in 0..count {
            let mut line = |length: u32| {
                let line: Vec<&str> = (0..length)
                    .map(|_| words[pick(words.len() as u32) as usize])
                    .collect();
                line.join(" ")
            };
            let title = format!("{} {number}", line(3));
            let lines: Vec<String> = (0..3 + number % 38).map(|_| line(6)).collect();
            let patch = Patch {
                language: Some(LANGUAGES[number as usize % LANGUAGES.len()].into()),
                favourite: Some(number % 50 == 0),
                secret: Some(number % 100 == 0),
                tags: Some(vec![line(1), line(1)]),
                ..text(&title, &lines.join("\n"))
            };
            let folder = folders[pick(40) as usize];
            let id = vault.create(Some(folder)).unwrap();
            vault.update(id, &patch).unwrap();
        }
    }

    fn text(title: &str, body: &str) -> Patch {
        Patch {
            title: Some(title.into()),
            body: Some(body.into()),
            ..Patch::default()
        }
    }

    fn body(text: &str) -> Patch {
        Patch {
            body: Some(text.into()),
            ..Patch::default()
        }
    }

    fn notes(text: &str) -> Patch {
        Patch {
            notes: Some(text.into()),
            ..Patch::default()
        }
    }

    fn titles(vault: &Vault, filter: Filter, query: &str) -> Vec<String> {
        let rows = vault.find(&filter, query, 100).unwrap();
        rows.into_iter().map(|row| row.title).collect()
    }

    fn history(vault: &Vault, id: i64) -> Vec<String> {
        let versions = vault.versions(id).unwrap();
        versions.into_iter().map(|version| version.body).collect()
    }

    #[test]
    fn opens_with_the_right_key_only() {
        let path = fresh_dir("keys").join("vault.db");
        add(
            &mut Vault::open(&path, &KEY).unwrap(),
            None,
            "Stripe",
            SECRET,
        );

        assert!(Vault::open(&path, &[8; 32]).is_err());
        assert!(!Vault::check(&path, &[8; 32]));
        assert!(Vault::check(&path, &KEY));
        let vault = Vault::open(&path, &KEY).unwrap();
        assert_eq!(titles(&vault, Filter::All, "do_not_leak"), ["Stripe"]);
    }

    #[test]
    fn nothing_readable_reaches_the_disk() {
        let dir = fresh_dir("plaintext");
        let mut vault = Vault::open(&dir.join("vault.db"), &KEY).unwrap();
        let id = add(&mut vault, None, "Stripe", SECRET);
        vault.checkpoint(id).unwrap();

        // Checked while open, so the write-ahead log is still there and gets checked too.
        let mut names = Vec::new();
        for file in fs::read_dir(&dir).unwrap() {
            let file = file.unwrap();
            let bytes = fs::read(file.path()).unwrap();
            for needle in [SECRET, "Stripe", "SQLite format 3", "CREATE TABLE"] {
                let found = bytes.windows(needle.len()).any(|w| w == needle.as_bytes());
                assert!(!found, "{needle:?} is readable in {:?}", file.file_name());
            }
            names.push(file.file_name().into_string().unwrap());
        }
        assert!(names.iter().any(|n| n.ends_with("-wal")), "{names:?}");
    }

    #[test]
    fn finds_by_text_tag_and_language() {
        let mut vault = vault("search");
        let debounce = add(&mut vault, None, "Debounce", "clearTimeout(timer)");
        add(&mut vault, None, "Quote", r#"say("hi") 100%_done"#);
        let patch = Patch {
            tags: Some(vec![
                "Hooks".into(),
                " hooks ".into(),
                "".into(),
                "ui".into(),
            ]),
            language: Some("TypeScript".into()),
            ..Patch::default()
        };
        vault.update(debounce, &patch).unwrap();

        for query in [
            "earTimeo",
            "debounce timer",
            "De",
            "#hoo",
            "hooks",
            "typescr",
            "ui",
        ] {
            assert_eq!(titles(&vault, Filter::All, query), ["Debounce"], "{query}");
        }
        for query in [r#"("hi")"#, "100%_done", "qu"] {
            assert_eq!(titles(&vault, Filter::All, query), ["Quote"], "{query}");
        }
        for query in ["nowhere", "debounce nowhere", "#debounce", "%", "_"] {
            assert!(titles(&vault, Filter::All, query).is_empty(), "{query}");
        }
        assert_eq!(vault.snippet(debounce).unwrap().row.tags, ["Hooks", "ui"]);
        let tag = Filter::Tag {
            name: "HOOKS".into(),
        };
        assert_eq!(titles(&vault, tag, ""), ["Debounce"]);

        vault.update(debounce, &text("Throttle", "other")).unwrap();
        assert!(titles(&vault, Filter::All, "earTimeo").is_empty());
        assert_eq!(titles(&vault, Filter::All, "thrott"), ["Throttle"]);
    }

    #[test]
    fn listing_does_not_read_whole_snippets() {
        let mut vault = vault("long");
        let long = "some code ".repeat(20_000);
        for _ in 0..40 {
            add(&mut vault, None, "Long", &long);
        }
        let start = Instant::now();
        let query = "SELECT sum(length(body)) FROM snippets";
        let read = |row: &Row| row.get::<_, i64>(0);
        vault.conn.query_row(query, [], read).unwrap();
        let reading_all = start.elapsed();

        let start = Instant::now();
        assert_eq!(titles(&vault, Filter::Recent, "lo").len(), 40);
        let listing = start.elapsed();
        assert!(listing * 5 < reading_all, "{listing:?}, {reading_all:?}");
    }

    #[test]
    fn upgrades_a_vault_from_the_first_version() {
        let path = fresh_dir("upgrade").join("vault.db");
        {
            let conn = Connection::open(&path).unwrap();
            let _ = unlock(&conn, &KEY);
            conn.execute_batch(MIGRATIONS[0]).unwrap();
            conn.execute_batch(
                "INSERT INTO snippets (title, body, updated_at) VALUES ('Old', '\n\n  kept', 5);
                 INSERT INTO snippets (title, body, updated_at, used_at)
                 VALUES ('Used', 'kept', 5, 9);
                 PRAGMA user_version = 1;",
            )
            .unwrap();
        }
        let mut vault = Vault::open(&path, &KEY).unwrap();
        let rows = vault.find(&Filter::All, "kept", 10).unwrap();
        assert_eq!(titles(&vault, Filter::All, "kept"), ["Used", "Old"]);
        assert_eq!((&*rows[1].title, &*rows[1].preview), ("Old", "kept"));

        // The search index was made again, and still follows changes.
        let old = rows[1].id;
        vault.update(old, &body("something else")).unwrap();
        vault.update(old, &notes("For the printer")).unwrap();
        assert_eq!(titles(&vault, Filter::All, "kept"), ["Used"]);
        assert_eq!(titles(&vault, Filter::All, "printer"), ["Old"]);
    }

    #[test]
    fn notes_are_found_and_copied_along() {
        let mut vault = vault("notes");
        let id = add(&mut vault, None, "Key", "x");
        vault.update(id, &notes("Weather station")).unwrap();
        assert_eq!(titles(&vault, Filter::All, "weather"), ["Key"]);
        let copy = vault.duplicate(id).unwrap();
        assert_eq!(vault.snippet(copy).unwrap().row.notes, "Weather station");
        vault.update(id, &notes("")).unwrap();
        assert_eq!(titles(&vault, Filter::All, "weather"), ["Key copy"]);
    }

    #[test]
    fn what_is_used_often_comes_first() {
        const DAY: i64 = 24 * 60 * 60 * 1000;
        let mut vault = vault("use");
        let now = now();
        let mut used = |title: &str, days_ago: &[i64]| {
            let id = add(&mut vault, None, title, "docker");
            vault
                .update_at(id, &body("docker"), now - 400 * DAY)
                .unwrap();
            for days in days_ago {
                vault.mark_used_at(id, now - days * DAY).unwrap();
            }
        };
        used("Never", &[]);
        used("Once, today", &[0]);
        used("Often, last month", &[24, 23, 22, 21, 20]);
        used("Often, last year", &[304, 303, 302, 301, 300]);
        assert_eq!(
            titles(&vault, Filter::All, "docker"),
            [
                "Often, last month",
                "Once, today",
                "Often, last year",
                "Never"
            ]
        );
        add(&mut vault, None, "Docker", "x");
        assert_eq!(titles(&vault, Filter::All, "docker")[0], "Docker");
    }

    #[test]
    fn changes_several_at_once() {
        let mut vault = vault("several");
        let folder = vault.create_folder(None, "web").unwrap();
        let ids = ["a", "b", "c"].map(|title| add(&mut vault, None, title, "x"));
        let two = &ids[..2];

        vault
            .change(
                two,
                &Change::Move {
                    folder: Some(folder),
                },
            )
            .unwrap();
        assert_eq!(titles(&vault, Filter::Folder { id: folder }, "").len(), 2);
        // The same tag in other letters is not added twice.
        for name in ["ui", " UI "] {
            vault
                .change(two, &Change::Tag { name: name.into() })
                .unwrap();
        }
        assert_eq!(
            vault.tags().unwrap(),
            [Tag {
                name: "ui".into(),
                count: 2
            }]
        );
        vault.change(two, &Change::Favourite { on: true }).unwrap();
        assert_eq!(titles(&vault, Filter::Favourites, "").len(), 2);

        // Only what is in the trash can be deleted forever.
        vault.change(&ids, &Change::Purge).unwrap();
        vault.change(two, &Change::Trash).unwrap();
        assert_eq!(titles(&vault, Filter::All, ""), ["c"]);
        vault.change(&ids[..1], &Change::Restore).unwrap();
        vault.change(&ids, &Change::Purge).unwrap();
        assert_eq!(titles(&vault, Filter::All, "").len(), 2);

        // One that can't be changed means that none are.
        let nowhere = Change::Move { folder: Some(999) };
        assert!(vault.change(&ids, &nowhere).is_err());
        assert_eq!(titles(&vault, Filter::Folder { id: folder }, ""), ["a"]);
    }

    #[test]
    fn title_matches_come_first() {
        let mut vault = vault("ranking");
        add(&mut vault, None, "Fetch data", "x");
        add(&mut vault, None, "Retry a fetch", "x");
        add(&mut vault, None, "Other", "fetch");
        assert_eq!(
            titles(&vault, Filter::All, "fetch"),
            ["Fetch data", "Retry a fetch", "Other"]
        );
    }

    #[test]
    fn secret_snippets_have_no_preview() {
        let mut vault = vault("secret");
        let id = add(&mut vault, None, "Key", "\n\n  first line\nsecond");
        assert_eq!(vault.snippet(id).unwrap().row.preview, "first line");
        let secret = Patch {
            secret: Some(true),
            ..Patch::default()
        };
        vault.update(id, &secret).unwrap();
        assert_eq!(vault.snippet(id).unwrap().row.preview, "");
    }

    #[test]
    fn folders_nest_move_and_empty_into_the_trash() {
        let mut vault = vault("folders");
        let web = vault.create_folder(None, "web").unwrap();
        let react = vault.create_folder(Some(web), "react").unwrap();
        add(&mut vault, Some(react), "Hook", "x");
        assert_eq!(titles(&vault, Filter::Folder { id: web }, ""), ["Hook"]);

        // A folder can't go inside itself.
        vault.move_folder(web, Some(react)).unwrap();
        vault.move_folder(web, Some(web)).unwrap();
        assert_eq!(vault.folders().unwrap()[1].parent_id, None);
        vault.move_folder(react, None).unwrap();
        assert!(vault
            .folders()
            .unwrap()
            .iter()
            .all(|f| f.parent_id.is_none()));
        vault.move_folder(react, Some(web)).unwrap();

        vault.delete_folder(web).unwrap();
        assert!(vault.folders().unwrap().is_empty());
        assert!(titles(&vault, Filter::All, "").is_empty());
        let trashed = vault.find(&Filter::Trash, "", 10).unwrap();
        assert_eq!(trashed[0].folder_id, None);

        vault.change(&[trashed[0].id], &Change::Restore).unwrap();
        vault.empty_trash().unwrap();
        assert_eq!(titles(&vault, Filter::All, ""), ["Hook"]);
    }

    #[test]
    fn history_keeps_what_was_there_before_a_pause() {
        let mut vault = vault("history");
        let id = add(&mut vault, None, "Note", "one");
        let start = now();
        vault
            .update_at(id, &body("one two"), start + 1_000)
            .unwrap();
        assert!(history(&vault, id).is_empty(), "still typing");

        let later = start + 1_000 + PAUSE_MS + 1;
        vault.update_at(id, &body("three"), later).unwrap();
        assert_eq!(history(&vault, id), ["one two"]);

        vault.checkpoint(id).unwrap();
        vault.checkpoint(id).unwrap();
        assert_eq!(history(&vault, id), ["three", "one two"]);
    }

    #[test]
    fn restoring_a_version_loses_nothing() {
        let mut vault = vault("restore");
        let id = add(&mut vault, None, "Note", "old");
        vault.checkpoint(id).unwrap();
        vault.update(id, &body("new, never checkpointed")).unwrap();
        let old = vault.versions(id).unwrap()[0].id;

        vault.restore_version(old).unwrap();
        assert_eq!(vault.snippet(id).unwrap().body, "old");
        assert_eq!(
            history(&vault, id),
            ["old", "new, never checkpointed", "old"]
        );

        vault.clear_history(id).unwrap();
        assert!(history(&vault, id).is_empty());
        assert_eq!(vault.snippet(id).unwrap().body, "old");
    }
}
