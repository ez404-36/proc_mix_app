import { ReactElement, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  EMPTY_ISSUES,
  makeWidgetId,
  MIN_PANEL_HEIGHT,
  MIN_PANEL_WIDTH,
  MIN_WIDGET_W,
  minWidgetHeightFor,
} from "./constants";
import {
  MiniApp,
  MiniAppTab,
  MiniAppWidget,
  PanelSize,
  WidgetLayout,
} from "../../../types";
import { MiniAppValidationIssue } from "../../../utils/validateMiniApp";
import {
  FIELD_ARTIFACT_NAME,
  FIELD_SLIDER_NAME,
  FIELD_VALUE_NAME,
  findIssue,
} from "../../../utils/validateMiniApp";
import { Dropdown, DropdownOption } from "../../Dropdown";
import { ArrowDownIcon, ArrowUpIcon, CopyIcon, TrashIcon } from "../../icons";
import { clampLayoutToPanel, collectArtifactNames } from "./constants";
import { widgetDefaultValues } from "../../../utils/miniappValueDefaults";
import {
  collectVariableRefs,
  renameVariableRef,
} from "../../../utils/miniappRefs";
import { ARTIFACT_NAME_PATTERN } from "../../../utils/miniappInlineCommand";
import { CollapsibleSection, FieldHint, NumberField } from "./fields";
import { WidgetForm, widgetKindGlyph } from "./forms";

