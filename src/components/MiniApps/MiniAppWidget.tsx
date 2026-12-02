import { ArtifactWidget } from "./renderers/ArtifactWidget";
import { ButtonWidget } from "./renderers/ButtonWidget";
import { ChecklistWidget, SelectWidget } from "./renderers/ChoiceWidgets";
import { GaugeWidget } from "./renderers/GaugeWidget";
import { LinkWidget } from "./renderers/LinkWidget";
import { LogViewerWidget } from "./renderers/LogViewerWidget";
import { SliderWidget } from "./renderers/SliderWidget";
import { SparklineWidget } from "./renderers/SparklineWidget";
import { StatusWidgetView } from "./renderers/StatusWidget";
import { TableWidget } from "./renderers/TableWidget";
import { TextWidget } from "./renderers/TextWidget";
import { ToggleWidget } from "./renderers/ToggleWidget";
import { MiniAppWidgetProps } from "./renderers/shared";
import type { ReactElement } from "react";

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
      // Like `--table` below: the log body must FILL the card's remaining
      // height and scroll inside it. Without the modifier the ProbeShell
      // wrapper is sized by content, so a growing log spills out of the
      // widget slot over its neighbours (both directions — the card's
      // `justify-content: center` centers the overflow).
      cardModifier = " miniapp-widget--log";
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
