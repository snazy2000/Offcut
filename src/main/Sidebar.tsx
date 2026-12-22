import {
  ChevronRight,
  Clock,
  Command,
  Download,
  FileCode,
  Folder as FolderIcon,
  FolderPlus,
  Hash,
  Pencil,
  Plus,
  Settings as SettingsIcon,
  SquarePen,
  Star,
  Trash2,
} from "lucide-react";
import { ContextMenu } from "radix-ui";
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { api, type Filter, type Folder } from "../api";
import { cn, IconButton } from "../ui";
import {
  attempt,
  deleteFolder,
  emptyTrash,
  installUpdate,
  moveTo,
  newSnippet,
  openDialog,
  saveFolderName,
  setFavourite,
  showView,
  startNaming,
  trash,
  useStore,
} from "./store";

const SNIPPET = "application/x-snippet";
const FOLDER = "application/x-folder";

export function dragSnippets(event: DragEvent, ids: number[]) {
  event.dataTransfer.setData(SNIPPET, ids.join());
  event.dataTransfer.effectAllowed = "move";
}

export function Sidebar({ width }: { width: number }) {
  const tags = useStore((s) => s.tags);
  const view = useStore((s) => s.view);
  const update = useStore((s) => s.settings?.update);
  const updating = useStore((s) => s.updating);
  return (
    <nav aria-label="Folders and tags" className="flex shrink-0 flex-col" style={{ width }}>
      <div data-tauri-drag-region className="flex h-11 shrink-0 items-center gap-0.5 pr-1.5 pl-4">
        <span data-tauri-drag-region className="flex-1 font-semibold">
          Offcut
        </span>
        <IconButton label="Commands (Ctrl+K)" onClick={() => openDialog("commands")}>
          <Command className="size-4" />
        </IconButton>
        <IconButton label="New snippet (Ctrl+N)" onClick={() => attempt(newSnippet)}>
          <SquarePen className="size-4" />
        </IconButton>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-2 pb-3">
        <Place view={{ kind: "all" }} icon={<FileCode />} label="All snippets" />
        <Place
          view={{ kind: "favourites" }}
          icon={<Star />}
          label="Favourites"
          onDrop={(ids) => attempt(() => setFavourite(ids, true))}
        />
        <Place view={{ kind: "recent" }} icon={<Clock />} label="Recent" />
        <ContextMenu.Root>
          <ContextMenu.Trigger asChild>
            <div>
              <Place
                view={{ kind: "trash" }}
                icon={<Trash2 />}
                label="Trash"
                onDrop={(ids) => attempt(() => trash(ids))}
              />
            </div>
          </ContextMenu.Trigger>
          <ContextMenu.Portal>
            <ContextMenu.Content className="menu">
              <ContextMenu.Item className="menu-item" onSelect={() => attempt(emptyTrash)}>
                <Trash2 /> Empty trash
              </ContextMenu.Item>
            </ContextMenu.Content>
          </ContextMenu.Portal>
        </ContextMenu.Root>

        <FolderTree />

        {tags.length > 0 && <Heading>Tags</Heading>}
        {tags.map((tag) => (
          <Row
            key={tag.name}
            icon={<Hash />}
            label={tag.name}
            active={view.kind === "tag" && view.name === tag.name}
            onClick={() => attempt(() => showView({ kind: "tag", name: tag.name }))}
            end={<span className="px-1.5 text-xs text-faint">{tag.count}</span>}
          />
        ))}
      </div>
      <div className="px-2 pb-2">
        {(update || updating) && (
          <Row
            icon={<Download />}
            label={updating ? "Updating…" : `Update to ${update}`}
            className="mb-0.5 bg-accent/15 font-medium hover:bg-accent/25"
            onClick={() => attempt(installUpdate)}
          />
        )}
        <Row icon={<SettingsIcon />} label="Settings" onClick={() => openDialog("settings")} />
      </div>
    </nav>
  );
}

function Heading({ children, end }: { children: ReactNode; end?: ReactNode }) {
  return (
    <div className="mt-4 mb-0.5 flex h-7 items-center pl-2 text-xs font-medium text-faint">
      <span className="flex-1">{children}</span>
      {end}
    </div>
  );
}

function Row({
  icon,
  label,
  active,
  onClick,
  end,
  className,
}: {
  icon: ReactNode;
  label: string;
  active?: boolean;
  onClick: () => void;
  end?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex h-7 items-center rounded-md", active ? "bg-active" : "hover:bg-hover", className)}>
      <button
        type="button"
        aria-current={active}
        onClick={onClick}
        className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-faint"
      >
        {icon}
        <span className="truncate">{label}</span>
      </button>
      {end}
    </div>
  );
}

/** Highlights a row while something it accepts is dragged over it. */
function DropTarget({
  accept,
  children,
}: {
  accept: Partial<Record<typeof SNIPPET | typeof FOLDER, (ids: number[]) => void>>;
  children: ReactNode;
}) {
  const [over, setOver] = useState(false);
  const accepted = (event: DragEvent) =>
    ([SNIPPET, FOLDER] as const).find((type) => accept[type] && event.dataTransfer.types.includes(type));
  return (
    <div
      className={cn("rounded-md", over && "bg-accent/25 ring-1 ring-accent")}
      onDragOver={(event) => {
        if (!accepted(event)) return;
        event.preventDefault();
        event.stopPropagation();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        setOver(false);
        const type = accepted(event);
        if (!type) return;
        event.preventDefault();
        event.stopPropagation();
        accept[type]?.(event.dataTransfer.getData(type).split(",").map(Number));
      }}
    >
      {children}
    </div>
  );
}

