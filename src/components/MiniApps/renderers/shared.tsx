import { triggerCommandRun } from "../../../services/commandRunner";
import { extractNumber, resolveThresholdColor, type StatusResult } from "../../../services/miniappStatusPoller";
import { useCommandStore } from "../../../stores/commandStore";
import type { Command, MiniAppAction, StatusSource, WidgetStyle, MiniAppWidget as WidgetSpec } from "../../../types";
import { makeMiniAppExecutionId } from "../../../utils/miniappExecutionId";
import { buildInlineCommand, withArtifactVariableSpecs, type ArtifactSpecSource } from "../../../utils/miniappInlineCommand";
import { runMiniAppHttpAction } from "../../../utils/miniappRepository";
import { resolveArtifactValues } from "../../../utils/resolveArtifactValues";
import { InfoIcon, StatusCheckIcon, StatusCrossIcon } from "../../icons";
import { Message } from "@arco-design/web-react";
import type { TFunction } from "i18next";
import type { CSSProperties, ReactElement, ReactNode } from "react";
import { useTranslation } from "react-i18next";

export interface ArtifactContext {
  /** Current artifact values keyed by artifact `name`. */
  artifactValues: Record<string, string>;
  /** Update a single artifact value (called by interactive artifact inputs). */
  onArtifactChange: (name: string, value: string) => void;
  /** The set of names that ARE artifacts (vs command variables). */
  artifactNames: ReadonlySet<string>;
  /** `ReadonlyMap` view of `artifactValues` for the display-text resolver. */
  valuesMap: ReadonlyMap<string, string>;
  /**
   * The execution-side values map — the raw artifact values routed through
   * `RunOptions.variableValues`. Provided as its own prop so a widget that
   * wants to layer additional values can spread + override without mutating
   * the runner's map.
   */
  executionValues: Record<string, string>;
  /**
   * The panel's referenceable artifacts (name / editor default / variant).
   * A `VariableSpec` is synthesized from each one for every action that
   * runs, so a `${artifactName}` whose runtime value is missing degrades to
   * the editor default instead of failing with Rust's `MissingVariable`,
   * and a `secret` artifact is marked `sensitive` for redaction.
   * See `utils/miniappInlineCommand`.
   */
  artifactSpecs: ReadonlyArray<ArtifactSpecSource>;
  /**
   * The owning mini-app's id, threaded down so a button/toggle action can
   * mint a `mawin:<miniAppId>:<uuid>`-tagged `executionId` (see
   * `utils/miniappExecutionId`) instead of letting the executor generate an
   * untagged one. The tag is what lets `useExecutionBridge` route the run's
   * output into ONLY this mini-app's own window instead of leaking into
   * every other open webview (Tauri's `execution-event` fan-out).
   *
   * Absent in the editor's WYSIWYG canvas preview (`WidgetPreview`), which
   * never actually invokes an action (`pointer-events: none`) — falls back
   * to a plain untagged id there, which is harmless since nothing runs.
   */
  miniAppId: string | undefined;
}

export interface MiniAppWidgetProps extends ArtifactContext {
  widget: WidgetSpec;
  /**
   * Latest status result for this widget, produced by the runner's poller.
   * Only meaningful for `status` widgets and `toggle` widgets that carry a
   * `status` source; absent for buttons and artifacts.
   */
  statusResult?: StatusResult;
  /**
   * Fired by button / toggle widgets once an action was actually invoked
   * (the run started). The runner uses it to bump the mini-app's run count.
   * NOT fired when a `commandRef` resolves to a missing command or the run
   * was cancelled before spawning.
   */
  onActionComplete?: () => void;
  /**
   * Fired with the execution id the moment `triggerCommandRun` resolves
   * (i.e. the run actually started spawning) — same firing rule as
   * {@link onActionComplete}, but carries the id so the runner can track
   * which OS process belongs to which widget for the active-processes panel.
   * A single widget can fire this MULTIPLE times over its lifetime (each
   * click/toggle is its own execution); the runner is responsible for
   * de-duplicating/clearing finished entries, not this component.
   */
  onExecutionStarted?: (executionId: string) => void;
  /**
   * Force an immediate status re-probe for THIS widget, bypassing the rest of
   * its polling interval (see `StatusPolling.refresh`). Only `toggle` widgets
   * call it — right after an on/off action settles — so the switch's real
   * position is confirmed at once instead of after up to a full interval.
   * Absent in the editor preview, where nothing is polled.
   */
  onRefreshStatus?: () => void;
  /**
   * Whether the runner currently tracks a live execution started by this
   * widget. `ButtonWidget` treats it as an extension of its own local
   * `isRunning` flag: `triggerCommandRun` resolves as soon as the OS process
   * is spawned, so without this signal a long-running process would briefly
   * show the loader and then immediately re-enable its button.
   *
   * Optional so standalone widget consumers (especially the editor preview,
   * which never starts a run) do not need a live execution map.
   */
  hasActiveExecution?: boolean;
  /**
   * Whether the widget's root renders the bordered/background "card" chrome.
   * Defaults to `true` (the editor canvas's WYSIWYG preview relies on this
   * default to keep showing selection/drag affordances). The Runner passes
   * `false` so widgets render as bare controls without card chrome.
   */
  bordered?: boolean;
}

