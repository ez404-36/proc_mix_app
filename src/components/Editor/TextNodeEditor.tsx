import { useMemo } from "react";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import type { ContextMenuEntry } from "../ContextMenu";
import { ScriptHighlightTextarea } from "./ScriptHighlightTextarea";

/** Reserved `text`-node references for the predecessor's input. Kept in
 * lock-step with the Rust `TEXT_RAW_INPUT_VAR` / `TEXT_SCHEMA_INPUT_VAR`. */
const RAW_INPUT_VAR = "raw_input";
const SCHEMA_INPUT_VAR = "schema_input";

interface TextNodeEditorProps {
  /** The template text the node composes. */
  value: string;
  /** Variable names (from upstream `data` nodes that are guaranteed to run
   * before this node) the author can insert as `${name}` references. */
  variableNames: ReadonlyArray<string>;
  /** Whether the predecessor declares an output schema — gates the
   * "Schema (${schema_input})" incoming-data option. */
  hasSchemaInput: boolean;
  onChange: (next: string) => void;
}

/**
 * Editor for a `text` node: a textarea for composing template text, with a
 * right-click "Insert variable" menu (mirroring the command form's Script
 * field) that inserts a `${name}` reference at the caret for any upstream
 * variable. A hint below the textarea tells the user the insertion feature
 * exists. The expanded result becomes the node's output at run time.
 */
export function TextNodeEditor({
  value,
  variableNames,
  hasSchemaInput,
  onChange,
}: TextNodeEditorProps): ReactElement {
  const { t } = useTranslation();

  // The references that resolve at run time — a `${name}` to one of these is
  // "known" (blue) in the overlay: the dominating data-node variables plus
  // the reserved input specials (`raw_input` always, `schema_input` only when
  // the predecessor has a schema). The MENU offers only the data-node
  // variables; the input specials are reachable through "Incoming data".
  const knownNames = useMemo(() => {
    const names = [...variableNames, RAW_INPUT_VAR];
    if (hasSchemaInput) names.push(SCHEMA_INPUT_VAR);
    return names;
  }, [variableNames, hasSchemaInput]);

  // "Incoming data" menu: the predecessor's raw output (always) and its
  // schema result (only when the predecessor declares a schema). Built in a
  // factory so the shared textarea can wire the entries to caret insertion.
  const prependMenuItems = useMemo(
    () =>
      (insert: (snippet: string) => void): ContextMenuEntry[] =>
        buildIncomingItems({ t, insert, hasSchemaInput }),
    [t, hasSchemaInput],
  );

  return (
    <div className="wf-inspector__field">
      <label className="wf-inspector__label">
        {t("editor.inspector.text.label")}
      </label>
      <ScriptHighlightTextarea
        value={value}
        variableNames={variableNames}
        knownNames={knownNames}
        onChange={onChange}
        ariaLabel={t("editor.inspector.text.label")}
        placeholder={t("editor.inspector.text.placeholder")}
        prependMenuItems={prependMenuItems}
      />
      <p className="form-hint">{t("editor.inspector.text.hint")}</p>
    </div>
  );
}

/** The "Incoming data" submenu entries, in declaration order. */
function buildIncomingItems({
  t,
  insert,
  hasSchemaInput,
}: {
  t: (key: string) => string;
  insert: (snippet: string) => void;
  hasSchemaInput: boolean;
}): ContextMenuEntry[] {
  const inputSubmenu: ContextMenuEntry[] = [
    {
      id: "insert-raw-input",
      label: t("editor.inspector.text.rawInput"),
      onSelect: () => insert(`\${${RAW_INPUT_VAR}}`),
    },
  ];
  if (hasSchemaInput) {
    inputSubmenu.push({
      id: "insert-schema-input",
      label: t("editor.inspector.text.schemaInput"),
      onSelect: () => insert(`\${${SCHEMA_INPUT_VAR}}`),
    });
  }
  return [
    {
      id: "incoming-data",
      label: t("editor.inspector.text.incomingData"),
      submenu: inputSubmenu,
    },
  ];
}
