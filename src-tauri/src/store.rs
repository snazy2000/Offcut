//! Where the vault lives on disk: opening, unlocking, backing up and restoring it.

use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::Mutex,
};

use crate::{
    key::{self, Key},
    vault::{now, Vault},
};

pub const DAY_MS: i64 = 24 * 60 * 60 * 1000;
const BACKUPS_KEPT: usize = 14;

/// What commands answer while the vault is waiting for its recovery key.
pub const LOCKED: &str = "locked";

pub struct Store {
    dir: PathBuf,
    open: Mutex<Option<(Vault, Key)>>,
    /// Held during a backup, so that there is only one at a time.
    backing_up: Mutex<()>,
}

impl Store {
    /// Opens the vault in `dir`, or makes one if there is none. If this Windows account can't read
    /// the key, the store starts locked and needs the recovery key.
    pub fn start(dir: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(&dir).map_err(text)?;
        let store = Self {
            dir,
            open: Mutex::new(None),
            backing_up: Mutex::new(()),
        };
        let saved = fs::read(store.key_path())
            .ok()
            .and_then(|bytes| key::unprotect(&bytes));
        let key = match saved {
            Some(key) => key,
            None if store.vault_path().exists() => return Ok(store),
            None => {
                let key = key::generate();
                store.save_key(&key)?;
                key
            }
        };
        if let Ok(vault) = Vault::open(&store.vault_path(), &key) {
            *store.open.lock().unwrap() = Some((vault, key));
        }
        Ok(store)
    }

    fn vault_path(&self) -> PathBuf {
        self.dir.join("snippets.db")
    }

    fn key_path(&self) -> PathBuf {
        self.dir.join("key.bin")
    }

    fn save_key(&self, key: &Key) -> Result<(), String> {
        let protected = key::protect(key).map_err(text)?;
        replace_file(&self.key_path(), |path| fs::write(path, protected)).map_err(text)
    }

    pub fn is_open(&self) -> bool {
        self.open.lock().unwrap().is_some()
    }

    pub fn with<T>(
        &self,
        work: impl FnOnce(&mut Vault) -> rusqlite::Result<T>,
    ) -> Result<T, String> {
        match self.open.lock().unwrap().as_mut() {
            Some((vault, _)) => work(vault).map_err(text),
            None => Err(LOCKED.into()),
        }
    }

    pub fn recovery_key(&self) -> Result<String, String> {
        match self.open.lock().unwrap().as_ref() {
            Some((_, key)) => Ok(key::to_recovery(key)),
            None => Err(LOCKED.into()),
        }
    }

    pub fn unlock(&self, recovery: &str) -> Result<(), String> {
        let key = parse_recovery(recovery)?;
        let mut open = self.open.lock().unwrap();
        let vault = Vault::open(&self.vault_path(), &key)
            .map_err(|_| "That recovery key doesn't open this vault.")?;
        self.save_key(&key)?;
        *open = Some((vault, key));
        Ok(())
    }

    fn backup_dir(&self, vault: &Vault) -> PathBuf {
        match vault.setting("backup_dir") {
            Ok(Some(dir)) if !dir.is_empty() => dir.into(),
            _ => self.default_backup_dir(),
        }
    }

    pub fn default_backup_dir(&self) -> PathBuf {
        self.dir.join("backups")
    }

    /// Writes today's backup, checks that it opens, and removes the oldest ones.
    pub fn back_up(&self) -> Result<PathBuf, String> {
        let _only_one = self.backing_up.lock().unwrap();
        let (dir, today) = self.with(|vault| Ok((self.backup_dir(vault), vault.today()?)))?;
        fs::create_dir_all(&dir).map_err(text)?;
        let path = dir.join(format!("snippets-{today}.db"));

        replace_file(&path, |copy| {
            let key = self.copy_vault(copy)?;
            // Takes the longest, so the vault can be used again meanwhile.
            if Vault::check(copy, &key) {
                Ok(())
            } else {
                Err(io::Error::other("The backup could not be read back."))
            }
        })
        .map_err(text)?;

        self.with(|vault| vault.set_setting("last_backup", &now().to_string()))?;
        remove_old_backups(&dir).map_err(text)?;
        Ok(path)
    }

    /// Copies the vault while nothing can change it. Answers the key it is encrypted with.
    fn copy_vault(&self, copy: &Path) -> io::Result<Key> {
        let open = self.open.lock().unwrap();
        let (vault, key) = open.as_ref().ok_or(io::Error::other(LOCKED))?;
        vault.flush().map_err(io::Error::other)?;
        fs::copy(self.vault_path(), copy)?;
        Ok(*key)
    }

