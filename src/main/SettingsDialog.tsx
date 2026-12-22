import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useState, type ReactNode } from "react";
import { api, type Theme } from "../api";
import { fileExtensions } from "../languages";
import { Button, cn } from "../ui";
import { flush } from "./autosave";
import { Modal } from "./Modal";
import {
  ask,
  attempt,
  backUp,
  checkUpdate,
  installUpdate,
  loadSettings,
  openDialog,
  showNews,
  showToast,
  useStore,
} from "./store";
import { pickBackup, RestoreForm } from "./Vault";

export function SettingsDialog() {
  const settings = useStore((s) => s.settings);
  const updating = useStore((s) => s.updating);
  const [restoring, setRestoring] = useState<string | null>(null);
  useEffect(() => attempt(loadSettings), []);
  if (!settings) return null;

  async function chooseBackupDir() {
    const dir = await open({ title: "Choose a folder for backups", directory: true });
    if (!dir) return;
    await api.setSetting("backup_dir", dir);
    await backUp();
  }

  async function exportAll() {
    const yes = await ask({
      title: "Export without encryption?",
      text: "Every snippet is written to a plain file that anyone can read, including the ones you marked as secret.",
      action: "Choose a folder",
    });
    const dir = yes && (await open({ title: "Export to", directory: true }));
    if (!dir) return;
    await flush();
    const { path, count } = await api.exportAll(dir, fileExtensions);
    showToast(`Exported ${count} snippets to ${path}`);
  }

  return (
    <Modal title="Settings" className="w-[600px]">
      <div className="min-h-0 overflow-auto px-5 pb-5">
        <Section title="General">
          <Setting label="Theme">
            <Choice<Theme>
              value={settings.theme}
              options={{ system: "Windows", dark: "Dark", light: "Light" }}
              onChange={(theme) => api.setSetting("theme", theme)}
            />
          </Setting>
          <Setting label="Search from anywhere" help={settings.hotkeyWorks ? undefined : HOTKEY_TAKEN}>
            <HotkeyField keys={settings.hotkey} onChange={(keys) => api.setHotkey("hotkey", keys)} />
          </Setting>
          <Setting
            label="Save selected text"
            help={settings.saveHotkeyWorks ? "Makes a snippet from what you selected in any app." : HOTKEY_TAKEN}
          >
            <HotkeyField
              keys={settings.saveHotkey}
              onChange={(keys) => api.setHotkey("save_hotkey", keys)}
              canTurnOff
            />
          </Setting>
          <Setting label="Enter in the search window">
            <Choice
              value={settings.enter}
              options={{ paste: "Pastes", copy: "Copies" }}
              onChange={(enter) => api.setSetting("enter", enter)}
            />
          </Setting>
          <Setting label="Clipboard after pasting">
            <Choice
              value={settings.afterPaste}
              options={{ restore: "What you had copied", keep: "The snippet" }}
              onChange={(after) => api.setSetting("after_paste", after)}
            />
          </Setting>
          <Setting label="Start with Windows">
            <Choice
              value={settings.autostart ? "on" : "off"}
              options={{ on: "On", off: "Off" }}
              onChange={async (value) => {
                await api.setAutostart(value === "on");
                await loadSettings();
              }}
            />
          </Setting>
        </Section>

        <Section title="Backups">
          <Setting
            label="Folder"
            help={`${settings.backupDir}. Backups are encrypted, so a synced folder such as OneDrive is fine.`}
          >
            <Button onClick={() => attempt(chooseBackupDir)}>Change</Button>
          </Setting>
          <Setting label="Every day" help={lastBackup(settings.lastBackup)}>
            <Button onClick={() => attempt(backUp)}>Back up now</Button>
          </Setting>
          <Setting label="Restore a backup">
            <Button onClick={() => attempt(async () => setRestoring(await pickBackup()))}>Choose</Button>
          </Setting>
          {restoring && <RestoreForm path={restoring} onDone={() => setRestoring(null)} />}
        </Section>

        <Section title="Your data">
          <Setting label="Recovery key" help="Unlocks your snippets on another PC.">
            <Button onClick={() => openDialog("recovery")}>Show</Button>
          </Setting>
          <Setting label="Export to plain files" help="One file per snippet, in the same folders. Not encrypted.">
            <Button onClick={() => attempt(exportAll)}>Export</Button>
          </Setting>
        </Section>

        <Section title="Updates">
          <Setting
            label={`Version ${settings.version}`}
            help={settings.update ? `Version ${settings.update} is available. Your snippets are backed up first.` : undefined}
          >
            {settings.update || updating ? (
              <Button onClick={() => attempt(installUpdate)}>{updating ? "Updating…" : "Update now"}</Button>
            ) : (
              <Button onClick={() => attempt(checkUpdate)}>Check now</Button>
            )}
          </Setting>
          <Setting label="What's new">
            <Button onClick={() => showNews(null)}>Show</Button>
          </Setting>
          <Setting label="Check every day" help="Only asks GitHub for the newest version number.">
            <Choice
              value={settings.checkUpdates ? "on" : "off"}
              options={{ on: "On", off: "Off" }}
              onChange={(value) => api.setSetting("check_updates", value)}
            />
          </Setting>
        </Section>
      </div>
    </Modal>
  );
}

