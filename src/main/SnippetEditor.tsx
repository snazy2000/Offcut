import { Copy, CopyPlus, Ellipsis, Eye, FolderClosed, History, Lock, LockOpen, Star, Trash2 } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useEffect, useRef, useState } from "react";
import { api, type Patch, type Snippet } from "../api";
import { detectLanguage } from "../detectLanguage";
import { Button, cn, IconButton } from "../ui";
import { flush, onLeave, saveSoon } from "./autosave";
import { CodeEditor } from "./CodeEditor";
import { copySnippet } from "./copySnippet";
import { LanguagePicker } from "./LanguagePicker";
import {
  attempt,
  deleteForever,
  duplicate,
  folderPath,
  openDialog,
  restore,
  showError,
  trash,
  useStore,
} from "./store";
import { TagEditor } from "./TagEditor";

export function SnippetEditor() {
  const selected = useStore((s) => s.selected);
  const revision = useStore((s) => s.revision);
  if (selected === null) {
    return <div className="flex flex-1 items-center justify-center text-faint">Choose a snippet, or press Ctrl+N.</div>;
  }
  // A new key means a new editor, so nothing of the last snippet (such as its undo steps) stays.
  return <Loader key={`${selected}:${revision}`} id={selected} />;
}

function Loader({ id }: { id: number }) {
  const [snippet, setSnippet] = useState<Snippet | null>(null);
  useEffect(() => {
    let latest = true;
    api.snippet(id).then((loaded) => latest && setSnippet(loaded), showError);
    return () => {
      latest = false;
    };
  }, [id]);
  return snippet ? <Editor snippet={snippet} /> : <div className="flex-1" />;
}

