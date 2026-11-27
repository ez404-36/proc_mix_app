import { ArtifactContext, optionValueFor } from "./shared";
import type { MiniAppWidget as WidgetSpec } from "../../../types";
import { resolveArtifactValues } from "../../../utils/resolveArtifactValues";
import type { ReactElement } from "react";

export interface SelectWidgetProps extends ArtifactContext {
  widget: Extract<WidgetSpec, { kind: "select" }>;
}

/** Single-choice dropdown bound to a target artifact (W1). A stored value
 *  that matches no option shows as unselected. */
export function SelectWidget({
  widget,
  artifactValues,
  onArtifactChange,
  artifactNames,
  valuesMap,
}: SelectWidgetProps): ReactElement {
  // Storage key: projection mode uses the target artifact; self mode (the
  // default) keys the runner's value map by the widget's own name.
  const projectionTarget = widget.targetArtifact ?? "";
  const storageKey =
    projectionTarget.trim() !== "" ? projectionTarget : widget.name;
  const stored = artifactValues[storageKey] ?? "";
  const resolvedLabel = resolveArtifactValues(
    widget.label,
    valuesMap,
    artifactNames,
  );
  return (
    <div className="miniapp-widget__select">
      <span className="miniapp-widget__label">{resolvedLabel}</span>
      <div className="miniapp-widget__select-wrap">
        <select
          className="input miniapp-widget__select-input"
          value={stored}
          aria-label={resolvedLabel}
          onChange={(event) => {
            onArtifactChange(storageKey, event.target.value);
          }}
        >
          <option value="">—</option>
          {widget.options.map((option, index) => (
            <option key={index} value={optionValueFor(option)}>
              {option.label}
            </option>
          ))}
        </select>
        {/* Custom caret: the native arrow is theme-locked by the webview
            (GTK/UA palette), so it cannot follow the dark tokens. Drawn with
            border colours so it reads in both themes. */}
        <span className="miniapp-widget__select-caret" aria-hidden="true" />
      </div>
    </div>
  );
}

export interface ChecklistWidgetProps extends ArtifactContext {
  widget: Extract<WidgetSpec, { kind: "checklist" }>;
}

/** Multi-choice checkbox list bound to a target artifact: checked values
 *  joined with `", "` (W1). */
export function ChecklistWidget({
  widget,
  artifactValues,
  onArtifactChange,
  artifactNames,
  valuesMap,
}: ChecklistWidgetProps): ReactElement {
  const projectionTarget = widget.targetArtifact ?? "";
  const storageKey =
    projectionTarget.trim() !== "" ? projectionTarget : widget.name;
  const stored = artifactValues[storageKey] ?? "";
  const checked = new Set(
    stored.length > 0 ? stored.split(",").map((part) => part.trim()) : [],
  );
  const resolvedLabel = resolveArtifactValues(
    widget.label,
    valuesMap,
    artifactNames,
  );
  const toggleOption = (value: string, isChecked: boolean): void => {
    const next = new Set(checked);
    if (isChecked) {
      next.add(value);
    } else {
      next.delete(value);
    }
    onArtifactChange(storageKey, [...next].join(", "));
  };
  return (
    <div
      className="miniapp-widget__checklist"
      role="group"
      aria-label={resolvedLabel}
    >
      <span className="miniapp-widget__label">{resolvedLabel}</span>
      {widget.options.map((option, index) => {
        const value = optionValueFor(option);
        return (
          <label className="miniapp-widget__check-row" key={index}>
            <input
              type="checkbox"
              checked={checked.has(value)}
              onChange={(event) => {
                toggleOption(value, event.target.checked);
              }}
            />
            <span>{option.label}</span>
          </label>
        );
      })}
    </div>
  );
}

