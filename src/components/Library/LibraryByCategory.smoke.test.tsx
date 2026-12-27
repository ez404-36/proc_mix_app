// Smoke test for the unified "By categories" Library display mode (the
// Phase-1 PoC of the "projects" display mode):
//
//   - the header view-mode toggle switches Library into the unified view
//     (tab strip hidden) and back;
//   - every entity type with a category renders inside that category's
//     group, under per-type subsection titles, using the SAME card
//     components as the classic tabs;
//   - the header category dropdown filters to one category and to the
//     synthetic "No category" group.
//
// IPC surfaces are mocked exactly like `Library.smoke.test.tsx`; stores are
// staged directly, so the test never crosses the Tauri boundary.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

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

vi.mock("../../utils/platform", () => ({
  getPlatform: vi.fn().mockResolvedValue("linux"),
  getCachedPlatform: vi.fn().mockReturnValue("linux"),
}));

vi.mock("../../services/commandRunner", () => ({
  triggerCommandRun: vi.fn().mockResolvedValue("run-1"),
}));

vi.mock("../../services/workflowRunner", () => ({
  triggerWorkflowRun: vi.fn().mockResolvedValue("run-1"),
}));

const openMiniAppWindow = vi.fn().mockResolvedValue(undefined);
vi.mock("../../services/miniappWindow", () => ({
  openMiniAppWindow: (...args: unknown[]) => openMiniAppWindow(...args),
  listOpenMiniAppWindows: vi.fn().mockResolvedValue([]),
}));

vi.mock("../../services/scheduleActions", () => ({
  runScheduleNow: vi.fn().mockResolvedValue({ ok: true }),
  setScheduleEnabled: vi.fn().mockResolvedValue(undefined),
  deleteSchedule: vi.fn().mockResolvedValue(undefined),
  createSchedule: vi.fn(),
  updateSchedule: vi.fn(),
}));