function Editor({ snippet }: { snippet: Snippet }) {
  const { id } = snippet;
  const [title, setTitle] = useState(snippet.title);
  const [language, setLanguage] = useState(snippet.language);
  const [tags, setTags] = useState(snippet.tags);
  const [secret, setSecret] = useState(snippet.secret);
  const [shown, setShown] = useState(!snippet.secret);
  const body = useRef(snippet.body);
  const folders = useStore((s) => s.folders);
  const fresh = useStore((s) => s.fresh === id);
  // The list is loaded again after every change, wherever it was made.
  const row = useStore((s) => s.rows.find((other) => other.id === id));
  const favourite = row?.favourite ?? snippet.favourite;
  const folderId = row ? row.folderId : snippet.folderId;
  const trashed = (row ?? snippet).deletedAt !== null;

  const save = (patch: Patch) => saveSoon(id, patch);

  // On leaving: keep a version, or drop a new snippet that nothing was put in.
  const latest = useRef({ named: true, trashed });
  useEffect(() => {
    latest.current = { named: title.trim() !== "" || tags.length > 0, trashed };
  });
  useEffect(
    () =>
      onLeave(async () => {
        if (latest.current.trashed) return;
        if (!latest.current.named && !body.current.trim()) {
          await api.setTrashed(id, true);
          await api.purge(id);
        } else {
          await api.checkpoint(id);
        }
      }),
    [id],
  );

  function changeLanguage(name: string) {
    setLanguage(name);
    save({ language: name });
  }

  return (
    <section aria-label="Snippet" className="flex min-w-0 flex-1 flex-col">
      {trashed && (
        <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line bg-panel px-4 text-soft">
          <span className="flex-1">This snippet is in the trash.</span>
          <Button onClick={() => attempt(() => restore(id))}>Restore</Button>
          <Button look="ghost" onClick={() => attempt(() => deleteForever(id))}>
            Delete forever
          </Button>
        </div>
      )}
      <div className="flex shrink-0 items-center gap-0.5 pt-3 pr-3 pl-5">
        <input
          value={title}
          autoFocus={fresh}
          readOnly={trashed}
          spellCheck={false}
          placeholder="Untitled"
          aria-label="Title"
          onChange={(event) => {
            setTitle(event.target.value);
            save({ title: event.target.value });
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            document.querySelector<HTMLElement>(".cm-content")?.focus();
          }}
          className="h-8 min-w-0 flex-1 bg-transparent text-lg font-semibold outline-none placeholder:text-faint"
        />
        {!trashed && (
          <>
            <IconButton
              label={favourite ? "Remove from favourites" : "Add to favourites"}
              active={favourite}
              onClick={() => attempt(() => api.updateSnippet(id, { favourite: !favourite }))}
            >
              <Star className={cn("size-4", favourite && "fill-star text-star")} />
            </IconButton>
            <IconButton
              label={secret ? "Stop hiding this snippet" : "Hide this snippet, for keys and passwords"}
              active={secret}
              onClick={() => {
                setSecret(!secret);
                attempt(() => api.updateSnippet(id, { secret: !secret }));
              }}
            >
              {secret ? <Lock className="size-4" /> : <LockOpen className="size-4" />}
            </IconButton>
            <IconButton
              label="History (Ctrl+H)"
              onClick={() =>
                attempt(async () => {
                  await flush();
                  await api.checkpoint(id);
                  openDialog("history");
                })
              }
            >
              <History className="size-4" />
            </IconButton>
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <IconButton label="More">
                  <Ellipsis className="size-4" />
                </IconButton>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content align="end" sideOffset={4} className="menu">
                  <DropdownMenu.Item className="menu-item" onSelect={() => attempt(() => duplicate(id))}>
                    <CopyPlus /> Duplicate
                  </DropdownMenu.Item>
                  <DropdownMenu.Item className="menu-item" onSelect={() => attempt(() => trash(id))}>
                    <Trash2 /> Move to trash
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
            <Button className="ml-1.5" title="Copy (Ctrl+Shift+C)" onClick={() => attempt(() => copySnippet(id))}>
              <Copy className="size-3.5" /> Copy
            </Button>
          </>
        )}
      </div>
      <div className="flex shrink-0 items-start gap-1 border-b border-line pt-1 pr-3 pb-2 pl-3">
        <LanguagePicker language={language} disabled={trashed} onChange={changeLanguage} />
        {!trashed && <FolderPicker label={folderPath(folders, folderId) || "No folder"} id={id} />}
        <div className="flex min-h-7 flex-1 items-center">
          <TagEditor
            tags={tags}
            disabled={trashed}
            onChange={(next) => {
              setTags(next);
              save({ tags: next });
            }}
          />
        </div>
      </div>
      {shown ? (
        <CodeEditor
          key={String(trashed)}
          initial={body.current}
          language={language}
          readOnly={trashed}
          onChange={(text) => {
            body.current = text;
            save({ body: text });
          }}
          onPaste={(text) => {
            const detected = language ? "" : detectLanguage(text);
            if (detected) changeLanguage(detected);
          }}
        />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-soft">
          <Lock className="size-5 text-faint" />
          <p>This snippet is hidden. You can copy it without showing it.</p>
          <Button onClick={() => setShown(true)}>
            <Eye className="size-3.5" /> Show
          </Button>
        </div>
      )}
    </section>
  );
}

function FolderPicker({ id, label }: { id: number; label: string }) {
  const folders = useStore((s) => s.folders);
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        aria-label={`Folder: ${label}`}
        className="flex h-7 max-w-52 items-center gap-1.5 rounded-md px-2 text-soft outline-none hover:bg-hover hover:text-text focus-visible:ring-2 focus-visible:ring-accent"
      >
        <FolderClosed className="size-3.5 shrink-0 text-faint" />
        <span className="truncate">{label}</span>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={4} className="menu">
          <DropdownMenu.Item className="menu-item" onSelect={() => attempt(() => api.moveSnippet(id, null))}>
            No folder
          </DropdownMenu.Item>
          {folders.map((folder) => (
            <DropdownMenu.Item
              key={folder.id}
              className="menu-item"
              onSelect={() => attempt(() => api.moveSnippet(id, folder.id))}
            >
              {folderPath(folders, folder.id)}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
