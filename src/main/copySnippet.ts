import { api } from "../api";
import { findPlaceholders } from "../placeholders";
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
    await copyText(id, body);
  }
}

export async function copyText(id: number, text: string) {
  await api.insertSnippet(id, text, false);
  showToast("Copied");
}
