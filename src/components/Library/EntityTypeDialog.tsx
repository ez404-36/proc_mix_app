import { useEffect, useRef } from "react";
import type { MouseEvent as ReactMouseEvent, ReactElement } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

/** The entity kinds offered by the by-category view's "+ Создать" flow. */
export type LibraryEntityType =
  | "command"
  | "workflow"
  | "schedule"
  | "miniapp";

interface EntityTypeDialogProps {
  open: boolean;
  /** Navigate to the chosen entity type's default creation form. */
  onSelect: (type: LibraryEntityType) => void;
  onCancel: () => void;
}

/** Picker rows in display order — the Library tabs' canonical order. */
const ENTITY_TYPES: ReadonlyArray<{
  type: LibraryEntityType;
  labelKey: string;
  descKey: string;
}> = [
  {
    type: "command",
    labelKey: "library.newCommandLabel",
    descKey: "library.createEntityCommandDesc",
  },
  {
    type: "workflow",
    labelKey: "workflow.newLabel",
    descKey: "library.createEntityWorkflowDesc",
  },
  {
    type: "schedule",
    labelKey: "scheduler.newLabel",
    descKey: "library.createEntityScheduleDesc",
  },
  {
    type: "miniapp",
    labelKey: "miniapps.createLabel",
    descKey: "library.createEntityMiniAppDesc",
  },
];

/**
 * Entity-type picker for the by-category Library view ("+ Создать" button).
 * Lists the four entity kinds as clickable name + description rows; picking
 * one navigates to that entity's default creation form (with the header's
 * category pre-filled by the caller).
 *
 * Mirrors `MiniAppTemplateDialog`'s portal/backdrop mechanics
 * (`.command-form__backdrop`, backdrop click cancels, initial focus on
 * Cancel) with a clickable list styled after the template dialog's rows.
 */
export function EntityTypeDialog({
  open,
  onSelect,
  onCancel,
}: EntityTypeDialogProps): ReactElement | null {
  const { t } = useTranslation();
  const cancelRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (open) cancelRef.current?.focus();
  }, [open]);

  if (!open) return null;

  const handleBackdropClick = (e: ReactMouseEvent<HTMLDivElement>): void => {
    if (e.target === e.currentTarget) onCancel();
  };

  const modal = (
    <div className="command-form__backdrop" onClick={handleBackdropClick}>
      <div
        className="command-form command-form--confirm"
        role="dialog"
        aria-modal="true"
        aria-label={t("library.createEntityTitle")}
      >
        <h2 className="command-form__title">
          {t("library.createEntityTitle")}
        </h2>

        <div className="entity-type-dialog__list" role="listbox">
          {ENTITY_TYPES.map(({ type, labelKey, descKey }) => (
            <div
              key={type}
              role="option"
              aria-selected={false}
              className="entity-type-dialog__item"
              onClick={() => onSelect(type)}
            >
              <div className="entity-type-dialog__item-title">
                {t(labelKey)}
              </div>
              <div className="entity-type-dialog__item-desc">{t(descKey)}</div>
            </div>
          ))}
        </div>

        <div className="command-form__actions">
          <button
            ref={cancelRef}
            type="button"
            className="btn btn--ghost"
            onClick={onCancel}
          >
            {t("common.cancel")}
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(modal, document.body);
}
