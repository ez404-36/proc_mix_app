// Smoke test for the Home view's command tiles. The Home page surfaces
// favorite and recently-run commands; its tiles must offer the same edit
// flow as the Library (right-click -> Edit) so the two pages stay
// consistent. Double-click runs the tile's object.
//
// We mock the repository surfaces (IPC) so the test never crosses the
// Tauri boundary, but the stores and the Home component run unchanged.
// The ContextMenu provider is mounted so `useContextMenu` resolves.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";

// The WorkflowView modal (opened via the View button / context menu) renders
// the same @xyflow/react canvas the editor uses. @xyflow/react needs a layout
// engine jsdom lacks, so stub it to lightweight elements — the value here is
// the modal wiring, not the canvas's own rendering.
vi.mock("@xyflow/react", () => ({
  __esModule: true,
  ReactFlow: ({ children }: { children?: ReactNode }): ReactElement => (
    <div data-testid="reactflow">{children}</div>
  ),
  Background: (): ReactElement => <div data-testid="rf-background" />,
  Controls: (): ReactElement => <div data-testid="rf-controls" />,
  ReactFlowProvider: ({ children }: { children?: ReactNode }): ReactElement => (
    <>{children}</>
  ),
}));

vi.mock("@xyflow/react/dist/style.css", () => ({}));

vi.mock("../../utils/commandRepository", () => ({
  upsertCommandInDb: vi.fn().mockResolvedValue(undefined),
  deleteCommandInDb: vi.fn().mockResolvedValue(undefined),
  listCommandsFromDb: vi.fn().mockResolvedValue([]),
}));

vi.mock("../../utils/workflowRepository", () => ({
  upsertWorkflowInDb: vi.fn().mockResolvedValue(undefined),
  deleteWorkflowInDb: vi.fn().mockResolvedValue(undefined),
  listWorkflowsFromDb: vi.fn().mockResolvedValue([]),
}));

vi.mock("../../utils/historyRepository", () => ({
  recordHistoryEventInDb: vi.fn().mockResolvedValue("evt-1"),
  updateRunHistoryEventInDb: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../utils/miniappRepository", () => ({
  listMiniAppsFromDb: vi.fn().mockResolvedValue({ miniapps: [], skipped: [] }),
  getMiniAppFromDb: vi.fn().mockResolvedValue(null),
  saveMiniAppInDb: vi.fn().mockResolvedValue(undefined),
  deleteMiniAppInDb: vi.fn().mockResolvedValue(undefined),
  runStatusProbe: vi.fn().mockResolvedValue(null),
}));

const triggerWorkflowRun = vi.fn().mockResolvedValue("run-1");
vi.mock("../../services/workflowRunner", () => ({
  triggerWorkflowRun: (...args: unknown[]) => triggerWorkflowRun(...args),
}));

const triggerCommandRun = vi.fn().mockResolvedValue("run-1");
vi.mock("../../services/commandRunner", () => ({
  triggerCommandRun: (...args: unknown[]) => triggerCommandRun(...args),
}));

const openMiniAppWindow = vi.fn().mockResolvedValue(undefined);
vi.mock("../../services/miniappWindow", () => ({
  openMiniAppWindow: (...args: unknown[]) => openMiniAppWindow(...args),
  listOpenMiniAppWindows: vi.fn().mockResolvedValue([]),
}));

