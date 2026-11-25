import { ArtifactContext, ProbeShell, useProbeWidget } from "./shared";
import { extractNumber, formatNumber, resolveThresholdColor, type StatusResult } from "../../../services/miniappStatusPoller";
import type { MiniAppWidget as WidgetSpec } from "../../../types";
import { useEffect, useState } from "react";
import type { ReactElement } from "react";

export const SPARKLINE_DEPTH_MIN = 2;
export const SPARKLINE_DEPTH_MAX = 120;

export interface SparklineWidgetProps extends ArtifactContext {
  widget: Extract<WidgetSpec, { kind: "sparkline" }>;
  statusResult?: StatusResult;
}

/** Numeric value over time (W2): session history, threshold-coloured bars. */
export function SparklineWidget({
  widget,
  statusResult,
  artifactNames,
  valuesMap,
}: SparklineWidgetProps): ReactElement {
  const probe = useProbeWidget(widget, statusResult, valuesMap, artifactNames);
  const depth = Math.min(
    Math.max(widget.historyDepth, SPARKLINE_DEPTH_MIN),
    SPARKLINE_DEPTH_MAX,
  );
  // Session history: appended per settled probe, capped at `depth`, held in
  // component state — NOT persisted. Keyed on the `statusResult` PROP, not a
  // fallback wrapper (the prop changes identity once per settled tick).
  const [history, setHistory] = useState<number[]>([]);
  useEffect(() => {
    if (probe.isBroken || statusResult?.state !== "ok") return;
    const value = extractNumber(statusResult.rawValue);
    if (value === null) return;
    setHistory((prev) => {
      const next = [...prev, value];
      return next.length > depth ? next.slice(next.length - depth) : next;
    });
  }, [statusResult, depth, probe.isBroken]);
  const lo = history.length > 0 ? Math.min(...history) : 0;
  const hi = history.length > 0 ? Math.max(...history) : 1;
  const span = hi - lo;
  const bars =
    history.length > 0
      ? history.map((value) => ({
          value,
          height: span === 0 ? 50 : Math.max(((value - lo) / span) * 100, 2),
          color:
            widget.mapping.mode === "numeric"
              ? resolveThresholdColor(
                  value,
                  widget.mapping.numericThresholds,
                )
              : undefined,
        }))
      : [];
  return (
    <ProbeShell probe={probe}>
      <div className="miniapp-widget__sparkline">
        <svg
          className="miniapp-widget__sparkline-chart"
          viewBox="0 0 100 40"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {bars.map((bar, index) => (
            <rect
              key={index}
              className="miniapp-widget__sparkline-bar"
              x={(index * 100) / Math.max(bars.length, 1)}
              y={40 - (bar.height / 100) * 40}
              width={100 / Math.max(bars.length, 1) - 1}
              height={(bar.height / 100) * 40}
              fill={bar.color ?? "var(--color-primary)"}
            />
          ))}
        </svg>
        <span className="miniapp-widget__sparkline-value">
          {history.length === 0
            ? "—"
            : `${formatNumber(history[history.length - 1])}${widget.unit ?? ""}`}
        </span>
      </div>
    </ProbeShell>
  );
}

