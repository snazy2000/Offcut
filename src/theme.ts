import { listen } from "@tauri-apps/api/event";
import { api, type Theme } from "./api";

const systemDark = matchMedia("(prefers-color-scheme: dark)");
let theme: Theme = "system";

function apply() {
  const dark = theme === "dark" || (theme === "system" && systemDark.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

async function load() {
  // While the vault is locked its settings can't be read, so this follows Windows.
  theme = await api.settings().then(
    (settings) => settings.theme,
    () => "system" as const,
  );
  apply();
}

/** Applies the chosen theme now and whenever it changes, in the app or in Windows. */
export async function followTheme() {
  systemDark.addEventListener("change", apply);
  void listen("settings", load);
  await load();
}
