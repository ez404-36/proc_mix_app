// Central wiring for the Library entity actions (edit / view / run / delete /
// favorite / enable) shared by every consumer that renders the entity cards:
// the four classic tabs (CommandsTab, WorkflowsTab, SchedulerTab,
// MiniAppsTab) and the unified "By categories" view.
//
// Extracted from the tabs, which each carried an identical copy of this
// wiring (see docs/ideas/projects-mode.md "Риски" — the consolidation
// follow-up to the Phase-1 PoC). The hook owns the staged-delete state and
// the read-only view-modal state; the delete/view DIALOG JSX itself lives in
// `LibraryEntityDialogs`, driven by this hook's return value.
//
// One hook instance wires all four entity types. Consumers destructure only
// the slices they render; subscribing to the extra stores is cheap (they are
// subscribed elsewhere in the Library anyway) and keeps a single, uniform
// contract.

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Message } from "@arco-design/web-react";
import {
  deleteCommand as deleteCommandWithHistory,
  duplicateCommand,
} from "../services/commandActions";
import { deleteWorkflow as deleteWorkflowWithHistory } from "../services/workflowActions";
import { deleteMiniApp as deleteMiniAppWithHistory } from "../services/miniappActions";
import {
  deleteSchedule,
  runScheduleNow,
  setScheduleEnabled,
} from "../services/scheduleActions";
import { openMiniAppWindow } from "../services/miniappWindow";
import { useCommandStore } from "../stores/commandStore";
import { useMiniAppStore } from "../stores/miniappStore";
import { useMiniAppWindowStore } from "../stores/miniappWindowStore";
import { useScheduleStore } from "../stores/scheduleStore";
import { useUIStore } from "../stores/uiStore";
import { useWorkflowStore } from "../stores/workflowStore";
import type { Command, MiniApp, Schedule, Workflow } from "../types";
import { globalCommands } from "../utils/commandFilters";
import {
  checkCommandBlockers,
  checkWorkflowBlockers,
} from "../utils/usageCheck";
import type { DeleteBlocker } from "../utils/usageCheck";

/** Actions + dialog state for one entity type's cards/view. */
export interface LibraryEntityActions {
  /** Library-visible commands (workflow-local `scope: "local"` hidden). */
  commands: {
    commands: Command[];
    favorites: ReadonlyArray<string>;
    toggleFavorite: (id: string) => void;
    edit: (cmd: Command) => void;
    duplicateAndEdit: (cmd: Command) => void;
    requestDelete: (id: string) => void;
    confirmDelete: () => void;
    closeDeleteDialogs: () => void;
    stagedDelete: Command | null;
    deleteBlockers: DeleteBlocker[];
    view: Command | null;
    setView: (cmd: Command | null) => void;
  };
  workflows: {
    toggleFavorite: (id: string) => void;
    edit: (workflow: Workflow) => void;
    requestDelete: (id: string) => void;
    confirmDelete: () => void;
    closeDeleteDialogs: () => void;
    stagedDelete: Workflow | null;
    deleteBlockers: DeleteBlocker[];
    view: Workflow | null;
    setView: (workflow: Workflow | null) => void;
  };
  schedules: {
    edit: (schedule: Schedule) => void;
    run: (schedule: Schedule) => void;
    toggleEnabled: (schedule: Schedule) => void;
    requestDelete: (schedule: Schedule) => void;
    confirmDelete: () => void;
    closeDeleteDialogs: () => void;
    stagedDelete: Schedule | null;
    view: Schedule | null;
    setView: (schedule: Schedule | null) => void;
  };
  miniapps: {
    toggleFavorite: (id: string) => void;
    edit: (miniapp: MiniApp) => void;
    run: (miniapp: MiniApp) => void;
    requestDelete: (miniapp: MiniApp) => void;
    confirmDelete: () => void;
    closeDeleteDialogs: () => void;
    stagedDelete: MiniApp | null;
  };
}

