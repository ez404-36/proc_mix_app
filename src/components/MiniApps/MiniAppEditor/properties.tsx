import { ReactElement, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { EMPTY_ISSUES, MIN_PANEL_HEIGHT, MIN_PANEL_WIDTH, MIN_WIDGET_W, minWidgetHeightFor } from "./constants";
import { MiniApp, MiniAppWidget, PanelSize, WidgetLayout } from "../../../types";
import { MiniAppValidationIssue } from "../../../utils/validateMiniApp";
import { DropdownOption } from "../../Dropdown";
import { CopyIcon, TrashIcon } from "../../icons";
import { clampLayoutToPanel, clampWidgetsToPanel, collectArtifactNames } from "./constants";
import { CollapsibleSection, NumberField } from "./fields";
import { WidgetForm, widgetKindGlyph } from "./forms";

export interface PropertiesPanelProps {
  draft: MiniApp;
  selectedWidget: MiniAppWidget | null;
  commandOptions: ReadonlyArray<DropdownOption>;
  /** Validation issues to surface inline. Empty while errors are hidden. */
  issues: ReadonlyArray<MiniAppValidationIssue>;
  onUpdateDraft: (patch: Partial<MiniApp>, historyKey?: string) => void;
  onUpdateWidget: (
    id: string,
    updater: (w: MiniAppWidget) => MiniAppWidget,
    historyKey?: string,
  ) => void;
  onUpdateWidgetLayout: (id: string, patch: Partial<WidgetLayout>) => void;
  onRemoveWidget: (id: string) => void;
  onDuplicateWidget: () => void;
}
export function PropertiesPanel({
  draft,
  selectedWidget,
  commandOptions,
  issues,
  onUpdateDraft,
  onUpdateWidget,
  onUpdateWidgetLayout,
  onRemoveWidget,
  onDuplicateWidget,
}: PropertiesPanelProps): ReactElement {
  const { t } = useTranslation();

  // The set of `${name}` references offerable in the panel's text fields.
  // Recomputed only when the widget list changes.
  const artifactNames = useMemo(
    () => collectArtifactNames(draft.widgets),
    [draft.widgets],
  );

  // Only the selected widget's issues reach its sub-form.
  const widgetIssues = useMemo(
    () =>
      selectedWidget === null
        ? EMPTY_ISSUES
        : issues.filter((issue) => issue.widgetId === selectedWidget.id),
    [issues, selectedWidget],
  );

  if (selectedWidget === null) {
    return (
      <aside className="ma-canvas-editor__properties">
        <span className="ma-canvas-editor__pane-title">
          {t("miniapps.editor.metadataSection")}
        </span>
        <p className="form-hint">{t("miniapps.editor.selectWidget")}</p>
        <PanelSizeFields draft={draft} onUpdateDraft={onUpdateDraft} />
      </aside>
    );
  }

  // Status-bearing widgets carry a status probe / mapping; buttons,
  // artifacts, and value controls must not show empty Status / Mapping
  // sections.
  const hasStatus =
    selectedWidget.kind === "status" ||
    selectedWidget.kind === "toggle" ||
    selectedWidget.kind === "gauge" ||
    selectedWidget.kind === "sparkline" ||
    selectedWidget.kind === "table";
  // W5 notify rules exist only on the dedicated status widget. Toggle-backed
  // status probes deliberately do not get one — a switch flipping is its own
  // feedback; the rules target "alert me when the indicator changes" panels.
  const hasNotify = selectedWidget.kind === "status";
  const onChangeWidget = (
    updater: (w: MiniAppWidget) => MiniAppWidget,
    historyKey?: string,
  ): void => onUpdateWidget(selectedWidget.id, updater, historyKey);

  return (
    <aside className="ma-canvas-editor__properties">
      <span className="ma-canvas-editor__pane-title">
        {t("miniapps.editor.properties")}
      </span>
      <div className="ma-properties__section">
        <span className="ma-editor__widget-kind">
          {widgetKindGlyph(selectedWidget.kind)}
          {t(`miniapps.editor.widgetType.${selectedWidget.kind}`)}
        </span>

        {/* Content first: the label and the action(s) are what the author came
            here to set. Layout is last and collapsed — it is precision
            fine-tuning for what the canvas already does by dragging. */}
        <CollapsibleSection title={t("miniapps.editor.section.content")}>
          <WidgetForm
            section="content"
            widget={selectedWidget}
            commandOptions={commandOptions}
            artifactNames={artifactNames}
            issues={widgetIssues}
            onChange={onChangeWidget}
          />
        </CollapsibleSection>

        {hasStatus ? (
          <CollapsibleSection title={t("miniapps.editor.section.status")}>
            <WidgetForm
              section="status"
              widget={selectedWidget}
              commandOptions={commandOptions}
              artifactNames={artifactNames}
              issues={widgetIssues}
              onChange={onChangeWidget}
            />
          </CollapsibleSection>
        ) : null}

        {hasStatus ? (
          <CollapsibleSection title={t("miniapps.editor.section.mapping")}>
            <WidgetForm
              section="mapping"
              widget={selectedWidget}
              commandOptions={commandOptions}
              artifactNames={artifactNames}
              issues={widgetIssues}
              onChange={onChangeWidget}
            />
          </CollapsibleSection>
        ) : null}

        {hasNotify ? (
          <CollapsibleSection
            title={t("miniapps.editor.section.notify")}
            defaultOpen={false}
          >
            <WidgetForm
              section="notify"
              widget={selectedWidget}
              commandOptions={commandOptions}
              artifactNames={artifactNames}
              issues={widgetIssues}
              onChange={onChangeWidget}
            />
          </CollapsibleSection>
        ) : null}

        <CollapsibleSection
          title={t("miniapps.editor.section.layout")}
          defaultOpen={false}
        >
          <LayoutFields
            layout={selectedWidget.layout}
            panelSize={draft.panelSize}
            minHeight={minWidgetHeightFor(selectedWidget.kind)}
            onChange={(patch) => onUpdateWidgetLayout(selectedWidget.id, patch)}
          />
        </CollapsibleSection>

        <div className="ma-properties__actions">
          <button
            type="button"
            className="btn btn--ghost"
            onClick={onDuplicateWidget}
          >
            <CopyIcon />
            {t("miniapps.editor.duplicateWidget")}
          </button>
          <button
            type="button"
            className="btn btn--danger"
            onClick={() => onRemoveWidget(selectedWidget.id)}
          >
            <TrashIcon />
            {t("miniapps.editor.deleteWidget")}
          </button>
        </div>
      </div>
    </aside>
  );
}
export function PanelSizeFields({
  draft,
  onUpdateDraft,
}: {
  draft: MiniApp;
  onUpdateDraft: (patch: Partial<MiniApp>, historyKey?: string) => void;
}): ReactElement {
  const { t } = useTranslation();

  // Typing a smaller panel size must pull the widgets back inside it, exactly
  // like dragging the panel's resize grip does — otherwise widgets are
  // stranded outside the border and get clipped by the runner.
  const commitPanelSize = (patch: Partial<PanelSize>): void => {
    const panelSize: PanelSize = {
      w: Math.max(MIN_PANEL_WIDTH, patch.w ?? draft.panelSize.w),
      h: Math.max(MIN_PANEL_HEIGHT, patch.h ?? draft.panelSize.h),
    };
    onUpdateDraft({
      panelSize,
      widgets: clampWidgetsToPanel(draft.widgets, panelSize),
    });
  };

  return (
    <div className="ma-properties__section">
      <div className="ma-editor__subform">
        <span className="ma-editor__subform-title">
          {t("miniapps.editor.panelSize")}
        </span>
        <div className="ma-editor__row">
          <NumberField
            label={t("miniapps.editor.panelSizeWidth")}
            value={draft.panelSize.w}
            min={MIN_PANEL_WIDTH}
            onChange={(w) => commitPanelSize({ w })}
          />
          <NumberField
            label={t("miniapps.editor.panelSizeHeight")}
            value={draft.panelSize.h}
            min={MIN_PANEL_HEIGHT}
            onChange={(h) => commitPanelSize({ h })}
          />
        </div>
      </div>
    </div>
  );
}
export function LayoutFields({
  layout,
  panelSize,
  minHeight,
  onChange,
}: {
  layout: WidgetLayout;
  panelSize: PanelSize;
  /** Per-kind height floor from {@link minWidgetHeightFor}. */
  minHeight: number;
  onChange: (patch: Partial<WidgetLayout>) => void;
}): ReactElement {
  const { t } = useTranslation();

  const commit = (patch: Partial<WidgetLayout>): void => {
    onChange(clampLayoutToPanel({ ...layout, ...patch }, panelSize, minHeight));
  };

  return (
    <div className="ma-editor__subform">
      <span className="ma-editor__subform-title">
        {t("miniapps.editor.layout.label")}
      </span>
      <div className="ma-editor__row">
        <NumberField
          label={t("miniapps.editor.layout.x")}
          value={layout.x}
          min={0}
          max={Math.max(0, panelSize.w - layout.w)}
          onChange={(x) => commit({ x })}
        />
        <NumberField
          label={t("miniapps.editor.layout.y")}
          value={layout.y}
          min={0}
          max={Math.max(0, panelSize.h - layout.h)}
          onChange={(y) => commit({ y })}
        />
      </div>
      <div className="ma-editor__row">
        <NumberField
          label={t("miniapps.editor.layout.width")}
          value={layout.w}
          min={MIN_WIDGET_W}
          max={Math.max(MIN_WIDGET_W, panelSize.w)}
          onChange={(w) => commit({ w })}
        />
        <NumberField
          label={t("miniapps.editor.layout.height")}
          value={layout.h}
          min={minHeight}
          max={Math.max(minHeight, panelSize.h)}
          onChange={(h) => commit({ h })}
        />
      </div>
    </div>
  );
}



