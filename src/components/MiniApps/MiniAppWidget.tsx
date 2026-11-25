import { useEffect, useMemo, useRef, useState } from "react";
import type {
  ChangeEvent,
  CSSProperties,
  ReactElement,
  ReactNode,
} from "react";
import { Message } from "@arco-design/web-react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { openPath, openUrl } from "@tauri-apps/plugin-opener";
import { pickArtifactPath } from "../../services/miniappPathPicker";
import type { Command } from "../../types";
import type {
  MiniAppAction,
  StatusSource,
  WidgetStyle,
} from "../../types";
// Alias the domain type so the exported component can keep the same name
// (`MiniAppWidget`) the runner imports, without shadowing the type within
// this file. The two are structurally identical for consumers.
import type { MiniAppWidget as WidgetSpec } from "../../types";
import { useCommandStore } from "../../stores/commandStore";
import { triggerCommandRun } from "../../services/commandRunner";
import {
  extractNumber,
  formatNumber,
  resolveThresholdColor,
  type StatusResult,
} from "../../services/miniappStatusPoller";
import { runMiniAppHttpAction } from "../../utils/miniappRepository";
import { resolveArtifactValues } from "../../utils/resolveArtifactValues";
import { renderIcon } from "../../utils/iconRenderer";
import {
  buildInlineCommand,
  withArtifactVariableSpecs,
  type ArtifactSpecSource,
} from "../../utils/miniappInlineCommand";
import { makeMiniAppExecutionId } from "../../utils/miniappExecutionId";
import { resolveToggleOnState } from "../../utils/miniappToggleState";
import {
  parseTableRows,
  type TableRowValues,
} from "../../utils/miniappTable";
import { ConfirmDialog } from "../ConfirmDialog";
import { AnsiText } from "../AnsiText";
import { ToggleSwitch } from "../ToggleSwitch/ToggleSwitch";
import {
  ClearIcon,
  ExportIcon,
  EyeIcon,
  EyeOffIcon,
  FolderIcon,
  InfoIcon,
  RunIcon,
  SpinnerIcon,
  StatusCheckIcon,
  StatusCrossIcon,
} from "../icons";

