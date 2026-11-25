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
  const stored = artifactValues[widget.targetArtifact] ?? "";
  const resolvedLabel = resolveArtifactValues(
    widget.label,
    valuesMap,
    artifactNames,
  );
  return (
    <div className="miniapp-widget__select">
      <span className="miniapp-widget__label">{resolvedLabel}</span>
      <select
        className="input miniapp-widget__select-input"
        value={stored}
        aria-label={resolvedLabel}
        onChange={(event) => {
          onArtifactChange(widget.targetArtifact, event.target.value);
        }}
      >
        <option value="">—</option>
        {widget.options.map((option, index) => (
          <option key={index} value={optionValueFor(option)}>
            {option.label}
          </option>
        ))}
      </select>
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
  const stored = artifactValues[widget.targetArtifact] ?? "";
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
    onArtifactChange(widget.targetArtifact, [...next].join(", "));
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

