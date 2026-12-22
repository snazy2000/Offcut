import { create } from "zustand";
import { api, type Filter, type Folder, type Settings, type SnippetRow, type Tag } from "../api";
import { flush } from "./autosave";

const NO_LIMIT = 2 ** 32 - 1;

export type Dialog = "commands" | "settings" | "history" | "recovery" | "fill";
export type Question = {
  title: string;
  text: string;
  action: string;
  danger?: boolean;
  answer: (yes: boolean) => void;
};
type Toast = { text: string; undo?: () => void };

type State = {
  folders: Folder[];
  tags: Tag[];
  rows: SnippetRow[];
  settings: Settings | null;
  updating: boolean;
  view: Filter;
  query: string;
  selected: number | null;
  /** Goes up when the open snippet changed other than by typing, so the editor loads it again. */
  revision: number;
  /** The snippet just made, whose title should get the cursor. */
  fresh: number | null;
  dialog: Dialog | null;
  question: Question | null;
  toast: Toast | null;
  /** The folder being renamed, or the parent of the one being added. */
  naming: { folder: number } | { parent: number | null } | null;
};

export const useStore = create<State>()(() => ({
  folders: [],
  tags: [],
  rows: [],
  settings: null,
  updating: false,
  view: { kind: "all" },
  query: "",
  selected: null,
  revision: 0,
  fresh: null,
  dialog: null,
  question: null,
  toast: null,
  naming: null,
}));

const get = useStore.getState;
const set = useStore.setState;

export function openDialog(dialog: Dialog | null) {
  set({ dialog });
}

// Messages

let toastTimer = 0;

export function showToast(text: string, undo?: () => void) {
  clearTimeout(toastTimer);
  set({ toast: { text, undo } });
  toastTimer = window.setTimeout(() => set({ toast: null }), 6000);
}

export function hideToast() {
  set({ toast: null });
}

export function showError(error: unknown) {
  showToast(error instanceof Error ? error.message : String(error));
}

/** Runs something the user asked for, and shows a message if it fails. */
export function attempt(work: () => Promise<unknown>) {
  work().catch(showError);
}

export function ask(question: Omit<Question, "answer">) {
  return new Promise<boolean>((resolve) => {
    const answer = (yes: boolean) => {
      set({ question: null });
      resolve(yes);
    };
    set({ question: { ...question, answer } });
  });
}

// Loading

let loads = 0;
let newestLoad = Promise.resolve();

/** Finishes once `rows` is up to date, even if that took a load that started after this one. */
export function loadRows() {
  const load = ++loads;
  newestLoad = (async () => {
    const { view, query } = get();
    const rows = await api.find(view, query, NO_LIMIT);
    if (load === loads) set({ rows });
    else await newestLoad;
  })();
  return newestLoad;
}

export async function loadLists() {
  const [folders, tags] = await Promise.all([api.folders(), api.tags(), loadRows()]);
  set({ folders, tags });
  const { view } = get();
  const gone =
    (view.kind === "folder" && !folders.some((folder) => folder.id === view.id)) ||
    (view.kind === "tag" && !tags.some((tag) => tag.name.toLowerCase() === view.name.toLowerCase()));
  if (gone) await showView({ kind: "all" });
}

export async function loadSettings() {
  set({ settings: await api.settings() });
}

// Moving around

export async function showView(view: Filter, query = "") {
  set({ view, query });
  await loadRows();
  set({ selected: get().rows[0]?.id ?? null });
}

export async function search(query: string) {
  set({ query });
  await loadRows();
  if (query || get().selected === null) set({ selected: get().rows[0]?.id ?? null });
}

export function select(id: number | null) {
  set({ selected: id });
}

/** Opens a snippet from anywhere, showing it in a list that contains it. */
export async function reveal(id: number) {
  const { deletedAt } = await api.snippet(id);
  set({ view: { kind: deletedAt ? "trash" : "all" }, query: "", dialog: null });
  await loadRows();
  set({ selected: id });
}

