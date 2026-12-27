import { useCallback, useEffect, useMemo } from "react";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { useUIStore } from "../../stores/uiStore";
import { useCreationDraftStore } from "../../stores/creationDraftStore";
import { useScheduleStore } from "../../stores/scheduleStore";
import { ConfirmDialog } from "../ConfirmDialog";
import { ScheduleForm } from "./ScheduleForm";

/**
 * Full-screen schedule editor view (`scheduler-editor`). Mirrors the
 * command-editor screen: the target to edit comes from
 * `useUIStore.scheduleEditorTarget` (set by the Schedules tab's New / Edit
 * actions before navigating here), and leaving is an explicit navigation
 * back to that Library tab rather than a modal dismiss.
 *
 * The schedule to edit is resolved from its id so the form always opens the
 * freshest version from the store (mirrors the command editor's id-based
 * contract). An invalid target (e.g. the schedule was deleted, or a stale
 * route after reload) bounces back to the Schedules tab.
 */
export function ScheduleEditor(): ReactElement | null {
  const { t } = useTranslation();
  const target = useUIStore((s) => s.scheduleEditorTarget);
  const schedules = useScheduleStore((s) => s.schedules);
  const setScheduleEditorTarget = useUIStore((s) => s.setScheduleEditorTarget);
  const setLibraryTab = useUIStore((s) => s.setLibraryTab);
  const requestNavigation = useUIStore((s) => s.requestNavigation);
  const setScheduleEditorDirty = useUIStore(
    (s) => s.setScheduleEditorDirty,
  );
  const pendingNavigation = useUIStore((s) => s.pendingNavigation);
  const confirmPendingNavigation = useUIStore(
    (s) => s.confirmPendingNavigation,
  );
  const cancelPendingNavigation = useUIStore(
    (s) => s.cancelPendingNavigation,
  );
  const removeDraft = useCreationDraftStore((s) => s.removeDraft);

  // Resolve the schedule to edit from its id so we always render the freshest
  // version. `create` mode resolves to `null` (a blank form).
  const schedule = useMemo(() => {
    if (!target || target.mode === "create" || target.scheduleId === null) {
      return null;
    }
    return schedules.find((s) => s.id === target.scheduleId) ?? null;
  }, [target, schedules]);

  // Guard against an invalid state: the view is active but has no valid
  // target (e.g. the schedule was deleted). Bounce back to the Schedules
  // Library tab so we never show an orphaned editor.
  const targetInvalid =
    target === null ||
    (target.mode === "edit" &&
      (target.scheduleId === null || schedule === null));
  const isCreationDraft =
    target !== null && target.mode === "create" && target.draftId !== undefined;

  useEffect(() => {
    if (targetInvalid) {
      setScheduleEditorTarget(null);
      setScheduleEditorDirty(false);
      setLibraryTab("schedules");
      requestNavigation("library");
    }
  }, [
    targetInvalid,
    setScheduleEditorTarget,
    setScheduleEditorDirty,
    setLibraryTab,
    requestNavigation,
  ]);

  const handleClose = useCallback((): void => {
    requestNavigation("library");
    setLibraryTab("schedules");
  }, [requestNavigation, setLibraryTab]);

  if (targetInvalid || target === null) return null;

  return (
    <>
      <ScheduleForm
        schedule={schedule}
        draftId={target.mode === "create" ? target.draftId : undefined}
        initialCategory={
          target.mode === "create" ? target.initialCategory : undefined
        }
        onClose={handleClose}
        onDirtyChange={setScheduleEditorDirty}
      />
      <ConfirmDialog
        open={pendingNavigation !== null}
        title={t("scheduler.editor.unsavedTitle")}
        message={t("scheduler.editor.unsavedMessage")}
        confirmLabel={
          isCreationDraft
            ? t("creationDrafts.discard")
            : t("scheduler.editor.discard")
        }
        danger
        onConfirm={() => {
          if (target?.mode === "create" && target.draftId !== undefined) {
            removeDraft(target.draftId);
          }
          confirmPendingNavigation();
        }}
        extraAction={{
          label: t("creationDrafts.saveAndLeave"),
          onClick: confirmPendingNavigation,
        }}
        onCancel={cancelPendingNavigation}
      />
    </>
  );
}