export interface PropertiesPanelProps {
  draft: MiniApp;
  activePanelSize: PanelSize;
  selectedWidget: MiniAppWidget | null;
  selectedWidgetLayout: WidgetLayout | null;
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
  onUpdateActivePanelSize: (panelSize: PanelSize) => void;
}
export function PropertiesPanel({
  draft,
  activePanelSize,
  selectedWidget,
  selectedWidgetLayout,
  commandOptions,
  issues,
  onUpdateDraft,
  onUpdateWidget,
  onUpdateWidgetLayout,
  onRemoveWidget,
  onDuplicateWidget,
  onUpdateActivePanelSize,
}: PropertiesPanelProps): ReactElement {
  const { t } = useTranslation();
  // Content ⇄ Layout are a TAB pair (not collapsible sections): exactly one
  // of the two blocks is visible. Content is the default — it is what the
  // author came here to edit. The tab resets when another widget is picked.
  const [contentLayoutTab, setContentLayoutTab] = useState<
    "content" | "layout"
  >("content");
  const selectedWidgetId = selectedWidget?.id ?? null;
  useEffect(() => {
    setContentLayoutTab("content");
  }, [selectedWidgetId]);

  // The set of `${name}` references offerable in the panel's text fields.
  // Recomputed only when the widget list changes.
  const artifactNames = useMemo(
    () => collectArtifactNames(draft.widgets),
    [draft.widgets],
  );

  // Initial `${name}` values (artifacts + value-widget defaults) for the
  // probe tester: a probe referencing `${threshold}` must behave in the
  // editor the way it will in the runner — same substitution channel,
  // same resolution (`utils/miniappValueDefaults`).
  const probeValues = useMemo(
    () => widgetDefaultValues(draft.widgets),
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

  // The widget's OWN variable name ("Название") is a panel-level identity
  // field, so it lives in the shared properties header — above the
  // Content/Layout tabs — for every kind that has one (artifact, slider,
  // select, checklist). Kinds without a name render nothing here.
  const nameField = useMemo(() => {
    if (selectedWidget === null) return null;
    // Rename flow: a VALID new name atomically rewrites every `${old}`
    // reference across the panel (one history step, coalesced per
    // keystroke by the shared history key) so consumers can never be
    // orphaned. An invalid / projected / cleared name falls back to the
    // plain per-widget update — the validator then surfaces whatever
    // unknown references the partial rename leaves behind.
    const rename = (oldName: string, name: string): void => {
      const projected =
        (selectedWidget.kind === "slider" ||
          selectedWidget.kind === "select" ||
          selectedWidget.kind === "checklist") &&
        (selectedWidget.targetArtifact ?? "").trim() !== "";
      if (
        name !== "" &&
        ARTIFACT_NAME_PATTERN.test(name) &&
        !projected &&
        oldName !== "" &&
        oldName !== name
      ) {
        onUpdateDraft(
          { widgets: renameVariableRef(draft.widgets, selectedWidget.id, name) },
          `rename:${selectedWidget.id}`,
        );
        return;
      }
      onUpdateWidget(
        selectedWidget.id,
        (w) =>
          w.kind === "artifact" ||
          w.kind === "slider" ||
          w.kind === "select" ||
          w.kind === "checklist"
            ? { ...w, name }
            : w,
        "widgetName",
      );
    };
    switch (selectedWidget.kind) {
      case "artifact":
        return {
          value: selectedWidget.name,
          issueField: FIELD_ARTIFACT_NAME,
          historyKey: `artifactName:${selectedWidget.id}`,
          projected: false,
          onChange: (name: string) => rename(selectedWidget.name, name),
        };
      case "slider":
        return {
          value: selectedWidget.name,
          issueField: FIELD_SLIDER_NAME,
          historyKey: `sliderName:${selectedWidget.id}`,
          projected: (selectedWidget.targetArtifact ?? "").trim() !== "",
          onChange: (name: string) => rename(selectedWidget.name, name),
        };
      case "select":
      case "checklist":
        return {
          value: selectedWidget.name,
          issueField: FIELD_VALUE_NAME,
          historyKey: `valueName:${selectedWidget.id}`,
          projected: (selectedWidget.targetArtifact ?? "").trim() !== "",
          onChange: (name: string) => rename(selectedWidget.name, name),
        };
      default:
        return null;
    }
  }, [selectedWidget, onUpdateWidget, onUpdateDraft, draft.widgets]);
  const nameIssue = useMemo(
    () =>
      selectedWidget === null || nameField === null
        ? undefined
        : findIssue(widgetIssues, selectedWidget.id, nameField.issueField),
    [widgetIssues, selectedWidget, nameField],
  );
  // The reverse index behind the rename: which OTHER widgets consume this
  // variable (by name), rendered as a one-line "used by" hint under the
  // name field. Empty for unreferenced names.
  const usedBy = useMemo(() => {
    if (selectedWidget === null || nameField === null) return [];
    const name = nameField.value;
    if (nameField.projected || name.trim() === "") return [];
    const refs = collectVariableRefs(draft.widgets);
    const consumers = new Map<string, MiniAppWidget>();
    for (const ref of refs.get(name) ?? []) {
      if (ref.widgetId === selectedWidget.id) continue;
      const widget = draft.widgets.find((w) => w.id === ref.widgetId);
      if (widget !== undefined) consumers.set(ref.widgetId, widget);
    }
    return [...consumers.values()];
  }, [draft.widgets, selectedWidget, nameField]);

  if (selectedWidget === null) {
    return (
      <aside className="ma-canvas-editor__properties">
        <span className="ma-canvas-editor__pane-title">
          {t("miniapps.editor.metadataSection")}
        </span>
        <p className="form-hint">{t("miniapps.editor.selectWidget")}</p>
        <TabsFields draft={draft} onUpdateDraft={onUpdateDraft} />
        <PanelSizeFields
          panelSize={activePanelSize}
          onChange={onUpdateActivePanelSize}
        />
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
    selectedWidget.kind === "sparkline";
  // NOTE: table / log-viewer carry a probe but NO mapping — their display
  // configuration lives in the Content tab, so they get no Mapping group.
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

        {/* Duplicate / delete sit at the TOP of the inspector — they are the
            most urgent panel-level actions, above the per-section forms. */}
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

        <TabAssignmentField
          tabs={draft.tabs ?? []}
          assignment={
            draft.widgetTabs === undefined
              ? ""
              : (draft.widgetTabs[selectedWidget.id] ?? "")
          }
          onChange={(tabId) => {
            const next = { ...(draft.widgetTabs ?? {}) };
            if (tabId === "") delete next[selectedWidget.id];
            else next[selectedWidget.id] = tabId;
            onUpdateDraft(
              { widgetTabs: next },
              `widgetTab:${selectedWidget.id}`,
            );
          }}
        />

        {nameField !== null ? (
          <div className="form-field">
            <span className="form-field__label">
              {t("miniapps.editor.artifactName")}
            </span>
            <input
              className={`input${nameIssue !== undefined ? " input--error" : ""}`}
              type="text"
              value={nameField.value}
              aria-label={t("miniapps.editor.artifactName")}
              aria-required="true"
              aria-invalid={nameIssue !== undefined}
              onChange={(e) => nameField.onChange(e.target.value)}
            />
            <FieldHint
              issue={nameIssue}
              hint={
                nameField.projected
                  ? t("miniapps.editor.sliderNameProjectionHint")
                  : t("miniapps.editor.artifactNameHint")
              }
            />
            {usedBy.length > 0 ? (
              <p className="form-hint">
                {t("miniapps.editor.usedByHint", {
                  count: usedBy.length,
                  widgets: usedBy
                    .map((widget) =>
                      widget.label.trim() !== "" ? widget.label : widget.id,
                    )
                    .join(", "),
                })}
              </p>
            ) : null}
          </div>
        ) : null}

        {/* Content ⇄ Layout tabs: the label and the action(s) are what the
            author came here to set (default tab); Layout is precision
            fine-tuning for what the canvas already does by dragging. Status /
            mapping / notify stay collapsible sections below — they belong to
            probe widgets only and are neither content nor layout. */}
        <div
          className="ma-properties__tabs"
          role="tablist"
          aria-label={t("miniapps.editor.properties")}
        >
          <button
            type="button"
            role="tab"
            id={`ma-props-tab-content-${selectedWidget.id}`}
            aria-controls={`ma-props-panel-content-${selectedWidget.id}`}
            aria-selected={contentLayoutTab === "content"}
            className={`ma-properties__tab${
              contentLayoutTab === "content" ? " is-active" : ""
            }`}
            onClick={() => setContentLayoutTab("content")}
          >
            {t("miniapps.editor.section.content")}
          </button>
          <button
            type="button"
            role="tab"
            id={`ma-props-tab-layout-${selectedWidget.id}`}
            aria-controls={`ma-props-panel-layout-${selectedWidget.id}`}
            aria-selected={contentLayoutTab === "layout"}
            className={`ma-properties__tab${
              contentLayoutTab === "layout" ? " is-active" : ""
            }`}
            onClick={() => setContentLayoutTab("layout")}
          >
            {t("miniapps.editor.section.layout")}
          </button>
        </div>
        {contentLayoutTab === "content" ? (
          <div
            role="tabpanel"
            id={`ma-props-panel-content-${selectedWidget.id}`}
            aria-labelledby={`ma-props-tab-content-${selectedWidget.id}`}
          >
            <WidgetForm
              section="content"
              widget={selectedWidget}
              commandOptions={commandOptions}
              artifactNames={artifactNames}
              probeValues={probeValues}
              allWidgets={draft.widgets}
              issues={widgetIssues}
              onChange={onChangeWidget}
            />
          </div>
        ) : (
          <div
            role="tabpanel"
            id={`ma-props-panel-layout-${selectedWidget.id}`}
            aria-labelledby={`ma-props-tab-layout-${selectedWidget.id}`}
          >
            <LayoutFields
              layout={selectedWidgetLayout ?? selectedWidget.layout}
              panelSize={draft.panelSize}
              minHeight={minWidgetHeightFor(selectedWidget.kind)}
              onChange={(patch) => onUpdateWidgetLayout(selectedWidget.id, patch)}
            />
          </div>
        )}

        {hasStatus ? (
          <CollapsibleSection title={t("miniapps.editor.section.status")}>
            <WidgetForm
              section="status"
              widget={selectedWidget}
              commandOptions={commandOptions}
              artifactNames={artifactNames}
              probeValues={probeValues}
              allWidgets={draft.widgets}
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
              probeValues={probeValues}
              allWidgets={draft.widgets}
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
              probeValues={probeValues}
              allWidgets={draft.widgets}
              issues={widgetIssues}
              onChange={onChangeWidget}
            />
          </CollapsibleSection>
        ) : null}

      </div>
    </aside>
  );
}
export function PanelSizeFields({
  panelSize,
  onChange,
}: {
  panelSize: PanelSize;
  onChange: (panelSize: PanelSize) => void;
}): ReactElement {
  const { t } = useTranslation();

  // Typing a smaller panel size must pull the widgets back inside it, exactly
  // like dragging the panel's resize grip does — otherwise widgets are
  // stranded outside the border and get clipped by the runner.
  const commitPanelSize = (patch: Partial<PanelSize>): void => {
    const next: PanelSize = {
      w: Math.max(MIN_PANEL_WIDTH, patch.w ?? panelSize.w),
      h: Math.max(MIN_PANEL_HEIGHT, patch.h ?? panelSize.h),
    };
    onChange(next);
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
            value={panelSize.w}
            min={MIN_PANEL_WIDTH}
            onChange={(w) => commitPanelSize({ w })}
          />
          <NumberField
            label={t("miniapps.editor.panelSizeHeight")}
            value={panelSize.h}
            min={MIN_PANEL_HEIGHT}
            onChange={(h) => commitPanelSize({ h })}
          />
        </div>
      </div>
    </div>
  );
}

/** Editor for named Interface pages. Labels are user content (not i18n
 *  keys); only the surrounding controls are translated. */
export function TabsFields({
  draft,
  onUpdateDraft,
}: {
  draft: MiniApp;
  onUpdateDraft: (patch: Partial<MiniApp>, historyKey?: string) => void;
}): ReactElement {
  const { t } = useTranslation();
  const tabs = draft.tabs ?? [];
  const commit = (nextTabs: MiniAppTab[]): void => {
    const tabIds = new Set(nextTabs.map((tab) => tab.id));
    const widgetTabs = Object.fromEntries(
      Object.entries(draft.widgetTabs ?? {}).filter(([, tabId]) =>
        tabIds.has(tabId),
      ),
    );
    const tabLayouts = Object.fromEntries(
      Object.entries(draft.tabLayouts ?? {}).filter(([tabId]) =>
        tabIds.has(tabId),
      ),
    );
    const tabPanelSizes = Object.fromEntries(
      Object.entries(draft.tabPanelSizes ?? {}).filter(([tabId]) =>
        tabIds.has(tabId),
      ),
    );
    onUpdateDraft(
      nextTabs.length === 0
        ? {
            tabs: undefined,
            widgetTabs: undefined,
            tabLayouts: undefined,
            tabPanelSizes: undefined,
          }
        : { tabs: nextTabs, widgetTabs, tabLayouts, tabPanelSizes },
      "miniAppTabs",
    );
  };
  const move = (index: number, delta: -1 | 1): void => {
    const target = index + delta;
    if (target < 0 || target >= tabs.length) return;
    const next = [...tabs];
    [next[index], next[target]] = [next[target]!, next[index]!];
    commit(next);
  };

  return (
    <div className="ma-properties__section">
      <div className="ma-editor__subform">
        <span className="ma-editor__subform-title">
          {t("miniapps.editor.tabs.title")}
        </span>
        {tabs.map((tab, index) => (
          <div key={tab.id} className="ma-tabs-editor__row">
            <input
              className="input"
              type="text"
              value={tab.label}
              aria-label={t("miniapps.editor.tabs.label")}
              onChange={(event) =>
                commit(
                  tabs.map((item) =>
                    item.id === tab.id
                      ? { ...item, label: event.target.value }
                      : item,
                  ),
                )
              }
            />
            <button
              type="button"
              className="btn btn--ghost btn--icon"
              aria-label={t("miniapps.editor.tabs.moveUp")}
              disabled={index === 0}
              onClick={() => move(index, -1)}
            >
              <ArrowUpIcon />
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--icon"
              aria-label={t("miniapps.editor.tabs.moveDown")}
              disabled={index === tabs.length - 1}
              onClick={() => move(index, 1)}
            >
              <ArrowDownIcon />
            </button>
            <button
              type="button"
              className="btn btn--danger btn--icon"
              aria-label={t("miniapps.editor.tabs.delete")}
              onClick={() => commit(tabs.filter((item) => item.id !== tab.id))}
            >
              <TrashIcon />
            </button>
          </div>
        ))}
        <button
          type="button"
          className="btn btn--ghost"
          onClick={() =>
            commit([
              ...tabs,
              {
                id: makeWidgetId(),
                label: t("miniapps.editor.tabs.new", {
                  count: tabs.length + 1,
                }),
              },
            ])
          }
        >
          {t("miniapps.editor.tabs.add")}
        </button>
      </div>
    </div>
  );
}

/** Per-widget tab assignment. Empty means the widget is global (shown on
 *  every Interface page); the runner keeps this behavior for old panels. */
function TabAssignmentField({
  tabs,
  assignment,
  onChange,
}: {
  tabs: MiniAppTab[];
  assignment: string;
  onChange: (tabId: string) => void;
}): ReactElement | null {
  const { t } = useTranslation();
  if (tabs.length === 0) return null;
  const options = [
    { value: "", label: t("miniapps.editor.tabs.allTabs") },
    ...tabs.map((tab) => ({ value: tab.id, label: tab.label })),
  ];
  return (
    <div className="form-field">
      <span className="form-field__label">
        {t("miniapps.editor.tabs.assignment")}
      </span>
      <Dropdown
        value={assignment}
        options={options}
        onChange={onChange}
        ariaLabel={t("miniapps.editor.tabs.assignment")}
        placeholder={t("miniapps.editor.tabs.allTabs")}
      />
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



