import { listen } from "@tauri-apps/api/event";
import { ClipboardCheck, Lock, Search, Star } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { api, signalPainted, signalReady, type Outcome, type Snippet, type SnippetRow } from "../api";
import { FillForm } from "../FillForm";
import { fillPlaceholders, findPlaceholders } from "../placeholders";
import { Button, cn, Keys, LanguageDot } from "../ui";

const LIMIT = 50;
const PREVIEW_LENGTH = 4000;

/** Why a snippet was copied but not pasted. */
const PASTE_PROBLEMS: Partial<Record<Outcome, string>> = {
  blocked: "The app you were using runs as administrator, and Windows doesn't let other apps paste into it.",
  failed: "The app you were using didn't come back to the front.",
};

export function QuickSearch() {
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<SnippetRow[]>([]);
  const [index, setIndex] = useState(0);
  const [current, setCurrent] = useState<Snippet | null>(null);
  const [filling, setFilling] = useState<{ snippet: Snippet; paste: boolean } | null>(null);
  const [enterPastes, setEnterPastes] = useState(true);
  const [problem, setProblem] = useState("");
  const [notPasted, setNotPasted] = useState("");
  // Goes up to load again even though the query is the same.
  const [visit, setVisit] = useState(0);

  useEffect(() => {
    const loadSettings = () => void api.settings().then((s) => setEnterPastes(s.enter === "paste"), () => {});
    loadSettings();
    void signalReady();
    const stops = [
      listen("quick-shown", () => {
        setQuery("");
        setFilling(null);
        setProblem("");
        setNotPasted("");
        setVisit((n) => n + 1);
        input.current?.focus();
        signalPainted();
      }),
      listen("changed", () => setVisit((n) => n + 1)),
      listen("settings", loadSettings),
    ];
    return () => stops.forEach((stop) => void stop.then((off) => off()));
  }, []);

  useEffect(() => {
    let latest = true;
    api.find({ kind: query.trim() ? "all" : "recent" }, query, LIMIT).then(
      (found) => {
        if (!latest) return;
        setRows(found);
        setIndex(0);
        setProblem("");
      },
      (error) => latest && (setRows([]), setProblem(String(error))),
    );
    return () => {
      latest = false;
    };
  }, [query, visit]);

  const selected = rows[index];
  useEffect(() => {
    let latest = true;
    if (!selected) setCurrent(null);
    else void api.snippet(selected.id).then((snippet) => latest && setCurrent(snippet), () => {});
    return () => {
      latest = false;
    };
  }, [selected]);

  async function use(paste: boolean) {
    if (problem === "locked") return api.openMain(null);
    if (!selected) return;
    const snippet = await api.snippet(selected.id);
    if (findPlaceholders(snippet.body).length > 0) setFilling({ snippet, paste });
    else await insert(snippet, {}, paste);
  }

  async function insert(snippet: Snippet, values: Record<string, string>, paste: boolean) {
    try {
      const { text, back } = await fillPlaceholders(snippet.body, values);
      const outcome = await api.insertSnippet(snippet.id, text, paste, back);
      setNotPasted(PASTE_PROBLEMS[outcome] ?? "");
      if (outcome === "copied") await api.hideQuick();
    } catch (error) {
      setFilling(null);
      setProblem(String(error));
    }
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    const move = (step: number) => setIndex((i) => Math.max(0, Math.min(rows.length - 1, i + step)));
    const ctrl = event.ctrlKey && !event.altKey;
    if (event.key === "ArrowDown") move(1);
    else if (event.key === "ArrowUp") move(-1);
    else if (event.key === "PageDown") move(8);
    else if (event.key === "PageUp") move(-8);
    else if (event.key === "Enter") void use(ctrl ? !enterPastes : enterPastes);
    else if (event.key === "Escape") void api.hideQuick();
    else if (ctrl && event.key.toLowerCase() === "n") void api.openMain(null, true);
    else if (ctrl && event.key.toLowerCase() === "e" && selected) void api.openMain(selected.id);
    else return;
    event.preventDefault();
  }

  if (notPasted) {
    return (
      <Frame>
        <div
          role="alert"
          className="flex flex-1 flex-col items-center justify-center gap-2 px-16 text-center"
          onKeyDown={(event) => event.key === "Escape" && void api.hideQuick()}
        >
          <ClipboardCheck className="mb-1 size-6 text-faint" />
          <h1 className="text-[15px] font-semibold">Copied, but not pasted</h1>
          <p className="text-soft">{notPasted}</p>
          <p className="text-soft">
            Press <Keys>Ctrl V</Keys> there to paste it yourself.
          </p>
          <Button autoFocus look="primary" className="mt-3" onClick={() => void api.hideQuick()}>
            Got it
          </Button>
        </div>
      </Frame>
    );
  }

  if (filling) {
    const { snippet, paste } = filling;
    return (
      <Frame>
        <header className="border-b border-line px-4 py-3.5 text-[15px]">{snippet.title || "Untitled"}</header>
        <FillForm
          placeholders={findPlaceholders(snippet.body)}
          action={paste ? "Paste" : "Copy"}
          onDone={(values) => void insert(snippet, values, paste)}
          onCancel={() => {
            setFilling(null);
            requestAnimationFrame(() => input.current?.focus());
          }}
        />
      </Frame>
    );
  }

  return (
    <Frame>
      <div className="flex items-center gap-2.5 border-b border-line px-4" onKeyDown={onKeyDown}>
        <Search className="size-4 shrink-0 text-faint" />
        <input
          ref={input}
          autoFocus
          spellCheck={false}
          value={query}
          placeholder="Search snippets, or #tag"
          aria-label="Search snippets"
          onChange={(event) => setQuery(event.target.value)}
          className="h-12 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint"
        />
      </div>
      {rows.length === 0 ? (
        <Empty query={query} problem={problem} />
      ) : (
        <div className="flex min-h-0 flex-1">
          <ul role="listbox" aria-label="Snippets" className="w-[310px] shrink-0 overflow-auto p-1.5">
            {rows.map((row, i) => (
              <Result
                key={row.id}
                row={row}
                active={i === index}
                onSelect={() => setIndex(i)}
                onUse={() => void use(enterPastes)}
              />
            ))}
          </ul>
          <Preview snippet={current} />
        </div>
      )}
      <footer className="flex h-9 items-center gap-4 border-t border-line px-4 text-xs text-soft">
        <span>
          <Keys>Enter</Keys> {enterPastes ? "Paste" : "Copy"}
        </span>
        <span>
          <Keys>Ctrl Enter</Keys> {enterPastes ? "Copy" : "Paste"}
        </span>
        <span>
          <Keys>Ctrl E</Keys> Edit
        </span>
        <span className="ml-auto">
          <Keys>Ctrl N</Keys> New snippet
        </span>
      </footer>
    </Frame>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  return <div className="flex h-full flex-col overflow-hidden border border-line bg-bg">{children}</div>;
}

function Empty({ query, problem }: { query: string; problem: string }) {
  const message =
    problem === "locked"
      ? "Your snippets are locked. Press Enter to unlock them."
      : problem || (query.trim() ? "Nothing matches that." : "No snippets yet. Press Ctrl+N to add one.");
  return <div className="flex flex-1 items-center justify-center px-8 text-center text-soft">{message}</div>;
}

function Result({
  row,
  active,
  onSelect,
  onUse,
}: {
  row: SnippetRow;
  active: boolean;
  onSelect: () => void;
  onUse: () => void;
}) {
  const item = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (active) item.current?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return (
    <li
      ref={item}
      role="option"
      aria-selected={active}
      // Keeps the cursor in the search box, so the keyboard still works after a click.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onSelect}
      onDoubleClick={onUse}
      className={cn("flex h-8 items-center gap-2.5 rounded-md px-2.5", active && "bg-active")}
    >
      <LanguageDot language={row.language} />
      <span className="min-w-0 flex-1 truncate">{row.title || row.preview || "Untitled"}</span>
      {row.secret && <Lock className="size-3 shrink-0 text-faint" />}
      {row.favourite && <Star className="size-3 shrink-0 fill-star text-star" />}
    </li>
  );
}

function Preview({ snippet }: { snippet: Snippet | null }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col border-l border-line">
      {snippet?.notes && <p className="border-b border-line px-3.5 py-2 text-xs text-soft">{snippet.notes}</p>}
      <pre className="min-h-0 flex-1 overflow-auto p-3.5 font-mono text-xs leading-5 break-words whitespace-pre-wrap text-soft">
        {snippet?.secret ? "Secret. You can still paste or copy it." : snippet?.body.slice(0, PREVIEW_LENGTH)}
      </pre>
      {snippet && (snippet.language || snippet.tags.length > 0) && (
        <div className="flex h-8 shrink-0 items-center gap-2 overflow-hidden border-t border-line px-3.5 text-xs text-faint">
          {snippet.language && <span>{snippet.language}</span>}
          {snippet.tags.map((tag) => (
            <span key={tag}>#{tag}</span>
          ))}
        </div>
      )}
    </div>
  );
}
