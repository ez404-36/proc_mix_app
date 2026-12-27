import { lazy, Suspense, useEffect } from "react";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { ConfigProvider } from "@arco-design/web-react";
import enUS from "@arco-design/web-react/es/locale/en-US";
import ruRU from "@arco-design/web-react/es/locale/ru-RU";
import type { Locale } from "@arco-design/web-react/es/locale/interface";
import { useUIStore } from "./stores/uiStore";
import { useExecutionStore } from "./stores/executionStore";
import { useTheme } from "./hooks/useTheme";
import { useAppVersion } from "./hooks/useAppVersion";
import type { Theme, View } from "./types";
import type { Language } from "./i18n";
import { AdminPasswordPrompt } from "./components/AdminPasswordPrompt";
import { VariablePrompt } from "./components/VariablePrompt";
import { WorkingDirPrompt } from "./components/WorkingDirPrompt/WorkingDirPrompt";
import { RemoteHostPrompt } from "./components/RemoteHostPrompt/RemoteHostPrompt";
import { SshPasswordPrompt } from "./components/SshPasswordPrompt/SshPasswordPrompt";
import { Home } from "./components/Home";
import { Library } from "./components/Library";
import { MiniAppEditor, MiniAppRunner } from "./components/MiniApps";
import { ScheduleEditor } from "./components/Scheduler";
// Lazy-load the workflow Editor so @xyflow/react (~178 kB) is split into its
// own async chunk rather than the startup bundle. The editor is only reached
// via the "editor" view (opened on demand), so its reactflow dependency never
// needs to load until the user opens a workflow.
const Editor = lazy(() =>
  import("./components/Editor").then((m) => ({ default: m.Editor })),
);
import { CommandEditor } from "./components/CommandEditor";
import { History } from "./components/History";
import { Settings } from "./components/Settings";
import { Plugins } from "./components/Plugins";
import { CommandPalette } from "./components/CommandPalette";
import { ProcMixSelfMetricsTooltip } from "./components/ProcMixSelfMetricsTooltip";
import { HttpServerPanel } from "./components/HttpServerPanel";
import { EnvManager } from "./components/EnvManager";
import { OutputPanel } from "./components/OutputPanel";
import {
  EnvIcon,
  HistoryIcon,
  HomeIcon,
  LibraryIcon,
  SpinnerIcon,
  PluginsIcon,
  SettingsIcon,
  SidebarToggleIcon,
  TerminalIcon,
  ThemeIcon,
} from "./components/icons";
import { ContextMenuProvider } from "./components/ContextMenu";
import { UpdateDialog } from "./components/UpdateDialog";
import { useUpdateStore } from "./stores/updateStore";
import { useExecutionBridge } from "./hooks/useExecutionBridge";
import { useWorkflowBridge } from "./hooks/useWorkflowBridge";
import { useHttpServerBridge } from "./hooks/useHttpServerBridge";
import { useMiniAppWindowBridge } from "./hooks/useMiniAppWindowBridge";
import { useGlobalShortcut } from "./hooks/useGlobalShortcut";
import { useI18nBridge } from "./hooks/useI18nBridge";
import { useSeedBootstrap } from "./hooks/useSeedBootstrap";
import { useTrayLocalization } from "./hooks/useTrayLocalization";
import logoUrl from "./assets/logo.svg";

interface NavItem {
  view: View;
  labelKey:
    | "nav.home"
    | "nav.library"
    | "nav.history"
    | "nav.settings"
    | "nav.plugins"
    | "nav.env";
  Icon: () => ReactElement;
}

// The "editor" view is intentionally absent: the workflow editor is opened
// only via "+ New workflow" / "Edit" / the workflow view modal — never from a
// top-level menu item. It remains a valid `View` reachable through those
// flows (see `renderView`), it just has no sidebar button.
//
const NAV_ITEMS: NavItem[] = [
  { view: "home", labelKey: "nav.home", Icon: HomeIcon },
  { view: "library", labelKey: "nav.library", Icon: LibraryIcon },
  { view: "history", labelKey: "nav.history", Icon: HistoryIcon },
  { view: "env", labelKey: "nav.env", Icon: EnvIcon },
  { view: "plugins", labelKey: "nav.plugins", Icon: PluginsIcon },
  { view: "settings", labelKey: "nav.settings", Icon: SettingsIcon },
];

const THEME_CYCLE: Theme[] = ["light", "dark", "system"];

// ru-RU shipped by @arco-design/web-react omits the Form and ColorPicker
// entries that are required by the Locale interface. Fall back to en-US for
// those keys so unaffected components still render in Russian while the
// missing pieces remain in English until the upstream locale catches up.
const ARCO_LOCALE_MAP: Record<Language, Locale> = {
  en: enUS,
  ru: { ...enUS, ...ruRU },
};

