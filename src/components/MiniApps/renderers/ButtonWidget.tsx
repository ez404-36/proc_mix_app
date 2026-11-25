import { ToggleWidget } from "./ToggleWidget";
import { ArtifactContext, BrokenRefMarker, buttonStyleFor, isActionRunnable, runWidgetAction } from "./shared";
import { useCommandStore } from "../../../stores/commandStore";
import type { MiniAppWidget as WidgetSpec } from "../../../types";
import { renderIcon } from "../../../utils/iconRenderer";
import { resolveArtifactValues } from "../../../utils/resolveArtifactValues";
import { ConfirmDialog } from "../../ConfirmDialog";
import { RunIcon, SpinnerIcon } from "../../icons";
import { useState } from "react";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";

export interface ButtonWidgetProps extends ArtifactContext {
  widget: Extract<WidgetSpec, { kind: "button" }>;
  onActionComplete?: () => void;
  onExecutionStarted?: (executionId: string) => void;
  hasActiveExecution?: boolean;
}

export function ButtonWidget({
  widget,
  onActionComplete,
  onExecutionStarted,
  artifactNames,
  valuesMap,
  executionValues,
  artifactSpecs,
  miniAppId,
  hasActiveExecution = false,
}: ButtonWidgetProps): ReactElement {
  const { t } = useTranslation();
  const commands = useCommandStore((s) => s.commands);
  const [isRunning, setIsRunning] = useState(false);

  // Display label: resolve `${artifactName}` references against the current
  // artifact values. A non-artifact reference (`${cmdVar}`) survives verbatim
  // (Rust resolves it at run time).
  const resolvedLabel = resolveArtifactValues(
    widget.label,
    valuesMap,
    artifactNames,
  );

  // A button whose `commandRef` no longer resolves is DISABLED and marked,
  // rather than looking healthy and only erroring on click.
  const isBroken = !isActionRunnable(widget.action, commands);
  const brokenLabel = t("miniapps.runner.brokenCommand");

  // `isRunning` covers the IPC/spawn call itself; `hasActiveExecution` keeps
  // the same UI state for the whole lifetime of the spawned process.
  const isButtonRunning = isRunning || hasActiveExecution;
  const [confirmOpen, setConfirmOpen] = useState(false);
  // `${artifact}` references resolve at click time, i.e. against the values
  // on screen when the button was pressed.
  const resolvedConfirm =
    widget.confirm === undefined
      ? ""
      : resolveArtifactValues(widget.confirm, valuesMap, artifactNames);

  const startAction = (): void => {
    setIsRunning(true);
    void (async (): Promise<void> => {
      try {
        await runWidgetAction(
          widget.action,
          commands,
          t,
          artifactSpecs,
          onActionComplete,
          executionValues,
          onExecutionStarted,
          miniAppId,
        );
      } finally {
        setIsRunning(false);
      }
    })();
  };

  const handleClick = (): void => {
    if (isButtonRunning || isBroken) return;
    // A non-empty confirm prompt intercepts the click: the dialog (portalled
    // to THIS window's `document.body`) decides whether the run starts.
    if (resolvedConfirm.trim() !== "") {
      setConfirmOpen(true);
      return;
    }
    startAction();
  };

  // A configured `icon` (emoji or data URI) replaces the default run glyph;
  // the spinner always wins while a run is in flight.
  const leadingIcon = isButtonRunning ? (
    <SpinnerIcon />
  ) : (
    (renderIcon(widget.icon, 16, "miniapp-widget__button-icon") ?? <RunIcon />)
  );

  return (
    <span className="miniapp-widget__button-row">
      <button
        type="button"
        className={`btn btn--run miniapp-widget__button${
          isBroken ? " is-broken" : ""
        }${isButtonRunning ? " is-running" : ""}`}
        onClick={handleClick}
        aria-busy={isButtonRunning}
        disabled={isButtonRunning || isBroken}
        title={isBroken ? brokenLabel : undefined}
        style={buttonStyleFor(widget.style)}
      >
        {leadingIcon}
        <span>{resolvedLabel}</span>
      </button>
      {isBroken ? <BrokenRefMarker label={brokenLabel} /> : null}
      <ConfirmDialog
        open={confirmOpen}
        title={resolvedLabel}
        message={resolvedConfirm}
        onConfirm={() => {
          setConfirmOpen(false);
          startAction();
        }}
        onCancel={() => setConfirmOpen(false)}
      />
    </span>
  );
}

/**
 * How long a toggle keeps showing the position the user just asked for while
 * waiting for the real state to catch up (see `optimisticOn` in
 * {@link ToggleWidget}). Generous enough to cover a slow connect/disconnect
 * plus a poll interval, short enough that a genuinely failed action visibly
 * self-corrects rather than leaving the switch stuck in a lie.
 */
