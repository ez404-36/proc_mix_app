import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { Dropdown, type DropdownOption } from "../Dropdown";
import { ALL_SHELLS } from "../CommandForm/formState";
import { ScriptHighlightTextarea } from "./ScriptHighlightTextarea";
import type { WorkflowInlineScript } from "../../types";

interface InlineScriptEditorProps {
  /** The node's current inline payload (script may be empty for a fresh node). */
  value: WorkflowInlineScript;
  /** Variable names (from upstream `data` nodes that are guaranteed to run
   * before this node) the author can insert as `${name}` references. */
  variableNames: ReadonlyArray<string>;
  onChange: (next: WorkflowInlineScript) => void;
}

/**
 * Editor for an `inline` node: display name, the script itself, an optional
 * shell override, and an optional working directory. The script textarea
 * mirrors the text-node / command-form pattern — a transparent textarea over
 * a highlight `<pre>` — with a right-click "Insert variable" menu that drops
 * a `${name}` reference at the caret for any upstream data-flow variable.
 */
export function InlineScriptEditor({
  value,
  variableNames,
  onChange,
}: InlineScriptEditorProps): ReactElement {
  const { t } = useTranslation();
  const scriptIsEmpty = value.script.trim() === "";
  const shellOptions: ReadonlyArray<DropdownOption> = [
    { value: "", label: t("editor.inspector.inline.defaultShell") },
    ...ALL_SHELLS.map((shell) => ({ value: shell, label: shell })),
  ];

  return (
    <>
      <div className="wf-inspector__field">
        <label className="wf-inspector__label">
          {t("editor.inspector.inline.name")}
        </label>
        <input
          type="text"
          className="input"
          value={value.name ?? ""}
          placeholder={t("editor.inspector.inline.namePlaceholder")}
          aria-label={t("editor.inspector.inline.name")}
          onChange={(e) => onChange({ ...value, name: e.target.value || undefined })}
        />
        <p className="form-hint">{t("editor.inspector.inline.nameHint")}</p>
      </div>

      <div className="wf-inspector__field">
        <label className="wf-inspector__label">
          {t("editor.inspector.inline.script")}
        </label>
        <ScriptHighlightTextarea
          value={value.script}
          variableNames={variableNames}
          knownNames={variableNames}
          onChange={(script) => onChange({ ...value, script })}
          ariaLabel={t("editor.inspector.inline.script")}
          placeholder={t("editor.inspector.inline.scriptPlaceholder")}
          className={scriptIsEmpty ? " input--error" : ""}
          ariaInvalid={scriptIsEmpty}
        />
        <p className="form-hint">{t("editor.inspector.inline.scriptHint")}</p>
      </div>

      <div className="wf-inspector__field">
        <label className="wf-inspector__label">
          {t("editor.inspector.inline.shell")}
        </label>
        <Dropdown
          value={value.shell ?? ""}
          options={shellOptions}
          ariaLabel={t("editor.inspector.inline.shell")}
          onChange={(next) =>
            onChange({ ...value, shell: next === "" ? undefined : next })
          }
        />
      </div>

      <div className="wf-inspector__field">
        <label className="wf-inspector__label">
          {t("editor.inspector.inline.workingDir")}
        </label>
        <input
          type="text"
          className="input"
          value={value.workingDir ?? ""}
          placeholder={t("editor.inspector.inline.workingDirPlaceholder")}
          aria-label={t("editor.inspector.inline.workingDir")}
          onChange={(e) =>
            onChange({ ...value, workingDir: e.target.value || undefined })
          }
        />
        <p className="form-hint">{t("editor.inspector.inline.workingDirHint")}</p>
      </div>
    </>
  );
}
