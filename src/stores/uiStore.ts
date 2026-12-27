import { create } from "zustand";
import { persist } from "zustand/middleware";
import type {
  CommandEditorTarget,
  CommandViewState,
  LibraryTab,
  MiniAppEditorTarget,
  MiniAppViewState,
  ScheduleEditorTarget,
  ScheduleViewState,
  Theme,
  View,
  WorkflowViewState,
} from "../types";
import { detectInitialLanguage, type Language } from "../i18n";
import type { ConsoleDockPosition } from "./executionStore";

export const DEFAULT_TOGGLE_SHORTCUT = "CommandOrControl+Shift+P";

/**
 * Default list-view preference shared by the three lists: newest-first,
 * tile layout, 10 per page, ungrouped. Each list gets its own copy so a
 * change to one never bleeds into the others.
 */
const DEFAULT_COMMANDS_VIEW: CommandViewState = {
  sortKey: "createdAt",
  sortDir: "desc",
  mode: "tiles",
  pageSize: 10,
  grouped: false,
};

const DEFAULT_WORKFLOWS_VIEW: WorkflowViewState = {
  sortKey: "createdAt",
  sortDir: "desc",
  mode: "tiles",
  pageSize: 10,
  grouped: false,
};

const DEFAULT_MINIAPPS_VIEW: MiniAppViewState = {
  sortKey: "createdAt",
  sortDir: "desc",
  mode: "tiles",
  pageSize: 10,
  grouped: false,
};

const DEFAULT_SCHEDULES_VIEW: ScheduleViewState = {
  sortKey: "createdAt",
  sortDir: "desc",
  mode: "tiles",
  pageSize: 10,
  grouped: false,
};

