import { ArtifactContext, ProbeShell, useProbeWidget } from "./shared";
import { type StatusResult } from "../../../services/miniappStatusPoller";
import type { MiniAppWidget as WidgetSpec } from "../../../types";
import { AnsiText } from "../../AnsiText";
import { ClearIcon } from "../../icons";
import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";

export interface LogViewerWidgetProps extends ArtifactContext {
  widget: Extract<WidgetSpec, { kind: "log-viewer" }>;
  statusResult?: StatusResult;
}

export const LOG_VIEWER_MAX_LINES_MIN = 1;
export const LOG_VIEWER_MAX_LINES_MAX = 500;

/** Accumulating ANSI log inside the panel (W5): session buffer, cap,
 *  auto-scroll, clear. */
export function LogViewerWidget({
  widget,
  statusResult,
  artifactNames,
  valuesMap,
}: LogViewerWidgetProps): ReactElement {
  const { t } = useTranslation();
  const probe = useProbeWidget(widget, statusResult, valuesMap, artifactNames);
  const maxLines = Math.min(
    Math.max(widget.maxLines, LOG_VIEWER_MAX_LINES_MIN),
    LOG_VIEWER_MAX_LINES_MAX,
  );
  const [lines, setLines] = useState<string[]>([]);
  useEffect(() => {
    if (probe.isBroken || statusResult?.state !== "ok") return;
    const raw = statusResult.rawValue;
    const text =
      typeof raw === "string"
        ? raw
        : raw === null || raw === undefined
          ? ""
          : String(raw);
    const appended = text
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .split("\n");
    while (appended.length > 0 && appended[appended.length - 1].trim() === "") {
      appended.pop();
    }
    if (appended.length === 0) return;
    setLines((prev) => {
      const next = [...prev, ...appended];
      return next.length > maxLines ? next.slice(next.length - maxLines) : next;
    });
  }, [statusResult, maxLines, probe.isBroken]);
  const logBodyRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!widget.autoScroll) return;
    const el = logBodyRef.current;
    if (el !== null) el.scrollTop = el.scrollHeight;
  }, [lines, widget.autoScroll]);
  return (
    <ProbeShell
      probe={probe}
      labelRow={
        <div className="miniapp-widget__log-header">
          <span className="miniapp-widget__label">{probe.resolvedLabel}</span>
          <button
            type="button"
            className="btn btn--ghost btn--icon miniapp-widget__log-clear"
            onClick={() => setLines([])}
            disabled={lines.length === 0}
            aria-label={t("miniapps.runner.logViewer.clear")}
            title={t("miniapps.runner.logViewer.clear")}
          >
            <ClearIcon />
          </button>
        </div>
      }
    >
      <div
        ref={logBodyRef}
        className="miniapp-widget__log"
        role="log"
        aria-label={probe.resolvedLabel}
      >
        {lines.length === 0 ? (
          <span className="miniapp-widget__log-empty">
            {t("miniapps.runner.logViewer.empty")}
          </span>
        ) : (
          lines.map((line, index) => (
            <div key={index} className="miniapp-widget__log-line">
              <AnsiText text={line} />
            </div>
          ))
        )}
      </div>
    </ProbeShell>
  );
}

