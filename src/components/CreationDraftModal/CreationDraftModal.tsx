import type { MouseEvent, ReactElement } from "react";
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { CreationDraft } from "../../stores/creationDraftStore";

interface CreationDraftModalProps {
  open: boolean;
  drafts: ReadonlyArray<CreationDraft>;
  /** Type name shown in the title, already translated by the host. */
  entityLabel: string;
  onChoose: (id: string) => void;
  onCreate: () => void;
  onClose: () => void;
  /** Optional kind-specific label (for example the first named field). */
  getDraftTitle?: (payload: Record<string, unknown>) => string;
}

/**
 * Ask whether the user wants the last unsaved creation snapshot or a genuinely
 * new entity. The picker is deliberately modal: the "Create" button should not
 * silently overwrite the draft, because that action has two useful meanings.
 */
export function CreationDraftModal({
  open,
  drafts,
  entityLabel,
  onChoose,
  onCreate,
  onClose,
  getDraftTitle,
}: CreationDraftModalProps): ReactElement | null {
  const { t } = useTranslation();
  const createRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (open) createRef.current?.focus();
  }, [open]);

  if (!open) return null;

  const handleBackdropClick = (event: MouseEvent<HTMLDivElement>): void => {
    if (event.target === event.currentTarget) onClose();
  };

  const draftTitle = (draft: CreationDraft): string => {
    const name = getDraftTitle?.(draft.payload);
    const title = typeof name === "string" && name.trim() !== ""
      ? name.trim()
      : t("creationDrafts.untitled");
    return `${title} · ${new Date(draft.savedAt).toLocaleString()}`;
  };

  return createPortal(
    <div
      className="command-form__backdrop"
      onClick={handleBackdropClick}
      role="dialog"
      aria-modal="true"
      aria-label={t("creationDrafts.title")}
    >
      <div className="command-form command-form--confirm creation-drafts">
        <h2 className="command-form__title">
          {t("creationDrafts.title", { entity: entityLabel })}
        </h2>
        <p className="command-form__message">{t("creationDrafts.message")}</p>

        {drafts.length > 0 ? (
          <div
            className="creation-drafts__list"
            aria-label={t("creationDrafts.listLabel")}
          >
            {drafts.map((draft) => (
              <button
                key={draft.id}
                type="button"
                className="btn btn--ghost creation-drafts__item"
                onClick={() => onChoose(draft.id)}
              >
                <span className="creation-drafts__item-title">
                  {draftTitle(draft)}
                </span>
              </button>
            ))}
          </div>
        ) : null}

        <div className="command-form__actions">
          <button
            ref={createRef}
            type="button"
            className="btn btn--primary"
            onClick={onCreate}
          >
            {t("creationDrafts.create")}
          </button>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            {t("common.cancel")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
