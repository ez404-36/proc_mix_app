import { ArtifactContext, sliderDecimals, sliderPosition } from "./shared";
import type { MiniAppWidget as WidgetSpec } from "../../../types";
import { resolveArtifactValues } from "../../../utils/resolveArtifactValues";
import type { ReactElement } from "react";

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
  const stored = artifactValues[widget.targetArtifact];
  const position = sliderPosition(stored, widget.min, widget.max);
  const decimals = sliderDecimals(widget.step);
  const resolvedLabel = resolveArtifactValues(
    widget.label,
    valuesMap,
    artifactNames,
  );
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
          aria-label={resolvedLabel}
          onChange={(event) => {
            onArtifactChange(widget.targetArtifact, event.target.value);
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

