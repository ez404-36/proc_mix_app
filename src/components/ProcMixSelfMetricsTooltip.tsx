import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { useTranslation } from "react-i18next";
import {
  runStatusProbe,
  type StatusProbeResultRecord,
} from "../utils/miniappRepository";
import { InfoIcon } from "./icons";

/** Poll only while the tooltip is visible. Two seconds matches the CPU
 *  delta refresh cadence without making the always-mounted trigger a
 *  permanent background job. */
const SELF_METRICS_POLL_INTERVAL_MS = 2_000;

/** One metric value from the self-probe, safely narrowed to a finite number.
 *  Missing/non-finite values render as a dash instead of `NaN`. */
function metricNumber(
  fields: Record<string, unknown>,
  name: string,
): number | null {
  const value = fields[name];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function formatMetric(value: number | null, digits = 1): string {
  return value === null ? "—" : value.toFixed(digits);
}

interface SelfMetricsTableRow {
  label: string;
  cpu: string;
  memory: string;
}

function tooltipRows(
  result: StatusProbeResultRecord,
  translate: (key: string, values?: Record<string, unknown>) => string,
): SelfMetricsTableRow[] {
  const cpu = (name: string): string =>
    formatMetric(metricNumber(result.fields, name));
  const memory = (name: string): string =>
    formatMetric(metricNumber(result.fields, name));
  const processCount = metricNumber(result.fields, "descendantProcessCount");
  return [
    {
      label: translate("selfMetrics.app"),
      cpu: cpu("appCpuPercent"),
      memory: memory("appMemoryMiB"),
    },
    {
      label: translate("selfMetrics.children", {
        count: formatMetric(processCount, 0),
      }),
      cpu: cpu("descendantCpuPercent"),
      memory: memory("descendantMemoryMiB"),
    },
  ];
}

/** Whole-application resource hint, anchored to the top-left of ProcMix's
 *  main area. Polling is scoped to visibility: opening the tooltip starts an
 *  immediate probe and refreshes the table every two seconds. A native
 *  `title` is insufficient because an async result usually arrives after the
 *  browser has already shown the tooltip. */
export function ProcMixSelfMetricsTooltip(): ReactElement {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [rows, setRows] = useState<SelfMetricsTableRow[] | null>(null);
  const [isError, setIsError] = useState(false);
  const isLoadingRef = useRef(false);
  const requestGenerationRef = useRef(0);

  const load = useCallback((): void => {
    if (isLoadingRef.current) return;
    const generation = ++requestGenerationRef.current;
    isLoadingRef.current = true;
    setIsError(false);
    void (async (): Promise<void> => {
      try {
        const result = await runStatusProbe({ kind: "self" });
        if (requestGenerationRef.current !== generation) return;
        setRows(tooltipRows(result, t));
      } catch {
        if (requestGenerationRef.current !== generation) return;
        setIsError(true);
      } finally {
        isLoadingRef.current = false;
      }
    })();
  }, [t]);

  const show = useCallback((): void => setIsOpen(true), []);
  const hide = useCallback((): void => setIsOpen(false), []);

  useEffect(() => {
    if (!isOpen) return;
    let isCurrent = true;
    const poll = (): void => {
      if (isCurrent) load();
    };
    poll();
    const timer = window.setInterval(poll, SELF_METRICS_POLL_INTERVAL_MS);
    return () => {
      isCurrent = false;
      window.clearInterval(timer);
      // Invalidate an in-flight probe: its result must not overwrite the
      // table after the user has already closed (or re-opened) the tooltip.
      requestGenerationRef.current += 1;
      isLoadingRef.current = false;
    };
  }, [isOpen, load]);

  return (
    <div
      className={`proc-mix-metrics${isOpen ? " is-open" : ""}`}
      onMouseEnter={show}
      onMouseLeave={hide}
    >
      <button
        type="button"
        className="proc-mix-metrics__trigger"
        aria-label={t("selfMetrics.trigger")}
        onFocus={show}
        onBlur={hide}
        onClick={show}
      >
        <InfoIcon />
      </button>
      {isOpen ? (
        <div
          className={`proc-mix-metrics__tooltip${
            isError ? " proc-mix-metrics__tooltip--error" : ""
          }`}
          role="tooltip"
        >
          {isError
            ? t("selfMetrics.unavailable")
            : rows === null
              ? t("selfMetrics.loading")
              : (
                  <table className="proc-mix-metrics__table">
                    <thead>
                      <tr>
                        <th scope="col">{t("selfMetrics.table.process")}</th>
                        <th scope="col">{t("selfMetrics.table.cpu")}</th>
                        <th scope="col">{t("selfMetrics.table.ram")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr key={row.label}>
                          <th scope="row">{row.label}</th>
                          <td>{row.cpu}%</td>
                          <td>{row.memory} MiB</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
        </div>
      ) : null}
    </div>
  );
}