function lastBackup(time: number | null) {
  if (!time) return "No backup yet.";
  const when = new Date(time).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  return `Last backup: ${when}. The newest 14 are kept.`;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="pt-5">
      <h2 className="mb-1 text-xs font-medium text-faint">{title}</h2>
      {children}
    </section>
  );
}

function Setting({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center gap-6 border-b border-line py-2 last:border-0">
      <div className="min-w-0 flex-1">
        <div>{label}</div>
        {help && <div className="text-xs break-words text-soft">{help}</div>}
      </div>
      {children}
    </div>
  );
}

function Choice<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: Record<T, string>;
  onChange: (value: T) => Promise<void>;
}) {
  return (
    <div role="radiogroup" className="flex shrink-0 rounded-md border border-line bg-panel p-0.5">
      {(Object.keys(options) as T[]).map((option) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={option === value}
          onClick={() => attempt(() => onChange(option))}
          className={cn(
            "h-6 rounded px-2.5 outline-none focus-visible:ring-2 focus-visible:ring-accent",
            option === value ? "bg-active font-medium" : "text-soft hover:text-text",
          )}
        >
          {options[option]}
        </button>
      ))}
    </div>
  );
}

const HOTKEY_TAKEN = "This shortcut isn't working. Another app may be using it.";

function HotkeyField({
  keys,
  onChange,
  canTurnOff,
}: {
  keys: string;
  onChange: (keys: string) => Promise<void>;
  canTurnOff?: boolean;
}) {
  const [listening, setListening] = useState(false);
  return (
    <Button
      onClick={() => setListening(true)}
      onBlur={() => setListening(false)}
      onKeyDown={(event) => {
        if (!listening) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === "Escape") return setListening(false);
        if (["Control", "Shift", "Alt", "Meta"].includes(event.key)) return;
        if (canTurnOff && event.key === "Backspace") {
          setListening(false);
          return attempt(() => onChange(""));
        }
        const isFunctionKey = /^F\d+$/.test(event.code);
        // Without one of these the shortcut would swallow a key you type with.
        if (!event.ctrlKey && !event.altKey && !event.metaKey && !isFunctionKey) return;
        const parts = [
          event.ctrlKey && "Ctrl",
          event.altKey && "Alt",
          event.shiftKey && "Shift",
          event.metaKey && "Super",
          event.code.replace(/^(Key|Digit)/, ""),
        ];
        setListening(false);
        attempt(() => onChange(parts.filter(Boolean).join("+")));
      }}
    >
      {listening
        ? `Press a shortcut${canTurnOff ? ", or Backspace for none" : ""}`
        : keys.replaceAll("+", " + ") || "Off"}
    </Button>
  );
}
