import "@fontsource-variable/inter";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { QuickSearch } from "./quick/QuickSearch";
import "./styles.css";
import { followTheme } from "./theme";

// Only the main window pays for the editor; the search window never loads it.
const MainWindow = lazy(() => import("./main/MainWindow"));

// The browser's own menu and reload make no sense in an app, and reloading could lose typing.
window.addEventListener("contextmenu", (event) => {
  if (!(event.target as Element).closest("input, textarea, .cm-editor")) event.preventDefault();
});
window.addEventListener("keydown", (event) => {
  if (event.key === "F5" || (event.ctrlKey && event.key.toLowerCase() === "r")) event.preventDefault();
});

void followTheme().finally(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      {getCurrentWindow().label === "quick" ? (
        <QuickSearch />
      ) : (
        <Suspense>
          <MainWindow />
        </Suspense>
      )}
    </StrictMode>,
  );
});
