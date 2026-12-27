import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { firstStringField } from "../utils/creationDraftPayload";
import {
  listCreationDrafts,
  useCreationDraftStore,
  type CreationDraftKind,
} from "../stores/creationDraftStore";
import { useUIStore } from "../stores/uiStore";

interface CreationDraftPicker {
  drafts: ReturnType<typeof listCreationDrafts>;
  isOpen: boolean;
  requestCreate: () => void;
  chooseDraft: (id: string) => void;
  createNew: () => void;
  close: () => void;
  getDraftTitle: (payload: Record<string, unknown>) => string;
}

/**
 * Shared create-flow behavior for one entity kind. Every click first creates a
 * durable draft record so even an immediate crash leaves a resume point, then
 * asks about an older draft only when at least one already exists.
 */
export function useCreationDraftPicker(
  kind: CreationDraftKind,
  /** Optional initial category stamped onto a brand-new form. */
  initialCategory?: string,
): CreationDraftPicker {
  const { t } = useTranslation();
  const [isOpen, setOpen] = useState(false);
  const draftsRecord = useCreationDraftStore((state) => state.drafts);
  const drafts = useMemo(
    () => listCreationDrafts(draftsRecord, kind),
    [draftsRecord, kind],
  );

  const navigateToDraft = useCallback(
    (draftId: string): void => {
      const ui = useUIStore.getState();
      switch (kind) {
        case "command": {
          ui.setCommandEditorDirty(false);
          ui.setCommandEditorTarget({
            mode: "create",
            commandId: null,
            draftId,
            initialCategory,
          });
          ui.setView("command-editor");
          break;
        }
        case "workflow": {
          ui.setEditorWorkflowDraftId(draftId);
          ui.setEditorWorkflowId(null);
          ui.setView("editor");
          break;
        }
        case "schedule": {
          ui.setScheduleEditorTarget({
            mode: "create",
            scheduleId: null,
            draftId,
            initialCategory,
          });
          ui.setView("scheduler-editor");
          break;
        }
        case "miniapp": {
          ui.setMiniappEditorTarget({
            mode: "create",
            miniappId: null,
            draftId,
            initialCategory,
          });
          ui.setView("miniapp-editor");
          break;
        }
      }
    },
    [initialCategory, kind],
  );

  const beginDraft = useCallback((): string => {
    // A fresh form starts with an empty snapshot. The editor synchronously
    // hydrates its typed state from this id and autosaves typed fields from
    // its first effect onwards.
    return useCreationDraftStore.getState().createDraft(kind, {});
  }, [kind]);

  const requestCreate = useCallback((): void => {
    if (drafts.length > 0) {
      setOpen(true);
      return;
    }
    const id = beginDraft();
    useUIStore.getState().beginCreationDraftTransition(id);
    navigateToDraft(id);
  }, [beginDraft, drafts.length, navigateToDraft]);

  const chooseDraft = useCallback(
    (id: string): void => {
      setOpen(false);
      useUIStore.getState().beginCreationDraftTransition(id);
      navigateToDraft(id);
    },
    [navigateToDraft],
  );

  const createNew = useCallback((): void => {
    setOpen(false);
    const id = beginDraft();
    useUIStore.getState().beginCreationDraftTransition(id);
    navigateToDraft(id);
  }, [beginDraft, navigateToDraft]);

  const close = useCallback((): void => setOpen(false), []);

  const getDraftTitle = useCallback(
    (payload: Record<string, unknown>): string => {
      if (kind === "workflow") {
        const meta = payload.meta;
        if (typeof meta === "object" && meta !== null) {
          return firstStringField(meta as Record<string, unknown>, ["name"])
            ?? t("creationDrafts.untitled");
        }
        return t("creationDrafts.untitled");
      }
      return (
        firstStringField(payload, ["name", "title"]) ??
        t("creationDrafts.untitled")
      );
    },
    [kind, t],
  );

  return {
    drafts,
    isOpen,
    requestCreate,
    chooseDraft,
    createNew,
    close,
    getDraftTitle,
  };
}
