import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Square, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api, signalReady } from "../api";
import { leaveSnippet } from "./autosave";
import { CommandMenu, showHistory } from "./CommandMenu";
import { copySnippet } from "./copySnippet";
import { HistoryDialog } from "./HistoryDialog";
import { FillDialog, QuestionDialog, Toast } from "./Modal";
import { NewsDialog } from "./NewsDialog";
import { SettingsDialog } from "./SettingsDialog";
import { Sidebar } from "./Sidebar";
import { SnippetEditor } from "./SnippetEditor";
import { SnippetList } from "./SnippetList";
import { Splitter, useWidth } from "./Splitter";
import {
  attempt,
  loadLists,
  loadSettings,
  newSnippet,
  openDialog,
  reveal,
  saveText,
  showNews,
  showToast,
  showView,
  useStore,
} from "./store";
import { RecoveryDialog, Unlock } from "./Vault";

const appWindow = getCurrentWindow();

export default function MainWindow() {
  const [unlocked, setUnlocked] = useState<boolean | null>(null);

  useEffect(() => {
    const check = () => attempt(async () => setUnlocked(await api.isUnlocked()));
    check();
    const stops = [
      listen("changed", check),
      // Closing waits until what was just typed is saved.
      appWindow.onCloseRequested(leaveSnippet),
    ];
    return () => stops.forEach((stop) => void stop.then((off) => off()));
  }, []);

  useEffect(() => {
    if (unlocked !== null) void signalReady();
  }, [unlocked !== null]);

  if (unlocked === null) return null;
  return (
    <div className="flex h-full bg-panel">
      {unlocked ? (
        <Workspace />
      ) : (
        <div className="flex flex-1 flex-col">
          <TitleBar />
          <Unlock />
        </div>
      )}
      <QuestionDialog />
      <Toast />
    </div>
  );
}

function Workspace() {
  const dialog = useStore((s) => s.dialog);
  const selected = useStore((s) => s.selected);
  const sidebar = useWidth("sidebar", 232, 180, 380);
  const list = useWidth("list", 320, 220, 560);

  useEffect(() => {
    attempt(async () => {
      await Promise.all([showView({ kind: "all" }), loadLists(), loadSettings()]);
      await followIntent();
      if (!useStore.getState().settings?.recoverySaved) openDialog("recovery");
    });
    const stops = [
      listen("changed", () => attempt(loadLists)),
      listen("settings", () => attempt(loadSettings)),
      listen("intent", () => attempt(followIntent)),
    ];
    window.addEventListener("keydown", onShortcut);
    return () => {
      stops.forEach((stop) => void stop.then((off) => off()));
      window.removeEventListener("keydown", onShortcut);
    };
  }, []);

  return (
    <>
      <Sidebar width={sidebar.width} />
      <Splitter label="Resize the sidebar" onResize={sidebar.resize} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TitleBar />
        <main className="mr-2 mb-2 flex min-h-0 flex-1 overflow-hidden rounded-lg border border-line bg-bg">
          <SnippetList width={list.width} />
          <div className="w-px shrink-0 bg-line" />
          <Splitter label="Resize the list" onResize={list.resize} />
          <SnippetEditor />
        </main>
      </div>
      {dialog === "commands" && <CommandMenu />}
      {dialog === "settings" && <SettingsDialog />}
      {dialog === "recovery" && <RecoveryDialog />}
      {dialog === "fill" && <FillDialog />}
      {dialog === "news" && <NewsDialog />}
      {dialog === "history" && selected !== null && <HistoryDialog id={selected} />}
    </>
  );
}

function TitleBar() {
  const button = "flex h-full w-11 items-center justify-center text-soft hover:text-text";
  return (
    <div data-tauri-drag-region className="flex h-9 shrink-0 justify-end">
      <button type="button" aria-label="Minimise" className={`${button} hover:bg-hover`} onClick={() => void appWindow.minimize()}>
        <Minus className="size-3.5" />
      </button>
      <button
        type="button"
        aria-label="Maximise"
        className={`${button} hover:bg-hover`}
        onClick={() => void appWindow.toggleMaximize()}
      >
        <Square className="size-3" />
      </button>
      <button
        type="button"
        aria-label="Close"
        className={`${button} hover:bg-[#c42b1c] hover:text-white`}
        onClick={() => void appWindow.close()}
      >
        <X className="size-4" />
      </button>
    </div>
  );
}

/** Does what the search window or the tray asked for when it opened this window. */
async function followIntent() {
  const intent = await api.takeIntent();
  if (intent?.kind === "open") await reveal(intent.id);
  if (intent?.kind === "create") await newSnippet();
  if (intent?.kind === "save") await saveText(intent.text);
  if (intent?.kind === "say") showToast(intent.text);
  if (intent?.kind === "updated") showNews(intent.from);
}

function onShortcut(event: KeyboardEvent) {
  const { selected, dialog, question } = useStore.getState();
  if (!event.ctrlKey || event.altKey || question) return;
  const key = event.key.toLowerCase();
  const inEditor = (event.target as Element).closest(".cm-editor");
  if (key === "k" && !event.shiftKey) openDialog(dialog === "commands" ? null : "commands");
  else if (dialog) return;
  else if (key === "n" && !event.shiftKey) attempt(newSnippet);
  else if (key === ",") openDialog("settings");
  else if (key === "h" && selected !== null) attempt(() => showHistory(selected));
  else if (key === "c" && event.shiftKey && selected !== null) attempt(() => copySnippet(selected));
  // Inside the editor, Ctrl+F searches the text of the snippet.
  else if (key === "f" && !inEditor) document.getElementById("search")?.focus();
  else return;
  event.preventDefault();
  event.stopPropagation();
}