interface UIState {
  currentView: View;
  /**
   * Active tab in the Library view. Transient navigation state, like
   * `currentView` — intentionally NOT persisted (see `partialize`).
   */
  libraryTab: LibraryTab;
  /**
   * Which workflow the Editor screen should open. `null` means "create a
   * new workflow"; a string is an existing `Workflow.id` to edit. Set by
   * the Library's Edit / New Workflow actions right before navigating to
   * the editor. Transient — not persisted.
   */
  editorWorkflowId: string | null;
  /**
   * Crash-safe creation draft id for a NEW workflow. Null for an existing
   * workflow or normal editing; it lets the canvas hydrate the persisted
   * snapshot selected in the resume modal.
   */
  editorWorkflowDraftId: string | null;
  /**
   * Target for the full-screen command editor (`command-editor` view).
   * `null` means the view is not active. Set by the Library's New / Edit
   * command actions right before navigating to the editor; read by the
   * `CommandEditor` view to resolve the command to edit. Transient — not
   * persisted, mirroring `editorWorkflowId`.
   */
  commandEditorTarget: CommandEditorTarget | null;
  /**
   * Live, possibly-unsaved Script body of the command currently open in the
   * full-screen editor (`command-editor` view). `null` when no command is
   * being edited. Kept in sync by the `CommandForm` as the user types so
   * other surfaces (notably the OutputPanel "Re-run") can replay the script
   * the user is actually looking at, not the last-saved version. Transient —
   * not persisted.
   *
   * Only set while EDITING an existing command (the create path has no
   * command id to correlate against), so it is always paired with a
   * non-null `commandEditorTarget.commandId`.
   */
  commandEditorLiveScript: string | null;
  /**
   * Target for the full-screen schedule editor (`scheduler-editor` view).
   * `null` means the view is not active. Set by the Scheduler's New / Edit
   * actions right before navigating to the editor; read by the
   * `ScheduleEditor` view to resolve the schedule to edit. Transient — not
   * persisted, mirroring `commandEditorTarget`.
   */
  scheduleEditorTarget: ScheduleEditorTarget | null;
  /**
   * Target for the full-screen mini-app editor (`miniapp-editor` view).
   * `null` means the view is not active. Set by the Library's New / Edit
   * mini-app actions right before navigating to the editor; read by the
   * editor view to resolve the mini-app to edit (or the blank draft to
   * create, with optional category pre-fill). Transient — not persisted,
   * mirroring `commandEditorTarget`.
   */
  miniappEditorTarget: MiniAppEditorTarget | null;
  /**
   * The mini-app a `miniapp-runner` view should open. Set right before
   * navigating to the runner from the list's Run action. Transient — not
   * persisted.
   */
  miniappRunnerId: string | null;
  /**
   * Whether the open command editor has unsaved changes. Set by the
   * `CommandForm` via `onDirtyChange`. Read by `requestNavigation` to
   * decide whether leaving needs a confirmation. Transient.
   */
  commandEditorDirty: boolean;
  /**
   * Whether the open mini-app editor has unsaved changes. Set by
   * `MiniAppEditor` from its draft-vs-baseline fingerprint. Read by
   * `requestNavigation` exactly like `commandEditorDirty`, so the ← button
   * and every sidebar item raise the same unsaved-changes confirm.
   * Transient.
   */
  miniappEditorDirty: boolean;
  /** Whether the schedule editor has unsaved changes or is a creation form. */
  scheduleEditorDirty: boolean;
  /** Whether the workflow editor has unsaved changes or is a creation form. */
  workflowEditorDirty: boolean;
  /**
   * A navigation target deferred by `requestNavigation` because a guarded
   * editor was dirty. The owning editor view watches this, shows an
   * "unsaved changes" confirm, and either commits the navigation
   * (`confirmPendingNavigation`) or clears it (`cancelPendingNavigation`).
   * `null` when no navigation is pending.
   */
  pendingNavigation: View | null;
  paletteOpen: boolean;
  /**
   * Whether the navigation sidebar is collapsed to an icons-only rail.
   * A user preference (persisted) — collapsed hides the text labels,
   * brand, and footer hint, leaving icon buttons with hover tooltips.
   */
  sidebarCollapsed: boolean;
  theme: Theme;
  toggleShortcut: string;
  language: Language;
  /** Which edge of the window the output console is docked to (persisted). */
  consolePosition: ConsoleDockPosition;
  /**
   * Whether the console is expanded to fill the whole app window (persisted).
   * "Весь экран" is offered as the FOURTH option in the same position
   * dropdown as Bottom/Left/Right, so it is remembered exactly like a dock
   * position — across close/reopen of the console AND across restarts —
   * instead of snapping back to the docked edge. It lives here (not
   * OutputPanel-local state) so the terminal-layout apply flow can also
   * restore a fullscreen-when-saved layout programmatically.
   */
  consoleFullscreen: boolean;
  /**
   * Per-list sort + display-mode preferences for the Library Commands /
   * Workflows tabs and the Scheduler list. Persisted so the user's chosen
   * sort, view mode, page size, and grouping survive restarts. The current
   * pagination page is NOT held here — it is transient component state that
   * resets on filter/sort/mode changes.
   */
  commandsView: CommandViewState;
  workflowsView: WorkflowViewState;
  miniappsView: MiniAppViewState;
  schedulesView: ScheduleViewState;
  /**
   * Library display mode: `"lists"` renders the classic per-entity tabs;
   * `"categories"` renders the unified by-category view (every entity type
   * grouped under its category — the Phase-1 PoC of the "projects" display
   * mode, see docs/ideas/projects-mode.md). Persisted like the view prefs.
   */
  libraryDisplayMode: "lists" | "categories";
  /**
   * Category filter for the unified `"categories"` display mode. `""` =
   * all categories (same sentinel as `ALL_CATEGORIES`); the special
   * `UNCATEGORIZED_FILTER` sentinel (see LibraryByCategory) selects only
   * the synthetic uncategorized group.
   */
  libraryCategoryFilter: string;
  /**
   * Short, app-level acknowledgement shown while a selected creation draft's
   * target view is mounting/restoring. It prevents the create button and modal
   * from appearing unresponsive on slower IPC-backed editors.
   */
  creationDraftTransitionId: string | null;
  setView: (v: View) => void;
  setLibraryTab: (tab: LibraryTab) => void;
  setEditorWorkflowId: (id: string | null) => void;
  setEditorWorkflowDraftId: (id: string | null) => void;
  setCommandEditorTarget: (target: CommandEditorTarget | null) => void;
  /** Update (or clear, with `null`) the live editor Script body. */
  setCommandEditorLiveScript: (script: string | null) => void;
  setScheduleEditorTarget: (target: ScheduleEditorTarget | null) => void;
  setMiniappEditorTarget: (target: MiniAppEditorTarget | null) => void;
  setMiniappRunnerId: (id: string | null) => void;
  setCommandEditorDirty: (dirty: boolean) => void;
  setMiniappEditorDirty: (dirty: boolean) => void;
  setScheduleEditorDirty: (dirty: boolean) => void;
  setWorkflowEditorDirty: (dirty: boolean) => void;
  /**
   * Navigate to `v`, but if a GUARDED editor view (see
   * {@link GUARDED_EDITOR_VIEWS}) is currently open AND dirty, defer the
   * navigation into `pendingNavigation` (so the view can confirm) instead
   * of switching immediately. Use this for all user-initiated navigation
   * that could abandon editor changes (sidebar buttons, in-view
   * Cancel/back).
   */
  requestNavigation: (v: View) => void;
  /** Commit the deferred navigation (user discarded changes). */
  confirmPendingNavigation: () => void;
  /** Drop the deferred navigation (user chose to keep editing). */
  cancelPendingNavigation: () => void;
  togglePalette: () => void;
  setPaletteOpen: (open: boolean) => void;
  /** Toggle the navigation sidebar between expanded and icons-only. */
  toggleSidebar: () => void;
  setTheme: (t: Theme) => void;
  setToggleShortcut: (accel: string) => void;
  setLanguage: (lang: Language) => void;
  setConsolePosition: (position: ConsoleDockPosition) => void;
  setConsoleFullscreen: (fullscreen: boolean) => void;
  /** Merge a partial patch into the Commands list view preference. */
  updateCommandsView: (patch: Partial<CommandViewState>) => void;
  /** Merge a partial patch into the Workflows list view preference. */
  updateWorkflowsView: (patch: Partial<WorkflowViewState>) => void;
  /** Merge a partial patch into the Mini-Apps list view preference. */
  updateMiniappsView: (patch: Partial<MiniAppViewState>) => void;
  /** Merge a partial patch into the Schedules list view preference. */
  updateSchedulesView: (patch: Partial<ScheduleViewState>) => void;
  /** Switch the Library display mode (lists ↔ unified categories). */
  setLibraryDisplayMode: (mode: "lists" | "categories") => void;
  /** Set the unified-view category filter (`""` = all categories). */
  setLibraryCategoryFilter: (category: string) => void;
  beginCreationDraftTransition: (id: string) => void;
  endCreationDraftTransition: () => void;
}