/**
 * Resolve a widget action into the `Command` it should run.
 *
 * - `commandRef`: looks the id up in the command store; returns `null` when
 *   the referenced command no longer exists (deleted, or a stale id on an
 *   imported mini-app). The caller surfaces a localized "command not found".
 *   The stored command is never mutated — a COPY carrying the panel's
 *   synthesized artifact specs is returned so a referenced command that
 *   parameterises on `${artifactName}` gets the same missing-value fallback
 *   and secret redaction an inline action does.
 * - `inline`: builds a fresh ephemeral `Command` from the action's fields,
 *   with one synthesized `VariableSpec` per artifact.
 */
export function resolveActionCommand(
  action: MiniAppAction,
  commands: Command[],
  artifactSpecs: ReadonlyArray<ArtifactSpecSource>,
): Command | null {
  if (action.kind === "http") {
    // Unreachable via runWidgetAction (it intercepts http first); a caller
    // that skips the interception gets a visibly broken action instead of a
    // crash here.
    return null;
  }
  if (action.kind === "commandRef") {
    const found = commands.find((c) => c.id === action.commandId);
    return found !== undefined
      ? withArtifactVariableSpecs(found, artifactSpecs)
      : null;
  }
  return buildInlineCommand(action, artifactSpecs);
}

/**
 * Whether a widget action can currently be executed. A `commandRef` pointing
 * at a deleted / never-imported command cannot — the widget renders in a
 * visibly broken state rather than looking healthy and only failing on click.
 * An `inline` action always carries its own script, so it is always runnable.
 */
export function isActionRunnable(action: MiniAppAction, commands: Command[]): boolean {
  if (action.kind !== "commandRef") return true;
  return commands.some((c) => c.id === action.commandId);
}

/**
 * Whether a status source resolves. Same rule as {@link isActionRunnable},
 * applied to a `status` widget's (or a status-backed toggle's) probe source.
 */
export function isSourceResolvable(
  source: StatusSource,
  commands: Command[],
): boolean {
  if (source.kind !== "commandRef") return true;
  return commands.some((c) => c.id === source.commandId);
}

/**
 * Inline warning marker for a widget whose action / status source references
 * a command that no longer exists. Rendered next to the (disabled) control so
 * the breakage is visible at a glance instead of only on click.
 */
export function BrokenRefMarker({ label }: { label: string }): ReactElement {
  return (
    <span
      className="miniapp-widget__broken"
      role="img"
      aria-label={label}
      title={label}
    >
      <InfoIcon />
    </span>
  );
}

/**
 * Resolve + run a widget action end-to-end. Handles the missing-command
 * toast, the try/catch around `triggerCommandRun`, and firing
 * `onActionComplete` only when a run actually started (non-null execution
 * id). `triggerCommandRun` swallows its own run errors (admin sentinel,
 * remote sentinels, generic failure) via Arco toasts and returns `null`, so
 * the outer try/catch is purely defensive against an unexpected throw.
 *
 * `variableValues` carries the current artifact values so Rust's
 * `core/parser.rs` substitutes `${artifactName}` in the script / args /
 * workingDir / env — for BOTH an inline action AND a referenced library
 * command (a referenced command may itself parameterise on an artifact
 * name). The map is passed verbatim; `triggerCommandRun` merges it with
 * the command's own variable defaults + prompt results.
 *
 * `miniAppId`, when present, mints a `mawin:<miniAppId>:<uuid>`-tagged
 * `executionId` (see `utils/miniappExecutionId`) and forwards it as
 * `RunOptions.executionId` — the Rust executor honours it verbatim, so
 * every event this run emits carries the tag `useExecutionBridge` uses to
 * route the run's output into ONLY this mini-app's own standalone window.
 * Absent in the editor's inert canvas preview, where the id is left
 * untagged (harmless — nothing ever actually runs there).
 */
