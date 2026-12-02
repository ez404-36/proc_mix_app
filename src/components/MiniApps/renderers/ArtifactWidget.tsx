import { ArtifactContext } from "./shared";
import { pickArtifactPath } from "../../../services/miniappPathPicker";
import type { MiniAppWidget as WidgetSpec } from "../../../types";
import { resolveArtifactValues } from "../../../utils/resolveArtifactValues";
import { ExportIcon, EyeIcon, EyeOffIcon, FolderIcon, SpinnerIcon } from "../../icons";
import { Message } from "@arco-design/web-react";
import { openPath } from "@tauri-apps/plugin-opener";
import { useState } from "react";
import type { ChangeEvent, ReactElement } from "react";
import { useTranslation } from "react-i18next";

export interface ArtifactWidgetProps extends ArtifactContext {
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
export function ArtifactWidget({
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
  // Per-widget placeholder with the localized default when unset/blank.
  const placeholder =
    widget.placeholder !== undefined && widget.placeholder.trim() !== ""
      ? widget.placeholder
      : t("miniapps.runner.artifact.enterValue");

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
            placeholder={placeholder}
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
            placeholder={placeholder}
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
        placeholder={placeholder}
        aria-label={resolvedLabel}
      />
    </div>
  );
}

// --- probe-widget shared chrome --------------------------------------------

/** The slice of a widget spec the probe hook needs: every polling widget
 *  (status / gauge / sparkline / table / log-viewer) carries a display label
 *  and a `StatusSource`. Structural — narrowed variants satisfy it. */