/**
 * The full-screen editor views that guard navigation behind an
 * unsaved-changes confirmation, mapped to the `UIState` flag that says
 * whether that editor is currently dirty, and to the flags
 * `confirmPendingNavigation` must clear when the user discards.
 *
 * A view absent from this registry always navigates immediately.
 */
const GUARDED_EDITOR_VIEWS = {
  "command-editor": {
    dirtyKey: "commandEditorDirty",
    // Leaving the command editor also drops its target and any live script,
    // so a later re-entry starts clean.
    reset: {
      commandEditorDirty: false,
      commandEditorTarget: null,
      commandEditorLiveScript: null,
    },
  },
  "miniapp-editor": {
    dirtyKey: "miniappEditorDirty",
    reset: { miniappEditorDirty: false, miniappEditorTarget: null },
  },
  "scheduler-editor": {
    dirtyKey: "scheduleEditorDirty",
    reset: { scheduleEditorDirty: false, scheduleEditorTarget: null },
  },
  editor: {
    dirtyKey: "workflowEditorDirty",
    reset: {
      workflowEditorDirty: false,
      editorWorkflowId: null,
      editorWorkflowDraftId: null,
    },
  },
} as const satisfies Record<
  string,
  { dirtyKey: keyof UIState; reset: Partial<UIState> }
>;

type GuardedEditorView = keyof typeof GUARDED_EDITOR_VIEWS;

/** Whether `view` is one of the navigation-guarded editor views. */
function isGuardedEditorView(view: View): view is GuardedEditorView {
  return view in GUARDED_EDITOR_VIEWS;
}

interface PersistedUIState {
  theme: Theme;
  toggleShortcut: string;
  language: Language;
  sidebarCollapsed: boolean;
  consolePosition: ConsoleDockPosition;
  consoleFullscreen: boolean;
  commandsView: CommandViewState;
  workflowsView: WorkflowViewState;
  miniappsView: MiniAppViewState;
  schedulesView: ScheduleViewState;
  libraryDisplayMode: "lists" | "categories";
  libraryCategoryFilter: string;
}

