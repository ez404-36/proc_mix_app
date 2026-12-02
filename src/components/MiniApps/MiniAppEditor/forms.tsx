import { WidgetFormSection } from "./constants";
import { Dropdown } from "../../Dropdown";
import { ReactElement, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { MiniAppWidget, TextStyle } from "../../../types";
import { FIELD_ARTIFACT_PERSIST, FIELD_ARTIFACT_VALUE, FIELD_COLUMNS, FIELD_CONFIRM, FIELD_GAUGE_MAX, FIELD_GAUGE_MIN, FIELD_HISTORY_DEPTH, FIELD_LABEL, FIELD_MAX_LINES, FIELD_PAUSE_TARGETS, FIELD_OPTIONS, FIELD_ROW_ACTIONS, FIELD_SLIDER_DEFAULT, FIELD_SLIDER_MAX, FIELD_SPARKLINE_VISIBLE, FIELD_SLIDER_MIN, FIELD_SLIDER_STEP, FIELD_TARGET_ARTIFACT, FIELD_TEXT_CONTENT, FIELD_URL, FIELD_VALUE_DEFAULT, LOG_MAX_LINES_MAX, LOG_MAX_LINES_MIN, MiniAppValidationIssue, TABLE_ROW_ACTIONS_MAX, findIssue } from "../../../utils/validateMiniApp";
import { MINIAPP_POLLABLE_KINDS } from "../../../utils/validateMiniApp";
import { DropdownOption } from "../../Dropdown";
import { CheckIcon, FileIcon, PlusIcon, RunIcon, StatusCheckIcon, TrashIcon } from "../../icons";
import { ToggleSwitch } from "../../ToggleSwitch";
import { ArtifactRefInput } from "../ArtifactRefInput";
import { IconPicker } from "../IconPicker";
import { ButtonColorPicker, TextColorPicker } from "./colorPickers";
import { DEFAULT_INTERVAL_MS, LinkFormProps, LogViewerFormProps } from "./constants";
import { AlignSelector, FieldHint, LabelField, NumberField, TargetArtifactField, WidgetStyleFields } from "./fields";
import { MappingEditor, NotifyEditor } from "./mappingNotify";
import { ActionEditor, StatusConfigFields } from "./sourceEditors";
import { resolveSliderDefault } from "../../../utils/miniappValueDefaults";

export function widgetKindGlyph(kind: MiniAppWidget["kind"]): ReactElement {
  switch (kind) {
    case "button":
      return <RunIcon />;
    case "status":
      return <StatusCheckIcon />;
    case "artifact":
      return <FileIcon />;
    case "toggle":
      return <span aria-hidden="true">⇄</span>;
    case "text":
      return <span aria-hidden="true">T</span>;
    case "slider":
      return <span aria-hidden="true">⇔</span>;
    case "select":
      return <span aria-hidden="true">▾</span>;
    case "checklist":
      return <CheckIcon />;
    case "gauge":
      return <span aria-hidden="true">▮</span>;
    case "sparkline":
      return <span aria-hidden="true">∿</span>;
    case "table":
      return <span aria-hidden="true">▦</span>;
    case "log-viewer":
      return <span aria-hidden="true">≣</span>;
    case "link":
      return <span aria-hidden="true">↗</span>;
  }
}
export function previewLabel(
  widget: MiniAppWidget,
  t: ReturnType<typeof useTranslation>["t"],
): string {
  // A text widget has no visible `label` — its `content` is what the panel
  // shows, so the summary reflects that (falling back to the kind name).
  if (widget.kind === "text") {
    const content = widget.content.trim();
    return content.length > 0
      ? content
      : t(`miniapps.editor.widgetType.${widget.kind}`);
  }
  const label = widget.label.trim();
  return label.length > 0 ? label : t(`miniapps.editor.widgetType.${widget.kind}`);
}
export interface WidgetFormProps {
  section: WidgetFormSection;
  widget: MiniAppWidget;
  commandOptions: ReadonlyArray<DropdownOption>;
  artifactNames: ReadonlyArray<string>;
  /** Initial `${name}` values for the probe tester (see `StatusConfigFields`). */
  probeValues: Readonly<Record<string, string>>;
  /** The whole panel (for toggle poll-pause target picking). */
  allWidgets: ReadonlyArray<MiniAppWidget>;
  issues: ReadonlyArray<MiniAppValidationIssue>;
  onChange: (
    updater: (w: MiniAppWidget) => MiniAppWidget,
    historyKey?: string,
  ) => void;
}
export function WidgetForm({
  section,
  widget,
  commandOptions,
  artifactNames,
  probeValues,
  allWidgets,
  issues,
  onChange,
}: WidgetFormProps): ReactElement | null {
  switch (widget.kind) {
    case "button":
      return (
        <ButtonWidgetForm
          section={section}
          widget={widget}
          commandOptions={commandOptions}
          artifactNames={artifactNames}
          issues={issues}
          onChange={onChange}
        />
      );
    case "toggle":
      return (
        <ToggleWidgetForm
          section={section}
          widget={widget}
          commandOptions={commandOptions}
          artifactNames={artifactNames}
          probeValues={probeValues}
          allWidgets={allWidgets}
          issues={issues}
          onChange={onChange}
        />
      );
    case "status":
      return (
        <StatusWidgetForm
          section={section}
          widget={widget}
          commandOptions={commandOptions}
          artifactNames={artifactNames}
          probeValues={probeValues}
          issues={issues}
          onChange={onChange}
        />
      );
    case "artifact":
      return (
        <ArtifactWidgetForm
          section={section}
          widget={widget}
          artifactNames={artifactNames}
          issues={issues}
          onChange={onChange}
        />
      );
    case "text":
      return (
        <TextWidgetForm
          section={section}
          widget={widget}
          artifactNames={artifactNames}
          issues={issues}
          onChange={onChange}
        />
      );
    case "slider":
      return (
        <SliderWidgetForm
          widget={widget}
          artifactNames={artifactNames}
          issues={issues}
          onChange={onChange}
        />
      );
    case "select":
    case "checklist":
      return (
        <ChoiceWidgetForm
          widget={widget}
          artifactNames={artifactNames}
          issues={issues}
          onChange={onChange}
        />
      );
    case "gauge":
      return (
        <GaugeWidgetForm
          section={section}
          widget={widget}
          commandOptions={commandOptions}
          artifactNames={artifactNames}
          probeValues={probeValues}
          issues={issues}
          onChange={onChange}
        />
      );
    case "sparkline":
      return (
        <SparklineWidgetForm
          section={section}
          widget={widget}
          commandOptions={commandOptions}
          artifactNames={artifactNames}
          probeValues={probeValues}
          issues={issues}
          onChange={onChange}
        />
      );
    case "table":
      return (
        <TableWidgetForm
          section={section}
          widget={widget}
          commandOptions={commandOptions}
          artifactNames={artifactNames}
          probeValues={probeValues}
          issues={issues}
          onChange={onChange}
        />
      );
    case "log-viewer":
      return (
        <LogViewerForm
          section={section}
          widget={widget}
          commandOptions={commandOptions}
          artifactNames={artifactNames}
          probeValues={probeValues}
          issues={issues}
          onChange={onChange}
        />
      );
    case "link":
      return (
        <LinkForm
          section={section}
          widget={widget}
          artifactNames={artifactNames}
          issues={issues}
          onChange={onChange}
        />
      );
  }
}
export function ButtonWidgetForm({
  section,
  widget,
  commandOptions,
  artifactNames,
  issues,
  onChange,
}: {
  section: WidgetFormSection;
  widget: Extract<MiniAppWidget, { kind: "button" }>;
  commandOptions: ReadonlyArray<DropdownOption>;
  artifactNames: ReadonlyArray<string>;
  issues: ReadonlyArray<MiniAppValidationIssue>;
  onChange: (
    updater: (w: MiniAppWidget) => MiniAppWidget,
    historyKey?: string,
  ) => void;
}): ReactElement | null {
  const { t } = useTranslation();
  // A button has no status probe and no mapping.
  if (section !== "content") return null;
  return (
    <>
      <LabelField
        widgetId={widget.id}
        value={widget.label}
        artifactNames={artifactNames}
        issue={findIssue(issues, widget.id, FIELD_LABEL)}
        onChange={(label) =>
          onChange(
            (w) => (w.kind === "button" ? { ...w, label } : w),
            `label:${widget.id}`,
          )
        }
      />
      <div className="form-field">
        <span className="form-field__label">{t("miniapps.editor.icon")}</span>
        <IconPicker
          value={widget.icon}
          onChange={(icon) =>
            onChange((w) => (w.kind === "button" ? { ...w, icon } : w))
          }
        />
        <p className="form-hint">{t("miniapps.editor.buttonIconHint")}</p>
      </div>
      <div className="form-field">
        <span className="form-field__label">
          {t("miniapps.editor.confirmPrompt")}
        </span>
        <ArtifactRefInput
          value={widget.confirm ?? ""}
          onChange={(confirm) =>
            onChange((w) =>
              w.kind === "button"
                ? { ...w, confirm: confirm === "" ? undefined : confirm }
                : w,
            )
          }
          artifactNames={artifactNames}
          invalid={findIssue(issues, widget.id, FIELD_CONFIRM) !== undefined}
          placeholder={t("miniapps.editor.confirmPromptPlaceholder")}
          ariaLabel={t("miniapps.editor.confirmPrompt")}
        />
        <FieldHint
          issue={findIssue(issues, widget.id, FIELD_CONFIRM)}
          hint={t("miniapps.editor.confirmPromptHint")}
        />
      </div>
      <ActionEditor
        labelKey="action"
        action={widget.action}
        commandOptions={commandOptions}
        artifactNames={artifactNames}
        issues={issues}
        widgetId={widget.id}
        fieldPrefix="action"
        onChange={(action) =>
          onChange((w) => (w.kind === "button" ? { ...w, action } : w))
        }
      />
      <WidgetStyleFields
        style={widget.style}
        widgetId={widget.id}
        onChange={(style, historyKey) =>
          onChange(
            (w) => (w.kind === "button" ? { ...w, style } : w),
            historyKey,
          )
        }
      />
    </>
  );
}
export function ToggleWidgetForm({
  section,
  widget,
  commandOptions,
  probeValues,
  allWidgets,
  artifactNames,
  issues,
  onChange,
}: {
  section: WidgetFormSection;
  widget: Extract<MiniAppWidget, { kind: "toggle" }>;
  commandOptions: ReadonlyArray<DropdownOption>;
  probeValues: Readonly<Record<string, string>>;
  allWidgets: ReadonlyArray<MiniAppWidget>;
  artifactNames: ReadonlyArray<string>;
  issues: ReadonlyArray<MiniAppValidationIssue>;
  onChange: (
    updater: (w: MiniAppWidget) => MiniAppWidget,
    historyKey?: string,
  ) => void;
}): ReactElement | null {
  const { t } = useTranslation();

  const statusEnabled = widget.status !== undefined;
  const toggleStatus = (enabled: boolean): void => {
    onChange((w) => {
      if (w.kind !== "toggle") return w;
      if (enabled) {
        return {
          ...w,
          status: {
            source: { kind: "commandRef", commandId: "" },
            intervalMs: DEFAULT_INTERVAL_MS,
            mapping: { mode: "raw" },
          },
        };
      }
      const { status: _status, ...rest } = w;
      return rest;
    });
  };

  if (section === "content") {
    return (
      <>
        <LabelField
          widgetId={widget.id}
          value={widget.label}
          artifactNames={artifactNames}
          issue={findIssue(issues, widget.id, FIELD_LABEL)}
          onChange={(label) =>
            onChange(
              (w) => (w.kind === "toggle" ? { ...w, label } : w),
              `label:${widget.id}`,
            )
          }
        />
        <ActionEditor
          labelKey="onAction"
          action={widget.onAction}
          commandOptions={commandOptions}
          artifactNames={artifactNames}
          issues={issues}
          widgetId={widget.id}
          fieldPrefix="onAction"
          onChange={(onAction, historyKey) =>
            onChange(
              (w) => (w.kind === "toggle" ? { ...w, onAction } : w),
              historyKey,
            )
          }
        />
        <ActionEditor
          labelKey="offAction"
          action={widget.offAction}
          commandOptions={commandOptions}
          artifactNames={artifactNames}
          issues={issues}
          widgetId={widget.id}
          fieldPrefix="offAction"
          onChange={(offAction, historyKey) =>
            onChange(
              (w) => (w.kind === "toggle" ? { ...w, offAction } : w),
              historyKey,
            )
          }
        />
        <WidgetStyleFields
          style={widget.style}
          widgetId={widget.id}
          onChange={(style, historyKey) =>
            onChange(
              (w) => (w.kind === "toggle" ? { ...w, style } : w),
              historyKey,
            )
          }
        />
      </>
    );
  }

  if (section === "mapping") {
    if (!widget.status) return null;
    return (
      <MappingEditor
        mapping={widget.status.mapping}
        issues={issues}
        widgetId={widget.id}
        artifactNames={artifactNames}
        onChange={(mapping, historyKey) =>
          onChange(
            (w) =>
              w.kind === "toggle" && w.status
                ? { ...w, status: { ...w.status, mapping } }
                : w,
            historyKey,
          )
        }
      />
    );
  }

  // section === "status"
  return (
    <>
      <div className="form-checkbox">
        <ToggleSwitch
          checked={statusEnabled}
          onChange={toggleStatus}
          ariaLabel={t("miniapps.editor.statusConfig")}
        />
        <span>{t("miniapps.editor.statusConfig")}</span>
      </div>

      {widget.status ? (
        <>
          <StatusConfigFields
            source={widget.status.source}
            intervalMs={widget.status.intervalMs ?? DEFAULT_INTERVAL_MS}
            mapping={widget.status.mapping}
            commandOptions={commandOptions}
            artifactNames={artifactNames}
            probeValues={probeValues}
            issues={issues}
            widgetId={widget.id}
            onSource={(source, historyKey) =>
              onChange(
                (w) =>
                  w.kind === "toggle" && w.status
                    ? { ...w, status: { ...w.status, source } }
                    : w,
                historyKey,
              )
            }
            onIntervalMs={(intervalMs) =>
              onChange(
                (w) =>
                  w.kind === "toggle" && w.status
                    ? { ...w, status: { ...w.status, intervalMs } }
                    : w,
                `interval:${widget.id}`,
              )
            }
          />
          {/*
           * The value that means "the switch is ON". Without it the toggle
           * falls back to the legacy "the probe exited 0" heuristic, which
           * renders ON for a service that is actually down — see
           * `resolveToggleOnState`.
           *
           * A `<div class="form-field">`, not a `<label>`: it also carries a
           * `<p class="form-hint">`, and a `<p>` inside a `<label>` is invalid
           * HTML (and breaks label-activation). The input is labelled by
           * `aria-label` instead. Same restructure as `ScheduleForm`.
           */}
          <div className="form-field">
            <span className="form-field__label">
              {t("miniapps.editor.onValue")}
            </span>
            <input
              className="input"
              type="text"
              value={widget.status.onValue ?? ""}
              aria-label={t("miniapps.editor.onValue")}
              placeholder={t("miniapps.editor.onValuePlaceholder")}
              onChange={(e) => {
                const raw = e.target.value;
                onChange((w) => {
                  if (w.kind !== "toggle" || !w.status) return w;
                  if (raw === "") {
                    // An empty field means "not configured" — drop the key so
                    // the wire shape matches a toggle that never had one.
                    const { onValue: _onValue, ...status } = w.status;
                    return { ...w, status };
                  }
                  return { ...w, status: { ...w.status, onValue: raw } };
                }, `onValue:${widget.id}`);
              }}
            />
            <p className="form-hint">{t("miniapps.editor.onValueHint")}</p>
          </div>

          {/* Poll-pause targets: while the switch is NOT on, the selected
              widgets stop polling (frozen last value) and resume when it
              flips back — the first-class "pause the readings log" control.
              Only pollable kinds are offered, and never the toggle itself:
              its own probe defines its position. */}
          <div className="ma-editor__rules">
            <span className="form-field__label">
              {t("miniapps.editor.pauseTargets")}
            </span>
            <p className="form-hint">{t("miniapps.editor.pauseTargetsHint")}</p>
            {allWidgets
              .filter(
                (candidate) =>
                  candidate.id !== widget.id &&
                  (MINIAPP_POLLABLE_KINDS as readonly string[]).includes(
                    candidate.kind,
                  ),
              )
              .map((candidate) => {
                const targetLabel =
                  candidate.label.trim() !== "" ? candidate.label : candidate.id;
                const checked = (widget.pausesPollingOf ?? []).includes(
                  candidate.id,
                );
                return (
                  <label className="form-checkbox" key={candidate.id}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        const next = new Set(widget.pausesPollingOf ?? []);
                        if (e.target.checked) next.add(candidate.id);
                        else next.delete(candidate.id);
                        const list = [...next];
                        onChange(
                          (w) =>
                            w.kind === "toggle"
                              ? {
                                  ...w,
                                  pausesPollingOf:
                                    list.length > 0 ? list : undefined,
                                }
                              : w,
                          `pauseTargets:${widget.id}`,
                        );
                      }}
                    />
                    <span>
                      {t("miniapps.editor.widgetType." + candidate.kind)} ·{" "}
                      {targetLabel}
                    </span>
                  </label>
                );
              })}
            <FieldHint
              issue={findIssue(issues, widget.id, FIELD_PAUSE_TARGETS)}
            />
          </div>
        </>
      ) : null}
    </>
  );
}
export function StatusWidgetForm({
  section,
  widget,
  commandOptions,
  probeValues,
  artifactNames,
  issues,
  onChange,
}: {
  section: WidgetFormSection;
  widget: Extract<MiniAppWidget, { kind: "status" }>;
  commandOptions: ReadonlyArray<DropdownOption>;
  probeValues: Readonly<Record<string, string>>;
  artifactNames: ReadonlyArray<string>;
  issues: ReadonlyArray<MiniAppValidationIssue>;
  onChange: (
    updater: (w: MiniAppWidget) => MiniAppWidget,
    historyKey?: string,
  ) => void;
}): ReactElement | null {
  if (section === "content") {
    return (
      <LabelField
        widgetId={widget.id}
        value={widget.label}
        artifactNames={artifactNames}
        issue={findIssue(issues, widget.id, FIELD_LABEL)}
        onChange={(label) =>
          onChange(
            (w) => (w.kind === "status" ? { ...w, label } : w),
            `label:${widget.id}`,
          )
        }
      />
    );
  }

  if (section === "mapping") {
    return (
      <MappingEditor
        mapping={widget.mapping}
        issues={issues}
        widgetId={widget.id}
        artifactNames={artifactNames}
        onChange={(mapping, historyKey) =>
          onChange(
            (w) => (w.kind === "status" ? { ...w, mapping } : w),
            historyKey,
          )
        }
      />
    );
  }

  if (section === "notify") {
    return (
      <NotifyEditor
        notify={widget.notify}
        issues={issues}
        widgetId={widget.id}
        artifactNames={artifactNames}
        onChange={(notify) =>
          onChange(
            (w) => {
              if (w.kind !== "status") return w;
              if (notify === undefined) {
                // Removing the config drops the key so the wire shape
                // matches a status widget that never had notifications.
                const { notify: _notify, ...rest } = w;
                return rest;
              }
              return { ...w, notify };
            },
            `notify:${widget.id}`,
          )
        }
      />
    );
  }

  // section === "status"
  return (
    <StatusConfigFields
      source={widget.source}
      intervalMs={widget.intervalMs}
      mapping={widget.mapping}
      commandOptions={commandOptions}
      artifactNames={artifactNames}
      probeValues={probeValues}
      issues={issues}
      widgetId={widget.id}
      onSource={(source, historyKey) =>
        onChange((w) => (w.kind === "status" ? { ...w, source } : w), historyKey)
      }
      onIntervalMs={(intervalMs) =>
        onChange(
          (w) => (w.kind === "status" ? { ...w, intervalMs } : w),
          `interval:${widget.id}`,
        )
      }
    />
  );
}
export function ArtifactWidgetForm({
  section,
  widget,
  artifactNames,
  issues,
  onChange,
}: {
  section: WidgetFormSection;
  widget: Extract<MiniAppWidget, { kind: "artifact" }>;
  artifactNames: ReadonlyArray<string>;
  issues: ReadonlyArray<MiniAppValidationIssue>;
  onChange: (
    updater: (w: MiniAppWidget) => MiniAppWidget,
    historyKey?: string,
  ) => void;
}): ReactElement | null {
  const { t } = useTranslation();
  const valueIssue = findIssue(issues, widget.id, FIELD_ARTIFACT_VALUE);
  const persistIssue = findIssue(issues, widget.id, FIELD_ARTIFACT_PERSIST);
  const isSecret = widget.variant === "secret";
  // An artifact has no status probe and no mapping.
  if (section !== "content") return null;
  return (
    <>
      {/* The widget's own `name` lives in the shared properties header
          (see `PropertiesPanel`) — it is panel-level identity, not content. */}
      {/* `label` vs `name` is the single most confusing pair in the feature,
          so the label field carries its own disambiguating hint here. */}
      <LabelField
        widgetId={widget.id}
        value={widget.label}
        artifactNames={artifactNames}
        issue={findIssue(issues, widget.id, FIELD_LABEL)}
        hint={t("miniapps.editor.artifactLabelHint")}
        onChange={(label) =>
          onChange(
            (w) => (w.kind === "artifact" ? { ...w, label } : w),
            `label:${widget.id}`,
          )
        }
      />
      <div className="form-field">
        <span className="form-field__label">{t("miniapps.editor.value")}</span>
        <ArtifactRefInput
          value={widget.value}
          onChange={(value) =>
            onChange(
              (w) => (w.kind === "artifact" ? { ...w, value } : w),
              `artifactValue:${widget.id}`,
            )
          }
          artifactNames={artifactNames}
          invalid={valueIssue !== undefined}
          placeholder={t("miniapps.editor.valuePlaceholder")}
          ariaLabel={t("miniapps.editor.value")}
        />
        <FieldHint
          issue={valueIssue}
          hint={t("miniapps.editor.artifactValueHint")}
        />
      </div>
      <div className="form-field">
        <span className="form-field__label">
          {t("miniapps.editor.artifactPlaceholder")}
        </span>
        <input
          className="input"
          type="text"
          value={widget.placeholder ?? ""}
          aria-label={t("miniapps.editor.artifactPlaceholder")}
          onChange={(e) => {
            const placeholder = e.target.value;
            onChange(
              (w) => (w.kind === "artifact" ? { ...w, placeholder } : w),
              `artifactPlaceholder:${widget.id}`,
            );
          }}
        />
        <FieldHint
          issue={undefined}
          hint={t("miniapps.editor.artifactPlaceholderHint")}
        />
      </div>
      {/* A `<div>`, not a `<label>`: `Dropdown` renders a `<button
          aria-haspopup>`, which a wrapping `<label>` cannot label — the
          click-through affordance silently breaks. `ariaLabel` does the job. */}
      <div className="form-field">
        <span className="form-field__label">
          {t("miniapps.editor.variant.label")}
        </span>
        <Dropdown
          value={widget.variant}
          options={[
            { value: "path", label: t("miniapps.editor.variant.path") },
            { value: "text", label: t("miniapps.editor.variant.text") },
            { value: "secret", label: t("miniapps.editor.variant.secret") },
          ]}
          onChange={(variant) =>
            onChange((w) =>
              w.kind === "artifact"
                ? {
                    ...w,
                    variant: variant as "path" | "text" | "secret",
                    ...(variant === "secret" ? { persist: false } : {}),
                  }
                : w,
            )
          }
          ariaLabel={t("miniapps.editor.variant.label")}
        />
      </div>
      <div className="form-checkbox">
        <ToggleSwitch
          checked={widget.persist ?? false}
          onChange={(persist) =>
            onChange(
              (w) => (w.kind === "artifact" ? { ...w, persist } : w),
              `artifactPersist:${widget.id}`,
            )
          }
          ariaLabel={t("miniapps.editor.artifactPersist")}
          disabled={isSecret}
        />
        <span>{t("miniapps.editor.artifactPersist")}</span>
      </div>
      <FieldHint
        issue={persistIssue}
        hint={
          isSecret
            ? t("miniapps.editor.artifactPersistSecretDisabled")
            : t("miniapps.editor.artifactPersistHint")
        }
      />
    </>
  );
}
export function SliderWidgetForm({
  widget,
  artifactNames,
  issues,
  onChange,
}: {
  widget: Extract<MiniAppWidget, { kind: "slider" }>;
  artifactNames: ReadonlyArray<string>;
  issues: ReadonlyArray<MiniAppValidationIssue>;
  onChange: (
    updater: (w: MiniAppWidget) => MiniAppWidget,
    historyKey?: string,
  ) => void;
}): ReactElement {
  const { t } = useTranslation();
  return (
    <>
      <LabelField
        widgetId={widget.id}
        value={widget.label}
        artifactNames={artifactNames}
        issue={findIssue(issues, widget.id, FIELD_LABEL)}
        onChange={(label) =>
          onChange(
            (w) => (w.kind === "slider" ? { ...w, label } : w),
            `label:${widget.id}`,
          )
        }
      />
      <TargetArtifactField
        widgetId={widget.id}
        value={widget.targetArtifact ?? ""}
        artifactNames={artifactNames}
        issue={findIssue(issues, widget.id, FIELD_TARGET_ARTIFACT)}
        optional
        onChange={(targetArtifact) =>
          onChange(
            (w) =>
              w.kind === "slider"
                ? { ...w, targetArtifact: targetArtifact || undefined }
                : w,
            `targetArtifact:${widget.id}`,
          )
        }
      />
      <div className="ma-editor__row">
        <NumberField
          label={t("miniapps.editor.slider.min")}
          value={widget.min}
          onChange={(min) =>
            onChange((w) => (w.kind === "slider" ? { ...w, min } : w))
          }
        />
        <NumberField
          label={t("miniapps.editor.slider.max")}
          value={widget.max}
          onChange={(max) =>
            onChange((w) => (w.kind === "slider" ? { ...w, max } : w))
          }
        />
      </div>
      <FieldHint
        issue={
          findIssue(issues, widget.id, FIELD_SLIDER_MAX) ??
          findIssue(issues, widget.id, FIELD_SLIDER_MIN)
        }
        hint={t("miniapps.editor.slider.rangeHint")}
      />
      <div className="ma-editor__row">
        <NumberField
          label={t("miniapps.editor.slider.step")}
          value={widget.step}
          min={0}
          onChange={(step) =>
            onChange((w) => (w.kind === "slider" ? { ...w, step } : w))
          }
        />
        <NumberField
          label={t("miniapps.editor.slider.defaultValue")}
          value={resolveSliderDefault(widget)}
          min={Math.min(widget.min, widget.max)}
          max={Math.max(widget.min, widget.max)}
          onChange={(value) =>
            onChange(
              (w) =>
                w.kind === "slider" ? { ...w, defaultValue: value } : w,
              `sliderDefault:${widget.id}`,
            )
          }
        />
      </div>
      <FieldHint
        issue={undefined}
        hint={t("miniapps.editor.slider.defaultValueHint")}
      />
      <FieldHint
        issue={
          findIssue(issues, widget.id, FIELD_SLIDER_STEP) ??
          findIssue(issues, widget.id, FIELD_SLIDER_DEFAULT)
        }
        hint={t(
          findIssue(issues, widget.id, FIELD_SLIDER_DEFAULT) !== undefined
            ? "miniapps.editor.validation.sliderDefaultRange"
            : "miniapps.editor.slider.stepHint",
          findIssue(issues, widget.id, FIELD_SLIDER_DEFAULT)?.params,
        )}
      />
      <div className="form-field">
        <span className="form-field__label">
          {t("miniapps.editor.slider.unit")}
        </span>
        <input
          className="input"
          type="text"
          value={widget.unit ?? ""}
          placeholder={t("miniapps.editor.slider.unitPlaceholder")}
          aria-label={t("miniapps.editor.slider.unit")}
          onChange={(e) =>
            onChange(
              (w) =>
                w.kind === "slider"
                  ? { ...w, unit: e.target.value || undefined }
                  : w,
              `sliderUnit:${widget.id}`,
            )
          }
        />
      </div>
      <div className="form-field">
        <span className="form-field__label">
          {t("miniapps.editor.widgetColor")}
        </span>
        <ButtonColorPicker
          value={widget.accent}
          onChange={(accent) =>
            onChange(
              (w) => (w.kind === "slider" ? { ...w, accent } : w),
              `sliderAccent:${widget.id}`,
            )
          }
        />
      </div>
    </>
  );
}
export function ChoiceWidgetForm({
  widget,
  artifactNames,
  issues,
  onChange,
}: {
  widget: Extract<MiniAppWidget, { kind: "select" | "checklist" }>;
  artifactNames: ReadonlyArray<string>;
  issues: ReadonlyArray<MiniAppValidationIssue>;
  onChange: (
    updater: (w: MiniAppWidget) => MiniAppWidget,
    historyKey?: string,
  ) => void;
}): ReactElement {
  const { t } = useTranslation();
  const options = widget.options;
  const optionsIssue = findIssue(issues, widget.id, FIELD_OPTIONS);
  // Rows whose label is empty get their own 1-based-row issue (same shape as
  // the mapping rules) so the right row is highlighted, not all of them.
  const invalidLabelRows = useMemo(() => {
    const rows = new Set<number>();
    for (const issue of issues) {
      if (issue.widgetId !== widget.id) continue;
      if (issue.field !== `${FIELD_OPTIONS}.label`) continue;
      const index = Number.parseInt(issue.params?.index ?? "", 10);
      if (Number.isFinite(index)) rows.add(index - 1);
    }
    return rows;
  }, [issues, widget.id]);
  // Same per-row shape for the comma-in-value rule — the right input must
  // glow, not a generic list-level message the author has to hunt for.
  const invalidValueRows = useMemo(() => {
    const rows = new Set<number>();
    for (const issue of issues) {
      if (issue.widgetId !== widget.id) continue;
      if (issue.field !== `${FIELD_OPTIONS}.value`) continue;
      const index = Number.parseInt(issue.params?.index ?? "", 10);
      if (Number.isFinite(index)) rows.add(index - 1);
    }
    return rows;
  }, [issues, widget.id]);

  const updateOption = (
    index: number,
    patch: Partial<{ value: string; label: string }>,
    historyKey?: string,
  ): void => {
    onChange(
      (w) =>
        w.kind === "select" || w.kind === "checklist"
          ? {
              ...w,
              options: w.options.map((option, i) =>
                i === index ? { ...option, ...patch } : option,
              ),
            }
          : w,
      historyKey,
    );
  };

  const removeOption = (index: number): void => {
    onChange((w) =>
      w.kind === "select" || w.kind === "checklist"
        ? { ...w, options: w.options.filter((_, i) => i !== index) }
        : w,
    );
  };

  const addOption = (): void => {
    onChange((w) =>
      w.kind === "select" || w.kind === "checklist"
        ? { ...w, options: [...w.options, { value: "", label: "" }] }
        : w,
    );
  };
  // The runtime value an option writes (mirrors the renderer's
  // `optionValueFor`): an empty `value` falls back to the label.
  const valueOf = (option: { value: string; label: string }): string =>
    option.value.trim() !== "" ? option.value : option.label;
  const defaultChecks = useMemo(
    () =>
      new Set(
        (widget.defaultValue ?? "")
          .split(",")
          .map((token) => token.trim())
          .filter((token) => token !== ""),
      ),
    [widget.defaultValue],
  );
  const defaultIssue = findIssue(issues, widget.id, FIELD_VALUE_DEFAULT);

  return (
    <>
      <LabelField
        widgetId={widget.id}
        value={widget.label}
        artifactNames={artifactNames}
        issue={findIssue(issues, widget.id, FIELD_LABEL)}
        onChange={(label) =>
          onChange(
            (w) =>
              w.kind === "select" || w.kind === "checklist"
                ? { ...w, label }
                : w,
            `label:${widget.id}`,
          )
        }
      />
      <TargetArtifactField
        widgetId={widget.id}
        value={widget.targetArtifact ?? ""}
        artifactNames={artifactNames}
        issue={findIssue(issues, widget.id, FIELD_TARGET_ARTIFACT)}
        optional
        onChange={(targetArtifact) =>
          onChange(
            (w) =>
              w.kind === "select" || w.kind === "checklist"
                ? { ...w, targetArtifact: targetArtifact || undefined }
                : w,
            `targetArtifact:${widget.id}`,
          )
        }
      />
      {widget.kind === "select" ? (
        <div className="form-field">
          <span className="form-field__label">
            {t("miniapps.editor.choice.defaultValue")}
          </span>
          <Dropdown
            value={widget.defaultValue ?? ""}
            options={[
              { value: "", label: t("miniapps.editor.choice.defaultNone") },
              ...widget.options.map((option) => ({
                value: valueOf(option),
                label: option.label.trim() !== "" ? option.label : valueOf(option),
              })),
            ]}
            onChange={(value) =>
              onChange(
                (w) =>
                  w.kind === "select"
                    ? { ...w, defaultValue: value === "" ? undefined : value }
                    : w,
                `selectDefault:${widget.id}`,
              )
            }
            ariaLabel={t("miniapps.editor.choice.defaultValue")}
          />
          <FieldHint
            issue={defaultIssue}
            hint={
              defaultIssue !== undefined
                ? undefined
                : t("miniapps.editor.choice.defaultValueHint")
            }
          />
        </div>
      ) : (
        <div className="ma-editor__rules">
          <span className="form-field__label">
            {t("miniapps.editor.checklist.defaultChecks")}
          </span>
          <p className="form-hint">
            {t("miniapps.editor.checklist.defaultChecksHint")}
          </p>
          {widget.options.map((option, index) => {
            const value = valueOf(option);
            return (
              <label className="form-checkbox" key={index}>
                <input
                  type="checkbox"
                  checked={defaultChecks.has(value)}
                  onChange={(e) => {
                    const next = new Set(defaultChecks);
                    if (e.target.checked) next.add(value);
                    else next.delete(value);
                    const joined = [...next].join(", ");
                    onChange(
                      (w) =>
                        w.kind === "checklist"
                          ? {
                              ...w,
                              defaultValue: joined === "" ? undefined : joined,
                            }
                          : w,
                      `checklistDefault:${widget.id}`,
                    );
                  }}
                />
                <span>
                  {option.label.trim() !== "" ? option.label : value}
                </span>
              </label>
            );
          })}
          <FieldHint
            issue={defaultIssue}
            hint={
              defaultIssue !== undefined
                ? undefined
                : t("miniapps.editor.checklist.defaultChecksHint")
            }
          />
        </div>
      )}
      <div className="ma-editor__rules">
        <span className="form-field__label">
          {t("miniapps.editor.options")}
        </span>
        <p className="form-hint">{t("miniapps.editor.optionsHint")}</p>
        {optionsIssue !== undefined ? (
          <p className="form-hint ma-editor__field-error">
            {t(optionsIssue.messageKey, optionsIssue.params)}
          </p>
        ) : null}
        {options.map((option, index) => {
          const labelInvalid = invalidLabelRows.has(index);
          const valueInvalid = invalidValueRows.has(index);
          return (
            <div className="ma-editor__rule-row" key={index}>
              <div className="ma-editor__rule">
                <input
                  className={`input${labelInvalid ? " input--error" : ""}`}
                  type="text"
                  value={option.label}
                  aria-invalid={labelInvalid}
                  placeholder={t("miniapps.editor.optionLabelPlaceholder")}
                  aria-label={t("miniapps.editor.optionLabel")}
                  onChange={(e) =>
                    updateOption(
                      index,
                      { label: e.target.value },
                      `optionLabel:${widget.id}:${index}`,
                    )
                  }
                />
                <input
                  className={`input${valueInvalid ? " input--error" : ""}`}
                  type="text"
                  value={option.value}
                  aria-invalid={valueInvalid}
                  placeholder={t("miniapps.editor.optionValuePlaceholder")}
                  aria-label={t("miniapps.editor.optionValue")}
                  onChange={(e) =>
                    updateOption(
                      index,
                      { value: e.target.value },
                      `optionValue:${widget.id}:${index}`,
                    )
                  }
                />
                <button
                  type="button"
                  className="btn btn--danger btn--icon"
                  onClick={() => removeOption(index)}
                  aria-label={t("miniapps.editor.removeOption")}
                  title={t("miniapps.editor.removeOption")}
                >
                  <TrashIcon />
                </button>
              </div>
              {labelInvalid ? (
                <p className="form-hint ma-editor__field-error">
                  {t("miniapps.editor.validation.optionLabelRequired", {
                    index: index + 1,
                  })}
                </p>
              ) : null}
              {valueInvalid ? (
                <p className="form-hint ma-editor__field-error">
                  {t("miniapps.editor.validation.optionValueComma", {
                    index: index + 1,
                  })}
                </p>
              ) : null}
            </div>
          );
        })}
        <button type="button" className="btn btn--ghost" onClick={addOption}>
          <PlusIcon />
          {t("miniapps.editor.addOption")}
        </button>
      </div>
    </>
  );
}
export interface NumericWidgetFormProps {
  section: WidgetFormSection;
  widget: Extract<MiniAppWidget, { kind: "gauge" | "sparkline" }>;
  commandOptions: ReadonlyArray<DropdownOption>;
  probeValues: Readonly<Record<string, string>>;
  artifactNames: ReadonlyArray<string>;
  issues: ReadonlyArray<MiniAppValidationIssue>;
  onChange: (
    updater: (w: MiniAppWidget) => MiniAppWidget,
    historyKey?: string,
  ) => void;
}
export function NumericWidgetForm({
  section,
  widget,
  commandOptions,
  probeValues,
  artifactNames,
  issues,
  onChange,
}: NumericWidgetFormProps): ReactElement | null {
  const { t } = useTranslation();
  if (section === "content") {
    return (
      <>
        <LabelField
          widgetId={widget.id}
          value={widget.label}
          artifactNames={artifactNames}
          issue={findIssue(issues, widget.id, FIELD_LABEL)}
          onChange={(label) =>
            onChange(
              (w) =>
                w.kind === "gauge" || w.kind === "sparkline" ? { ...w, label } : w,
              `label:${widget.id}`,
            )
          }
        />
        {/* Scale / depth / unit are DISPLAY properties — they belong to the
            Content tab, not to the Mapping section. */}
        {widget.kind === "gauge" ? (
          <>
            <div className="ma-editor__row">
              <NumberField
                label={t("miniapps.editor.gauge.min")}
                value={widget.min}
                onChange={(min) =>
                  onChange((w) => (w.kind === "gauge" ? { ...w, min } : w))
                }
              />
              <NumberField
                label={t("miniapps.editor.gauge.max")}
                value={widget.max}
                onChange={(max) =>
                  onChange((w) => (w.kind === "gauge" ? { ...w, max } : w))
                }
              />
            </div>
            <FieldHint
              issue={
                findIssue(issues, widget.id, FIELD_GAUGE_MAX) ??
                findIssue(issues, widget.id, FIELD_GAUGE_MIN)
              }
              hint={t("miniapps.editor.gauge.rangeHint")}
            />
          </>
        ) : (
          <>
            <NumberField
              label={t("miniapps.editor.sparkline.historyDepth")}
              value={widget.historyDepth}
              min={2}
              max={120}
              onChange={(historyDepth) =>
                onChange(
                  (w) =>
                    w.kind === "sparkline" ? { ...w, historyDepth } : w,
                  `historyDepth:${widget.id}`,
                )
              }
            />
            <NumberField
              label={t("miniapps.editor.sparkline.visibleBars")}
              value={widget.visibleBars ?? 20}
              min={1}
              max={120}
              onChange={(visibleBars) =>
                onChange(
                  (w) =>
                    w.kind === "sparkline" ? { ...w, visibleBars } : w,
                  `visibleBars:${widget.id}`,
                )
              }
            />
            <FieldHint
              issue={
                findIssue(issues, widget.id, FIELD_HISTORY_DEPTH) ??
                findIssue(issues, widget.id, FIELD_SPARKLINE_VISIBLE)
              }
              hint={t(
                findIssue(issues, widget.id, FIELD_SPARKLINE_VISIBLE) !==
                  undefined
                  ? "miniapps.editor.validation.sparklineVisibleRange"
                  : "miniapps.editor.sparkline.historyDepthHint",
                findIssue(issues, widget.id, FIELD_SPARKLINE_VISIBLE)?.params,
              )}
            />
            <p className="form-hint">
              {t("miniapps.editor.sparkline.visibleBarsHint")}
            </p>
          </>
        )}
        <div className="form-field">
          <span className="form-field__label">
            {t("miniapps.editor.valueUnit")}
          </span>
          <input
            className="input"
            type="text"
            value={widget.unit ?? ""}
            placeholder={t("miniapps.editor.slider.unitPlaceholder")}
            aria-label={t("miniapps.editor.valueUnit")}
            onChange={(e) =>
              onChange(
                (w) =>
                  w.kind === "gauge" || w.kind === "sparkline"
                    ? { ...w, unit: e.target.value || undefined }
                    : w,
                `unit:${widget.id}`,
              )
            }
          />
        </div>
      </>
    );
  }

  if (section === "mapping") {
    return (
      <MappingEditor
        mapping={widget.mapping}
        issues={issues}
        widgetId={widget.id}
        artifactNames={artifactNames}
        onChange={(mapping, historyKey) =>
          onChange(
            (w) =>
              w.kind === "gauge" || w.kind === "sparkline" ? { ...w, mapping } : w,
            historyKey,
          )
        }
      />
    );
  }

  // section === "status"
  return (
    <StatusConfigFields
      source={widget.source}
      intervalMs={widget.intervalMs}
      mapping={widget.mapping}
      commandOptions={commandOptions}
      artifactNames={artifactNames}
      probeValues={probeValues}
      issues={issues}
      widgetId={widget.id}
      onSource={(source, historyKey) =>
        onChange(
          (w) =>
            w.kind === "gauge" || w.kind === "sparkline" ? { ...w, source } : w,
          historyKey,
        )
      }
      onIntervalMs={(intervalMs) =>
        onChange(
          (w) =>
            w.kind === "gauge" || w.kind === "sparkline"
              ? { ...w, intervalMs }
              : w,
          `interval:${widget.id}`,
        )
      }
    />
  );
}
export function GaugeWidgetForm(
  props: NumericWidgetFormProps & {
    widget: Extract<MiniAppWidget, { kind: "gauge" }>;
  },
): ReactElement | null {
  return <NumericWidgetForm {...props} />;
}
export function SparklineWidgetForm(
  props: NumericWidgetFormProps & {
    widget: Extract<MiniAppWidget, { kind: "sparkline" }>;
  },
): ReactElement | null {
  return <NumericWidgetForm {...props} />;
}
export interface TableWidgetFormProps {
  section: WidgetFormSection;
  widget: Extract<MiniAppWidget, { kind: "table" }>;
  commandOptions: ReadonlyArray<DropdownOption>;
  probeValues: Readonly<Record<string, string>>;
  artifactNames: ReadonlyArray<string>;
  issues: ReadonlyArray<MiniAppValidationIssue>;
  onChange: (
    updater: (w: MiniAppWidget) => MiniAppWidget,
    historyKey?: string,
  ) => void;
}
export function TableWidgetForm({
  section,
  widget,
  commandOptions,
  probeValues,
  artifactNames,
  issues,
  onChange,
}: TableWidgetFormProps): ReactElement | null {
  const { t } = useTranslation();
  if (section === "content") {
    // Per-row invalid sets, keyed off the issues' 1-based `index` params —
    // the same mechanism ChoiceWidgetForm uses for its option rows.
    const invalidColumnRows = (field: string): Set<number> => {
      const rows = new Set<number>();
      for (const issue of issues) {
        if (issue.widgetId !== widget.id || issue.field !== field) continue;
        const index = Number.parseInt(issue.params?.index ?? "", 10);
        if (Number.isFinite(index)) rows.add(index - 1);
      }
      return rows;
    };
    const invalidNameRows = invalidColumnRows(`${FIELD_COLUMNS}.name`);
    const invalidIndexRows = invalidColumnRows(`${FIELD_COLUMNS}.index`);
    const invalidActionLabelRows = invalidColumnRows(
      `${FIELD_ROW_ACTIONS}.label`,
    );
    const invalidActionScriptRows = invalidColumnRows(
      `${FIELD_ROW_ACTIONS}.script`,
    );

    const updateColumn = (
      index: number,
      patch: Partial<{ name: string; index: number; title: string | undefined }>,
      historyKey?: string,
    ): void => {
      onChange(
        (w) =>
          w.kind === "table"
            ? {
                ...w,
                columns: w.columns.map((column, i) =>
                  i === index ? { ...column, ...patch } : column,
                ),
              }
            : w,
        historyKey,
      );
    };

    const addColumn = (): void => {
      onChange(
        (w) =>
          w.kind === "table"
            ? {
                ...w,
                columns: [
                  ...w.columns,
                  { name: "", index: w.columns.length },
                ],
              }
            : w,
      );
    };

    const removeColumn = (index: number): void => {
      onChange((w) =>
        w.kind === "table"
          ? { ...w, columns: w.columns.filter((_, i) => i !== index) }
          : w,
      );
    };

    const updateRowAction = (
      index: number,
      patch: Partial<Extract<MiniAppWidget, { kind: "table" }>["rowActions"][number]>,
      historyKey?: string,
    ): void => {
      onChange(
        (w) =>
          w.kind === "table"
            ? {
                ...w,
                rowActions: w.rowActions.map((action, i) =>
                  i === index ? { ...action, ...patch } : action,
                ),
              }
            : w,
        historyKey,
      );
    };

    const addRowAction = (): void => {
      onChange(
        (w) =>
          w.kind === "table"
            ? {
                ...w,
                rowActions: [
                  ...w.rowActions,
                  { label: "", script: "" },
                ],
              }
            : w,
      );
    };

    const removeRowAction = (index: number): void => {
      onChange((w) =>
        w.kind === "table"
          ? { ...w, rowActions: w.rowActions.filter((_, i) => i !== index) }
          : w,
      );
    };

    const rowVars = widget.columns
      .filter((column) => column.name.trim() !== "")
      .map((column) => `\${row.${column.name}}`)
      .join(", ");

    return (
      <>
        <LabelField
          widgetId={widget.id}
          value={widget.label}
          artifactNames={artifactNames}
          issue={findIssue(issues, widget.id, FIELD_LABEL)}
          onChange={(label) =>
            onChange((w) => (w.kind === "table" ? { ...w, label } : w), `label:${widget.id}`)
          }
        />
        {/* Delimiter, columns and row actions are DISPLAY configuration —
            they live in the Content tab; a table has no StatusMapping, so
            the Mapping section renders nothing for it. */}
      <div className="form-field">
        <span className="form-field__label">
          {t("miniapps.editor.table.delimiter")}
        </span>
        <input
          className="input"
          type="text"
          value={widget.delimiter ?? ""}
          aria-label={t("miniapps.editor.table.delimiter")}
          onChange={(e) =>
            onChange(
              (w) =>
                w.kind === "table"
                  ? { ...w, delimiter: e.target.value || undefined }
                  : w,
              `delimiter:${widget.id}`,
            )
          }
        />
        <p className="form-hint">{t("miniapps.editor.table.delimiterHint")}</p>
      </div>

      <div className="ma-editor__rules">
        <span className="form-field__label">
          {t("miniapps.editor.table.columns")}
        </span>
        <p className="form-hint">{t("miniapps.editor.table.columnsHint")}</p>
        {findIssue(issues, widget.id, FIELD_COLUMNS) !== undefined ? (
          <p className="form-hint ma-editor__field-error">
            {t("miniapps.editor.validation.columnsRequired")}
          </p>
        ) : null}
        {widget.columns.map((column, index) => {
          const nameInvalid = invalidNameRows.has(index);
          const indexInvalid = invalidIndexRows.has(index);
          return (
            <div className="ma-editor__rule-row" key={index}>
              <div className="ma-editor__rule">
                <input
                  className={`input${nameInvalid ? " input--error" : ""}`}
                  type="text"
                  value={column.name}
                  aria-invalid={nameInvalid}
                  placeholder={t("miniapps.editor.table.columnNamePlaceholder")}
                  aria-label={t("miniapps.editor.table.columnName")}
                  onChange={(e) =>
                    updateColumn(
                      index,
                      { name: e.target.value },
                      `columnName:${widget.id}:${index}`,
                    )
                  }
                />
                <input
                  className={`input${indexInvalid ? " input--error" : ""}`}
                  type="number"
                  min={0}
                  value={column.index}
                  aria-invalid={indexInvalid}
                  aria-label={t("miniapps.editor.table.columnIndex")}
                  onChange={(e) => {
                    const parsed = Number.parseInt(e.target.value, 10);
                    updateColumn(
                      index,
                      { index: Number.isFinite(parsed) ? Math.max(0, parsed) : 0 },
                      `columnIndex:${widget.id}:${index}`,
                    );
                  }}
                />
                <input
                  className="input"
                  type="text"
                  value={column.title ?? ""}
                  placeholder={t("miniapps.editor.table.columnTitlePlaceholder")}
                  aria-label={t("miniapps.editor.table.columnTitle")}
                  onChange={(e) =>
                    updateColumn(
                      index,
                    // Empty title clears back to undefined — the renderer
                    // then falls back to the column `name` as the header.
                    { title: e.target.value || undefined },
                      `columnTitle:${widget.id}:${index}`,
                    )
                  }
                />
                <button
                  type="button"
                  className="btn btn--danger btn--icon"
                  onClick={() => removeColumn(index)}
                  aria-label={t("miniapps.editor.table.removeColumn")}
                  title={t("miniapps.editor.table.removeColumn")}
                >
                  <TrashIcon />
                </button>
              </div>
              {nameInvalid || indexInvalid ? (
                <p className="form-hint ma-editor__field-error">
                  {nameInvalid
                    ? t(
                        column.name.trim() === ""
                          ? "miniapps.editor.validation.columnNameRequired"
                          : "miniapps.editor.validation.columnNameInvalid",
                        { index: index + 1 },
                      )
                    : t("miniapps.editor.validation.columnIndexInvalid", {
                        index: index + 1,
                      })}
                </p>
              ) : null}
            </div>
          );
        })}
        <button type="button" className="btn btn--ghost" onClick={addColumn}>
          <PlusIcon />
          {t("miniapps.editor.table.addColumn")}
        </button>
      </div>

      <div className="ma-editor__rules">
        <span className="form-field__label">
          {t("miniapps.editor.table.rowActions")}
        </span>
        <p className="form-hint">{t("miniapps.editor.table.rowActionsHint")}</p>
        {findIssue(issues, widget.id, FIELD_ROW_ACTIONS) !== undefined ? (
          <p className="form-hint ma-editor__field-error">
            {t("miniapps.editor.validation.rowActionsTooMany", {
              max: TABLE_ROW_ACTIONS_MAX,
            })}
          </p>
        ) : null}
        {widget.rowActions.map((action, index) => {
          const labelInvalid = invalidActionLabelRows.has(index);
          const scriptInvalid = invalidActionScriptRows.has(index);
          return (
            <div className="ma-editor__rule-row" key={index}>
              <div className="ma-editor__rule">
                <input
                  className={`input${labelInvalid ? " input--error" : ""}`}
                  type="text"
                  value={action.label}
                  aria-invalid={labelInvalid}
                  placeholder={t("miniapps.editor.table.rowActionLabelPlaceholder")}
                  aria-label={t("miniapps.editor.table.rowActionLabel")}
                  onChange={(e) =>
                    updateRowAction(
                      index,
                      { label: e.target.value },
                      `rowActionLabel:${widget.id}:${index}`,
                    )
                  }
                />
                <button
                  type="button"
                  className="btn btn--danger btn--icon"
                  onClick={() => removeRowAction(index)}
                  aria-label={t("miniapps.editor.table.removeRowAction")}
                  title={t("miniapps.editor.table.removeRowAction")}
                >
                  <TrashIcon />
                </button>
              </div>
              <IconPicker
                value={action.icon}
                onChange={(icon) =>
                  updateRowAction(
                    index,
                    { icon },
                    `rowActionIcon:${widget.id}:${index}`,
                  )
                }
              />
              <textarea
                className={`input${scriptInvalid ? " input--error" : ""}`}
                rows={2}
                value={action.script}
                aria-invalid={scriptInvalid}
                placeholder={t("miniapps.editor.table.rowActionScriptPlaceholder")}
                aria-label={t("miniapps.editor.table.rowActionScript")}
                onChange={(e) =>
                  updateRowAction(
                    index,
                    { script: e.target.value },
                    `rowActionScript:${widget.id}:${index}`,
                  )
                }
              />
              <p className="form-hint">
                {rowVars === ""
                  ? t("miniapps.editor.table.rowVarsEmpty")
                  : t("miniapps.editor.table.rowVars", { vars: rowVars })}
              </p>
              {labelInvalid || scriptInvalid ? (
                <p className="form-hint ma-editor__field-error">
                  {labelInvalid
                    ? t("miniapps.editor.validation.rowActionLabelRequired", {
                        index: index + 1,
                      })
                    : t("miniapps.editor.validation.rowActionScriptRequired", {
                        index: index + 1,
                      })}
                </p>
              ) : null}
            </div>
          );
        })}
        <button type="button" className="btn btn--ghost" onClick={addRowAction}>
          <PlusIcon />
          {t("miniapps.editor.table.addRowAction")}
        </button>
      </div>
    
      </>
    );
  }

  if (section === "mapping") return null;

  // section === "status" — probe source + interval only; a table has no
  // StatusMapping, so `mapping` is omitted (the probe tester hides its
  // "mapped to" preview for tables).
  return (
    <StatusConfigFields
      source={widget.source}
      intervalMs={widget.intervalMs}
      commandOptions={commandOptions}
      artifactNames={artifactNames}
      probeValues={probeValues}
      issues={issues}
      widgetId={widget.id}
      onSource={(source, historyKey) =>
        onChange((w) => (w.kind === "table" ? { ...w, source } : w), historyKey)
      }
      onIntervalMs={(intervalMs) =>
        onChange(
          (w) => (w.kind === "table" ? { ...w, intervalMs } : w),
          `interval:${widget.id}`,
        )
      }
    />
  );
}
export function LogViewerForm({
  section,
  widget,
  commandOptions,
  probeValues,
  artifactNames,
  issues,
  onChange,
}: LogViewerFormProps): ReactElement | null {
  const { t } = useTranslation();
  if (section === "content") {
    return (
      <>
        <LabelField
          widgetId={widget.id}
          value={widget.label}
          artifactNames={artifactNames}
          issue={findIssue(issues, widget.id, FIELD_LABEL)}
          onChange={(label) =>
            onChange(
              (w) => (w.kind === "log-viewer" ? { ...w, label } : w),
              `label:${widget.id}`,
            )
          }
        />
        {/* Buffer size and auto-scroll are display configuration — they live
            in the Content tab (the log body itself is the display). */}
        <NumberField
          label={t("miniapps.editor.logViewer.maxLines")}
          value={widget.maxLines}
          min={LOG_MAX_LINES_MIN}
          max={LOG_MAX_LINES_MAX}
          onChange={(maxLines) =>
            onChange(
              (w) => (w.kind === "log-viewer" ? { ...w, maxLines } : w),
              `maxLines:${widget.id}`,
            )
          }
        />
        <FieldHint
          issue={findIssue(issues, widget.id, FIELD_MAX_LINES)}
          hint={t("miniapps.editor.logViewer.maxLinesHint")}
        />
        <div className="form-checkbox">
          <ToggleSwitch
            checked={widget.autoScroll}
            onChange={(autoScroll) =>
              onChange(
                (w) => (w.kind === "log-viewer" ? { ...w, autoScroll } : w),
                `autoScroll:${widget.id}`,
              )
            }
            ariaLabel={t("miniapps.editor.logViewer.autoScroll")}
          />
          <span>{t("miniapps.editor.logViewer.autoScroll")}</span>
        </div>
      </>
    );
  }

  if (section === "status") {
    return (
      <StatusConfigFields
        source={widget.source}
        intervalMs={widget.intervalMs}
        // No mapping: the log body consumes the raw output line-by-line,
        // so the probe tester shows only the raw output (no "mapped to"
        // badge implying rules that do not exist).
        commandOptions={commandOptions}
        artifactNames={artifactNames}
        probeValues={probeValues}
        issues={issues}
        widgetId={widget.id}
        onSource={(source, historyKey) =>
          onChange(
            (w) => (w.kind === "log-viewer" ? { ...w, source } : w),
            historyKey,
          )
        }
        onIntervalMs={(intervalMs) =>
          onChange(
            (w) => (w.kind === "log-viewer" ? { ...w, intervalMs } : w),
            `interval:${widget.id}`,
          )
        }
      />
    );
  }

  return null;
}
export function LinkForm({
  section,
  widget,
  artifactNames,
  issues,
  onChange,
}: LinkFormProps): ReactElement | null {
  const { t } = useTranslation();
  if (section !== "content") return null;
  const urlIssue = findIssue(issues, widget.id, FIELD_URL);
  return (
    <>
      <LabelField
        widgetId={widget.id}
        value={widget.label}
        artifactNames={artifactNames}
        issue={findIssue(issues, widget.id, FIELD_LABEL)}
        onChange={(label) =>
          onChange((w) => (w.kind === "link" ? { ...w, label } : w), `label:${widget.id}`)
        }
      />
      <div className="form-field">
        <span className="form-field__label">{t("miniapps.editor.linkUrl")}</span>
        <ArtifactRefInput
          value={widget.url}
          onChange={(url) =>
            onChange((w) => (w.kind === "link" ? { ...w, url } : w), `url:${widget.id}`)
          }
          artifactNames={artifactNames}
          invalid={urlIssue !== undefined}
          placeholder={t("miniapps.editor.linkUrlPlaceholder")}
          ariaLabel={t("miniapps.editor.linkUrl")}
        />
        <FieldHint issue={urlIssue} hint={t("miniapps.editor.linkUrlHint")} />
      </div>
    </>
  );
}
export function TextWidgetForm({
  section,
  widget,
  artifactNames,
  issues,
  onChange,
}: {
  section: WidgetFormSection;
  widget: Extract<MiniAppWidget, { kind: "text" }>;
  artifactNames: ReadonlyArray<string>;
  issues: ReadonlyArray<MiniAppValidationIssue>;
  onChange: (
    updater: (w: MiniAppWidget) => MiniAppWidget,
    historyKey?: string,
  ) => void;
}): ReactElement | null {
  const { t } = useTranslation();
  // A text widget has no status probe and no mapping — only content + style.
  if (section !== "content") return null;

  const contentIssue = findIssue(issues, widget.id, FIELD_TEXT_CONTENT);

  const updateStyle = (patch: Partial<TextStyle>, historyKey?: string): void => {
    onChange(
      (w) => (w.kind === "text" ? { ...w, style: { ...w.style, ...patch } } : w),
      historyKey,
    );
  };

  return (
    <>
      {/* `label` is the editor-internal name shown in the widget list/summary;
          it is NOT displayed on the panel — `content` is. The hint clarifies
          that distinction. */}
      <LabelField
        widgetId={widget.id}
        value={widget.label}
        artifactNames={artifactNames}
        issue={findIssue(issues, widget.id, FIELD_LABEL)}
        hint={t("miniapps.editor.textLabelHint")}
        onChange={(label) =>
          onChange(
            (w) => (w.kind === "text" ? { ...w, label } : w),
            `label:${widget.id}`,
          )
        }
      />
      <div className="form-field">
        <span className="form-field__label">
          {t("miniapps.editor.textContent")}
        </span>
        <ArtifactRefInput
          value={widget.content}
          onChange={(content) =>
            onChange(
              (w) => (w.kind === "text" ? { ...w, content } : w),
              `textContent:${widget.id}`,
            )
          }
          artifactNames={artifactNames}
          invalid={contentIssue !== undefined}
          multiline
          rows={2}
          placeholder={t("miniapps.editor.textContentPlaceholder")}
          ariaLabel={t("miniapps.editor.textContent")}
        />
        <FieldHint
          issue={contentIssue}
          hint={t("miniapps.editor.textContentHint")}
        />
      </div>

      <div className="ma-text-style-controls">
        <NumberField
          label={t("miniapps.editor.fontSize")}
          value={widget.style.fontSize}
          min={8}
          max={96}
          onChange={(fontSize) =>
            updateStyle({ fontSize }, `fontSize:${widget.id}`)
          }
        />

        {/* `<div>` + `aria-label`: the picker is a swatch group + input, not a
            single labelable control. */}
        <div className="form-field">
          <span className="form-field__label">
            {t("miniapps.editor.textColor")}
          </span>
          <TextColorPicker
            value={widget.style.color}
            onChange={(color) =>
              updateStyle({ color }, `textColor:${widget.id}`)
            }
          />
        </div>

        <div className="form-checkbox">
          <ToggleSwitch
            checked={widget.style.bold}
            onChange={(bold) => updateStyle({ bold })}
            ariaLabel={t("miniapps.editor.bold")}
          />
          <span>{t("miniapps.editor.bold")}</span>
        </div>

        <div className="form-checkbox">
          <ToggleSwitch
            checked={widget.style.italic}
            onChange={(italic) => updateStyle({ italic })}
            ariaLabel={t("miniapps.editor.italic")}
          />
          <span>{t("miniapps.editor.italic")}</span>
        </div>

        <div className="form-field">
          <span className="form-field__label">
            {t("miniapps.editor.align")}
          </span>
          <AlignSelector
            value={widget.style.align}
            onChange={(align) => updateStyle({ align }, `align:${widget.id}`)}
          />
        </div>
      </div>
    </>
  );
}



