// Snippets

export async function newSnippet() {
  await flush();
  const { view, query } = get();
  const id = await api.createSnippet(view.kind === "folder" ? view.id : null);
  if (view.kind === "tag") await api.updateSnippet(id, { tags: [view.name] });
  const listed = (view.kind === "folder" || view.kind === "tag" || view.kind === "all") && !query;
  if (!listed) set({ view: { kind: "all" }, query: "" });
  await loadRows();
  set({ selected: id, fresh: id, dialog: null });
}

export async function duplicate(id: number) {
  await flush();
  const copy = await api.duplicateSnippet(id);
  await loadRows();
  set({ selected: copy });
}

export async function setFavourite(id: number, favourite: boolean) {
  await api.updateSnippet(id, { favourite });
}

function neighbour(id: number) {
  const { rows } = get();
  const index = rows.findIndex((row) => row.id === id);
  return (rows[index + 1] ?? rows[index - 1])?.id ?? null;
}

export async function trash(id: number) {
  await flush();
  if (get().selected === id) set({ selected: neighbour(id) });
  await api.setTrashed(id, true);
  showToast("Moved to the trash", () => attempt(() => restore(id)));
}

export async function restore(id: number) {
  if (get().view.kind === "trash" && get().selected === id) set({ selected: neighbour(id) });
  await api.setTrashed(id, false);
  showToast("Restored");
}

export async function deleteForever(id: number) {
  const yes = await ask({
    title: "Delete this snippet forever?",
    text: "It and its history will be gone. This can't be undone.",
    action: "Delete forever",
    danger: true,
  });
  if (!yes) return;
  if (get().selected === id) set({ selected: neighbour(id) });
  await api.purge(id);
}

export async function emptyTrash() {
  const yes = await ask({
    title: "Empty the trash?",
    text: "Every snippet in it will be gone, with its history. This can't be undone.",
    action: "Empty trash",
    danger: true,
  });
  if (!yes) return;
  if (get().view.kind === "trash") set({ selected: null });
  await api.purge();
}

export async function restoreVersion(versionId: number) {
  await flush();
  await api.restoreVersion(versionId);
  set({ revision: get().revision + 1, dialog: null });
  showToast("Version restored");
}

export async function backUp() {
  await flush();
  await api.backUp();
  await loadSettings();
  showToast("Backed up");
}

// Updates

export async function checkUpdate() {
  if (await api.checkUpdate()) hideToast();
  else showToast("You have the newest version");
}

export async function installUpdate() {
  if (get().updating) return;
  set({ updating: true });
  try {
    await api.installUpdate();
  } finally {
    set({ updating: false });
  }
}

// Folders

export async function deleteFolder(folder: Folder) {
  const yes = await ask({
    title: `Delete the folder “${folder.name}”?`,
    text: "Its subfolders are deleted too. The snippets in them move to the trash.",
    action: "Delete folder",
    danger: true,
  });
  if (!yes) return;
  await flush();
  await api.deleteFolder(folder.id);
  await loadRows();
  const { rows, selected } = get();
  if (!rows.some((row) => row.id === selected)) set({ selected: rows[0]?.id ?? null });
}

export async function saveFolderName(name: string) {
  const { naming } = get();
  set({ naming: null });
  if (!naming || !name.trim()) return;
  if ("folder" in naming) await api.renameFolder(naming.folder, name);
  else await showView({ kind: "folder", id: await api.createFolder(naming.parent, name) });
}

export function startNaming(naming: State["naming"]) {
  set({ naming });
}

/** The folder's name with its parents' names, such as "web / react". */
export function folderPath(folders: Folder[], id: number | null) {
  const names: string[] = [];
  for (let folder = folders.find((f) => f.id === id); folder; ) {
    names.unshift(folder.name);
    const { parentId } = folder;
    folder = folders.find((f) => f.id === parentId);
  }
  return names.join(" / ");
}
