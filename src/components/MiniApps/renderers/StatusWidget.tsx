import { ArtifactContext, isSourceResolvable } from "./shared";
import { type StatusResult } from "../../../services/miniappStatusPoller";
import { useCommandStore } from "../../../stores/commandStore";
import type { MiniAppWidget as WidgetSpec } from "../../../types";
import { resolveArtifactValues } from "../../../utils/resolveArtifactValues";
import { InfoIcon, StatusCheckIcon, StatusCrossIcon } from "../../icons";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";

export interface StatusBadgeProps {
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

export interface StatusWidgetViewProps extends ArtifactContext {
  widget: Extract<WidgetSpec, { kind: "status" }>;
  statusResult?: StatusResult;
}

export function StatusWidgetView({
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

