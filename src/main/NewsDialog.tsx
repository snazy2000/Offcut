import { Button } from "../ui";
import { releases, releasesSince } from "./changelog";
import { Modal } from "./Modal";
import { openDialog, useStore } from "./store";

/** What is new: after an update since the last version, and otherwise in all versions. */
export function NewsDialog() {
  const from = useStore((s) => s.updatedFrom);
  const version = useStore((s) => s.settings?.version);
  const shown = from ? releasesSince(from) : releases;
  return (
    <Modal title={from ? `Updated to version ${version}` : "What's new"} className="w-[560px]">
      <div className="min-h-0 overflow-auto px-5 pb-5 select-text">
        {shown.map(({ version, sections }) => (
          <section key={version} className="pt-5">
            <h2 className="text-[15px] font-semibold">Version {version}</h2>
            {sections.map(({ title, changes }) => (
              <div key={title} className="mt-3">
                <h3 className="mb-1 text-xs font-medium text-faint">{title}</h3>
                <ul className="list-disc space-y-1.5 pl-4.5 leading-5 marker:text-faint">
                  {changes.map((change) => (
                    <li key={change}>{formatted(change)}</li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        ))}
        {shown.length === 0 && <p className="pt-5 text-soft">Nothing was written down for this version.</p>}
      </div>
      {from && (
        <div className="flex justify-end border-t border-line p-3">
          <Button autoFocus look="primary" onClick={() => openDialog(null)}>
            Got it
          </Button>
        </div>
      )}
    </Modal>
  );
}

/** Shows `code` and **bold** the way they look on GitHub. */
function formatted(text: string) {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((part, index) => {
    if (part.startsWith("`")) {
      return (
        <code key={index} className="rounded border border-line bg-panel px-1 py-px font-mono text-xs">
          {part.slice(1, -1)}
        </code>
      );
    }
    return part.startsWith("**") ? <strong key={index}>{part.slice(2, -2)}</strong> : part;
  });
}