function renderView(view: View): ReactElement {
  switch (view) {
    case "home":
      return <Home />;
    case "library":
      return <Library />;
    case "scheduler-editor":
      return <ScheduleEditor />;
    case "editor":
      return <Editor />;
    case "command-editor":
      return <CommandEditor />;
    case "history":
      return <History />;
    case "env":
      return <EnvManager />;
    case "settings":
      return <Settings />;
    case "plugins":
      return <Plugins />;
    case "miniapps":
      // The standalone Mini-Apps view no longer has a sidebar entry — it is
      // reached only via the Library's Mini-Apps tab. This case remains so
      // `View` stays exhaustive without special-casing the switch; nothing
      // navigates here anymore (see `docs/glossary.md` navigation notes).
      return <Library />;
    case "miniapp-editor":
      return <MiniAppEditor />;
    case "miniapp-runner":
      return <MiniAppRunner />;
  }
}

function App(): ReactElement {
  const { t } = useTranslation();
  const currentView = useUIStore((s) => s.currentView);
  const creationDraftTransitionId = useUIStore(
    (s) => s.creationDraftTransitionId,
  );
  const endCreationDraftTransition = useUIStore(
    (s) => s.endCreationDraftTransition,
  );
  // Route sidebar navigation through `requestNavigation` (not `setView`)
  // so leaving a dirty command editor triggers the unsaved-changes guard
  // instead of silently discarding edits.
  const requestNavigation = useUIStore((s) => s.requestNavigation);
  const sidebarCollapsed = useUIStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useUIStore((s) => s.toggleSidebar);
  const togglePalette = useUIStore((s) => s.togglePalette);
  const language = useUIStore((s) => s.language);
  const setPanelOpen = useExecutionStore((s) => s.setPanelOpen);
  const appVersion = useAppVersion();
  const { theme, setTheme } = useTheme();

  const updateInfo = useUpdateStore((s) => s.info);
  const updateDismissed = useUpdateStore((s) => s.dismissed);
  const updateModalOpen = useUpdateStore((s) => s.isModalOpen);
  const openUpdateModal = useUpdateStore((s) => s.openModal);
  const closeUpdateModal = useUpdateStore((s) => s.closeModal);
  const checkForUpdate = useUpdateStore((s) => s.checkForUpdate);

  useExecutionBridge();
  useWorkflowBridge();
  useHttpServerBridge();
  useMiniAppWindowBridge();
  useGlobalShortcut();
  useI18nBridge();
  useSeedBootstrap();
  useTrayLocalization();

  useEffect(() => {
    const timer = setTimeout(() => void checkForUpdate(), 5000);
    return () => clearTimeout(timer);
  }, [checkForUpdate]);

  // Global Ctrl/Cmd+K handler.
  useEffect(() => {
    const handler = (e: KeyboardEvent): void => {
      const isPaletteShortcut =
        // `event.code` is the physical key, so this keeps working when a
        // non-Latin keyboard layout makes `event.key` Cyrillic (WebKitGTK).
        (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.code === "KeyK";
      if (isPaletteShortcut) {
        e.preventDefault();
        togglePalette();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [togglePalette]);

  // The destination editor may spend a frame or two resolving IPC-backed
  // defaults. Keep one app-level acknowledgement so a selected draft always
  // gives immediate, visible feedback instead of seeming ignored.
  useEffect(() => {
    if (creationDraftTransitionId === null) return;
    // Editors normally clear this after their draft commit. Keep a failsafe
    // for invalid target teardown / IPC failure so the overlay cannot trap UI.
    const timer = window.setTimeout(endCreationDraftTransition, 10_000);
    return () => window.clearTimeout(timer);
  }, [creationDraftTransitionId, endCreationDraftTransition]);

  const handleCycleTheme = (): void => {
    const idx = THEME_CYCLE.indexOf(theme);
    const next = THEME_CYCLE[(idx + 1) % THEME_CYCLE.length];
    if (next) setTheme(next);
  };

  const themeLabel = ((): string => {
    switch (theme) {
      case "light":
        return t("settings.appearance.themeLight");
      case "dark":
        return t("settings.appearance.themeDark");
      case "system":
        return t("settings.appearance.themeSystem");
    }
  })();

  return (
    <ConfigProvider locale={ARCO_LOCALE_MAP[language]}>
      <ContextMenuProvider>
        <div className="app-shell">
          <aside
            className={`app-sidebar${
              sidebarCollapsed ? " app-sidebar--collapsed" : ""
            }`}
          >
            <div className="app-sidebar__brand">
              {!sidebarCollapsed && (
                <img
                  className="app-sidebar__brand-logo"
                  src={logoUrl}
                  alt=""
                  aria-hidden="true"
                  width={24}
                  height={24}
                />
              )}
              {!sidebarCollapsed && (
                <span className="app-sidebar__brand-text">
                  {t("common.appName")}
                </span>
              )}
              <button
                type="button"
                className="app-sidebar__collapse-toggle"
                onClick={toggleSidebar}
                aria-expanded={!sidebarCollapsed}
                aria-label={t(
                  sidebarCollapsed ? "nav.expand" : "nav.collapse",
                )}
                title={t(sidebarCollapsed ? "nav.expand" : "nav.collapse")}
              >
                <span aria-hidden="true" className="app-sidebar__nav-icon">
                  <SidebarToggleIcon />
                </span>
              </button>
            </div>
            <nav className="app-sidebar__nav">
              {NAV_ITEMS.map((item) => (
                <button
                  key={item.view}
                  type="button"
                  className={`app-sidebar__nav-button${
                    currentView === item.view ? " is-active" : ""
                  }`}
                  onClick={() => requestNavigation(item.view)}
                  title={sidebarCollapsed ? t(item.labelKey) : undefined}
                >
                  <span aria-hidden="true" className="app-sidebar__nav-icon">
                    <item.Icon />
                  </span>
                  {!sidebarCollapsed && <span>{t(item.labelKey)}</span>}
                </button>
              ))}
            </nav>
            <div className="app-sidebar__tools">
              <button
                type="button"
                className="app-sidebar__nav-button"
                onClick={() => setPanelOpen(true)}
                title={
                  sidebarCollapsed
                    ? t("nav.openConsole")
                    : t("nav.openConsoleTitle")
                }
              >
                <span aria-hidden="true" className="app-sidebar__nav-icon">
                  <TerminalIcon />
                </span>
                {!sidebarCollapsed && <span>{t("nav.openConsole")}</span>}
              </button>
              <HttpServerPanel />
            </div>
            <div className="app-sidebar__footer">
              <button
                type="button"
                className="btn btn--ghost"
                onClick={handleCycleTheme}
                title={t("nav.cycleThemeTitle")}
                aria-label={
                  sidebarCollapsed
                    ? t("nav.themeLabel", { label: themeLabel })
                    : undefined
                }
              >
                {sidebarCollapsed ? (
                  <ThemeIcon />
                ) : (
                  t("nav.themeLabel", { label: themeLabel })
                )}
              </button>
              {!sidebarCollapsed && (
                <div className="app-sidebar__hint">
                  <span className="app-sidebar__hint-keys">
                    <span className="kbd">Ctrl/Cmd</span>+<span className="kbd">K</span>
                  </span>
                  <span className="app-sidebar__hint-label">
                    {t("nav.paletteHint")}
                  </span>
                </div>
              )}
              {!sidebarCollapsed && (
                <div className="app-sidebar__meta">
                  <span className="app-sidebar__meta-row">
                    <span className="app-sidebar__meta-label">
                      {t("nav.versionLabel")}
                    </span>
                    <span className="app-sidebar__meta-value">
                      {appVersion ? `v${appVersion}` : "—"}
                    </span>
                  </span>
                </div>
              )}
              {!sidebarCollapsed && updateInfo && !updateDismissed && (
                <button
                  type="button"
                  className="app-sidebar__update"
                  onClick={openUpdateModal}
                >
                  {t("nav.updateAvailable")}
                </button>
              )}
            </div>
          </aside>
          <main className="app-main">
            <div className="app-main__metrics-bar">
              <ProcMixSelfMetricsTooltip />
            </div>
            <Suspense
              fallback={
                <div className="empty-state">{t("common.loading")}</div>
              }
            >
              {renderView(currentView)}
            </Suspense>
          </main>
        </div>
        {creationDraftTransitionId !== null ? (
          <div
            className="creation-draft-transition"
            role="status"
            aria-live="polite"
          >
            <span className="creation-draft-transition__card">
              <span className="creation-draft-transition__spinner">
                <SpinnerIcon />
              </span>
              {t("creationDrafts.loading")}
            </span>
          </div>
        ) : null}
        <CommandPalette />
        <OutputPanel />
        {/* App-global singleton — see AdminPasswordPrompt.tsx. Must be
            mounted exactly once so the imperative `promptForAdminPassword`
            helper (used by triggerCommandRun's sentinel-retry flow)
            has a handler registered. */}
        <AdminPasswordPrompt />
        {/* App-global singleton — see VariablePrompt.tsx. Mounted exactly
            once so the runtime helper `promptForVariables` (used by the
            executor wrapper in runCommand.ts) has a handler registered. */}
        <VariablePrompt />
        {/* App-global singleton — see WorkingDirPrompt.tsx. Mounted exactly
            once so `promptForWorkingDir` (used by commandRunner.ts) has a
            handler registered. */}
        <WorkingDirPrompt />
        {/* App-global singleton — see RemoteHostPrompt.tsx. Mounted exactly
            once so `promptForRemoteHost` (used by commandRunner.ts for the
            "ask at run time" target) has a handler registered. */}
        <RemoteHostPrompt />
        {/* App-global singleton — see SshPasswordPrompt.tsx. Mounted once so
            `promptForSshPassword` (used by commandRunner.ts for a remote
            command with `promptSshPassword`) has a handler registered. */}
        <SshPasswordPrompt />
        <UpdateDialog
          open={updateModalOpen}
          onClose={closeUpdateModal}
        />
      </ContextMenuProvider>
    </ConfigProvider>
  );
}

export default App;
