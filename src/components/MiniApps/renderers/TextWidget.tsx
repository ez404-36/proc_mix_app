import { ArtifactContext } from "./shared";
import type { MiniAppWidget as WidgetSpec } from "../../../types";
import { resolveArtifactValues } from "../../../utils/resolveArtifactValues";
import type { CSSProperties, ReactElement } from "react";

export interface TextWidgetProps extends ArtifactContext {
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
export function TextWidget({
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
