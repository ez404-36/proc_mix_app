import { useEffect } from "react";
import {
  useCreationDraftStore,
  type CreationDraftKind,
  type CreationDraftPayload,
} from "../stores/creationDraftStore";

interface UseCreationDraftAutosaveParams {
  kind: CreationDraftKind;
  draftId: string | undefined;
  payload: CreationDraftPayload;
  /** Editing an existing entity never writes to the creation-draft store. */
  enabled?: boolean;
}

/**
 * Persist a creation form after every committed state change. Writes are
 * synchronous in the webview, so a crash between keystrokes loses only the
 * input currently in progress, not the previous form snapshot.
 */
export function useCreationDraftAutosave({
  kind,
  draftId,
  payload,
  enabled = true,
}: UseCreationDraftAutosaveParams): void {
  const saveDraft = useCreationDraftStore((state) => state.saveDraft);

  useEffect(() => {
    if (!enabled || draftId === undefined) return;
    saveDraft(kind, draftId, payload);
  }, [draftId, enabled, kind, payload, saveDraft]);
}
