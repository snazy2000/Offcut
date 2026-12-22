import { Copy, CopyPlus, FolderInput, Lock, RotateCcw, Search, Star, Trash2, X } from "lucide-react";
import { ContextMenu } from "radix-ui";
import { memo, useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { api, type SnippetRow } from "../api";
import { cn, IconButton, LanguageDot } from "../ui";
import { copySnippet } from "./copySnippet";
import { dragSnippet } from "./Sidebar";
import {
  attempt,
  deleteForever,
  duplicate,
  folderPath,
  newSnippet,
  restore,
  search,
  select,
  setFavourite,
  trash,
  useStore,
} from "./store";

const ROW_HEIGHT = 52;
/** Rows drawn beyond the visible ones, so that scrolling never shows a gap. */
const SPARE = 8;

/** Which rows to draw, so that a list of thousands is as quick as a short one. */
function useVisibleRows(list: RefObject<HTMLDivElement | null>, count: number) {
  const [view, setView] = useState({ first: 0, visible: 0 });
  const isEmpty = count === 0;
  useEffect(() => {
    const element = list.current;
    if (!element) return;
    const measure = () => {
      const first = Math.floor(element.scrollTop / ROW_HEIGHT);
      const visible = Math.ceil(element.clientHeight / ROW_HEIGHT) + 1;
      setView((old) => (old.first === first && old.visible === visible ? old : { first, visible }));
    };
    const resized = new ResizeObserver(measure);
    resized.observe(element);
    element.addEventListener("scroll", measure, { passive: true });
    return () => {
      resized.disconnect();
      element.removeEventListener("scroll", measure);
    };
  }, [isEmpty]);
  const last = Math.min(count, view.first + view.visible + SPARE);
  return { first: Math.max(0, Math.min(view.first, last) - SPARE), last };
}

export function SnippetList({ width }: { width: number }) {
  const rows = useStore((s) => s.rows);
  const selected = useStore((s) => s.selected);
  const query = useStore((s) => s.query);
  const view = useStore((s) => s.view);
  const folders = useStore((s) => s.folders);
  const list = useRef<HTMLDivElement>(null);
  const { first, last } = useVisibleRows(list, rows.length);

  const isEmpty = rows.length === 0;
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [view, query]);
  useEffect(() => {
    const index = rows.findIndex((row) => row.id === selected);
    if (!list.current || index < 0) return;
    const { scrollTop, clientHeight } = list.current;
    const top = index * ROW_HEIGHT;
    const bottom = top + ROW_HEIGHT - clientHeight;
    list.current.scrollTop = Math.max(bottom, Math.min(top, scrollTop));
    // Only when another row is selected: saving reloads the rows, which mustn't scroll the list.
  }, [selected, isEmpty]);

  const title = {
    all: "All snippets",
    favourites: "Favourites",
    recent: "Recent",
    trash: "Trash",
    folder: view.kind === "folder" ? folderPath(folders, view.id) : "",
    tag: view.kind === "tag" ? `#${view.name}` : "",
  }[view.kind];

  const isNamed = view.kind === "folder" || view.kind === "tag";
  const searchLabel = `Search ${isNamed ? title : title.toLowerCase()}`;

  function step(by: number) {
    const index = rows.findIndex((row) => row.id === selected);
    const next = rows[Math.max(0, Math.min(rows.length - 1, index + by))];
    if (next) select(next.id);
  }

  function onListKey(event: KeyboardEvent) {
    const row = rows.find((other) => other.id === selected);
    if (event.key === "ArrowDown") step(1);
    else if (event.key === "ArrowUp") step(-1);
    else if (event.key === "PageDown") step(10);
    else if (event.key === "PageUp") step(-10);
    else if (event.key === "Home") step(-rows.length);
    else if (event.key === "End") step(rows.length);
    else if (event.key === "Enter") document.querySelector<HTMLElement>(".cm-content")?.focus();
    else if (event.key === "Delete" && row) attempt(() => (row.deletedAt ? deleteForever(row.id) : trash(row.id)));
    else return;
    event.preventDefault();
  }

  return (
    <section aria-label={title} className="flex shrink-0 flex-col" style={{ width }}>
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-3">
        <Search className="size-4 shrink-0 text-faint" />
        <input
          id="search"
          value={query}
          spellCheck={false}
          placeholder={searchLabel}
          aria-label={searchLabel}
          onChange={(event) => attempt(() => search(event.target.value))}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "Enter") {
              event.preventDefault();
              list.current?.focus();
            }
            if (event.key === "Escape") attempt(() => search(""));
          }}
          className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-faint"
        />
        {query && (
          <IconButton label="Clear search" className="size-6" onClick={() => attempt(() => search(""))}>
            <X className="size-3.5" />
          </IconButton>
        )}
      </div>
      {isEmpty ? (
        <Empty />
      ) : (
        <div
          ref={list}
          role="listbox"
          aria-label={title}
          aria-activedescendant={selected ? `snippet-${selected}` : undefined}
          tabIndex={0}
          onKeyDown={onListKey}
          className="group min-h-0 flex-1 overflow-auto px-1.5 outline-none"
        >
          <div style={{ height: rows.length * ROW_HEIGHT, paddingTop: first * ROW_HEIGHT }}>
            {rows.slice(first, last).map((row, index) => (
              <Item
                key={row.id}
                row={row}
                active={row.id === selected}
                position={first + index + 1}
                count={rows.length}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

function Empty() {
  const query = useStore((s) => s.query);
  const view = useStore((s) => s.view);
  const [text, canAdd] = query
    ? ["Nothing matches that.", false]
    : view.kind === "trash"
      ? ["The trash is empty.", false]
      : view.kind === "favourites"
        ? ["Star a snippet to keep it here.", false]
        : ["No snippets here yet.", true];
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-faint">
      <p>{text}</p>
      {canAdd && (
        <button type="button" className="font-medium text-text hover:underline" onClick={() => attempt(newSnippet)}>
          Add one
        </button>
      )}
    </div>
  );
}

const Item = memo(function Item({
  row,
  active,
  position,
  count,
}: {
  row: SnippetRow;
  active: boolean;
  position: number;
  count: number;
}) {
  const details = row.title ? row.preview : "";
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <div
          id={`snippet-${row.id}`}
          role="option"
          aria-selected={active}
          aria-posinset={position}
          aria-setsize={count}
          draggable
          onDragStart={(event) => dragSnippet(event, row.id)}
          onClick={() => select(row.id)}
          onDoubleClick={() => attempt(() => copySnippet(row.id))}
          style={{ height: ROW_HEIGHT }}
          className={cn(
            "flex flex-col justify-center gap-0.5 rounded-md px-2.5",
            active ? "bg-active group-focus-visible:ring-1 group-focus-visible:ring-accent" : "hover:bg-hover",
          )}
        >
          <div className="flex items-center gap-2">
            <LanguageDot language={row.language} />
            <span className="min-w-0 flex-1 truncate font-medium">{row.title || row.preview || "Untitled"}</span>
            {row.secret && <Lock aria-label="Secret" className="size-3 shrink-0 text-faint" />}
            {row.favourite && <Star aria-label="Favourite" className="size-3 shrink-0 fill-star text-star" />}
            <span className="shrink-0 text-xs text-faint">{ago(row.updatedAt)}</span>
          </div>
          <div className="flex gap-2 overflow-hidden pl-4 text-xs whitespace-nowrap text-faint">
            {row.tags.map((tag) => (
              <span key={tag} className="text-soft">
                #{tag}
              </span>
            ))}
            <span className="truncate font-mono">{row.secret ? "Hidden" : details}</span>
          </div>
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="menu">{row.deletedAt ? <TrashMenu row={row} /> : <Menu row={row} />}</ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
});

function Menu({ row }: { row: SnippetRow }) {
  const folders = useStore((s) => s.folders);
  return (
    <>
      <ContextMenu.Item className="menu-item" onSelect={() => attempt(() => copySnippet(row.id))}>
        <Copy /> Copy
      </ContextMenu.Item>
      <ContextMenu.Item className="menu-item" onSelect={() => attempt(() => setFavourite(row.id, !row.favourite))}>
        <Star /> {row.favourite ? "Remove from favourites" : "Add to favourites"}
      </ContextMenu.Item>
      <ContextMenu.Item className="menu-item" onSelect={() => attempt(() => duplicate(row.id))}>
        <CopyPlus /> Duplicate
      </ContextMenu.Item>
      <ContextMenu.Sub>
        <ContextMenu.SubTrigger className="menu-item">
          <FolderInput /> Move to
        </ContextMenu.SubTrigger>
        <ContextMenu.Portal>
          <ContextMenu.SubContent className="menu">
            <ContextMenu.Item className="menu-item" onSelect={() => attempt(() => api.moveSnippet(row.id, null))}>
              No folder
            </ContextMenu.Item>
            {folders.map((folder) => (
              <ContextMenu.Item
                key={folder.id}
                className="menu-item"
                onSelect={() => attempt(() => api.moveSnippet(row.id, folder.id))}
              >
                {folderPath(folders, folder.id)}
              </ContextMenu.Item>
            ))}
          </ContextMenu.SubContent>
        </ContextMenu.Portal>
      </ContextMenu.Sub>
      <ContextMenu.Separator className="menu-line" />
      <ContextMenu.Item className="menu-item" onSelect={() => attempt(() => trash(row.id))}>
        <Trash2 /> Move to trash
      </ContextMenu.Item>
    </>
  );
}

function TrashMenu({ row }: { row: SnippetRow }) {
  return (
    <>
      <ContextMenu.Item className="menu-item" onSelect={() => attempt(() => restore(row.id))}>
        <RotateCcw /> Restore
      </ContextMenu.Item>
      <ContextMenu.Item className="menu-item" onSelect={() => attempt(() => deleteForever(row.id))}>
        <Trash2 /> Delete forever
      </ContextMenu.Item>
    </>
  );
}

function ago(time: number) {
  const minutes = (Date.now() - time) / 60_000;
  if (minutes < 1) return "now";
  if (minutes < 60) return `${Math.floor(minutes)}m`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h`;
  if (minutes < 60 * 24 * 7) return `${Math.floor(minutes / 60 / 24)}d`;
  const date = new Date(time);
  const year = date.getFullYear() === new Date().getFullYear() ? undefined : "numeric";
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year });
}