export function useLibraryEntityActions(): LibraryEntityActions {
  const { t } = useTranslation();
  const allCommands = useCommandStore((s) => s.commands);
  const commandFavorites = useCommandStore((s) => s.favorites);
  const toggleCommandFavorite = useCommandStore((s) => s.toggleFavorite);
  const workflows = useWorkflowStore((s) => s.workflows);
  const schedules = useScheduleStore((s) => s.schedules);
  const toggleWorkflowFavorite = useWorkflowStore((s) => s.toggleFavorite);
  const toggleMiniAppFavorite = useMiniAppStore((s) => s.toggleFavorite);
  const setView = useUIStore((s) => s.setView);
  const setCommandEditorTarget = useUIStore((s) => s.setCommandEditorTarget);
  const setCommandEditorDirty = useUIStore((s) => s.setCommandEditorDirty);
  const setEditorWorkflowId = useUIStore((s) => s.setEditorWorkflowId);
  const setMiniappEditorTarget = useUIStore((s) => s.setMiniappEditorTarget);
  const setScheduleEditorTarget = useUIStore((s) => s.setScheduleEditorTarget);

  const commands = useMemo(() => globalCommands(allCommands), [allCommands]);

  // --- Staged-delete + view state (one slice per entity type) ---
  const [pendingCommand, setPendingCommand] = useState<Command | null>(null);
  const [commandBlockers, setCommandBlockers] = useState<DeleteBlocker[]>([]);
  const [pendingWorkflow, setPendingWorkflow] = useState<Workflow | null>(null);
  const [workflowBlockers, setWorkflowBlockers] = useState<DeleteBlocker[]>([]);
  const [pendingSchedule, setPendingSchedule] = useState<Schedule | null>(null);
  const [pendingMiniApp, setPendingMiniApp] = useState<MiniApp | null>(null);
  const [viewCommand, setViewCommand] = useState<Command | null>(null);
  const [viewWorkflow, setViewWorkflow] = useState<Workflow | null>(null);
  const [viewSchedule, setViewSchedule] = useState<Schedule | null>(null);

  return {
    commands: {
      commands,
      favorites: commandFavorites,
      toggleFavorite: toggleCommandFavorite,
      edit: (cmd) => {
        setCommandEditorDirty(false);
        setCommandEditorTarget({ mode: "edit", commandId: cmd.id });
        setView("command-editor");
      },
      duplicateAndEdit: (cmd) => {
        const copy = duplicateCommand(cmd, t("contextMenu.duplicatePrefix"));
        setCommandEditorDirty(false);
        setCommandEditorTarget({ mode: "edit", commandId: copy.id });
        setView("command-editor");
      },
      requestDelete: (id) => {
        const target = commands.find((c) => c.id === id);
        if (target === undefined) return;
        setCommandBlockers(checkCommandBlockers(id, workflows, schedules));
        setPendingCommand(target);
      },
      confirmDelete: () => {
        if (pendingCommand === null) return;
        deleteCommandWithHistory(pendingCommand.id);
        setPendingCommand(null);
        setCommandBlockers([]);
      },
      closeDeleteDialogs: () => {
        setPendingCommand(null);
        setCommandBlockers([]);
      },
      stagedDelete: pendingCommand,
      deleteBlockers: commandBlockers,
      view: viewCommand,
      setView: setViewCommand,
    },
    workflows: {
      toggleFavorite: toggleWorkflowFavorite,
      edit: (workflow) => {
        setEditorWorkflowId(workflow.id);
        setView("editor");
      },
      requestDelete: (id) => {
        const target = workflows.find((w) => w.id === id);
        if (target === undefined) return;
        setWorkflowBlockers(checkWorkflowBlockers(id, schedules));
        setPendingWorkflow(target);
      },
      confirmDelete: () => {
        if (pendingWorkflow === null) return;
        deleteWorkflowWithHistory(pendingWorkflow.id);
        setPendingWorkflow(null);
        setWorkflowBlockers([]);
      },
      closeDeleteDialogs: () => {
        setPendingWorkflow(null);
        setWorkflowBlockers([]);
      },
      stagedDelete: pendingWorkflow,
      deleteBlockers: workflowBlockers,
      view: viewWorkflow,
      setView: setViewWorkflow,
    },
    schedules: {
      edit: (schedule) => {
        setScheduleEditorTarget({ mode: "edit", scheduleId: schedule.id });
        setView("scheduler-editor");
      },
      run: (schedule) => {
        void runScheduleNow(schedule.id);
      },
      toggleEnabled: (schedule) => {
        void setScheduleEnabled(schedule.id, !schedule.enabled);
      },
      requestDelete: (schedule) => {
        setPendingSchedule(schedule);
      },
      confirmDelete: () => {
        if (pendingSchedule === null) return;
        void deleteSchedule(pendingSchedule.id);
        setPendingSchedule(null);
      },
      closeDeleteDialogs: () => {
        setPendingSchedule(null);
      },
      stagedDelete: pendingSchedule,
      view: viewSchedule,
      setView: setViewSchedule,
    },
    miniapps: {
      toggleFavorite: toggleMiniAppFavorite,
      edit: (miniapp) => {
        setMiniappEditorTarget({ mode: "edit", miniappId: miniapp.id });
        setView("miniapp-editor");
      },
      run: (miniapp) => {
        // Skip an already-running window (the Rust side would just focus it);
        // a failed open is surfaced as a toast, mirroring the tabs' contract.
        if (useMiniAppWindowStore.getState().runningIds.has(miniapp.id)) return;
        openMiniAppWindow(miniapp.id).catch((err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          Message.error(
            t("miniapps.windowOpenFailed", { defaultValue: message, message }),
          );
        });
      },
      requestDelete: (miniapp) => {
        setPendingMiniApp(miniapp);
      },
      confirmDelete: () => {
        if (pendingMiniApp === null) return;
        deleteMiniAppWithHistory(pendingMiniApp.id);
        setPendingMiniApp(null);
      },
      closeDeleteDialogs: () => {
        setPendingMiniApp(null);
      },
      stagedDelete: pendingMiniApp,
    },
  };
}
