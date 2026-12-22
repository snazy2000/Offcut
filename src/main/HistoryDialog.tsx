import { MergeView } from "@codemirror/merge";
import { EditorState } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { useEffect, useRef, useState } from "react";
import { api, type Snippet, type Version } from "../api";
import { Button, cn, LanguageDot } from "../ui";
import { loadLanguage } from "./CodeEditor";
import { codeTheme } from "./codeTheme";
import { Hidden } from "./Hidden";
import { Modal } from "./Modal";
import { ask, attempt, openDialog, restoreVersion, showError, showToast } from "./store";

export function HistoryDialog({ id }: { id: number }) {
  const [current, setCurrent] = useState<Snippet | null>(null);
  const [versions, setVersions] = useState<Version[]>([]);
  const [chosen, setChosen] = useState<Version | null>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    Promise.all([api.snippet(id), api.versions(id)]).then(([snippet, all]) => {
      const older = all.filter(
        (version, index) =>
          index > 0 ||
          version.body !== snippet.body ||
          version.title !== snippet.title ||
          version.language !== snippet.language,
      );
      setCurrent(snippet);
      setVersions(older);
      setChosen(older[0] ?? null);
    }, showError);
  }, [id]);

  async function clear() {
    const yes = await ask({
      title: "Clear this snippet's history?",
      text: "All its older versions will be gone. The snippet itself stays as it is. This can't be undone.",
      action: "Clear history",
      danger: true,
    });
    if (!yes) return;
    await api.clearHistory(id);
    openDialog(null);
    showToast("History cleared");
  }

  if (!current) return null;
  return (
    <Modal title={`History of ${current.title || "Untitled"}`} className="h-[80vh] w-[1080px]">
      {chosen ? (
        <div className="flex min-h-0 flex-1">
          <div className="flex w-52 shrink-0 flex-col border-r border-line">
            <div role="listbox" aria-label="Versions" className="min-h-0 flex-1 overflow-auto p-1.5">
              {versions.map((version) => (
                <button
                  key={version.id}
                  type="button"
                  role="option"
                  aria-selected={version === chosen}
                  onClick={() => setChosen(version)}
                  className={cn(
                    "flex w-full flex-col rounded-md px-2.5 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent",
                    version === chosen ? "bg-active" : "hover:bg-hover",
                  )}
                >
                  <span>{when(version.savedAt)}</span>
                  <span className="flex w-full items-center gap-1.5 text-xs text-faint">
                    <LanguageDot language={version.language} />
                    <span className="truncate">{version.title || "Untitled"}</span>
                  </span>
                </button>
              ))}
            </div>
            <div className="border-t border-line p-2">
              <Button look="ghost" className="w-full" onClick={() => attempt(clear)}>
                Clear history
              </Button>
            </div>
          </div>
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex h-10 shrink-0 items-center border-b border-line pr-2.5 text-xs text-soft">
              <span className="flex-1 pl-4">{when(chosen.savedAt)}</span>
              <span className="flex-1 pl-4">Now</span>
              <Button look="primary" onClick={() => attempt(() => restoreVersion(chosen.id))}>
                Restore
              </Button>
            </div>
            {current.secret && !shown ? (
              <Hidden text="This snippet is hidden, and so are its older versions." onShow={() => setShown(true)} />
            ) : (
              <Compare version={chosen} current={current} />
            )}
          </div>
        </div>
      ) : (
        <p className="flex flex-1 items-center justify-center p-8 text-center text-soft">
          No older versions yet. One is kept each time you leave the snippet, or edit it again after a pause.
        </p>
      )}
    </Modal>
  );
}

function Compare({ version, current }: { version: Version; current: Snippet }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let view: MergeView | undefined;
    let latest = true;
    void Promise.all([loadLanguage(version.language), loadLanguage(current.language)]).then(([old, now]) => {
      if (!latest) return;
      const shared = [lineNumbers(), codeTheme, EditorState.readOnly.of(true), EditorView.editable.of(false)];
      view = new MergeView({
        parent: host.current!,
        a: { doc: version.body, extensions: [shared, old] },
        b: { doc: current.body, extensions: [shared, now] },
        collapseUnchanged: { margin: 3, minSize: 6 },
      });
    });
    return () => {
      latest = false;
      view?.destroy();
    };
  }, [version, current]);
  return <div ref={host} className="min-h-0 flex-1 overflow-auto" />;
}

function when(time: number) {
  return new Date(time).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
