import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useState } from "react";
import { api } from "../api";
import { Button, Input } from "../ui";
import { Modal } from "./Modal";
import { attempt, openDialog, showError, showToast } from "./store";

/** Shown when this Windows account can't read the key, for example on a new PC. */
export function Unlock() {
  const [key, setKey] = useState("");
  const [problem, setProblem] = useState("");
  const [backup, setBackup] = useState<string | null>(null);

  async function submit() {
    try {
      if (backup) await api.restoreBackup(backup, key);
      else await api.unlock(key);
    } catch (error) {
      setProblem(String(error));
    }
  }

  return (
    <div className="flex h-full items-center justify-center">
      <form
        className="flex w-[430px] flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h1 className="text-lg font-semibold">Your snippets are locked</h1>
        <p className="text-soft">
          Windows couldn't unlock them. This happens on a new PC or after Windows was reset. Enter your recovery key to
          carry on.
        </p>
        <textarea
          autoFocus
          rows={3}
          value={key}
          spellCheck={false}
          aria-label="Recovery key"
          placeholder="XXXX-XXXX-XXXX-…"
          onChange={(event) => setKey(event.target.value)}
          className="resize-none rounded-md border border-line bg-raised p-2.5 font-mono outline-none focus:border-accent"
        />
        {backup && <p className="truncate text-xs text-soft">Restoring from {backup}</p>}
        {problem && (
          <p role="alert" className="text-danger">
            {problem}
          </p>
        )}
        <div className="flex gap-2">
          <Button type="submit" look="primary" disabled={!key.trim()}>
            {backup ? "Restore" : "Unlock"}
          </Button>
          <Button look="ghost" onClick={() => void pickBackup().then(setBackup, showError)}>
            Use a backup instead
          </Button>
        </div>
      </form>
    </div>
  );
}

export function pickBackup() {
  return open({ title: "Choose a backup", filters: [{ name: "SimpleSnipMan backup", extensions: ["db"] }] });
}

export function RecoveryDialog() {
  const [key, setKey] = useState("");
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    api.recoveryKey().then(setKey, showError);
  }, []);
  return (
    <Modal title="Your recovery key">
      <div className="flex flex-col gap-4 p-5">
        <p className="text-soft">
          Your snippets are encrypted, and your Windows sign-in unlocks them on this PC. On any other PC, or if Windows
          is reset, you need this key. <strong className="text-text">Without it they can't be recovered.</strong>
        </p>
        <pre className="rounded-md border border-line bg-panel p-3 text-center font-mono text-sm leading-7 whitespace-pre-wrap">
          {key.replace(/((?:[^-]+-){4}[^-]+)-/g, "$1\n")}
        </pre>
        <p className="text-soft">Keep it somewhere other than this PC, such as in a password manager or on paper.</p>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={saved} onChange={(event) => setSaved(event.target.checked)} />
          I've saved it somewhere safe
        </label>
        <div className="flex justify-end gap-2">
          <Button
            onClick={() =>
              attempt(async () => {
                await api.copyRecoveryKey();
                showToast("Copied. It clears from the clipboard in 30 seconds.");
              })
            }
          >
            Copy key
          </Button>
          <Button
            look="primary"
            disabled={!saved}
            onClick={() =>
              attempt(async () => {
                await api.setSetting("recovery_saved", "1");
                openDialog(null);
              })
            }
          >
            Done
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** Restoring over the current snippets, from the settings page. */
export function RestoreForm({ path, onDone }: { path: string; onDone: () => void }) {
  const [key, setKey] = useState("");
  return (
    <form
      className="mt-2 flex flex-col gap-2 rounded-md border border-line p-3"
      onSubmit={(event) => {
        event.preventDefault();
        attempt(async () => {
          await api.restoreBackup(path, key);
          onDone();
          showToast("Backup restored");
        });
      }}
    >
      <p className="text-soft">
        This replaces all your current snippets with the ones in{" "}
        <span className="text-text">{path.split("\\").pop()}</span>. A copy of the current ones is kept next to the
        vault.
      </p>
      <Input
        autoFocus
        value={key}
        placeholder="Recovery key, only if the backup is from another PC"
        aria-label="Recovery key"
        onChange={(event) => setKey(event.target.value)}
      />
      <div className="flex justify-end gap-2">
        <Button look="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button look="danger" type="submit">
          Replace my snippets
        </Button>
      </div>
    </form>
  );
}
