// The delete-confirm and read-only view DIALOGS for the Library entity
// cards, driven by `useLibraryEntityActions`. Every consumer (the four
// classic tabs + the unified "By categories" view) renders exactly this one
// component instead of repeating ~100 lines of identical dialog JSX per
// entity type — see docs/ideas/projects-mode.md "Риски" (DRY consolidation
// follow-up to the Phase-1 PoC).

import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { triggerCommandRun } from "../../services/commandRunner";
import { triggerWorkflowRun } from "../../services/workflowRunner";
import { getCommandName } from "../../utils/commandLabels";
import { getMiniAppName } from "../../utils/miniappLabels";
import { BlockedDeleteDialog } from "../BlockedDeleteDialog/BlockedDeleteDialog";
import { CommandView } from "../CommandView";
import { ConfirmDialog } from "../ConfirmDialog";
// Direct file import (not the Scheduler barrel): SchedulerTab renders these
// entity dialogs, so going through the barrel would create a circular
// dependency LibraryEntityDialogs -> Scheduler/index -> SchedulerTab -> here.
import { ScheduleView } from "../Scheduler/ScheduleView";
import { WorkflowView } from "../WorkflowView";
import type { LibraryEntityActions } from "../../hooks/useLibraryEntityActions";

export function LibraryEntityDialogs({
  actions,
}: {
  actions: LibraryEntityActions;
}): ReactElement {
  const { t } = useTranslation();
  const { commands, workflows, schedules, miniapps } = actions;

  return (
    <>
      {/* --- Commands: blocked/confirm delete pair + read-only view --- */}
      {commands.stagedDelete !== null && commands.deleteBlockers.length > 0 ? (
        <BlockedDeleteDialog
          objectName={getCommandName(commands.stagedDelete, t)}
          blockers={commands.deleteBlockers}
          onClose={commands.closeDeleteDialogs}
        />
      ) : (
        <ConfirmDialog
          open={commands.stagedDelete !== null}
          title={t("library.deleteConfirmTitle")}
          message={t("library.deleteConfirm", {
            name:
              commands.stagedDelete !== null
                ? getCommandName(commands.stagedDelete, t)
                : "",
          })}
          confirmLabel={t("common.delete")}
          danger
          onConfirm={commands.confirmDelete}
          onCancel={commands.closeDeleteDialogs}
        />
      )}

      <CommandView
        command={commands.view}
        onClose={() => commands.setView(null)}
        onEdit={(cmd) => {
          commands.setView(null);
          commands.edit(cmd);
        }}
        onRun={(cmd) => {
          commands.setView(null);
          void triggerCommandRun(cmd);
        }}
        onDelete={(cmd) => {
          commands.setView(null);
          commands.requestDelete(cmd.id);
        }}
      />

      {/* --- Workflows: blocked/confirm delete pair + read-only view --- */}
      {workflows.stagedDelete !== null && workflows.deleteBlockers.length > 0 ? (
        <BlockedDeleteDialog
          objectName={workflows.stagedDelete.name}
          blockers={workflows.deleteBlockers}
          onClose={workflows.closeDeleteDialogs}
        />
      ) : (
        <ConfirmDialog
          open={workflows.stagedDelete !== null}
          title={t("workflow.deleteConfirmTitle")}
          message={t("workflow.deleteConfirm", {
            name: workflows.stagedDelete?.name ?? "",
          })}
          confirmLabel={t("common.delete")}
          danger
          onConfirm={workflows.confirmDelete}
          onCancel={workflows.closeDeleteDialogs}
        />
      )}

      <WorkflowView
        workflow={workflows.view}
        onClose={() => workflows.setView(null)}
        onEdit={(wf) => {
          workflows.setView(null);
          workflows.edit(wf);
        }}
        onRun={(wf) => {
          workflows.setView(null);
          void triggerWorkflowRun(wf);
        }}
        onDelete={(wf) => {
          workflows.setView(null);
          workflows.requestDelete(wf.id);
        }}
      />

      {/* --- Schedules: plain confirm delete + read-only view --- */}
      <ConfirmDialog
        open={schedules.stagedDelete !== null}
        title={t("scheduler.deleteConfirmTitle")}
        message={t("scheduler.deleteConfirm", {
          name: schedules.stagedDelete?.name ?? "",
        })}
        confirmLabel={t("common.delete")}
        danger
        onConfirm={schedules.confirmDelete}
        onCancel={schedules.closeDeleteDialogs}
      />

      <ScheduleView
        schedule={schedules.view}
        onClose={() => schedules.setView(null)}
        onEdit={(schedule) => {
          schedules.setView(null);
          schedules.edit(schedule);
        }}
        onRun={(schedule) => {
          schedules.setView(null);
          schedules.run(schedule);
        }}
        onDelete={(schedule) => {
          schedules.setView(null);
          schedules.requestDelete(schedule);
        }}
      />

      {/* --- Mini-apps: plain confirm delete (runs in OS windows, no view) --- */}
      <ConfirmDialog
        open={miniapps.stagedDelete !== null}
        title={t("miniapps.deleteConfirmTitle")}
        message={t("miniapps.deleteConfirm", {
          name:
            miniapps.stagedDelete !== null
              ? getMiniAppName(miniapps.stagedDelete, t)
              : "",
        })}
        confirmLabel={t("common.delete")}
        danger
        onConfirm={miniapps.confirmDelete}
        onCancel={miniapps.closeDeleteDialogs}
      />
    </>
  );
}
