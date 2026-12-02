import { ArtifactContext, ProbeShell, useProbeWidget } from "./shared";
import {
  extractNumber,
  formatNumber,
  resolveNumericThresholdVariables,
  resolveThresholdColor,
  type StatusResult,
} from "../../../services/miniappStatusPoller";
import type { MiniAppWidget as WidgetSpec } from "../../../types";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  MouseEvent as ReactMouseEvent,
  ReactElement,
} from "react";
import { useTranslation } from "react-i18next";

export const SPARKLINE_DEPTH_MIN = 2;
export const SPARKLINE_DEPTH_MAX = 120;
/** Default on-screen window when the author has not configured one. */
export const SPARKLINE_VISIBLE_DEFAULT = 20;
export const SPARKLINE_VISIBLE_MIN = 1;

export interface SparklineWidgetProps extends ArtifactContext {
  widget: Extract<WidgetSpec, { kind: "sparkline" }>;
  statusResult?: StatusResult;
}

/** One settled probe in the session history: the extracted number plus the
 *  wall-clock moment it was taken — the hover tooltip shows BOTH (the chart
 *  alone cannot tell you WHEN a spike happened). */
interface SparklineSample {
  value: number;
  at: number;
}

/** Numeric value over time (W2): session history capped at `historyDepth`
 *  (2..120), of which the LAST `visibleBars` (1..120, default 20) fit the
 *  on-screen window; older samples are reachable via HORIZONTAL SCROLL.
 *  Fresh samples auto-follow (the view stays pinned to the right edge)
 *  unless the user scrolled away to inspect older points. A hover tooltip
 *  shows the sampled bar's wall-clock time + value, formatted in the APP's
 *  language (`i18n.language`), not the browser's. */