export async function runWidgetAction(
  action: MiniAppAction,
  commands: Command[],
  t: TFunction,
  artifactSpecs: ReadonlyArray<ArtifactSpecSource>,
  onActionComplete?: () => void,
  variableValues?: Record<string, string>,
  onExecutionStarted?: (executionId: string) => void,
  miniAppId?: string,
): Promise<void> {
  if (action.kind === "http") {
    // HTTP actions never become a `Command`: the kernel's http probe does
    // the ${name} substitution, bounds the body, and redacts secrets.
    try {
      await runMiniAppHttpAction(action, variableValues ?? {});
      onActionComplete?.();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      Message.error(
        t("miniapps.runner.runFailed", { defaultValue: message, message }),
      );
    }
    return;
  }
  const cmd = resolveActionCommand(action, commands, artifactSpecs);
  if (cmd === null) {
    Message.error(t("miniapps.runner.commandNotFound"));
    return;
  }
  try {
    const executionId = await triggerCommandRun(cmd, {
      variableValues: variableValues ?? {},
      stdin: true,
      ...(miniAppId !== undefined
        ? { executionId: makeMiniAppExecutionId(miniAppId) }
        : {}),
    });
    if (executionId !== null) {
      onActionComplete?.();
      onExecutionStarted?.(executionId);
    }
  } catch (err) {
    // Defensive only — `triggerCommandRun` already surfaces a toast for
    // every known failure path. A throw here is an unexpected boundary
    // error, so we surface it rather than swallow it.
    const message = err instanceof Error ? err.message : String(err);
    Message.error(
      t("miniapps.runner.runFailed", { defaultValue: message, message }),
    );
  }
}

/**
 * Resolve a button's author-configured {@link WidgetStyle} into inline CSS,
 * mirroring {@link TextWidget}'s established pattern (a plain object built
 * from optional style fields, spread onto the element). Fully-default style
 * (no `color`, `variant` unset or `"fill"`) returns `undefined` so an
 * already-saved widget with no `style` renders with ZERO inline style and
 * keeps the exact `.btn--run` appearance.
 *
 * `"outline"` swaps to a transparent background with a colored border/text;
 * a custom `"fill"` color keeps a solid background with white text (matching
 * `.btn--run`'s own `color: #fff`).
 */
export function buttonStyleFor(style: WidgetStyle | undefined): CSSProperties | undefined {
  if (style === undefined) return undefined;
  const variant = style.variant ?? "fill";
  if (style.color === undefined && variant === "fill") return undefined;
  if (variant === "outline") {
    return {
      backgroundColor: "transparent",
      borderColor: style.color ?? "var(--app-color-run)",
      color: style.color ?? "var(--app-color-run)",
    };
  }
  return {
    backgroundColor: style.color,
    borderColor: style.color,
    color: "#fff",
  };
}

export interface ProbeWidgetSpec {
  label: string;
  source: StatusSource;
}

/** Everything the shared chrome and a widget's own content need from the
 *  probe preamble. */
export interface ProbeView {
  resolved: StatusResult;
  resolvedLabel: string;
  isBroken: boolean;
  brokenLabel: string;
}

/**
 * Shared preamble of every probe-driven widget (translation context, command
 * store, idle fallback, label resolution, broken-source detection). Pair with
 * {@link ProbeShell}, which owns the matching broken/error render branch.
 */
export function useProbeWidget(
  widget: ProbeWidgetSpec,
  statusResult: StatusResult | undefined,
  valuesMap: ReadonlyMap<string, string>,
  artifactNames: ReadonlySet<string>,
): ProbeView {
  const { t } = useTranslation();
  const commands = useCommandStore((s) => s.commands);
  const resolved: StatusResult = statusResult ?? { state: "idle" };
  const resolvedLabel = resolveArtifactValues(
    widget.label,
    valuesMap,
    artifactNames,
  );
  const isBroken = !isSourceResolvable(widget.source, commands);
  const brokenLabel = t("miniapps.runner.brokenCommand");
  return { resolved, resolvedLabel, isBroken, brokenLabel };
}

/**
 * Shared shell for probe-driven widgets: the card wrapper (dimmed when the
 * source is broken), the label row, and the broken / probe-error branches —
 * then the widget's own settled-state content as `children`. The log-viewer
 * overrides `labelRow` with its header (label + Clear).
 */