    pub fn back_up_if_due(&self) {
        let last = self.with(|vault| vault.setting("last_backup"));
        let last = last.ok().flatten().and_then(|time| time.parse().ok());
        if self.is_open() && now() - last.unwrap_or(0) >= DAY_MS {
            // The settings page shows when the last backup worked.
            let _ = self.back_up();
        }
    }

    /// Replaces the vault with a backup, keeping the replaced one next to it. `recovery` is only
    /// needed for a backup made with another key.
    pub fn restore(&self, backup: &Path, recovery: &str) -> Result<(), String> {
        let mut open = self.open.lock().unwrap();
        let key = if recovery.trim().is_empty() {
            let current = open.as_ref().map(|(_, key)| *key);
            current.filter(|key| Vault::check(backup, key))
        } else {
            Some(parse_recovery(recovery)?).filter(|key| Vault::check(backup, key))
        };
        let key = key.ok_or("This backup needs its own recovery key, or it is damaged.")?;

        let path = self.vault_path();
        let incoming = self.dir.join("incoming.db");
        fs::copy(backup, &incoming).map_err(text)?;
        if let Some((vault, _)) = open.take() {
            vault.flush().map_err(text)?;
        }
        if path.exists() {
            let old = self.dir.join(format!("replaced-{}.db", now()));
            fs::rename(&path, old).map_err(text)?;
        }
        // A leftover log belongs to the replaced vault and must not be applied to this one.
        for log in ["snippets.db-wal", "snippets.db-shm"] {
            let _ = fs::remove_file(self.dir.join(log));
        }
        fs::rename(&incoming, &path).map_err(text)?;
        self.save_key(&key)?;
        *open = Some((Vault::open(&path, &key).map_err(text)?, key));
        Ok(())
    }
}

fn text(error: impl ToString) -> String {
    error.to_string()
}

fn parse_recovery(recovery: &str) -> Result<Key, String> {
    key::from_recovery(recovery)
        .ok_or_else(|| "That recovery key has a typo in it. Please check it again.".into())
}

/// Writes next to `path` first, so a failure never leaves a half-written file behind.
fn replace_file(path: &Path, write: impl FnOnce(&Path) -> io::Result<()>) -> io::Result<()> {
    let partial = path.with_extension("partial");
    let result = write(&partial).and_then(|()| fs::rename(&partial, path));
    if result.is_err() {
        let _ = fs::remove_file(&partial);
    }
    result
}

fn remove_old_backups(dir: &Path) -> io::Result<()> {
    let names = fs::read_dir(dir)?.filter_map(|entry| entry.ok()?.file_name().into_string().ok());
    let (mut backups, others): (Vec<_>, Vec<_>) = names.partition(|name| is_backup_name(name));
    for name in others.iter().filter(|name| is_leftover(name)) {
        let _ = fs::remove_file(dir.join(name));
    }
    // The dates in the names sort by age.
    backups.sort_unstable_by(|a, b| b.cmp(a));
    for name in backups.iter().skip(BACKUPS_KEPT) {
        fs::remove_file(dir.join(name))?;
    }
    Ok(())
}

/// What SQLite leaves behind after checking a backup, such as `snippets-2026-12-31.partial-wal`.
fn is_leftover(name: &str) -> bool {
    ["-wal", "-shm"]
        .iter()
        .filter_map(|end| name.strip_suffix(end)?.strip_suffix(".partial"))
        .any(|name| is_backup_name(&format!("{name}.db")))
}

/// Exactly `snippets-2026-12-31.db`, so that no other file in the folder is ever removed.
fn is_backup_name(name: &str) -> bool {
    let date = name
        .strip_prefix("snippets-")
        .and_then(|rest| rest.strip_suffix(".db"));
    date.is_some_and(|date| {
        date.len() == 10
            && date.char_indices().all(|(index, c)| match index {
                4 | 7 => c == '-',
                _ => c.is_ascii_digit(),
            })
    })
}

#[cfg(test)]
mod tests {
    use std::time::Instant;

    use super::*;
    use crate::vault::{
        tests::{add, fill, fresh_dir},
        Filter,
    };

    fn titles(store: &Store) -> Vec<String> {
        let rows = store.with(|vault| vault.find(&Filter::All, "", 10));
        rows.unwrap().into_iter().map(|row| row.title).collect()
    }