export function SparklineWidget({
  widget,
  statusResult,
  artifactNames,
  valuesMap,
}: SparklineWidgetProps): ReactElement {
  const { t, i18n } = useTranslation();
  const probe = useProbeWidget(widget, statusResult, valuesMap, artifactNames);
  const depth = Math.min(
    Math.max(widget.historyDepth, SPARKLINE_DEPTH_MIN),
    SPARKLINE_DEPTH_MAX,
  );
  const visible = Math.min(
    Math.max(
      widget.visibleBars ?? SPARKLINE_VISIBLE_DEFAULT,
      SPARKLINE_VISIBLE_MIN,
    ),
    SPARKLINE_DEPTH_MAX,
  );
  // Session history: appended per settled probe, capped at `depth`, held in
  // component state — NOT persisted. Keyed on the `statusResult` PROP, not a
  // fallback wrapper (the prop changes identity once per settled tick).
  const [history, setHistory] = useState<SparklineSample[]>([]);
  useEffect(() => {
    if (probe.isBroken || statusResult?.state !== "ok") return;
    const value = extractNumber(statusResult.rawValue);
    if (value === null) return;
    setHistory((prev) => {
      const next = [...prev, { value, at: Date.now() }];
      return next.length > depth ? next.slice(next.length - depth) : next;
    });
  }, [statusResult, depth, probe.isBroken]);
  const lo =
    history.length > 0 ? Math.min(...history.map((s) => s.value)) : 0;
  const hi =
    history.length > 0 ? Math.max(...history.map((s) => s.value)) : 1;
  const span = hi - lo;
  const bars = useMemo(
    () =>
      history.length > 0
        ? history.map((sample) => ({
            at: sample.at,
            value: sample.value,
            height:
              span === 0 ? 50 : Math.max(((sample.value - lo) / span) * 100, 2),
            color:
              widget.mapping.mode === "numeric"
                ? resolveThresholdColor(
                    sample.value,
                    resolveNumericThresholdVariables(
                      widget.mapping.numericThresholds,
                      valuesMap,
                    ),
                  )
                : undefined,
          }))
        : [],
    [history, lo, span, widget.mapping, valuesMap],
  );

  // ── Scroll window ──
  // The scrolled track holds ALL samples; each one occupies 1/`visible` of
  // the VISIBLE width, so the track is `(total / visible)` screen-widths
  // wide when history outgrows the window.
  const plotRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [trackWidth, setTrackWidth] = useState(0);
  // Sticky auto-follow: while the view is pinned to the right edge, every
  // new sample keeps the newest one on screen. The moment the user scrolls
  // left (to inspect older points), following stops until they return.
  const followRef = useRef(true);
  const handleScroll = useCallback((): void => {
    const el = plotRef.current;
    if (el === null) return;
    followRef.current =
      el.scrollLeft + el.clientWidth >= el.scrollWidth - 4;
    // Re-position the tooltip against the new scroll offset on the next
    // pointer move (cheap state bump only while a tooltip is open).
    setHoverX((prev) => prev);
  }, []);
  useEffect(() => {
    const el = plotRef.current;
    if (el === null) return;
    if (followRef.current) el.scrollLeft = el.scrollWidth;
  }, [bars.length]);
  const measureTrack = useCallback((): void => {
    const el = trackRef.current;
    if (el !== null) setTrackWidth(el.getBoundingClientRect().width);
  }, []);
  useEffect(() => {
    measureTrack();
    // Re-measure on resize so hover math stays honest.
    const onResize = (): void => measureTrack();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [measureTrack, bars.length, visible]);

  // ── Hover inspection (scroll-aware) ──
  const [hoverX, setHoverX] = useState<number | null>(null);
  const handleHover = (event: ReactMouseEvent<HTMLDivElement>): void => {
    const el = plotRef.current;
    if (el === null || bars.length === 0) return;
    setHoverX(event.clientX - el.getBoundingClientRect().left);
  };
  const hover = useMemo(() => {
    if (hoverX === null || bars.length === 0) return null;
    const plot = plotRef.current;
    const track = trackRef.current;
    if (
      plot === null ||
      track === null ||
      trackWidth <= 0 ||
      bars.length === 0
    ) {
      return null;
    }
    // Pointer position INSIDE the scrolled track.
    const contentX = plot.scrollLeft + hoverX;
    const barWidth = trackWidth / bars.length;
    const index = Math.min(
      Math.max(Math.floor(contentX / barWidth), 0),
      bars.length - 1,
    );
    const barCenter = (index + 0.5) * barWidth;
    // Tooltip lives in the VISIBLE layer: clamp its x into the viewport.
    const viewport = Math.min(plot.clientWidth, trackWidth);
    const x = Math.min(
      Math.max(barCenter - plot.scrollLeft, 0),
      Math.max(viewport, 0),
    );
    return { sample: bars[index]!, x };
  }, [hoverX, bars, trackWidth]);
  const hoverText = useMemo(() => {
    if (hover === null) return "";
    const locale = i18n.language || undefined;
    const time = new Date(hover.sample.at).toLocaleTimeString(locale, {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    return `${time} \u00b7 ${formatNumber(hover.sample.value)}${widget.unit ?? ""}`;
  }, [hover, widget.unit, i18n.language]);

  const widthPct =
    bars.length > visible ? (bars.length / visible) * 100 : 100;

  return (
    <ProbeShell probe={probe}>
      <div className="miniapp-widget__sparkline">
        <div
          ref={plotRef}
          className="miniapp-widget__sparkline-plot"
          role="img"
          aria-label={t("miniapps.runner.sparkline.chartAria")}
          onMouseMove={handleHover}
          onMouseLeave={() => setHoverX(null)}
          onScroll={handleScroll}
        >
          <div
            ref={trackRef}
            className="miniapp-widget__sparkline-track"
            style={{ width: `${widthPct}%` }}
          >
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
          </div>
        </div>
        <span className="miniapp-widget__sparkline-value">
          {history.length === 0
            ? "\u2014"
            : `${formatNumber(history[history.length - 1]!.value)}${widget.unit ?? ""}`}
        </span>
        {hover !== null ? (
          <span
            className="miniapp-widget__sparkline-tip"
            style={{ left: `${hover.x}px` }}
            role="status"
          >
            {hoverText}
          </span>
        ) : null}
      </div>
    </ProbeShell>
  );
}
