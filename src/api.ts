import { invoke } from "@tauri-apps/api/core";

export type Folder = { id: number; parentId: number | null; name: string };
export type Tag = { name: string; count: number };

export type SnippetRow = {
  id: number;
  folderId: number | null;
  title: string;
  language: string;
  favourite: boolean;
  secret: boolean;
  updatedAt: number;
  usedAt: number | null;
  deletedAt: number | null;
  preview: string;
  notes: string;
  tags: string[];
};
export type Snippet = SnippetRow & { body: string };
export type Version = { id: number; title: string; language: string; body: string; savedAt: number };
export type Patch = Partial<Pick<Snippet, "title" | "language" | "body" | "notes" | "favourite" | "secret" | "tags">>;
/** Something to do to several snippets at once. */
export type Change =
  | { kind: "move"; folder: number | null }
  | { kind: "favourite"; on: boolean }
  | { kind: "tag"; name: string }
  | { kind: "trash" | "restore" | "purge" };

export type Filter =
  | { kind: "all" | "favourites" | "recent" | "trash" }
  | { kind: "folder"; id: number }
  | { kind: "tag"; name: string };

export type Theme = "system" | "dark" | "light";
export type Settings = {
  theme: Theme;
  enter: "paste" | "copy";
  /** What the clipboard holds after pasting: what it held before, or the snippet. */
  afterPaste: "restore" | "keep";
  /** Shortcuts that work in every app. Empty if turned off. */
  hotkey: string;
  hotkeyWorks: boolean;
  saveHotkey: string;
  saveHotkeyWorks: boolean;
  autostart: boolean;
  backupDir: string;
  lastBackup: number | null;
  recoverySaved: boolean;
  version: string;
  checkUpdates: boolean;
  /** A newer version that can be installed. */
  update: string | null;
};
/** Whatever came of it, the text is on the clipboard. See src-tauri/src/insert.rs. */
export type Outcome = "copied" | "pasted" | "blocked" | "failed";
export type Intent =
  | { kind: "open"; id: number }
  | { kind: "create" }
  | { kind: "save" | "say"; text: string }
  | { kind: "updated"; from: string };

/** Everything the page can ask the app to do. See src-tauri/src/commands.rs. */
export const api = {
  folders: () => invoke<Folder[]>("folders"),
  tags: () => invoke<Tag[]>("tags"),
  createFolder: (parentId: number | null, name: string) => invoke<number>("create_folder", { parentId, name }),
  renameFolder: (id: number, name: string) => invoke<void>("rename_folder", { id, name }),
  moveFolder: (id: number, parentId: number | null) => invoke<void>("move_folder", { id, parentId }),
  deleteFolder: (id: number) => invoke<void>("delete_folder", { id }),

  find: (filter: Filter, query: string, limit: number) => invoke<SnippetRow[]>("find", { filter, query, limit }),
  snippet: (id: number) => invoke<Snippet>("snippet", { id }),
  createSnippet: (folderId: number | null) => invoke<number>("create_snippet", { folderId }),
  duplicateSnippet: (id: number) => invoke<number>("duplicate_snippet", { id }),
  updateSnippet: (id: number, patch: Patch) => invoke<void>("update_snippet", { id, patch }),
  changeSnippets: (ids: number[], what: Change) => invoke<void>("change_snippets", { ids, what }),
  emptyTrash: () => invoke<void>("empty_trash"),

  checkpoint: (id: number) => invoke<void>("checkpoint", { id }),
  versions: (id: number) => invoke<Version[]>("versions", { id }),
  restoreVersion: (versionId: number) => invoke<void>("restore_version", { versionId }),
  clearHistory: (id: number) => invoke<void>("clear_history", { id }),

  /**
   * Copies the filled-in text and, with `paste`, pastes it into the previous app. The cursor there then
   * moves back over the last `back` characters.
   */
  insertSnippet: (id: number, text: string, paste: boolean, back = 0) =>
    invoke<Outcome>("insert_snippet", { id, text, paste, back }),
  clipboardText: () => invoke<string>("clipboard_text"),

  isUnlocked: () => invoke<boolean>("is_unlocked"),
  unlock: (recoveryKey: string) => invoke<void>("unlock", { recoveryKey }),
  recoveryKey: () => invoke<string>("recovery_key"),
  copyRecoveryKey: () => invoke<void>("copy_recovery_key"),
  backUp: () => invoke<string>("back_up"),
  restoreBackup: (path: string, recoveryKey: string) => invoke<void>("restore_backup", { path, recoveryKey }),
  exportAll: (path: string, extensions: Record<string, string>) =>
    invoke<{ path: string; count: number }>("export_all", { path, extensions }),

  settings: () => invoke<Settings>("settings"),
  setSetting: (
    name: "theme" | "enter" | "after_paste" | "backup_dir" | "recovery_saved" | "check_updates",
    value: string,
  ) => invoke<void>("set_setting", { name, value }),
  setAutostart: (enabled: boolean) => invoke<void>("set_autostart", { enabled }),
  /** With empty `keys` it is turned off. */
  setHotkey: (name: "hotkey" | "save_hotkey", keys: string) => invoke<void>("set_hotkey", { name, keys }),
  /** Answers the newer version, if there is one. */
  checkUpdate: () => invoke<string | null>("check_update"),
  /** Ends the app and opens the new version. If it can't, the app says why. */
  installUpdate: () => invoke<void>("install_update"),

  hideQuick: () => invoke<void>("hide_quick"),
  takeIntent: () => invoke<Intent | null>("take_intent"),
  openMain: (id: number | null, create = false) => invoke<void>("open_main", { id, create }),
};

/** Tells the app the page has rendered, so it can show the window. */
export async function signalReady() {
  await invoke("page_ready");
  signalPainted();
}

/** Two frames: the first schedules the paint, the second runs once it is on screen. */
export function signalPainted() {
  requestAnimationFrame(() => requestAnimationFrame(() => void invoke("page_painted")));
}