export const useUIStore = create<UIState>()(
  persist(
    (set) => ({
      currentView: "home",
      libraryTab: "commands",
      libraryDisplayMode: "lists",
      libraryCategoryFilter: "",
      creationDraftTransitionId: null,
      editorWorkflowId: null,
      editorWorkflowDraftId: null,
      commandEditorTarget: null,
      commandEditorLiveScript: null,
      scheduleEditorTarget: null,
      miniappEditorTarget: null,
      miniappRunnerId: null,
      commandEditorDirty: false,
      miniappEditorDirty: false,
      scheduleEditorDirty: false,
      workflowEditorDirty: false,
      pendingNavigation: null,
      paletteOpen: false,
      sidebarCollapsed: false,
      theme: "system",
      toggleShortcut: DEFAULT_TOGGLE_SHORTCUT,
      language: detectInitialLanguage(),
      consolePosition: "bottom",
      consoleFullscreen: false,
      commandsView: DEFAULT_COMMANDS_VIEW,
      workflowsView: DEFAULT_WORKFLOWS_VIEW,
      miniappsView: DEFAULT_MINIAPPS_VIEW,
      schedulesView: DEFAULT_SCHEDULES_VIEW,
      setView: (v) => set({ currentView: v }),
      setLibraryTab: (tab) => set({ libraryTab: tab }),
      setEditorWorkflowId: (id) => set({ editorWorkflowId: id }),
      setEditorWorkflowDraftId: (id) => set({ editorWorkflowDraftId: id }),
      setCommandEditorTarget: (target) =>
        // Clear any stale live script whenever the edit target changes:
        // opening a different command (or the create path) must not let the
        // previous command's unsaved script linger and be replayed.
        set({ commandEditorTarget: target, commandEditorLiveScript: null }),
      setCommandEditorLiveScript: (script) =>
        set({ commandEditorLiveScript: script }),
      setScheduleEditorTarget: (target) =>
        set({ scheduleEditorTarget: target }),
      setMiniappEditorTarget: (target) => set({ miniappEditorTarget: target }),
      setMiniappRunnerId: (id) => set({ miniappRunnerId: id }),
      setCommandEditorDirty: (dirty) => set({ commandEditorDirty: dirty }),
      setMiniappEditorDirty: (dirty) => set({ miniappEditorDirty: dirty }),
      setScheduleEditorDirty: (dirty) => set({ scheduleEditorDirty: dirty }),
      setWorkflowEditorDirty: (dirty) => set({ workflowEditorDirty: dirty }),
      requestNavigation: (v) =>
        set((s) => {
          // Guard only applies while a GUARDED editor view is open AND
          // dirty, and only when actually leaving it. Same-view re-nav or
          // a clean editor navigates immediately.
          const current = s.currentView;
          const leavingDirtyEditor =
            isGuardedEditorView(current) &&
            s[GUARDED_EDITOR_VIEWS[current].dirtyKey] === true &&
            v !== current;
          if (leavingDirtyEditor) {
            return { pendingNavigation: v };
          }
          return { currentView: v };
        }),
      confirmPendingNavigation: () =>
        set((s) => {
          if (s.pendingNavigation === null) return {};
          // Leaving the editor — clear the flags that editor owns (dirty,
          // target, any live script) so a later re-entry starts clean.
          const reset = isGuardedEditorView(s.currentView)
            ? GUARDED_EDITOR_VIEWS[s.currentView].reset
            : {};
          return {
            ...reset,
            currentView: s.pendingNavigation,
            pendingNavigation: null,
          };
        }),
      cancelPendingNavigation: () => set({ pendingNavigation: null }),
      togglePalette: () => set((s) => ({ paletteOpen: !s.paletteOpen })),
      setPaletteOpen: (open) => set({ paletteOpen: open }),
      toggleSidebar: () =>
        set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      setTheme: (t) => set({ theme: t }),
      setToggleShortcut: (accel) => set({ toggleShortcut: accel }),
      setLanguage: (lang) => set({ language: lang }),
      setConsolePosition: (position) => set({ consolePosition: position }),
      setConsoleFullscreen: (fullscreen) => set({ consoleFullscreen: fullscreen }),
      updateCommandsView: (patch) =>
        set((s) => ({ commandsView: { ...s.commandsView, ...patch } })),
      updateWorkflowsView: (patch) =>
        set((s) => ({ workflowsView: { ...s.workflowsView, ...patch } })),
      updateMiniappsView: (patch) =>
        set((s) => ({ miniappsView: { ...s.miniappsView, ...patch } })),
      updateSchedulesView: (patch) =>
        set((s) => ({ schedulesView: { ...s.schedulesView, ...patch } })),
      setLibraryDisplayMode: (mode) => set({ libraryDisplayMode: mode }),
      setLibraryCategoryFilter: (category) =>
        set({ libraryCategoryFilter: category }),
      beginCreationDraftTransition: (id) =>
        set({ creationDraftTransitionId: id }),
      endCreationDraftTransition: () =>
        set({ creationDraftTransitionId: null }),
    }),
    {
      name: "procmix-ui",
      partialize: (state): PersistedUIState => ({
        theme: state.theme,
        toggleShortcut: state.toggleShortcut,
        language: state.language,
        sidebarCollapsed: state.sidebarCollapsed,
        consolePosition: state.consolePosition,
        consoleFullscreen: state.consoleFullscreen,
        commandsView: state.commandsView,
        workflowsView: state.workflowsView,
        miniappsView: state.miniappsView,
        schedulesView: state.schedulesView,
        libraryDisplayMode: state.libraryDisplayMode,
        libraryCategoryFilter: state.libraryCategoryFilter,
      }),
    },
  ),
);