vi.mock("@arco-design/web-react", () => ({
  Message: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

import "../../i18n";
import { ContextMenuProvider } from "../ContextMenu";
import { useCommandStore } from "../../stores/commandStore";
import { useMiniAppStore } from "../../stores/miniappStore";
import { useMiniAppWindowStore } from "../../stores/miniappWindowStore";
import { useUIStore } from "../../stores/uiStore";
import { useWorkflowStore } from "../../stores/workflowStore";
import type { Command, MiniApp, MiniAppWidget, Workflow } from "../../types";
import { Home } from "./Home";

function makeCommand(overrides: Partial<Command> = {}): Command {
  return {
    id: "c-1",
    name: "Build app",
    script: "echo build",
    tags: [],
    favorite: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    runCount: 0,
    runAsAdmin: false,
    ...overrides,
  };
}

function makeWorkflow(overrides: Partial<Workflow> = {}): Workflow {
  return {
    id: "wf-1",
    name: "Deploy pipeline",
    description: "Build, test, ship",
    nodes: [],
    edges: [],
    tags: [],
    favorite: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    runCount: 0,
    ...overrides,
  };
}

function buttonWidget(id: string): MiniAppWidget {
  return {
    id,
    kind: "button",
    layout: { x: 0, y: 0, w: 120, h: 44 },
    label: "Go",
    action: { kind: "inline", name: "Go", script: "echo go" },
  };
}

function makeMiniApp(overrides: Partial<MiniApp> = {}): MiniApp {
  return {
    id: "ma-1",
    name: "VPN Panel",
    description: "Controls the office VPN",
    widgets: [buttonWidget("w-1")],
    tags: [],
    favorite: false,
    createdAt: "2026-07-31T00:00:00.000Z",
    updatedAt: "2026-07-31T00:00:00.000Z",
    runCount: 0,
    panelSize: { w: 400, h: 320 },
    ...overrides,
  };
}

function resetStores(): void {
  useCommandStore.setState({
    commands: [],
    favorites: [],
    seedsInitialized: false,
    hydrated: true,
  });
  useWorkflowStore.setState({ workflows: [], hydrated: true });
  useMiniAppStore.setState({ miniapps: [], favorites: [], hydrated: true });
  useMiniAppWindowStore.setState({ runningIds: new Set() });
  useUIStore.setState({
    currentView: "home",
    commandEditorTarget: null,
    commandEditorDirty: false,
    editorWorkflowId: null,
    miniappEditorTarget: null,
  });
}

function renderHome(): void {
  render(
    <ContextMenuProvider>
      <Home />
    </ContextMenuProvider>,
  );
}

function seedFavorite(): void {
  const cmd = makeCommand({ id: "c-1", name: "Build app", favorite: true });
  useCommandStore.setState({
    commands: [cmd],
    favorites: ["c-1"],
    seedsInitialized: true,
    hydrated: true,
  });
}

// A workflow with `lastRunAt` so it appears in the Home "Recently run"
// section as a WorkflowRow.
function seedRecentWorkflow(): void {
  const wf = makeWorkflow({ id: "wf-1", lastRunAt: "2026-02-01T00:00:00.000Z" });
  useWorkflowStore.setState({ workflows: [wf], hydrated: true });
}

beforeEach(() => {
  resetStores();
  triggerWorkflowRun.mockClear();
  triggerCommandRun.mockClear();
});
afterEach(() => {
  resetStores();
});

describe("Home command tiles — edit flow", () => {
  it("right-click shows an enabled Edit item that opens the command editor", () => {
    seedFavorite();
    renderHome();

    act(() => {
      fireEvent.contextMenu(screen.getByText("Build app"));
    });

    const editItem = screen.getByText("Edit");
    expect(editItem).toBeTruthy();
    // The item must be selectable (no longer the disabled stub).
    expect(editItem.closest("[aria-disabled='true']")).toBeNull();

    act(() => {
      fireEvent.click(editItem);
    });

    expect(useUIStore.getState().currentView).toBe("command-editor");
    expect(useUIStore.getState().commandEditorTarget).toEqual({
      mode: "edit",
      commandId: "c-1",
    });
  });

  it("double-clicking a command tile runs the command", () => {
    seedFavorite();
    renderHome();

    act(() => {
      fireEvent.doubleClick(screen.getByText("Build app"));
    });

    // The run started — and no read-only view modal opened.
    expect(triggerCommandRun).toHaveBeenCalledWith(
      expect.objectContaining({ id: "c-1" }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(useUIStore.getState().currentView).toBe("home");
    expect(useUIStore.getState().commandEditorTarget).toBeNull();
  });

  it("right-click View opens the read-only view modal", () => {
    seedFavorite();
    renderHome();

    act(() => {
      fireEvent.contextMenu(screen.getByText("Build app"));
    });
    act(() => {
      fireEvent.click(screen.getByRole("menuitem", { name: "View" }));
    });

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText("echo build")).toBeTruthy();
    expect(useUIStore.getState().currentView).toBe("home");
  });

  it("the view modal's Edit button then navigates to the command editor", () => {
    seedFavorite();
    renderHome();

    act(() => {
      fireEvent.contextMenu(screen.getByText("Build app"));
    });
    act(() => {
      fireEvent.click(screen.getByRole("menuitem", { name: "View" }));
    });
    const dialog = screen.getByRole("dialog");

    act(() => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Edit" }));
    });

    expect(useUIStore.getState().currentView).toBe("command-editor");
    expect(useUIStore.getState().commandEditorTarget).toEqual({
      mode: "edit",
      commandId: "c-1",
    });
  });
});

describe("Home workflow cards — edit & delete flow", () => {
  it("right-click shows an enabled Edit item that opens the workflow editor", () => {
    seedRecentWorkflow();
    renderHome();

    act(() => {
      fireEvent.contextMenu(screen.getByText("Deploy pipeline"));
    });

    const editItem = screen.getByText("Edit");
    expect(editItem.closest("[aria-disabled='true']")).toBeNull();

    act(() => {
      fireEvent.click(editItem);
    });

    expect(useUIStore.getState().currentView).toBe("editor");
    expect(useUIStore.getState().editorWorkflowId).toBe("wf-1");
  });

  it("double-clicking a workflow card runs the workflow", () => {
    seedRecentWorkflow();
    renderHome();

    act(() => {
      fireEvent.doubleClick(screen.getByText("Deploy pipeline"));
    });

    // The run started — and no read-only view modal opened.
    expect(triggerWorkflowRun).toHaveBeenCalledWith(
      expect.objectContaining({ id: "wf-1" }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(useUIStore.getState().currentView).toBe("home");
    expect(useUIStore.getState().editorWorkflowId).toBeNull();
  });

  it("right-click View opens the read-only view modal", () => {
    seedRecentWorkflow();
    renderHome();

    act(() => {
      fireEvent.contextMenu(screen.getByText("Deploy pipeline"));
    });
    act(() => {
      fireEvent.click(screen.getByRole("menuitem", { name: "View" }));
    });

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(useUIStore.getState().currentView).toBe("home");
    expect(useUIStore.getState().editorWorkflowId).toBeNull();
  });

  it("the view modal's Edit button then navigates to the editor", () => {
    seedRecentWorkflow();
    renderHome();

    act(() => {
      fireEvent.contextMenu(screen.getByText("Deploy pipeline"));
    });
    act(() => {
      fireEvent.click(screen.getByRole("menuitem", { name: "View" }));
    });
    const dialog = screen.getByRole("dialog");

    act(() => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Edit" }));
    });

    expect(useUIStore.getState().currentView).toBe("editor");
    expect(useUIStore.getState().editorWorkflowId).toBe("wf-1");
  });

  it("Delete confirms then removes the workflow from the store", () => {
    seedRecentWorkflow();
    renderHome();

    act(() => {
      fireEvent.contextMenu(screen.getByText("Deploy pipeline"));
    });
    // Click the "Delete" context-menu item (rendered as a menuitem, not a
    // button — distinct from the confirm dialog's Delete button).
    act(() => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    });

    // The confirmation dialog is open; confirm the delete.
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    });

    expect(useWorkflowStore.getState().workflows).toHaveLength(0);
  });
});

describe("Home mini-app tiles — favorites section", () => {
  function seedFavoriteMiniApp(): void {
    const ma = makeMiniApp({ id: "ma-1", name: "VPN Panel", favorite: true });
    useMiniAppStore.setState({ miniapps: [ma], favorites: ["ma-1"], hydrated: true });
  }

  it("shows a favorited mini-app in the Favorites section", () => {
    seedFavoriteMiniApp();
    renderHome();

    expect(screen.getByText("VPN Panel")).toBeTruthy();
    expect(screen.getByText("Controls the office VPN")).toBeTruthy();
    expect(screen.queryByText("No favorites yet.")).toBeNull();
  });

  it("Run opens the mini-app's standalone window", () => {
    seedFavoriteMiniApp();
    renderHome();

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Run" }));
    });

    expect(openMiniAppWindow).toHaveBeenCalledWith("ma-1");
  });

  it("double-clicking a mini-app tile opens its standalone window", () => {
    seedFavoriteMiniApp();
    renderHome();

    act(() => {
      fireEvent.doubleClick(screen.getByText("VPN Panel"));
    });

    expect(openMiniAppWindow).toHaveBeenCalledWith("ma-1");
    expect(useUIStore.getState().currentView).toBe("home");
  });

  it("right-click Favorite toggles the mini-app's favorite flag", () => {
    seedFavoriteMiniApp();
    renderHome();

    act(() => {
      fireEvent.contextMenu(screen.getByText("VPN Panel"));
    });
    act(() => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Remove from favorites" }));
    });

    expect(useMiniAppStore.getState().miniapps[0]?.favorite).toBe(false);
  });

  it("right-click Delete removes the mini-app after confirmation", () => {
    seedFavoriteMiniApp();
    renderHome();

    act(() => {
      fireEvent.contextMenu(screen.getByText("VPN Panel"));
    });
    act(() => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    });
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    });

    expect(useMiniAppStore.getState().miniapps).toHaveLength(0);
  });
});

describe("Home mini-app tiles — recent section", () => {
  // A mini-app with `lastRunAt` so it appears in the Home "Recently run"
  // section as a MiniAppRow — recent mixes all three entity kinds.
  function seedRecentMiniApp(): void {
    const ma = makeMiniApp({
      id: "ma-1",
      name: "VPN Panel",
      lastRunAt: "2026-08-01T00:00:00.000Z",
    });
    useMiniAppStore.setState({ miniapps: [ma], hydrated: true });
  }

  it("shows a recently-run mini-app in the Recent section", () => {
    seedRecentMiniApp();
    renderHome();

    expect(screen.getByText("VPN Panel")).toBeTruthy();
    expect(screen.getByText("Controls the office VPN")).toBeTruthy();
    expect(screen.queryByText("No recent activity yet.")).toBeNull();
  });
});