    fn add_to(store: &Store, title: &str) {
        store
            .with(|vault| {
                add(vault, None, title, "x");
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn reopens_by_itself_and_unlocks_on_another_pc() {
        let dir = fresh_dir("store");
        let store = Store::start(dir.clone()).unwrap();
        add_to(&store, "Mine");
        let recovery = store.recovery_key().unwrap();
        drop(store);
        assert_eq!(titles(&Store::start(dir.clone()).unwrap()), ["Mine"]);

        // On another PC, Windows can't read the key file.
        fs::write(dir.join("key.bin"), b"not readable here").unwrap();
        let store = Store::start(dir.clone()).unwrap();
        assert_eq!(store.with(|vault| vault.tags()).unwrap_err(), LOCKED);
        assert!(store.unlock("nonsense").is_err());
        assert!(store.unlock(&key::to_recovery(&[1; 32])).is_err());
        assert!(!store.is_open());
        store.unlock(&recovery).unwrap();
        assert_eq!(titles(&store), ["Mine"]);
        drop(store);
        assert!(Store::start(dir).unwrap().is_open(), "remembers the key");
    }

    /// Not run by default. `scripts\\build.ps1 -Big` runs it, and leaves a big vault to try out.
    #[test]
    #[ignore]
    fn times_a_big_vault() {
        let store = Store::start(fresh_dir("big")).unwrap();
        let start = Instant::now();
        store
            .with(|vault| {
                fill(vault, 5_000);
                Ok(())
            })
            .unwrap();
        println!("made 5000 snippets in {} ms", start.elapsed().as_millis());

        let time = |what: &str, work: &dyn Fn(&mut Vault) -> usize| {
            let mut times = Vec::new();
            let mut count = 0;
            for _ in 0..7 {
                let start = Instant::now();
                store
                    .with(|vault| {
                        count = work(vault);
                        Ok(())
                    })
                    .unwrap();
                times.push(start.elapsed().as_micros());
            }
            times.sort();
            println!("{:7.1} ms  {what} ({count})", times[3] as f64 / 1000.0);
        };
        let find = |filter: Filter, query: &'static str, limit: u32| {
            move |vault: &mut Vault| vault.find(&filter, query, limit).unwrap().len()
        };
        time("everything", &find(Filter::All, "", u32::MAX));
        time("first 2000", &find(Filter::All, "", 2_000));
        time("recent, 50", &find(Filter::Recent, "", 50));
        time("folder", &find(Filter::Folder { id: 1 }, "", u32::MAX));
        for query in ["timeout", "timeout handler retry", "ti", "t", "#cache", "timeout 4321", "zzzz"] {
            time(&format!("search {query:?}, all"), &find(Filter::All, query, u32::MAX));
            time(&format!("search {query:?}, 50"), &find(Filter::All, query, 50));
        }
        time("tags", &|vault| vault.tags().unwrap().len());
        time("open one", &|vault| vault.snippet(2_500).unwrap().body.len());
        time("save one", &|vault| {
            add(vault, None, "New", "text");
            1
        });
        let start = Instant::now();
        store.back_up().unwrap();
        println!("backed up in {} ms", start.elapsed().as_millis());
    }

    #[test]
    fn restores_a_backup_here_and_on_another_pc() {
        let store = Store::start(fresh_dir("backup-a")).unwrap();
        add_to(&store, "Before");
        let backup = store.back_up().unwrap();
        add_to(&store, "After");
        store.restore(&backup, "").unwrap();
        assert_eq!(titles(&store), ["Before"]);

        let other = Store::start(fresh_dir("backup-b")).unwrap();
        add_to(&other, "Other");
        assert!(other.restore(&backup, "").is_err());
        assert_eq!(
            titles(&other),
            ["Other"],
            "a refused restore changes nothing"
        );
        other
            .restore(&backup, &store.recovery_key().unwrap())
            .unwrap();
        assert_eq!(titles(&other), ["Before"]);
        assert_eq!(other.recovery_key(), store.recovery_key());
    }

    #[test]
    fn keeps_recent_backups_and_never_touches_other_files() {
        let dir = fresh_dir("old-backups");
        for day in 1..=20 {
            fs::write(dir.join(format!("snippets-2020-01-{day:02}.db")), "").unwrap();
        }
        fs::write(dir.join("snippets-mine.db"), "").unwrap();
        fs::write(dir.join("snippets-2020-01-20.partial-wal"), "").unwrap();
        remove_old_backups(&dir).unwrap();
        let mut names: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .map(|file| file.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        assert_eq!(names.len(), BACKUPS_KEPT + 1);
        assert_eq!(names[0], "snippets-2020-01-07.db");
        assert!(names.contains(&"snippets-mine.db".into()));
    }
}
