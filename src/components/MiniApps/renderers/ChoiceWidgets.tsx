import { Dropdown } from "../../Dropdown";
import { ArtifactContext, optionValueFor } from "./shared";
import type { MiniAppWidget as WidgetSpec } from "../../../types";
import {
  resolveChecklistDefault,
  resolveSelectDefault,
} from "../../../utils/miniappValueDefaults";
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
  // Unset falls back to the widget's RESOLVED default (the same value the
  // runner seeded the map with), then to "" — an unset artifact input. A
  // STALE stored value (the option was renamed/removed) renders as
  // UNSELECTED too: the old native `<select>` showed "" for it, and the
  // Dropdown would otherwise echo the raw stale value in the trigger.
  const rawStored = artifactValues[storageKey] ?? resolveSelectDefault(widget);
  const knownValues = new Set(widget.options.map(optionValueFor));
  const stored = knownValues.has(rawStored) ? rawStored : "";
  const resolvedLabel = resolveArtifactValues(
    widget.label,
    valuesMap,
    artifactNames,
  );
  // The app's own Dropdown (portal popup, themed trigger) — NOT a native
  // `<select>`: its option popup is OS-drawn and cannot follow the dark
  // tokens, which is exactly what the editor's forms already avoid via the
  // same component. The explicit "—" option preserves the unset state.
  return (
    <div className="miniapp-widget__select">
      <span className="miniapp-widget__label">{resolvedLabel}</span>
      <Dropdown
        className="miniapp-widget__select-trigger"
        value={stored}
        options={[
          { value: "", label: "—" },
          ...widget.options.map((option) => ({
            value: optionValueFor(option),
            label:
              option.label.trim() !== "" ? option.label : optionValueFor(option),
          })),
        ]}
        placeholder={"—"}
        ariaLabel={resolvedLabel}
        onChange={(value) => {
          onArtifactChange(storageKey, value);
        }}
      />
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
  const stored = artifactValues[storageKey] ?? resolveChecklistDefault(widget);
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

