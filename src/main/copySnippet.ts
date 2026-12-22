import { api } from "../api";
import { fillPlaceholders, findPlaceholders } from "../placeholders";
import { flush } from "./autosave";
import { openDialog, select, showToast } from "./store";

/** Copies a snippet, asking for its placeholders first if it has any. */
export async function copySnippet(id: number) {
  await flush();
  const { body } = await api.snippet(id);
  if (findPlaceholders(body).length > 0) {
    select(id);
    openDialog("fill");
  } else {
    await copyFilled(id, body, {});
  }
}

export async function copyFilled(id: number, body: string, values: Record<string, string>) {
  const { text } = await fillPlaceholders(body, values);
  await api.insertSnippet(id, text, false);
  showToast("Copied");
}
