import React from "react";
import ReactDOM from "react-dom/client";
// Only `Message` and `ConfigProvider` are used from Arco (all visible UI is
// hand-rolled in styles/theme.css), so import ONLY those components' CSS instead
// of the full ~676 KB `dist/css/arco.css`. `Message/style/css.js` pulls in Arco's
// base tokens/reset (`../../style/index.css`, ~24 KB) plus the Message styles;
// ConfigProvider needs only that same base, so this one import covers both.
import "@arco-design/web-react/es/Message/style/css.js";
// xterm.js's own stylesheet, needed for cursor/selection rendering inside the
// interactive Terminal feature. A second sanctioned global-CSS exception
// alongside Arco's — see "Console / output surfaces" in
// docs/ui-conventions.md. All ProcMix-authored terminal chrome (tabs, panel
// mode switch) still lives in theme.css; only xterm's own canvas rendering
// depends on this file.
import "@xterm/xterm/css/xterm.css";
import "./styles/theme.css";
import "./i18n";
import App from "./App";
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import { installContextMenuGuard } from "./utils/contextMenuGuard";
import i18n from "./i18n";

installContextMenuGuard();

// The static boot loader in `index.html` has been on screen while this module
// graph was loading (the slow phase under `tauri dev`); flip its label to the
// mounting stage right before React replaces it. See `types/bootStage.d.ts`.
window.__bootStage?.("mount");

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root element #root not found");
}

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <React.Suspense
      fallback={
        <div className="empty-state">{i18n.t("common.loading")}</div>
      }
    >
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    </React.Suspense>
  </React.StrictMode>,
);