vi.mock("@arco-design/web-react", () => ({
  Message: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

import "../../i18n";
import { ContextMenuProvider } from "../ContextMenu";
import { useCommandStore } from "../../stores/commandStore";
import { useCreationDraftStore } from "../../stores/creationDraftStore";
import { useMiniAppStore } from "../../stores/miniappStore";
import { useMiniAppWindowStore } from "../../stores/miniappWindowStore";
import { useScheduleStore } from "../../stores/scheduleStore";
import { useUIStore } from "../../stores/uiStore";
import { useWorkflowStore } from "../../stores/workflowStore";
import type { Command, MiniApp, Schedule, Workflow } from "../../types";
import { listMiniAppsFromDb } from "../../utils/miniappRepository";
import { Library } from "./Library";
import { UNCATEGORIZED_FILTER } from "../../utils/categoryOptions";

// The custom Dropdown calls scrollIntoView on its active option; jsdom does
// not implement it. Stub so the header popup can open under the runner.
HTMLElement.prototype.scrollIntoView = (): void => {};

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

function makeSchedule(overrides: Partial<Schedule> = {}): Schedule {
  return {
    id: "sch-1",
    name: "Nightly backup",
    enabled: true,
    targetKind: "command",
    targetId: "c-1",
    cron: "0 2 * * *",
    variableValues: {},
    skipIfRunning: false,
    captureOutput: true,
    catchUpPolicy: "none",
    maxRetries: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    runCount: 0,
    ...overrides,
  };
}

function makeMiniApp(overrides: Partial<MiniApp> = {}): MiniApp {
  return {
    id: "ma-1",
    name: "VPN Panel",
    description: "Controls the office VPN",
    widgets: [
      {
        id: "w-1",
        kind: "button",
        layout: { x: 0, y: 0, w: 120, h: 44 },
        label: "Go",
        action: { kind: "inline", name: "Go", script: "echo go" },
      },
    ],
    tags: [],
    favorite: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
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
  useMiniAppStore.setState({
    miniapps: [],
    favorites: [],
    hydrated: true,
  });
  useMiniAppWindowStore.setState({ runningIds: new Set() });
  useScheduleStore.setState({ schedules: [], hydrated: true });
  useUIStore.setState({
    libraryTab: "commands",
    libraryDisplayMode: "lists",
    libraryCategoryFilter: "",
    currentView: "library",
  });
}

/** One entity of every type in the "Build" category + one loose command. */
function stageFixture(): void {
  useCommandStore.setState({
    commands: [
      makeCommand({ id: "c-build", categoryId: "Build", tags: ["deploy"] }),
      makeCommand({
        id: "c-net",
        name: "Ping host",
        categoryId: "Net",
        tags: ["vpn"],
      }),
      makeCommand({ id: "c-loose", name: "Loose command" }),
    ],
    favorites: [],
    seedsInitialized: false,
    hydrated: true,
  });
  useWorkflowStore.setState({
    workflows: [makeWorkflow({ categoryId: "Build", tags: ["ci"] })],
    hydrated: true,
  });
  useScheduleStore.setState({
    schedules: [makeSchedule({ categoryId: "Build" })],
    hydrated: true,
  });
  useMiniAppStore.setState({
    miniapps: [makeMiniApp({ categoryId: "Build" })],
    favorites: [],
    hydrated: true,
  });
}

async function renderInCategoriesMode(): Promise<void> {
  vi.mocked(listMiniAppsFromDb).mockResolvedValue({
    miniapps: useMiniAppStore.getState().miniapps,
    skipped: [],
  });
  await act(async () => {
    render(
      <ContextMenuProvider>
        <Library />
      </ContextMenuProvider>,
    );
  });
}

describe("Library unified by-category mode", () => {
  beforeEach(() => {
    resetStores();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("header toggle switches to the unified view and hides the tab strip", async () => {
    stageFixture();
    await renderInCategoriesMode();

    // Lists mode first: tab strip present, no category groups.
    expect(screen.getAllByRole("tab").length).toBeGreaterThan(0);
    expect(document.querySelector(".list-group")).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "By categories" }));
    });

    expect(screen.queryByRole("tab")).toBeNull();
    // The Build group exists and contains every entity type's card.
    expect(
      document.querySelectorAll(".list-group__header").length,
    ).toBeGreaterThan(0);
    expect(screen.getByText("Build app")).toBeTruthy();
    expect(screen.getByText("Deploy pipeline")).toBeTruthy();
    expect(screen.getByText("Nightly backup")).toBeTruthy();
    expect(screen.getByText("VPN Panel")).toBeTruthy();
    // Uncategorized content lives in the synthetic last group.
    expect(screen.getByText("Uncategorized")).toBeTruthy();
    expect(screen.getByText("Loose command")).toBeTruthy();

    // Back to lists.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Lists" }));
    });
    expect(screen.getAllByRole("tab").length).toBeGreaterThan(0);
  });

  it("header dropdown filters to one category", async () => {
    stageFixture();
    useUIStore.setState({ libraryDisplayMode: "categories" });
    await renderInCategoriesMode();

    act(() => {
      fireEvent.click(
        screen.getByRole("button", { name: "Filter by category" }),
      );
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("option", { name: "Build" }));
    });

    expect(screen.getAllByText("Build").length).toBeGreaterThan(0);
    expect(screen.getByText("Build app")).toBeTruthy();
    expect(screen.queryByText("Uncategorized")).toBeNull();
    expect(screen.queryByText("Loose command")).toBeNull();
  });

  it("uncategorized sentinel shows only the synthetic group", async () => {
    stageFixture();
    useUIStore.setState({
      libraryDisplayMode: "categories",
      libraryCategoryFilter: UNCATEGORIZED_FILTER,
    });
    await renderInCategoriesMode();

    // Only the uncategorized bucket is visible, and WITHOUT a section
    // header: the header dropdown already names the filter, so repeating
    // "Uncategorized" as an accordion title would be noise.
    expect(document.querySelector(".list-group__header")).toBeNull();
    // The loose command carries no tags, so the chips row disappears too.
    expect(document.querySelector(".library-filter-tags")).toBeNull();
    expect(screen.getByText("Loose command")).toBeTruthy();
    expect(screen.queryByText("Build app")).toBeNull();
    expect(screen.queryByText("Deploy pipeline")).toBeNull();
    expect(screen.queryByText("VPN Panel")).toBeNull();
    expect(screen.queryByText("Nightly backup")).toBeNull();
  });

  it("tag chips filter every entity type with ANY semantics", async () => {
    stageFixture();
    useUIStore.setState({ libraryDisplayMode: "categories" });
    await renderInCategoriesMode();

    // Chips row renders the tag universe (schedules contribute none).
    const deployChip = screen.getByRole("button", { name: "deploy" });
    screen.getByRole("button", { name: "ci" });

    // Selecting "deploy" keeps ONLY entities carrying it: the tagged
    // command stays; the workflow (different tag), the schedule and the
    // mini-app (both untagged) and the loose command all drop out.
    await act(async () => {
      fireEvent.click(deployChip);
    });
    expect(screen.getByText("Build app")).toBeTruthy();
    expect(screen.queryByText("Deploy pipeline")).toBeNull();
    expect(screen.queryByText("Nightly backup")).toBeNull();
    expect(screen.queryByText("VPN Panel")).toBeNull();
    expect(screen.queryByText("Loose command")).toBeNull();

    // The clear-filters button appears and resets the tag selection.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    });
    expect(screen.getByText("Deploy pipeline")).toBeTruthy();
    expect(screen.getByText("Loose command")).toBeTruthy();
  });

  it("tag chips are scoped to the selected category", async () => {
    stageFixture();
    useUIStore.setState({ libraryDisplayMode: "categories" });
    await renderInCategoriesMode();

    // All categories: the chip universe spans every category.
    screen.getByRole("button", { name: "deploy" });
    screen.getByRole("button", { name: "ci" });
    screen.getByRole("button", { name: "vpn" });

    // Selecting "Net" in the header dropdown scopes the chips to that
    // category's tags only.
    act(() => {
      fireEvent.click(
        screen.getByRole("button", { name: "Filter by category" }),
      );
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("option", { name: "Net" }));
    });
    screen.getByRole("button", { name: "vpn" });
    expect(screen.queryByRole("button", { name: "deploy" })).toBeNull();
    expect(screen.queryByRole("button", { name: "ci" })).toBeNull();
    expect(screen.getByText("Ping host")).toBeTruthy();
    expect(screen.queryByText("Build app")).toBeNull();
  });

  it("+ Create opens the entity picker and pre-fills the header category", async () => {
    stageFixture();
    useUIStore.setState({
      libraryDisplayMode: "categories",
      libraryCategoryFilter: "Build",
    });
    await renderInCategoriesMode();

    // The header button opens the entity-type picker…
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Create" }));
    });
    expect(screen.getByText("What do you want to create?")).toBeTruthy();

    // …and picking "Command" navigates to the command editor's create form
    // with the header category pre-filled.
    act(() => {
      fireEvent.click(screen.getByRole("option", { name: /^Command/ }));
    });
    expect(useUIStore.getState().currentView).toBe("command-editor");
    const target = useUIStore.getState().commandEditorTarget;
    expect(target).toEqual({
      mode: "create",
      commandId: null,
      // The crash-safe creation draft is created for the fresh form.
      draftId: expect.any(String),
      initialCategory: "Build",
    });
    expect(
      useCreationDraftStore.getState().drafts[target?.draftId ?? ""]?.kind,
    ).toBe("command");
  });

  it("+ Create with no specific category omits the pre-fill", async () => {
    stageFixture();
    useUIStore.setState({ libraryDisplayMode: "categories" });
    await renderInCategoriesMode();

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Create" }));
    });
    act(() => {
      fireEvent.click(screen.getByRole("option", { name: /^Schedule/ }));
    });

    expect(useUIStore.getState().currentView).toBe("scheduler-editor");
    // `toEqual` is exact: no `initialCategory` key may be present.
    const target = useUIStore.getState().scheduleEditorTarget;
    expect(target).toEqual({
      mode: "create",
      scheduleId: null,
      // The crash-safe creation draft is created for the fresh form.
      draftId: expect.any(String),
      // `initialCategory` is explicitly undefined in the no-category flow.
      initialCategory: undefined,
    });
    expect(
      useCreationDraftStore.getState().drafts[target?.draftId ?? ""]?.kind,
    ).toBe("schedule");
  });
});
