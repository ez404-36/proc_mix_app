import { ArtifactContext, ProbeShell, resolveNumericTick, useProbeWidget } from "./shared";
import {
  formatNumber,
  resolveNumericThresholdVariables,
  type StatusResult,
} from "../../../services/miniappStatusPoller";
import type { MiniAppWidget as WidgetSpec } from "../../../types";
import type { ReactElement } from "react";

export interface GaugeWidgetProps extends ArtifactContext {
  widget: Extract<WidgetSpec, { kind: "gauge" }>;
  statusResult?: StatusResult;
}

/** Numeric gauge on a fixed scale (W2): threshold-coloured bar + readout. */
export function GaugeWidget({
  widget,
  statusResult,
  artifactNames,
  valuesMap,
}: GaugeWidgetProps): ReactElement {
  const probe = useProbeWidget(widget, statusResult, valuesMap, artifactNames);
  // Bands apply ONLY in numeric mode — mirrors the editor's bands UI.
  const tick = probe.isBroken
    ? null
    : resolveNumericTick(
        probe.resolved,
        widget.mapping.mode === "numeric"
          ? resolveNumericThresholdVariables(
              widget.mapping.numericThresholds,
              valuesMap,
            )
          : undefined,
      );
  const range = widget.max - widget.min;
  const percent =
    tick === null || range <= 0
      ? 0
      : Math.min(
          Math.max(((tick.value - widget.min) / range) * 100, 0),
          100,
        );
  return (
    <ProbeShell probe={probe}>
      <div className="miniapp-widget__gauge">
        <div
          className="miniapp-widget__gauge-bar"
          role="meter"
          aria-valuemin={widget.min}
          aria-valuemax={widget.max}
          aria-valuenow={tick?.value ?? undefined}
          aria-label={probe.resolvedLabel}
        >
          <div
            className="miniapp-widget__gauge-fill"
            style={{
              width: `${percent}%`,
              ...(tick?.color !== undefined
                ? { backgroundColor: tick.color }
                : {}),
            }}
          />
        </div>
        <span className="miniapp-widget__gauge-value">
          {tick === null
            ? "—"
            : `${formatNumber(tick.value)}${widget.unit ?? ""}`}
        </span>
      </div>
    </ProbeShell>
  );
}

/**
 * Session-scoped sample cap for the sparkline history (runtime clamp).
 */