/**
 * Shared artifact context threaded from the runner into every widget. The
 * runner owns the canonical `artifactValues` map (current values keyed by
 * artifact `name`); each widget reads from it for display resolution and
 * (for buttons/toggles) routes it into `triggerCommandRun` as
 * `RunOptions.variableValues` so Rust's `core/parser.rs` substitutes
 * `${artifactName}` in the script.
 */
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
function resolveActionCommand(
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
function isActionRunnable(action: MiniAppAction, commands: Command[]): boolean {
  if (action.kind !== "commandRef") return true;
  return commands.some((c) => c.id === action.commandId);
}

/**
 * Whether a status source resolves. Same rule as {@link isActionRunnable},
 * applied to a `status` widget's (or a status-backed toggle's) probe source.
 */
function isSourceResolvable(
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
function BrokenRefMarker({ label }: { label: string }): ReactElement {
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
async function runWidgetAction(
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
function buttonStyleFor(style: WidgetStyle | undefined): CSSProperties | undefined {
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

interface ButtonWidgetProps extends ArtifactContext {
  widget: Extract<WidgetSpec, { kind: "button" }>;
  onActionComplete?: () => void;
  onExecutionStarted?: (executionId: string) => void;
  hasActiveExecution?: boolean;
}

function ButtonWidget({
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
const OPTIMISTIC_TOGGLE_GRACE_MS = 30_000;

interface ToggleWidgetProps extends ArtifactContext {
  widget: Extract<WidgetSpec, { kind: "toggle" }>;
  statusResult?: StatusResult;
  onActionComplete?: () => void;
  onExecutionStarted?: (executionId: string) => void;
  /** Force an immediate status re-probe for this widget (see `StatusPolling`). */
  onRefreshStatus?: () => void;
}

function ToggleWidget({
  widget,
  statusResult,
  onActionComplete,
  onExecutionStarted,
  onRefreshStatus,
  artifactNames,
  valuesMap,
  executionValues,
  artifactSpecs,
  miniAppId,
}: ToggleWidgetProps): ReactElement {
  const { t } = useTranslation();
  const commands = useCommandStore((s) => s.commands);
  // Local state is authoritative only when the toggle has NO status source.
  // It starts `false` because there is nothing to read the real state from —
  // a status-less toggle is INHERENTLY unverified, which is why it renders
  // the "unverified" marker below. The real fix for an author who needs an
  // accurate position is to configure `status` + `status.onValue`.
  const [localOn, setLocalOn] = useState(false);
  const [pendingAction, setPendingAction] = useState<"on" | "off" | null>(null);
  // The position the user last ASKED for, held past the action's completion
  // until the real state can be expected to reflect it.
  //
  // WHY THIS IS SEPARATE FROM `pendingAction`: `triggerCommandRun` resolves
  // as soon as the process is SPAWNED, not when it finishes — and even after
  // it finishes, the underlying tool (openvpn3 connecting, a service
  // starting) needs longer still before a probe can observe the new state.
  // Driving the switch off `pendingAction` alone therefore snapped it back to
  // the old position the instant the spawn returned, which reads as "my click
  // was undone".
  const [optimisticOn, setOptimisticOn] = useState<boolean | null>(null);
  // The `statusResult` object that was on screen when the CURRENT override
  // was created. Any probe result with this exact identity predates the
  // action and therefore cannot speak to its outcome — see the confirm
  // effect below.
  const overrideBaselineRef = useRef<StatusResult | undefined>(undefined);
  // Monotonic id bumped on every toggle click. The grace-window effect keys
  // on this rather than on `optimisticOn`, so the deadline restarts for EVERY
  // click — including one that re-requests the position already displayed
  // (e.g. re-issuing "on" after a failed attempt), where `optimisticOn` alone
  // would not change and would silently leave the previous, nearly-expired
  // deadline in force.
  const [overrideAttempt, setOverrideAttempt] = useState(0);

  const statusBacked = widget.status !== undefined;
  // Value-based derivation: ON iff the probe's value matches `onValue`
  // (case-insensitive). Falls back to the legacy "probe succeeded" heuristic
  // when no `onValue` is configured — reported via `matched: false`.
  const derived = resolveToggleOnState(statusResult, widget.status?.onValue);

  // Retire the optimistic override as soon as a FRESH settled probe AGREES
  // with it: the real state has caught up, so the override is redundant and
  // the poller is authoritative again.
  //
  // "FRESH" is load-bearing, not a detail. Comparing values alone cannot tell
  // "the probe confirms my action" from "the probe happens to match because
  // it ran BEFORE my action". That distinction is invisible when toggling
  // back mid-transition: with real state OFF, clicking ON then immediately
  // OFF again leaves the still-stale "off" probe coincidentally matching the
  // second click's target, which would end the transition instantly —
  // dropping the spinner and trusting a reading that predates the action.
  // Requiring a probe result whose identity differs from the one captured at
  // click time closes that hole: only a genuinely new poll can confirm.
  //
  // A DISAGREEING probe is deliberately NOT a clear signal on its own — it is
  // the expected reading for the whole window between "the action was issued"
  // and "the tool finished acting". Letting disagreement clear the override
  // would snap the switch back almost every time. The bounded fallback below
  // is what stops this from ever lying indefinitely.
  const probeSettled =
    statusResult !== undefined && statusResult.state !== "loading";
  useEffect(() => {
    if (!probeSettled || optimisticOn === null) return;
    if (statusResult === overrideBaselineRef.current) return;
    if (derived.isOn === optimisticOn) setOptimisticOn(null);
  }, [probeSettled, derived.isOn, optimisticOn, statusResult]);

  // Bounded fallback: if the real state has NOT caught up within this window,
  // drop the override and show what the probe actually reports. This is what
  // makes a failed/ineffective action self-correct — without it, an override
  // that is never confirmed would display a permanent lie. Re-armed on every
  // new override (each click restarts the grace period).
  useEffect(() => {
    if (optimisticOn === null) return;
    const handle = setTimeout(
      () => setOptimisticOn(null),
      OPTIMISTIC_TOGGLE_GRACE_MS,
    );
    return () => clearTimeout(handle);
    // `overrideAttempt` (not `optimisticOn`) is what guarantees a fresh
    // deadline per click — see its declaration. `optimisticOn` is still a dep
    // so clearing the override tears the timer down.
  }, [optimisticOn, overrideAttempt]);

  // Displayed position. The optimistic value wins for a status-backed toggle
  // while it is set, so the switch flips the moment it is clicked and stays
  // there until the real state catches up (or the grace window expires).
  const isOn = statusBacked ? (optimisticOn ?? derived.isOn) : localOn;

  // The position is "unverified" whenever nothing authoritative backs it:
  // no status source at all, or a status source with no `onValue` mapping.
  const isUnverified = !statusBacked || !derived.matched;

  const resolvedLabel = resolveArtifactValues(
    widget.label,
    valuesMap,
    artifactNames,
  );

  // Broken when EITHER action, or the status source, points at a missing
  // command. The switch is disabled so a click cannot fire a half-working
  // pair of actions.
  const isBroken =
    !isActionRunnable(widget.onAction, commands) ||
    !isActionRunnable(widget.offAction, commands) ||
    (widget.status !== undefined &&
      !isSourceResolvable(widget.status.source, commands));
  const brokenLabel = t("miniapps.runner.brokenCommand");

  const runToggle = (target: "on" | "off"): void => {
    if (pendingAction !== null || isBroken) return;
    const action = target === "on" ? widget.onAction : widget.offAction;
    setPendingAction(target);
    // Flip the visible position IMMEDIATELY — before any IPC — so the switch
    // responds to the click at once. For a status-backed toggle this override
    // outlives the spawn and is retired only by a settled probe (see
    // `optimisticOn`).
    if (statusBacked) {
      // Pin the currently-displayed probe as this override's baseline, so a
      // result that predates the action can never be mistaken for its
      // confirmation (matters when re-toggling mid-transition).
      overrideBaselineRef.current = statusResult;
      setOptimisticOn(target === "on");
      setOverrideAttempt((n) => n + 1);
    } else {
      setLocalOn(target === "on");
    }
    void (async (): Promise<void> => {
      try {
        await runWidgetAction(
          action,
          commands,
          t,
          artifactSpecs,
          onActionComplete,
          executionValues,
          onExecutionStarted,
          miniAppId,
        );
      } finally {
        setPendingAction(null);
        // Re-probe at once rather than waiting out the remaining interval, so
        // the optimistic position is confirmed (or corrected) as soon as the
        // action's effect is observable.
        onRefreshStatus?.();
      }
    })();
  };

  const handleSwitchChange = (next: boolean): void => {
    runToggle(next ? "on" : "off");
  };

  // The badge shows the real polled status, REPLACED by a spinner for the
  // whole TRANSITION — from the click until the probe confirms the new state
  // (or the grace window expires), i.e. exactly while `optimisticOn` is set.
  //
  // It is deliberately NOT keyed on `pendingAction`: that only covers
  // `triggerCommandRun`, which resolves the instant the process is SPAWNED
  // (milliseconds), so the spinner flashed too briefly to ever be seen while
  // the badge underneath still showed the stale pre-click status for seconds.
  // `optimisticOn` spans the real "we asked, reality hasn't caught up yet"
  // window, which is precisely when a loader is meaningful.
  //
  // A routine background re-poll never renders one (the poller keeps
  // reporting the last settled result instead of a `loading` flash; see
  // `miniappStatusPoller`), so the only spinner a user ever sees on a toggle
  // is one their own click caused.
  const isTransitioning = statusBacked && optimisticOn !== null;
  const statusBadge = isTransitioning ? (
    <span className="miniapp-widget__status-inline">
      <span className="miniapp-widget__badge miniapp-widget__badge--loading">
        <SpinnerIcon />
        <span>
          {t(
            optimisticOn
              ? "miniapps.runner.toggleTurningOn"
              : "miniapps.runner.toggleTurningOff",
          )}
        </span>
      </span>
    </span>
  ) : statusBacked && statusResult ? (
    <span className="miniapp-widget__status-inline">
      <StatusBadge statusResult={statusResult} />
    </span>
  ) : null;

  return (
    <div
      className={`miniapp-widget__toggle${
        pendingAction !== null ? " is-pending" : ""
      }`}
    >
      <ToggleSwitch
        checked={isOn}
        onChange={handleSwitchChange}
        ariaLabel={resolvedLabel}
        // Only the actual spawn blocks input — the switch stays usable during
        // the (much longer) confirmation window so the user can immediately
        // toggle back if they change their mind.
        disabled={pendingAction !== null || isBroken}
        color={widget.style?.color}
        variant={widget.style?.variant}
      />
      <span className="miniapp-widget__label">{resolvedLabel}</span>
      {isUnverified && !isBroken && !isTransitioning ? (
        <span
          className="miniapp-widget__unverified"
          title={t("miniapps.runner.toggleUnverifiedHint")}
        >
          {t("miniapps.runner.toggleUnverified")}
        </span>
      ) : null}
      {isBroken ? <BrokenRefMarker label={brokenLabel} /> : null}
      {statusBadge}
    </div>
  );
}

interface StatusBadgeProps {
  statusResult: StatusResult;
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
function StatusBadge({ statusResult }: StatusBadgeProps): ReactElement {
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

interface StatusWidgetViewProps extends ArtifactContext {
  widget: Extract<WidgetSpec, { kind: "status" }>;
  statusResult?: StatusResult;
}

function StatusWidgetView({
  widget,
  statusResult,
  artifactNames,
  valuesMap,
}: StatusWidgetViewProps): ReactElement {
  const { t } = useTranslation();
  const commands = useCommandStore((s) => s.commands);
  const resolved: StatusResult = statusResult ?? { state: "idle" };
  const resolvedLabel = resolveArtifactValues(
    widget.label,
    valuesMap,
    artifactNames,
  );
  // A status widget pointing at a deleted command would otherwise only ever
  // show a generic probe error. Name the actual cause.
  const isBroken = !isSourceResolvable(widget.source, commands);
  const brokenLabel = t("miniapps.runner.brokenCommand");
  return (
    <div
      className={`miniapp-widget__status${isBroken ? " is-broken" : ""}`}
      title={isBroken ? brokenLabel : undefined}
    >
      <span className="miniapp-widget__label">{resolvedLabel}</span>
      {isBroken ? (
        <span className="miniapp-widget__badge miniapp-widget__badge--error">
          <StatusCrossIcon />
          <span>{brokenLabel}</span>
        </span>
      ) : (
        <StatusBadge statusResult={resolved} />
      )}
    </div>
  );
}

interface ArtifactWidgetProps extends ArtifactContext {
  widget: Extract<WidgetSpec, { kind: "artifact" }>;
}

/**
 * Interactive artifact renderer. Each variant presents an editable input
 * whose value flows into the runner's `artifactValues` map (and from there
 * into both execution `variableValues` and the display-text resolver).
 *
 *  - `path`:   text input + a "Browse" button (native OS file dialog via the
 *              `pick_artifact_path` Rust command, so the ABSOLUTE path is
 *              stored) + an "Open" button that launches the current path via
 *              the OS.
 *  - `text`:   plain editable text input.
 *  - `secret`: password input with a reveal toggle.
 *
 * The input shows the raw stored value (`artifactValues[name] ?? widget.value`
 * as a pre-init fallback). A controlled editable input MUST display exactly
 * the stored value or cursor position / edits break, so cross-artifact
 * `${otherArtifact}` references inside an artifact's own value are shown as
 * the raw template here (predictable editing); only the LABEL is resolved
 * for display.
 */
function ArtifactWidget({
  widget,
  artifactValues,
  onArtifactChange,
  artifactNames,
  valuesMap,
}: ArtifactWidgetProps): ReactElement {
  const { t } = useTranslation();
  const [revealed, setRevealed] = useState(false);
  const [opening, setOpening] = useState(false);
  const [browsing, setBrowsing] = useState(false);

  // Pre-init fallback to `widget.value`: the runner populates
  // `artifactValues` in a post-mount effect, so the very first paint sees an
  // empty map. Falling back to the editor default avoids an empty-input
  // flash and stays correct once state is hydrated (same value).
  const value = artifactValues[widget.name] ?? widget.value;

  const resolvedLabel = resolveArtifactValues(
    widget.label,
    valuesMap,
    artifactNames,
  );

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>): void => {
    onArtifactChange(widget.name, event.target.value);
  };

  const handleBrowseClick = (): void => {
    if (browsing) return;
    setBrowsing(true);
    void (async (): Promise<void> => {
      try {
        // The native dialog returns the ABSOLUTE path (via the `rfd`-backed
        // `pick_artifact_path` command); `null` means the user cancelled, in
        // which case the current value is left unchanged.
        const picked = await pickArtifactPath();
        if (picked !== null) {
          onArtifactChange(widget.name, picked);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        Message.error(
          t("miniapps.runner.artifact.browseFailed", {
            defaultValue: message,
            message,
          }),
        );
      } finally {
        setBrowsing(false);
      }
    })();
  };

  const handleOpenPath = (): void => {
    if (opening) return;
    setOpening(true);
    void (async (): Promise<void> => {
      try {
        await openPath(value);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        Message.error(
          t("miniapps.runner.openFailed", {
            defaultValue: message,
            message,
          }),
        );
      } finally {
        setOpening(false);
      }
    })();
  };

  if (widget.variant === "path") {
    return (
      <div className="miniapp-widget__artifact miniapp-widget__artifact--path">
        <span className="miniapp-widget__label">{resolvedLabel}</span>
        <div className="miniapp-widget__path-row">
          <input
            type="text"
            className="input miniapp-widget__path-input"
            value={value}
            onChange={handleInputChange}
            placeholder={t("miniapps.runner.artifact.enterValue")}
            aria-label={resolvedLabel}
          />
          <button
            type="button"
            className="btn btn--ghost btn--icon miniapp-widget__browse"
            onClick={handleBrowseClick}
            disabled={browsing}
            aria-label={t("miniapps.runner.artifact.browse")}
            title={t("miniapps.runner.artifact.browse")}
          >
            {browsing ? <SpinnerIcon /> : <FolderIcon />}
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--icon miniapp-widget__open"
            onClick={handleOpenPath}
            disabled={opening || value === ""}
            aria-label={t("miniapps.runner.open")}
            title={t("miniapps.runner.open")}
          >
            {/* Distinct from the Browse folder glyph: "Open" launches the
                path in the OS, so it uses the outbound-arrow icon. */}
            {opening ? <SpinnerIcon /> : <ExportIcon />}
          </button>
        </div>
      </div>
    );
  }

  if (widget.variant === "secret") {
    return (
      <div className="miniapp-widget__artifact miniapp-widget__artifact--secret">
        <span className="miniapp-widget__label">{resolvedLabel}</span>
        <div className="miniapp-widget__secret-row">
          <input
            type={revealed ? "text" : "password"}
            className="input miniapp-widget__secret-input"
            value={value}
            onChange={handleInputChange}
            placeholder={t("miniapps.runner.artifact.enterValue")}
            aria-label={resolvedLabel}
            autoComplete="off"
            spellCheck={false}
          />
          <button
            type="button"
            className="btn btn--ghost btn--icon miniapp-widget__reveal"
            onClick={() => setRevealed((v) => !v)}
            aria-pressed={revealed}
            aria-label={
              revealed ? t("miniapps.runner.hide") : t("miniapps.runner.reveal")
            }
            title={
              revealed ? t("miniapps.runner.hide") : t("miniapps.runner.reveal")
            }
          >
            {revealed ? <EyeOffIcon /> : <EyeIcon />}
          </button>
        </div>
      </div>
    );
  }

  // variant === "text"
  return (
    <div className="miniapp-widget__artifact miniapp-widget__artifact--text">
      <span className="miniapp-widget__label">{resolvedLabel}</span>
      <input
        type="text"
        className="input miniapp-widget__text-input"
        value={value}
        onChange={handleInputChange}
        placeholder={t("miniapps.runner.artifact.enterValue")}
        aria-label={resolvedLabel}
      />
    </div>
  );
}

// --- probe-widget shared chrome --------------------------------------------

/** The slice of a widget spec the probe hook needs: every polling widget
 *  (status / gauge / sparkline / table / log-viewer) carries a display label
 *  and a `StatusSource`. Structural — narrowed variants satisfy it. */
interface ProbeWidgetSpec {
  label: string;
  source: StatusSource;
}

/** Everything the shared chrome and a widget's own content need from the
 *  probe preamble. */
interface ProbeView {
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
function useProbeWidget(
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
function ProbeShell({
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
function resolveNumericTick(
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
function optionValueFor(option: { value: string; label: string }): string {
  return option.value.trim() !== "" ? option.value : option.label;
}

/** Display precision for a slider value: the decimals `step` implies. */
function sliderDecimals(step: number): number {
  const text = String(step);
  const dot = text.indexOf(".");
  if (dot === -1) return 0;
  return Math.min(text.length - dot - 1, 6);
}

/** Current numeric slider position from the stored value: non-numeric falls
 *  back to `min`; out-of-range is clamped. */
function sliderPosition(
  stored: string | undefined,
  min: number,
  max: number,
): number {
  if (stored === undefined || stored.trim() === "") return min;
  const parsed = Number.parseFloat(stored);
  if (!Number.isFinite(parsed)) return min;
  return Math.min(Math.max(parsed, min), max);
}

interface SliderWidgetProps extends ArtifactContext {
  widget: Extract<WidgetSpec, { kind: "slider" }>;
}

/** Numeric slider bound to a target artifact (W1). */
function SliderWidget({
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

interface SelectWidgetProps extends ArtifactContext {
  widget: Extract<WidgetSpec, { kind: "select" }>;
}

/** Single-choice dropdown bound to a target artifact (W1). A stored value
 *  that matches no option shows as unselected. */
function SelectWidget({
  widget,
  artifactValues,
  onArtifactChange,
  artifactNames,
  valuesMap,
}: SelectWidgetProps): ReactElement {
  const stored = artifactValues[widget.targetArtifact] ?? "";
  const resolvedLabel = resolveArtifactValues(
    widget.label,
    valuesMap,
    artifactNames,
  );
  return (
    <div className="miniapp-widget__select">
      <span className="miniapp-widget__label">{resolvedLabel}</span>
      <select
        className="input miniapp-widget__select-input"
        value={stored}
        aria-label={resolvedLabel}
        onChange={(event) => {
          onArtifactChange(widget.targetArtifact, event.target.value);
        }}
      >
        <option value="">—</option>
        {widget.options.map((option, index) => (
          <option key={index} value={optionValueFor(option)}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

interface ChecklistWidgetProps extends ArtifactContext {
  widget: Extract<WidgetSpec, { kind: "checklist" }>;
}

/** Multi-choice checkbox list bound to a target artifact: checked values
 *  joined with `", "` (W1). */
function ChecklistWidget({
  widget,
  artifactValues,
  onArtifactChange,
  artifactNames,
  valuesMap,
}: ChecklistWidgetProps): ReactElement {
  const stored = artifactValues[widget.targetArtifact] ?? "";
  const checked = new Set(
    stored.length > 0 ? stored.split(",").map((part) => part.trim()) : [],
  );
  const resolvedLabel = resolveArtifactValues(
    widget.label,
    valuesMap,
    artifactNames,
  );
  const toggleOption = (value: string, isChecked: boolean): void => {
    const next = new Set(checked);
    if (isChecked) {
      next.add(value);
    } else {
      next.delete(value);
    }
    onArtifactChange(widget.targetArtifact, [...next].join(", "));
  };
  return (
    <div
      className="miniapp-widget__checklist"
      role="group"
      aria-label={resolvedLabel}
    >
      <span className="miniapp-widget__label">{resolvedLabel}</span>
      {widget.options.map((option, index) => {
        const value = optionValueFor(option);
        return (
          <label className="miniapp-widget__check-row" key={index}>
            <input
              type="checkbox"
              checked={checked.has(value)}
              onChange={(event) => {
                toggleOption(value, event.target.checked);
              }}
            />
            <span>{option.label}</span>
          </label>
        );
      })}
    </div>
  );
}

interface GaugeWidgetProps extends ArtifactContext {
  widget: Extract<WidgetSpec, { kind: "gauge" }>;
  statusResult?: StatusResult;
}

/** Numeric gauge on a fixed scale (W2): threshold-coloured bar + readout. */
function GaugeWidget({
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
          ? widget.mapping.numericThresholds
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
const SPARKLINE_DEPTH_MIN = 2;
const SPARKLINE_DEPTH_MAX = 120;

interface SparklineWidgetProps extends ArtifactContext {
  widget: Extract<WidgetSpec, { kind: "sparkline" }>;
  statusResult?: StatusResult;
}

/** Numeric value over time (W2): session history, threshold-coloured bars. */
function SparklineWidget({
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

interface TableWidgetProps extends ArtifactContext {
  widget: Extract<WidgetSpec, { kind: "table" }>;
  statusResult?: StatusResult;
  onActionComplete?: () => void;
  onExecutionStarted?: (executionId: string) => void;
}

/** Data table with per-row actions (W4): probe output parsed by
 *  `parseTableRows`; row values ride into `RunOptions.variableValues` as
 *  `row.<column>` keys — the `${row.x}` substitution is entirely Rust's. */
function TableWidget({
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

interface LogViewerWidgetProps extends ArtifactContext {
  widget: Extract<WidgetSpec, { kind: "log-viewer" }>;
  statusResult?: StatusResult;
}

const LOG_VIEWER_MAX_LINES_MIN = 1;
const LOG_VIEWER_MAX_LINES_MAX = 500;

/** Accumulating ANSI log inside the panel (W5): session buffer, cap,
 *  auto-scroll, clear. */
function LogViewerWidget({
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

interface LinkWidgetProps extends ArtifactContext {
  widget: Extract<WidgetSpec, { kind: "link" }>;
}

/** Clickable URL (W5): display-time `${artifact}` resolution, OS open. */
function LinkWidget({
  widget,
  artifactNames,
  valuesMap,
}: LinkWidgetProps): ReactElement {
  const { t } = useTranslation();
  const [opening, setOpening] = useState(false);
  const resolvedLabel = resolveArtifactValues(
    widget.label,
    valuesMap,
    artifactNames,
  );
  const resolvedUrl = resolveArtifactValues(
    widget.url,
    valuesMap,
    artifactNames,
  );
  const isOpenable = resolvedUrl.trim() !== "";
  const handleOpen = (): void => {
    if (opening || !isOpenable) return;
    setOpening(true);
    void (async (): Promise<void> => {
      try {
        await openUrl(resolvedUrl);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        Message.error(
          t("miniapps.runner.linkOpenFailed", {
            defaultValue: message,
            message,
          }),
        );
      } finally {
        setOpening(false);
      }
    })();
  };
  return (
    <div className="miniapp-widget__link">
      <span className="miniapp-widget__label">{resolvedLabel}</span>
      <button
        type="button"
        className="btn btn--view miniapp-widget__link-button"
        onClick={handleOpen}
        disabled={opening || !isOpenable}
        title={resolvedUrl}
      >
        {opening ? <SpinnerIcon /> : <ExportIcon />}
        <span>{resolvedUrl}</span>
      </button>
    </div>
  );
}

interface TextWidgetProps extends ArtifactContext {
  widget: Extract<WidgetSpec, { kind: "text" }>;
}

/**
 * Static styled-text widget. Renders `content` with the author-configured
 * {@link TextStyle} (size / color / weight / italic / alignment). `content`
 * supports `${artifactName}` references resolved against the current artifact
 * values — the SAME display-time resolver the labels use. Purely display: no
 * interaction, no pointer capture, so it renders identically on the editor
 * canvas and in the runner.
 *
 * The inline `style` here is the legitimate dynamic case the styling canon
 * permits — every value is per-widget author data, and `color` is a token
 * (or hex) passed through verbatim rather than a hardcoded literal.
 */
function TextWidget({
  widget,
  artifactNames,
  valuesMap,
}: TextWidgetProps): ReactElement {
  const resolvedContent = resolveArtifactValues(
    widget.content,
    valuesMap,
    artifactNames,
  );

  const { style } = widget;
  const textStyle: CSSProperties = {
    fontSize: style.fontSize,
    textAlign: style.align,
    ...(style.color !== undefined ? { color: style.color } : {}),
    ...(style.bold ? { fontWeight: "bold" } : {}),
    ...(style.italic ? { fontStyle: "italic" } : {}),
  };

  return (
    <div className="miniapp-widget__text" style={textStyle}>
      {resolvedContent}
    </div>
  );
}

/**
 * Per-widget renderer for a Mini-App runtime panel. Switches on
 * `widget.kind` and delegates to the matching internal sub-component, which
 * owns its own interaction state (running flag, reveal toggle, switch
 * position, artifact input). The runner supplies shared status poller
 * results, a run-completed callback, and the live artifact context (values,
 * change handler, name set, resolver map, execution values) via props.
 */
export function MiniAppWidget({
  widget,
  statusResult,
  onActionComplete,
  onExecutionStarted,
  onRefreshStatus,
  hasActiveExecution,
  artifactValues,
  onArtifactChange,
  artifactNames,
  valuesMap,
  executionValues,
  artifactSpecs,
  miniAppId,
  bordered = true,
}: MiniAppWidgetProps): ReactElement {
  const sharedContext = {
    artifactValues,
    onArtifactChange,
    artifactNames,
    valuesMap,
    executionValues,
    artifactSpecs,
    miniAppId,
  };
  let body: ReactElement;
  // Button and toggle cards host a `.btn` / `.toggle-switch` control that
  // already carries its own vertical chrome; `--button` trims the card's own
  // padding so the two don't stack (see the CSS comment in theme.css) at the
  // compact minimum height the editor now enforces for these kinds.
  let cardModifier = "";
  switch (widget.kind) {
    case "button":
      body = (
        <ButtonWidget
          widget={widget}
          onActionComplete={onActionComplete}
          onExecutionStarted={onExecutionStarted}
          hasActiveExecution={hasActiveExecution}
          {...sharedContext}
        />
      );
      cardModifier = " miniapp-widget--button";
      break;
    case "toggle":
      body = (
        <ToggleWidget
          widget={widget}
          statusResult={statusResult}
          onActionComplete={onActionComplete}
          onExecutionStarted={onExecutionStarted}
          onRefreshStatus={onRefreshStatus}
          {...sharedContext}
        />
      );
      cardModifier = " miniapp-widget--button";
      break;
    case "status":
      body = (
        <StatusWidgetView
          widget={widget}
          statusResult={statusResult}
          {...sharedContext}
        />
      );
      break;
    case "artifact":
      body = <ArtifactWidget widget={widget} {...sharedContext} />;
      break;
    case "text":
      body = <TextWidget widget={widget} {...sharedContext} />;
      break;
    case "slider":
      body = <SliderWidget widget={widget} {...sharedContext} />;
      break;
    case "select":
      body = <SelectWidget widget={widget} {...sharedContext} />;
      break;
    case "checklist":
      body = <ChecklistWidget widget={widget} {...sharedContext} />;
      break;
    case "gauge":
      body = (
        <GaugeWidget
          widget={widget}
          statusResult={statusResult}
          {...sharedContext}
        />
      );
      break;
    case "sparkline":
      body = (
        <SparklineWidget
          widget={widget}
          statusResult={statusResult}
          {...sharedContext}
        />
      );
      break;
    case "table":
      body = (
        <TableWidget
          widget={widget}
          statusResult={statusResult}
          onActionComplete={onActionComplete}
          onExecutionStarted={onExecutionStarted}
          {...sharedContext}
        />
      );
      break;
    case "log-viewer":
      body = (
        <LogViewerWidget
          widget={widget}
          statusResult={statusResult}
          {...sharedContext}
        />
      );
      break;
    case "link":
      body = <LinkWidget widget={widget} {...sharedContext} />;
      break;
  }

  return (
    <div
      className={`miniapp-widget${cardModifier}${
        bordered ? "" : " miniapp-widget--chromeless"
      }`}
    >
      {body}
    </div>
  );
}
