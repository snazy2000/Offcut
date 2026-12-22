//! Writes every snippet to a plain, unencrypted file, in the same folders as in the app.

use std::{
    collections::{HashMap, HashSet},
    error::Error,
    fs,
    path::{Path, PathBuf},
};

use crate::vault::{Filter, Vault};

/// Exports into a new folder inside `parent` and returns it with the number of files written.
/// `extensions` maps a language name to its file extension.
pub fn export(
    vault: &Vault,
    parent: &Path,
    extensions: &HashMap<String, String>,
) -> Result<(PathBuf, usize), Box<dyn Error>> {
    let root = free_path(
        parent,
        &format!("Snippets {}", vault.today()?),
        "",
        &mut HashSet::new(),
    );
    fs::create_dir_all(&root)?;

    let folders: HashMap<_, _> = vault
        .folders()?
        .into_iter()
        .map(|folder| (folder.id, (folder.parent_id, folder.name)))
        .collect();
    let folder_path = |mut id: Option<i64>| {
        let mut names = Vec::new();
        while let Some((parent_id, name)) = id.and_then(|id| folders.get(&id)) {
            names.push(safe_name(name));
            id = *parent_id;
        }
        names
            .iter()
            .rev()
            .fold(root.clone(), |path, name| path.join(name))
    };

    let mut taken = HashSet::new();
    let rows = vault.find(&Filter::All, "", u32::MAX)?;
    for row in &rows {
        let dir = folder_path(row.folder_id);
        fs::create_dir_all(&dir)?;
        let extension = extensions.get(&row.language).map_or("txt", String::as_str);
        let path = free_path(&dir, &row.title, extension, &mut taken);
        fs::write(path, vault.snippet(row.id)?.body)?;
    }
    Ok((root, rows.len()))
}

fn free_path(dir: &Path, name: &str, extension: &str, taken: &mut HashSet<PathBuf>) -> PathBuf {
    let name = safe_name(name);
    let dot = if extension.is_empty() { "" } else { "." };
    let mut number = 1;
    loop {
        let suffix = if number > 1 {
            format!(" ({number})")
        } else {
            String::new()
        };
        let path = dir.join(format!("{name}{suffix}{dot}{extension}"));
        // Windows treats names that differ only in case as the same file.
        let folded = PathBuf::from(path.to_string_lossy().to_lowercase());
        if !path.exists() && taken.insert(folded) {
            return path;
        }
        number += 1;
    }
}

/// A name Windows accepts for a file or folder.
fn safe_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_control() || r#"<>:"/\|?*"#.contains(c) {
                '-'
            } else {
                c
            }
        })
        .take(100)
        .collect();
    let cleaned = cleaned.trim().trim_end_matches(['.', ' ']);
    let stem = cleaned
        .split('.')
        .next()
        .unwrap_or("")
        .trim()
        .to_uppercase();
    let reserved = ["CON", "PRN", "AUX", "NUL"].contains(&stem.as_str())
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.ends_with(|c: char| c.is_ascii_digit()));
    match cleaned {
        "" => "Untitled".into(),
        _ if reserved => format!("_{cleaned}"),
        _ => cleaned.into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault::{
        tests::{add, fresh_dir, KEY},
        Patch,
    };

    #[test]
    fn names_are_safe_for_windows() {
        for (name, safe) in [
            ("a/b: c?", "a-b- c-"),
            ("..", "Untitled"),
            ("  ", "Untitled"),
            ("notes. ", "notes"),
            ("con", "_con"),
            ("NUL.txt", "_NUL.txt"),
            ("Lpt1", "_Lpt1"),
            ("console", "console"),
        ] {
            assert_eq!(safe_name(name), safe);
        }
    }

    #[test]
    fn writes_the_folder_tree_without_overwriting() {
        let dir = fresh_dir("export");
        let mut vault = Vault::open(&dir.join("vault.db"), &KEY).unwrap();
        let web = vault.create_folder(None, "web/ui").unwrap();
        let react = vault.create_folder(Some(web), "react").unwrap();
        let hook = add(&mut vault, Some(react), "Hook", "one");
        let rust = Patch {
            language: Some("Rust".into()),
            ..Patch::default()
        };
        vault.update(hook, &rust).unwrap();
        add(&mut vault, None, "Same", "two");
        add(&mut vault, None, "same", "three");

        let extensions = HashMap::from([("Rust".to_string(), "rs".to_string())]);
        let (root, count) = export(&vault, &dir, &extensions).unwrap();
        assert_eq!(count, 3);
        let read = |path: &str| fs::read_to_string(root.join(path)).unwrap();
        assert_eq!(read("web-ui/react/Hook.rs"), "one");
        assert_eq!(read("same.txt"), "three");
        assert_eq!(read("Same (2).txt"), "two");

        let (second, _) = export(&vault, &dir, &extensions).unwrap();
        assert_ne!(second, root);
    }
}
