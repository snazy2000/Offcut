import { Command, defaultFilter } from "cmdk";
import {
  Archive,
  Copy,
  FolderPlus,
  History,
  Moon,
  Search,
  Settings as SettingsIcon,
  SquarePen,
  Star,
  Sun,
  Trash2,
} from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, type SnippetRow } from "../api";
import { Keys, LanguageDot } from "../ui";
import { flush } from "./autosave";
import { copySnippet } from "./copySnippet";
import {
  attempt,
  backUp,
  folderPath,
  newSnippet,
  openDialog,
  reveal,
  setFavourite,
  showView,
  startNaming,
  trash,
  useStore,
} from "./store";

const FOUND = "snippet:";
/** Below a command whose name starts with the query, above one that only shares some letters. */
const FOUND_SCORE = 0.5;

export function CommandMenu() {
  const folders = useStore((s) => s.folders);
  const selected = useStore((s) => s.selected);
  const row = useStore((s) => s.rows.find((other) => other.id === s.selected));
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<SnippetRow[]>([]);
  const [highlighted, setHighlighted] = useState("");
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let latest = true;
    void api.find({ kind: query ? "all" : "recent" }, query, 8).then((rows) => latest && setFound(rows));
    return () => {
      latest = false;
    };
  }, [query]);

  // Snippets arrive a moment after the commands, so choose the top row again once they are there.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setHighlighted(list.current?.querySelector("[cmdk-item]")?.getAttribute("data-value") ?? "");
    });
    return () => cancelAnimationFrame(frame);
  }, [found]);

  function action(icon: ReactNode, label: string, run: () => unknown, keys?: string) {
    return (
      <Command.Item
        key={label}
        value={label}
        className="menu-item !h-9"
        onSelect={() => {
          openDialog(null);
          attempt(async () => run());
        }}
      >
        {icon}
        <span className="flex-1 truncate">{label}</span>
        {keys && <Keys>{keys}</Keys>}
      </Command.Item>
    );
  }

  const dark = document.documentElement.dataset.theme === "dark";
  const live = selected !== null && row && !row.deletedAt ? row : null;
  return (
    <Dialog.Root open onOpenChange={(open) => !open && openDialog(null)}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content
          aria-describedby={undefined}
          // A command may move the focus itself, for example to a new folder's name.
          onCloseAutoFocus={(event) => event.preventDefault()}
          className="fixed top-[14vh] left-1/2 z-50 w-[600px] max-w-[92vw] -translate-x-1/2 overflow-hidden rounded-xl border border-line bg-bg shadow-2xl outline-none"
        >
          <Dialog.Title className="sr-only">Commands</Dialog.Title>
          <Command
            label="Commands"
            value={highlighted}
            onValueChange={setHighlighted}
            // The vault has already searched the snippets, by more than their titles.
            filter={(value, search, keywords) =>
              value.startsWith(FOUND) ? FOUND_SCORE : defaultFilter(value, search, keywords)
            }
          >
            <div className="flex items-center gap-2.5 border-b border-line px-4">
              <Search className="size-4 text-faint" />
              <Command.Input
                autoFocus
                value={query}
                onValueChange={setQuery}
                placeholder="Type a command or search"
                className="h-12 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint"
              />
            </div>
            <Command.List ref={list} className="max-h-[50vh] overflow-auto p-1.5">
              <Command.Empty className="p-6 text-center text-faint">Nothing matches that.</Command.Empty>
              {live && (
                <Command.Group heading={live.title || live.preview || "Untitled"}>
                  {action(<Copy />, "Copy snippet", () => copySnippet(live.id), "Ctrl Shift C")}
                  {action(
                    <Star />,
                    live.favourite ? "Remove from favourites" : "Add to favourites",
                    () => setFavourite([live.id], !live.favourite),
                  )}
                  {action(<History />, "Show history", () => showHistory(live.id), "Ctrl H")}
                  {action(<Trash2 />, "Move to trash", () => trash([live.id]))}
                </Command.Group>
              )}
              {found.length > 0 && (
                <Command.Group heading={query ? "Snippets" : "Recent"}>
                  {found.map((snippet) => (
                    <Command.Item
                      key={snippet.id}
                      value={`${FOUND}${snippet.id}`}
                      className="menu-item !h-9"
                      onSelect={() => attempt(() => reveal(snippet.id))}
                    >
                      <LanguageDot language={snippet.language} />
                      <span className="truncate">{snippet.title || snippet.preview || "Untitled"}</span>
                      <span className="ml-auto shrink-0 text-xs text-faint">{folderPath(folders, snippet.folderId)}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
              <Command.Group heading="Commands">
                {action(<SquarePen />, "New snippet", newSnippet, "Ctrl N")}
                {action(<FolderPlus />, "New folder", () => startNaming({ parent: null }))}
                {action(dark ? <Sun /> : <Moon />, dark ? "Use the light theme" : "Use the dark theme", () =>
                  api.setSetting("theme", dark ? "light" : "dark"),
                )}
                {action(<SettingsIcon />, "Settings", () => openDialog("settings"), "Ctrl ,")}
                {action(<Archive />, "Back up now", backUp)}
              </Command.Group>
              {folders.length > 0 && query && (
                <Command.Group heading="Go to folder">
                  {folders.map((folder) => (
                    <Command.Item
                      key={folder.id}
                      value={`folder ${folderPath(folders, folder.id)} ${folder.id}`}
                      className="menu-item !h-9"
                      onSelect={() => {
                        openDialog(null);
                        attempt(() => showView({ kind: "folder", id: folder.id }));
                      }}
                    >
                      {folderPath(folders, folder.id)}
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
            </Command.List>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Keeps the snippet as it is now first, so that the comparison is up to date. */
export async function showHistory(id: number) {
  await flush();
  await api.checkpoint(id);
  openDialog("history");
}
