import { ArtifactContext, ProbeShell, runWidgetAction, useProbeWidget } from "./shared";
import { type StatusResult } from "../../../services/miniappStatusPoller";
import { useCommandStore } from "../../../stores/commandStore";
import type { MiniAppWidget as WidgetSpec } from "../../../types";
import { renderIcon } from "../../../utils/iconRenderer";
import { parseTableRows, type TableRowValues } from "../../../utils/miniappTable";
import { useMemo } from "react";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";

export interface TableWidgetProps extends ArtifactContext {
  widget: Extract<WidgetSpec, { kind: "table" }>;
  statusResult?: StatusResult;
  onActionComplete?: () => void;
  onExecutionStarted?: (executionId: string) => void;
}

/** Data table with per-row actions (W4): probe output parsed by
 *  `parseTableRows`; row values ride into `RunOptions.variableValues` as
 *  `row.<column>` keys — the `${row.x}` substitution is entirely Rust's. */
export function TableWidget({
  widget,
  statusResult,
  onActionComplete,
  onExecutionStarted,
  artifactNames,
  valuesMap,
  executionValues,
  artifactSpecs,
  miniAppId,
}: TableWidgetProps): ReactElement {
  const { t } = useTranslation();
  const commands = useCommandStore((s) => s.commands);
  const probe = useProbeWidget(widget, statusResult, valuesMap, artifactNames);
  const rows = useMemo(() => {
    if (probe.isBroken || statusResult?.state !== "ok") return [];
    return parseTableRows(
      statusResult.rawValue,
      widget.columns,
      widget.delimiter,
    );
  }, [probe.isBroken, statusResult, widget.columns, widget.delimiter]);
  const runRowAction = (
    action: Extract<WidgetSpec, { kind: "table" }>["rowActions"][number],
    rowValues: TableRowValues,
  ): void => {
    const variableValues: Record<string, string> = { ...executionValues };
    for (const [name, value] of Object.entries(rowValues)) {
      variableValues[`row.${name}`] = value;
    }
    void runWidgetAction(
      {
        kind: "inline",
        name: action.label,
        script: action.script,
        ...(action.shell !== undefined ? { shell: action.shell } : {}),
        runAsAdmin: action.runAsAdmin ?? false,
      },
      commands,
      t,
      artifactSpecs,
      onActionComplete,
      variableValues,
      onExecutionStarted,
      miniAppId,
    );
  };
  const hasActions = widget.rowActions.length > 0;
  return (
    <ProbeShell probe={probe}>
      <div className="miniapp-widget__table">
        <table className="miniapp-widget__table-grid">
          <thead>
            <tr>
              {widget.columns.map((column, columnIndex) => (
                <th
                  key={`${column.name}:${columnIndex}`}
                  className="miniapp-widget__table-th"
                >
                  {column.title ?? column.name}
                </th>
              ))}
              {hasActions ? (
                <th
                  className="miniapp-widget__table-th miniapp-widget__table-th--actions"
                  aria-label={t("miniapps.runner.tableActionsColumn")}
                />
              ) : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((rowValues, rowIndex) => (
              <tr key={rowIndex} className="miniapp-widget__table-row">
                {widget.columns.map((column, columnIndex) => (
                  <td
                    key={`${column.name}:${columnIndex}`}
                    className="miniapp-widget__table-td"
                  >
                    {rowValues[column.name]}
                  </td>
                ))}
                {hasActions ? (
                  <td className="miniapp-widget__table-td miniapp-widget__table-td--actions">
                    {widget.rowActions.map((action, actionIndex) => {
                      const icon = renderIcon(action.icon, 16);
                      return (
                        <button
                          key={`${action.label}:${actionIndex}`}
                          type="button"
                          className={`btn btn--run${
                            icon !== null ? " btn--icon" : ""
                          }`}
                          aria-label={action.label}
                          title={action.label}
                          onClick={() => runRowAction(action, rowValues)}
                        >
                          {icon ?? action.label}
                        </button>
                      );
                    })}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ProbeShell>
  );
}

