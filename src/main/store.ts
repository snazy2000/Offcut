import { create } from "zustand";
import { api, type Filter, type Folder, type Settings, type SnippetRow, type Tag } from "../api";
import { detectLanguage } from "../detectLanguage";
import { flush } from "./autosave";

const NO_LIMIT = 2 ** 32 - 1;

export type Dialog = "commands" | "settings" | "history" | "recovery" | "fill" | "news";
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
  /** All selected snippets while there are several, the one in `selected` included. Otherwise empty. */
  marked: number[];
  /** Where a selection made with Shift starts. */
  anchor: number | null;
  /** Goes up when the open snippet changed other than by typing, so the editor loads it again. */
  revision: number;
  /** The snippet just made, whose title should get the cursor. */
  fresh: number | null;
  dialog: Dialog | null;
  question: Question | null;
  toast: Toast | null;
  /** The folder being renamed, or the parent of the one being added. */
  naming: { folder: number } | { parent: number | null } | null;
  /** The version before the last update, if there just was one. */
  updatedFrom: string | null;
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
  marked: [],
  anchor: null,
  revision: 0,
  fresh: null,
  dialog: null,
  question: null,
  toast: null,
  naming: null,
  updatedFrom: null,
}));

const get = useStore.getState;
const set = useStore.setState;

export function openDialog(dialog: Dialog | null) {
  set({ dialog });
}

/** Shows what is new since version `from`, or in every version. */
export function showNews(from: string | null) {
  set({ updatedFrom: from, dialog: "news" });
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
    if (load === loads) set({ rows, ...stillSelected(rows) });
    else await newestLoad;
  })();
  return newestLoad;
}

/** Several selected snippets that are no longer in the list are no longer selected either. */
function stillSelected(rows: SnippetRow[]): Partial<State> {
  const { marked, selected } = get();
  if (marked.length === 0) return {};
  const listed = new Set(rows.map((row) => row.id));
  const left = marked.filter((id) => listed.has(id));
  if (left.length < 2) return only(left[0] ?? rows[0]?.id ?? null);
  return { marked: left, selected: left.includes(selected!) ? selected : left[0] };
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
  set(only(get().rows[0]?.id ?? null));
}

export async function search(query: string) {
  set({ query });
  await loadRows();
  if (query || get().selected === null) set(only(get().rows[0]?.id ?? null));
}

// Selecting

/** The state in which `id` is the only selected snippet. */
function only(id: number | null) {
  return { selected: id, marked: [], anchor: id };
}

export function select(id: number | null) {
  set(only(id));
}

/** Selects `ids`, with `last` as the one that the arrow keys continue from. */
function mark(ids: number[], last: number) {
  if (ids.length > 1) set({ marked: ids, selected: ids.includes(last) ? last : ids[0] });
  else set({ marked: [], selected: ids[0] ?? null });
}

/** Adds a snippet to the selection, or takes it out. */
export function toggle(id: number) {
  const { marked, selected } = get();
  const ids = marked.length > 0 || selected === null ? marked : [selected];
  mark(ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id], id);
  set({ anchor: id });
}

/** Selects everything from where the selection started up to `id`. */
export function selectTo(id: number) {
  const { rows, anchor } = get();
  const end = rows.findIndex((row) => row.id === id);
  const start = rows.findIndex((row) => row.id === anchor);
  const ends = [start < 0 ? end : start, end].sort((a, b) => a - b);
  mark(
    rows.slice(ends[0], ends[1] + 1).map((row) => row.id),
    id,
  );
}

export function selectAll() {
  const { rows, selected } = get();
  mark(
    rows.map((row) => row.id),
    selected ?? 0,
  );
}

/** What a command given at `id` is for: all selected snippets if it is one of them, or only it. */
export function selectionAt(id: number) {
  const { marked } = get();
  return marked.includes(id) ? marked : [id];
}

/** Opens a snippet from anywhere, showing it in a list that contains it. */
export async function reveal(id: number) {
  const { deletedAt } = await api.snippet(id);
  set({ view: { kind: deletedAt ? "trash" : "all" }, query: "", dialog: null });
  await loadRows();
  set(only(id));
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
  set({ ...only(id), fresh: id, dialog: null });
}

/** Makes a snippet from text that was selected in another app, ready to be given a name. */
export async function saveText(text: string) {
  await flush();
  const id = await api.createSnippet(null);
  await api.updateSnippet(id, { body: text, language: detectLanguage(text) });
  set({ view: { kind: "all" }, query: "" });
  await loadRows();
  set({ ...only(id), fresh: id, dialog: null });
}

export async function duplicate(id: number) {
  await flush();
  const copy = await api.duplicateSnippet(id);
  await loadRows();
  set(only(copy));
}

export async function setFavourite(ids: number[], on: boolean) {
  await api.changeSnippets(ids, { kind: "favourite", on });
}

export async function moveTo(ids: number[], folder: number | null) {
  await api.changeSnippets(ids, { kind: "move", folder });
}

export async function addTags(ids: number[], names: string[]) {
  for (const name of names) await api.changeSnippets(ids, { kind: "tag", name });
  showToast(`Added ${names.map((name) => `#${name}`).join(" ")} to ${ids.length} snippets`);
}

/** If the open snippet is about to leave the list, opens the one after it, or else the one before. */
function stepAside(ids: number[]) {
  const { rows, selected } = get();
  if (selected === null || !ids.includes(selected)) return;
  const leaving = new Set(ids);
  const stays = (row: SnippetRow) => !leaving.has(row.id);
  const last = rows.findLastIndex((row) => leaving.has(row.id));
  set(only((rows.slice(last + 1).find(stays) ?? rows.slice(0, last + 1).findLast(stays))?.id ?? null));
}

export async function trash(ids: number[]) {
  await flush();
  stepAside(ids);
  await api.changeSnippets(ids, { kind: "trash" });
  const text = ids.length > 1 ? `Moved ${ids.length} snippets to the trash` : "Moved to the trash";
  showToast(text, () => attempt(() => restore(ids)));
}

export async function restore(ids: number[]) {
  if (get().view.kind === "trash") stepAside(ids);
  await api.changeSnippets(ids, { kind: "restore" });
  showToast(ids.length > 1 ? `Restored ${ids.length} snippets` : "Restored");
}

export async function deleteForever(ids: number[]) {
  const several = ids.length > 1;
  const yes = await ask({
    title: several ? `Delete ${ids.length} snippets forever?` : "Delete this snippet forever?",
    text: `${several ? "They and their" : "It and its"} history will be gone. This can't be undone.`,
    action: "Delete forever",
    danger: true,
  });
  if (!yes) return;
  stepAside(ids);
  await api.changeSnippets(ids, { kind: "purge" });
}

export async function emptyTrash() {
  const yes = await ask({
    title: "Empty the trash?",
    text: "Every snippet in it will be gone, with its history. This can't be undone.",
    action: "Empty trash",
    danger: true,
  });
  if (!yes) return;
  if (get().view.kind === "trash") select(null);
  await api.emptyTrash();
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
  if (!rows.some((row) => row.id === selected)) select(rows[0]?.id ?? null);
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