export function ProbeShell({
  probe,
  labelRow,
  children,
}: {
  probe: ProbeView;
  labelRow?: ReactElement;
  children: ReactNode;
}): ReactElement {
  return (
    <div
      className={`miniapp-widget__status${probe.isBroken ? " is-broken" : ""}`}
      title={probe.isBroken ? probe.brokenLabel : undefined}
    >
      {labelRow ?? (
        <span className="miniapp-widget__label">{probe.resolvedLabel}</span>
      )}
      {probe.isBroken ? (
        <span className="miniapp-widget__badge miniapp-widget__badge--error">
          <StatusCrossIcon />
          <span>{probe.brokenLabel}</span>
        </span>
      ) : probe.resolved.state === "error" ? (
        <StatusBadge statusResult={probe.resolved} />
      ) : (
        children
      )}
    </div>
  );
}

/**
 * Shared resolution for the numeric widgets: the extracted number plus its
 * threshold colour, or `null` when the probe has not settled / carries no
 * number. Colour comes from `applyStatusMapping`'s numeric branch when it
 * already resolved one; a raw-/mapped-mode mapping still colours by the
 * thresholds directly.
 */
export function resolveNumericTick(
  statusResult: StatusResult | undefined,
  thresholds:
    | ReadonlyArray<{ from: number; color?: string }>
    | undefined,
): { value: number; color?: string } | null {
  if (statusResult === undefined) return null;
  if (statusResult.state !== "ok") return null;
  const value = extractNumber(statusResult.rawValue);
  if (value === null) return null;
  return {
    value,
    color: statusResult.color ?? resolveThresholdColor(value, thresholds),
  };
}

/**
 * The value an option writes into the target artifact: a blank value falls
 * back to the label.
 */
export function optionValueFor(option: { value: string; label: string }): string {
  return option.value.trim() !== "" ? option.value : option.label;
}

/** Display precision for a slider value: the decimals `step` implies. */
export function sliderDecimals(step: number): number {
  const text = String(step);
  const dot = text.indexOf(".");
  if (dot === -1) return 0;
  return Math.min(text.length - dot - 1, 6);
}

/** Current numeric slider position from the stored value. A MISSING value
 *  (empty / no artifact yet) defaults to `max` — a fresh slider reads as
 *  "100%" of its range rather than 0. A non-numeric stored value falls back
 *  to `min`; out-of-range is clamped. */
export function sliderPosition(
  stored: string | undefined,
  min: number,
  max: number,
  fallback?: number,
): number {
  if (stored === undefined || stored.trim() === "") return fallback ?? max;
  const parsed = Number.parseFloat(stored);
  if (!Number.isFinite(parsed)) return min;
  return Math.min(Math.max(parsed, min), max);
}


/**
 * Compact inline status indicator shared by the toggle (inline badge) and
 * the dedicated status widget (full card body). Renders the glyph + label
 * for the current poller state.
 *
 * The poller is React-free and cannot translate, so an `error` result carries
 * a translation KEY + params — resolved HERE. The raw backend text stays in
 * `detail` and is surfaced only as a `title` tooltip, never as the user's
 * message.
 *
 * NOTE: `loading` renders the SAME neutral placeholder as `idle`, NOT a
 * spinner. A spinner here would only ever appear for a widget's first probe
 * (the poller suppresses `loading` on every subsequent re-poll, keeping the
 * last settled result instead), which made it a brief, purposeless flash on
 * panel open. The only spinner in the mini-app runtime is the one a toggle
 * shows while the USER'S OWN on/off action is in flight — see `ToggleWidget`.
 */
export interface StatusBadgeProps {
  statusResult: StatusResult;
}


export function StatusBadge({ statusResult }: StatusBadgeProps): ReactElement {
  const { t } = useTranslation();
  switch (statusResult.state) {
    case "error":
      return (
        <span
          className="miniapp-widget__badge miniapp-widget__badge--error"
          title={statusResult.detail}
        >
          <StatusCrossIcon />
          <span>{t(statusResult.messageKey, statusResult.params ?? {})}</span>
        </span>
      );
    case "ok":
      return (
        <span
          className="miniapp-widget__badge miniapp-widget__badge--ok"
          style={
            statusResult.color !== undefined
              ? { color: statusResult.color }
              : undefined
          }
        >
          <StatusCheckIcon />
          <span>{statusResult.label}</span>
        </span>
      );
    case "unmatched":
      return (
        <span
          className="miniapp-widget__badge miniapp-widget__badge--unmatched"
          title={statusResult.rawString}
        >
          <InfoIcon />
          <span>
            {statusResult.messageKey !== undefined
              ? t(statusResult.messageKey)
              : statusResult.label}
          </span>
        </span>
      );
    // `loading` deliberately shares the neutral `idle` placeholder rather
    // than rendering a spinner — see this function's doc comment.
    case "idle":
    case "loading":
    default:
      return (
        <span className="miniapp-widget__badge miniapp-widget__badge--idle">
          <span>—</span>
        </span>
      );
  }
}

