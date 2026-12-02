import { ArtifactContext } from "./shared";
import type { MiniAppWidget as WidgetSpec } from "../../../types";
import { resolveArtifactValues } from "../../../utils/resolveArtifactValues";
import { ExportIcon, SpinnerIcon } from "../../icons";
import { Message } from "@arco-design/web-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useState } from "react";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";

export interface LinkWidgetProps extends ArtifactContext {
  widget: Extract<WidgetSpec, { kind: "link" }>;
}

/** Clickable URL (W5): display-time `${artifact}` resolution, OS open. */
export function LinkWidget({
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