function Place({
  view,
  icon,
  label,
  onDrop,
}: {
  view: Filter;
  icon: ReactNode;
  label: string;
  /** Gets the snippets that were dragged here. */
  onDrop?: (ids: number[]) => void;
}) {
  const active = useStore((s) => s.view.kind === view.kind);
  return (
    <DropTarget accept={{ [SNIPPET]: onDrop }}>
      <Row icon={icon} label={label} active={active} onClick={() => attempt(() => showView(view))} />
    </DropTarget>
  );
}

function FolderTree() {
  const folders = useStore((s) => s.folders);
  const naming = useStore((s) => s.naming);
  const [closed, setClosed] = useState<number[]>(() => JSON.parse(localStorage.getItem("closed-folders") ?? "[]"));

  function toggle(id: number) {
    const next = closed.includes(id) ? closed.filter((other) => other !== id) : [...closed, id];
    setClosed(next);
    localStorage.setItem("closed-folders", JSON.stringify(next));
  }

  const addingTo = naming && "parent" in naming ? naming.parent : undefined;
  const level = (parentId: number | null, depth: number): ReactNode => (
    <>
      {addingTo === parentId && <NameField depth={depth} initial="" />}
      {folders
        .filter((folder) => folder.parentId === parentId)
        .map((folder) => {
          const open = addingTo === folder.id || !closed.includes(folder.id);
          const hasChildren = folders.some((other) => other.parentId === folder.id);
          return (
            <div key={folder.id}>
              <FolderRow
                folder={folder}
                depth={depth}
                open={open}
                onToggle={hasChildren ? () => toggle(folder.id) : undefined}
              />
              {open && level(folder.id, depth + 1)}
            </div>
          );
        })}
    </>
  );

  return (
    <DropTarget accept={{ [FOLDER]: ([id]) => attempt(() => api.moveFolder(id, null)) }}>
      <Heading
        end={
          <IconButton label="New folder" className="size-6" onClick={() => startNaming({ parent: null })}>
            <Plus className="size-3.5" />
          </IconButton>
        }
      >
        Folders
      </Heading>
      {level(null, 0)}
      {folders.length === 0 && !naming && (
        <button
          type="button"
          className="px-2 py-1 text-left text-faint hover:text-text"
          onClick={() => startNaming({ parent: null })}
        >
          Add your first folder
        </button>
      )}
    </DropTarget>
  );
}

function FolderRow({
  folder,
  depth,
  open,
  onToggle,
}: {
  folder: Folder;
  depth: number;
  open: boolean;
  onToggle?: () => void;
}) {
  const active = useStore((s) => s.view.kind === "folder" && s.view.id === folder.id);
  const renaming = useStore((s) => s.naming !== null && "folder" in s.naming && s.naming.folder === folder.id);
  if (renaming) return <NameField depth={depth} initial={folder.name} />;
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <div
          draggable
          onDragStart={(event) => {
            event.stopPropagation();
            event.dataTransfer.setData(FOLDER, String(folder.id));
            event.dataTransfer.effectAllowed = "move";
          }}
          onKeyDown={(event) => {
            if (event.key === "F2") startNaming({ folder: folder.id });
            if (event.key === "Delete") attempt(() => deleteFolder(folder));
          }}
        >
          <DropTarget
            accept={{
              [SNIPPET]: (ids) => attempt(() => moveTo(ids, folder.id)),
              [FOLDER]: ([id]) => attempt(() => api.moveFolder(id, folder.id)),
            }}
          >
            <div style={{ paddingLeft: depth * 14 }}>
              <Row
                icon={<FolderIcon />}
                label={folder.name}
                active={active}
                onClick={() => attempt(() => showView({ kind: "folder", id: folder.id }))}
                end={
                  onToggle && (
                    <IconButton
                      label={open ? "Close folder" : "Open folder"}
                      className="size-6"
                      aria-expanded={open}
                      onClick={onToggle}
                    >
                      <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
                    </IconButton>
                  )
                }
              />
            </div>
          </DropTarget>
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        {/* The name field takes the focus when it opens; the menu must not take it back. */}
        <ContextMenu.Content className="menu" onCloseAutoFocus={(event) => event.preventDefault()}>
          <ContextMenu.Item
            className="menu-item"
            onSelect={() =>
              attempt(async () => {
                await showView({ kind: "folder", id: folder.id });
                await newSnippet();
              })
            }
          >
            <SquarePen /> New snippet here
          </ContextMenu.Item>
          <ContextMenu.Item className="menu-item" onSelect={() => startNaming({ parent: folder.id })}>
            <FolderPlus /> New subfolder
          </ContextMenu.Item>
          <ContextMenu.Item className="menu-item" onSelect={() => startNaming({ folder: folder.id })}>
            <Pencil /> Rename
          </ContextMenu.Item>
          <ContextMenu.Separator className="menu-line" />
          <ContextMenu.Item className="menu-item" onSelect={() => attempt(() => deleteFolder(folder))}>
            <Trash2 /> Delete
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

function NameField({ depth, initial }: { depth: number; initial: string }) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // A menu holds on to the focus until it has closed, so this has to wait for that.
    const timer = setTimeout(() => field.current?.focus());
    return () => clearTimeout(timer);
  }, []);
  return (
    <div style={{ paddingLeft: depth * 14 }}>
      <input
        ref={field}
        defaultValue={initial}
        placeholder="Folder name"
        aria-label="Folder name"
        spellCheck={false}
        onFocus={(event) => event.target.select()}
        onBlur={(event) => attempt(() => saveFolderName(event.target.value))}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") startNaming(null);
        }}
        className="h-7 w-full rounded-md border border-accent bg-raised px-2 outline-none"
      />
    </div>
  );
}
