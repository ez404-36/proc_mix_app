import { useCallback, useEffect, useMemo, useRef } from "react";
import type { ReactElement, SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { useContextMenu } from "../ContextMenu";
import type { ContextMenuEntry } from "../ContextMenu";
import { tokenizeScript } from "../CommandForm/scriptHighlight";

interface ScriptHighlightTextareaProps {
  /** The script/template text the field edits. */
  value: string;
  /** Upstream variable names the right-click "Insert variable" menu offers. */
  variableNames: ReadonlyArray<string>;
  /** Every `${name}` that resolves at run time — painted as a known (blue)
   * reference in the highlight overlay; anything else is painted unknown. */
  knownNames: ReadonlyArray<string>;
  onChange: (next: string) => void;
  ariaLabel: string;
  placeholder: string;
  rows?: number;
  /** Extra classes on the textarea (e.g. `.input--error`). */
  className?: string;
  /** Validation state surfaced as `aria-invalid` on the textarea. */
  ariaInvalid?: boolean;
  /**
   * Menu entries placed FIRST in the right-click menu, before the shared
   * "Insert variable" and edit sections. The factory receives the caret
   * insertion callback so entries can drop `${...}` snippets at the caret
   * (see the text node's "Incoming data" submenu).
   */
  prependMenuItems?: (insert: (snippet: string) => void) => ContextMenuEntry[];
}

/**
 * Shared script/template textarea with the overlay-highlight pattern (a
 * `<pre>` paints the `${var}` references in colour behind a transparent
 * textarea that owns input + caret) and the right-click insertion menu
 * ("Insert variable" + clipboard edit actions). One implementation for every
 * `${var}`-aware multi-line field — the text node and the inline node's
 * script — so insertion/caret/highlight behaviour cannot drift between them.
 */
export function ScriptHighlightTextarea({
  value,
  variableNames,
  knownNames,
  onChange,
  ariaLabel,
  placeholder,
  rows = 6,
  className = "",
  ariaInvalid,
  prependMenuItems,
}: ScriptHighlightTextareaProps): ReactElement {
  const { t } = useTranslation();
  const { show: showContextMenu } = useContextMenu();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const overlayRef = useRef<HTMLPreElement | null>(null);

  const known = useMemo(() => new Set(knownNames), [knownNames]);
  const segments = useMemo(
    () => tokenizeScript(value, known),
    [value, known],
  );

  // Keep the highlight overlay scrolled in lock-step with the textarea.
  const handleScroll = useCallback(
    (e: SyntheticEvent<HTMLTextAreaElement>): void => {
      const overlay = overlayRef.current;
      if (!overlay) return;
      overlay.scrollTop = e.currentTarget.scrollTop;
      overlay.scrollLeft = e.currentTarget.scrollLeft;
    },
    [],
  );

  /** Replace the current selection with `text`, caret left after it. */
  const insertAtCursor = useCallback(
    (snippet: string): void => {
      const el = textareaRef.current;
      if (!el) return;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      el.focus();
      el.setRangeText(snippet, start, end, "end");
      onChange(el.value);
    },
    [onChange],
  );

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const handler = (e: MouseEvent): void => {
      e.stopImmediatePropagation();
      e.preventDefault();
      const selection = window.getSelection()?.toString() ?? "";
      const hasSelection = selection.length > 0;

      const items: ContextMenuEntry[] = [];
      if (prependMenuItems) {
        items.push(...prependMenuItems(insertAtCursor));
      }

      if (variableNames.length > 0) {
        items.push({
          id: "insert-variable",
          label: t("editor.inspector.text.insertVariable"),
          submenu: variableNames.map((name) => ({
            id: `insert-variable-${name}`,
            label: name,
            onSelect: () => insertAtCursor(`\${${name}}`),
          })),
        });
      } else {
        items.push({
          id: "insert-variable",
          label: t("editor.inspector.text.insertVariable"),
          disabled: true,
        });
      }
      items.push({ id: "div-vars", divider: true });
      items.push(
        {
          id: "cut",
          label: t("contextMenu.cut"),
          disabled: !hasSelection,
          onSelect: () => {
            try {
              document.execCommand("cut");
            } catch (error) {
              console.warn("cut failed", error);
            }
          },
        },
        {
          id: "copy",
          label: t("contextMenu.copy"),
          disabled: !hasSelection,
          onSelect: () => {
            try {
              document.execCommand("copy");
            } catch (error) {
              console.warn("copy failed", error);
            }
          },
        },
        {
          id: "paste",
          label: t("contextMenu.paste"),
          onSelect: () => {
            navigator.clipboard
              ?.readText()
              .then((text) => {
                if (typeof text === "string") insertAtCursor(text);
              })
              .catch(() => {});
          },
        },
        { id: "div-edit", divider: true },
        {
          id: "select-all",
          label: t("contextMenu.selectAll"),
          onSelect: () => textareaRef.current?.select(),
        },
      );

      showContextMenu({
        event: {
          clientX: e.clientX,
          clientY: e.clientY,
          preventDefault: () => e.preventDefault(),
        },
        items,
      });
    };
    el.addEventListener("contextmenu", handler, { capture: true });
    return () => {
      el.removeEventListener("contextmenu", handler, { capture: true });
    };
  }, [variableNames, prependMenuItems, t, insertAtCursor, showContextMenu]);

  return (
    <div className="wf-text-editor">
      <pre
        ref={overlayRef}
        className="wf-text-editor__overlay"
        aria-hidden="true"
      >
        {segments.map((seg, i) =>
          seg.kind === "known" || seg.kind === "unknown" ? (
            <span
              key={i}
              className={`wf-text-editor__var wf-text-editor__var--${seg.kind}`}
            >
              {seg.text}
            </span>
          ) : (
            <span key={i}>{seg.text}</span>
          ),
        )}
        {/* Trailing-newline guard so the overlay height matches the
            textarea's scrollHeight (a `<pre>` collapses a final blank line). */}
        {value.endsWith("\n") ? "\u200B" : ""}
      </pre>
      <textarea
        ref={textareaRef}
        className={`input wf-node-modal__text-input wf-text-editor__input${className}`}
        value={value}
        rows={rows}
        spellCheck={false}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-invalid={ariaInvalid}
        onChange={(e) => onChange(e.target.value)}
        onScroll={handleScroll}
      />
    </div>
  );
}
