// Initial values for a Mini-App's self-storing value widgets.
//
// WHY THIS EXISTS: before `defaultValue` the slider silently initialised at
// its `max` (so "40..80 %" produced a default threshold of 90 when the
// author nudged the range), and select / checklist always started unset —
// forcing every consumer script to hand-roll "empty means all" fallbacks.
// The explicit `defaultValue` field moves that choice into the authoring
// model; this module is the SINGLE resolution point shared by the runner's
// value-map seeding, the renderers' display fallbacks, and the editor's
// probe tester (which needs the same values to substitute `${name}` while
// authoring a probe).
//
// Pure and React-free, same convention as `applyStatusMapping` /
// `parseTableRows`: the runtime sites stay thin.

import type { MiniAppWidget as WidgetSpec } from "../types";

/** Runtime value of one select/checklist option (mirrors the renderer's
 *  `optionValueFor`): an empty `value` falls back to the label. Kept local
 *  so this module stays free of renderer imports. */
function optionValueFor(option: { value: string; label: string }): string {
  return option.value.trim() !== "" ? option.value : option.label;
}

/**
 * The slider's initial position: the explicit `defaultValue` clamped into
 * `[min, max]` when finite, otherwise the legacy `max` default.
 */
export function resolveSliderDefault(
  widget: Extract<WidgetSpec, { kind: "slider" }>,
): number {
  const fallback = widget.max;
  const declared = widget.defaultValue;
  if (typeof declared !== "number" || !Number.isFinite(declared)) {
    return fallback;
  }
  const min = Math.min(widget.min, widget.max);
  const max = Math.max(widget.min, widget.max);
  return Math.min(Math.max(declared, min), max);
}

/**
 * The select's initial value: the declared `defaultValue` when it matches
 * exactly one option's runtime value, otherwise "" (unselected — the
 * legacy default). A stale default (the option was renamed or removed)
 * degrades to unselected rather than rendering a phantom choice.
 */
export function resolveSelectDefault(
  widget: Extract<WidgetSpec, { kind: "select" }>,
): string {
  const declared = widget.defaultValue ?? "";
  if (declared.trim() === "") return "";
  const match = widget.options.some(
    (option) => optionValueFor(option) === declared,
  );
  return match ? declared : "";
}

/**
 * The checklist's initial checks: the declared `defaultValue` re-joined in
 * the runtime format when EVERY comma-separated token matches an option's
 * runtime value, otherwise "" (nothing checked — the legacy default).
 * Partially-valid sets degrade wholesale rather than silently dropping the
 * stale tokens: the editor surfaces the invalid default, the runner never
 * guesses.
 */
export function resolveChecklistDefault(
  widget: Extract<WidgetSpec, { kind: "checklist" }>,
): string {
  const declared = widget.defaultValue ?? "";
  if (declared.trim() === "") return "";
  const known = new Set(widget.options.map(optionValueFor));
  const tokens = declared
    .split(",")
    .map((token) => token.trim())
    .filter((token) => token !== "");
  if (tokens.length === 0) return "";
  const allKnown = tokens.every((token) => known.has(token));
  return allKnown ? tokens.join(", ") : "";
}

/**
 * Initial `${name}` values for EVERY referenceable widget in the panel:
 * artifacts (their editor default) plus self-storing sliders / selects /
 * checklists (their resolved default). The editor's probe tester feeds
 * this map to `runStatusProbe` so a probe referencing `${threshold}`
 * behaves in the editor the way it will in the runner. Projected value
 * widgets (non-empty `targetArtifact`) are NOT referenceable under their
 * own name and are skipped — their target artifact's own default already
 * covers the name.
 */
export function widgetDefaultValues(
  widgets: ReadonlyArray<WidgetSpec>,
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const widget of widgets) {
    if (widget.kind === "artifact") {
      if (widget.name.trim() !== "") values[widget.name] = widget.value;
      continue;
    }
    if (widget.kind !== "slider" && widget.kind !== "select" && widget.kind !== "checklist") {
      continue;
    }
    const projected = (widget.targetArtifact ?? "").trim() !== "";
    if (projected || widget.name.trim() === "") continue;
    if (widget.kind === "slider") {
      values[widget.name] = String(resolveSliderDefault(widget));
    } else if (widget.kind === "select") {
      values[widget.name] = resolveSelectDefault(widget);
    } else if (widget.kind === "checklist") {
      values[widget.name] = resolveChecklistDefault(widget);
    }
  }
  return values;
}
