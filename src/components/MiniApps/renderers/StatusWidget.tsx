import { ArtifactContext, isSourceResolvable, StatusBadge } from "./shared";
import { type StatusResult } from "../../../services/miniappStatusPoller";
import { useCommandStore } from "../../../stores/commandStore";
import type { MiniAppWidget as WidgetSpec } from "../../../types";
import { resolveArtifactValues } from "../../../utils/resolveArtifactValues";
import { StatusCrossIcon } from "../../icons";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";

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

