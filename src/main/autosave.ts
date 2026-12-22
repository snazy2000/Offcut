import { api, type Patch } from "../api";
import { showError } from "./store";

const DELAY_MS = 400;

let waiting: { id: number; patch: Patch } | null = null;
let timer = 0;

/** Saves a change shortly after typing stops. */
export function saveSoon(id: number, patch: Patch) {
  if (waiting && waiting.id !== id) void flush();
  waiting = { id, patch: { ...waiting?.patch, ...patch } };
  clearTimeout(timer);
  timer = window.setTimeout(() => void flush(), DELAY_MS);
}

/** Saves what is waiting right now. */
export async function flush() {
  clearTimeout(timer);
  if (!waiting) return;
  const { id, patch } = waiting;
  waiting = null;
  try {
    await api.updateSnippet(id, patch);
  } catch (error) {
    // Keeps the change, so that the next save tries it again.
    if (!waiting) waiting = { id, patch };
    showError(error);
  }
}

let leaving: (() => Promise<void>) | null = null;

/** Runs `finish` once: when the snippet that is open is left, or when the window closes. */
export function onLeave(finish: () => Promise<void>) {
  leaving = finish;
  return () => {
    if (leaving === finish) void leaveSnippet();
  };
}

/** Saves what was just typed in the open snippet and finishes with it. */
export async function leaveSnippet() {
  const finish = leaving;
  leaving = null;
  await flush();
  await finish?.().catch(showError);
}
