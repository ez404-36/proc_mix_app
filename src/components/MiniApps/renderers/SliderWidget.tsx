import { ArtifactContext, sliderDecimals, sliderPosition } from "./shared";
import type { MiniAppWidget as WidgetSpec } from "../../../types";
import { resolveSliderDefault } from "../../../utils/miniappValueDefaults";
import { resolveArtifactValues } from "../../../utils/resolveArtifactValues";
import type { CSSProperties, ReactElement } from "react";

export interface SliderWidgetProps extends ArtifactContext {
  widget: Extract<WidgetSpec, { kind: "slider" }>;
}

/** Numeric slider bound to a target artifact (W1). */
export function SliderWidget({
  widget,
  artifactValues,
  onArtifactChange,
  artifactNames,
  valuesMap,
}: SliderWidgetProps): ReactElement {
  // Storage key: projection mode writes/reads the target artifact; self
  // mode (the default) keys the runner's value map by the slider's own name.
  const projectionTarget = widget.targetArtifact ?? "";
  const storageKey =
    projectionTarget.trim() !== "" ? projectionTarget : widget.name;
  const stored = artifactValues[storageKey];
  // An unset value falls back to the widget's RESOLVED default (explicit
  // `defaultValue`, else the legacy max) — the same number the runner seeded
  // `${name}` with, so the display can never disagree with a probe that
  // references the slider before the user first drags it.
  const position = sliderPosition(stored, widget.min, widget.max, resolveSliderDefault(widget));
  const decimals = sliderDecimals(widget.step);
  const resolvedLabel = resolveArtifactValues(
    widget.label,
    valuesMap,
    artifactNames,
  );
  // Per-widget accent (track/thumb tint via `accent-color`). The slider
  // stays a NATIVE range input — the colour is the only dynamic style, the
  // same case the styling canon permits. Undefined = platform default.
  const accentStyle: CSSProperties | undefined =
    widget.accent === undefined ? undefined : { accentColor: widget.accent };
  return (
    <div className="miniapp-widget__slider">
      <span className="miniapp-widget__label">{resolvedLabel}</span>
      <div className="miniapp-widget__slider-row">
        <input
          type="range"
          className="miniapp-widget__range-input"
          min={widget.min}
          max={widget.max}
          step={widget.step}
          value={position}
          style={accentStyle}
          aria-label={resolvedLabel}
          onChange={(event) => {
            onArtifactChange(storageKey, event.target.value);
          }}
        />
        <span className="miniapp-widget__slider-value">
          {position.toFixed(decimals)}
          {widget.unit ?? ""}
        </span>
      </div>
    </div>
  );
}

