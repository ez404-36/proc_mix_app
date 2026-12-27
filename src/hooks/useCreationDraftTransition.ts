import { useEffect } from "react";
import { useUIStore } from "../stores/uiStore";

/**
 * Signal that the destination editor has mounted and applied its draft.
 * The create picker starts the app-level acknowledgement; the form owns the
 * readiness signal because runtime IPC resolution differs per editor.
 */
export function useFinishCreationDraftTransition(
  draftId: string | null | undefined,
): void {
  const endTransition = useUIStore(
    (state) => state.endCreationDraftTransition,
  );

  useEffect(() => {
    if (draftId == null) return;
    endTransition();
  }, [draftId, endTransition]);
}
