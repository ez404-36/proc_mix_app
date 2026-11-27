import { Dropdown } from "../../Dropdown";
import { ReactElement, ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { TextStyle, WidgetStyle } from "../../../types";
import { MiniAppValidationIssue } from "../../../utils/validateMiniApp";
import { ArtifactRefInput } from "../ArtifactRefInput";
import { NumberStepper } from "../../NumberStepper";
import { ButtonColorPicker } from "./colorPickers";
import { TEXT_ALIGNMENTS, WIDGET_STYLE_VARIANTS } from "./constants";

export function CollapsibleSection({
  title,
  defaultOpen = true,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  children: ReactNode;
}): ReactElement {
  const [open, setOpen] = useState<boolean>(defaultOpen);
  return (
    <div className="ma-properties__group">
      <button
        type="button"
        className="ma-properties__group-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span aria-hidden="true">{open ? "▾" : "▸"}</span>
        <span className="ma-editor__subform-title">{title}</span>
      </button>
      {open ? <div className="ma-properties__group-body">{children}</div> : null}
    </div>
  );
}
export function NumberField({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  /** Inclusive lower bound. Omitted for unbounded fields (slider range). */
  min?: number;
  /** Inclusive upper bound. Omitted for unbounded fields (the panel size). */
  max?: number;
  onChange: (value: number) => void;
}): ReactElement {
  const { t } = useTranslation();
  // Canonical numeric field: the shared NumberStepper (ghost +/− buttons,
  // hidden native spinners). `min`/`max` stay optional — the stepper treats
  // an omitted bound as unbounded, and typed NaN falls back to the floor
  // (or keeps the value when there is none), matching the old behaviour.
  // A `<div>`, not a `<label>`: the stepper renders `<button>`s, which a
  // wrapping `<label>` cannot contain cleanly.
  return (
    <div className="form-field">
      <span className="form-field__label">{label}</span>
      <NumberStepper
        value={value}
        min={min}
        max={max}
        ariaLabel={label}
        incrementLabel={t("common.increment")}
        decrementLabel={t("common.decrement")}
        onChange={onChange}
      />
    </div>
  );
}
export function FieldHint({
  issue,
  hint,
}: {
  issue: MiniAppValidationIssue | undefined;
  hint?: string;
}): ReactElement | null {
  const { t } = useTranslation();
  if (issue !== undefined) {
    return (
      <p className="form-hint ma-editor__field-error">
        {t(issue.messageKey, issue.params)}
      </p>
    );
  }
  if (hint === undefined) return null;
  return <p className="form-hint">{hint}</p>;
}
export function LabelField({
  value,
  artifactNames,
  issue,
  hint,
  onChange,
}: {
  /** Owning widget id. Unused by the markup, but kept in the prop list so a
   *  caller cannot forget to scope its history key. */
  widgetId: string;
  value: string;
  artifactNames: ReadonlyArray<string>;
  issue: MiniAppValidationIssue | undefined;
  /** Optional explanatory hint shown when the field is clean. */
  hint?: string;
  onChange: (value: string) => void;
}): ReactElement {
  const { t } = useTranslation();
  return (
    <div className="form-field">
      <span className="form-field__label">{t("miniapps.editor.label")}</span>
      <ArtifactRefInput
        value={value}
        onChange={onChange}
        artifactNames={artifactNames}
        invalid={issue !== undefined}
        placeholder={t("miniapps.editor.labelPlaceholder")}
        ariaLabel={t("miniapps.editor.label")}
      />
      <FieldHint issue={issue} hint={hint} />
    </div>
  );
}
export function TargetArtifactField({
  value,
  artifactNames,
  issue,
  onChange,
  optional = false,
}: {
  widgetId: string;
  value: string;
  artifactNames: ReadonlyArray<string>;
  issue: MiniAppValidationIssue | undefined;
  onChange: (value: string) => void;
  /** When set, an empty value is legal (self-storage): a "store in the
   *  slider" option is offered and the empty-state hint explains it. */
  optional?: boolean;
}): ReactElement {
  const { t } = useTranslation();
  // A picker, not a free-text input: the value MUST reference an artifact
  // widget on this panel, so offering the live artifact list removes the
  // whole class of typo-driven validation errors. The searchable dropdown
  // keeps panels with many artifacts navigable. A stale name carried by an
  // import still renders (the Dropdown falls back to the raw value as its
  // trigger text) and the validation issue below explains the fix.
  const options = optional
    ? [
        { value: "", label: t("miniapps.editor.targetArtifactNone") },
        ...artifactNames.map((name) => ({ value: name, label: name })),
      ]
    : artifactNames.map((name) => ({ value: name, label: name }));
  return (
    <div className="form-field">
      <span className="form-field__label">
        {t("miniapps.editor.targetArtifact")}
      </span>
      <Dropdown
        value={value}
        options={options}
        onChange={onChange}
        ariaLabel={t("miniapps.editor.targetArtifact")}
        searchable
        searchPlaceholder={t("miniapps.editor.targetArtifact")}
        placeholder={t("miniapps.editor.targetArtifactPlaceholder")}
        disabled={artifactNames.length === 0}
      />
      {/* The explanation (and, when the name is typed but does not match any
          artifact widget, the remediation) is shown even while the field is
          invalid — that is exactly when the author needs it. */}
      <FieldHint
        issue={issue}
        hint={
          optional && value.trim() === ""
            ? // Self-storage is the unconditional baseline — nothing to
              // explain about the default. The projection hint below only
              // appears when an artifact IS selected.
              undefined
            : artifactNames.length === 0
              ? t("miniapps.editor.targetArtifactNoArtifacts")
              : t("miniapps.editor.targetArtifactHint")
        }
      />
    </div>
  );
}
export function AlignSelector({
  value,
  onChange,
}: {
  value: TextStyle["align"];
  onChange: (align: TextStyle["align"]) => void;
}): ReactElement {
  const { t } = useTranslation();
  const labelKey: Record<TextStyle["align"], string> = {
    left: "miniapps.editor.alignLeft",
    center: "miniapps.editor.alignCenter",
    right: "miniapps.editor.alignRight",
  };
  return (
    <div
      className="ma-editor__align"
      role="group"
      aria-label={t("miniapps.editor.align")}
    >
      {TEXT_ALIGNMENTS.map((align) => {
        const selected = value === align;
        const label = t(labelKey[align]);
        return (
          <button
            key={align}
            type="button"
            className={`ma-editor__align-option${
              selected ? " is-selected" : ""
            }`}
            aria-pressed={selected}
            aria-label={label}
            title={label}
            onClick={() => onChange(align)}
          >
            {t(`miniapps.editor.alignGlyph.${align}`)}
          </button>
        );
      })}
    </div>
  );
}
export function WidgetVariantSelector({
  value,
  onChange,
}: {
  value: WidgetStyle["variant"];
  onChange: (variant: WidgetStyle["variant"]) => void;
}): ReactElement {
  const { t } = useTranslation();
  const labelKey: Record<WidgetStyle["variant"], string> = {
    fill: "miniapps.editor.styleVariantFill",
    outline: "miniapps.editor.styleVariantOutline",
  };
  return (
    <div
      className="ma-editor__align"
      role="group"
      aria-label={t("miniapps.editor.widgetStyle")}
    >
      {WIDGET_STYLE_VARIANTS.map((variant) => {
        const selected = value === variant;
        const label = t(labelKey[variant]);
        return (
          <button
            key={variant}
            type="button"
            className={`ma-editor__align-option${
              selected ? " is-selected" : ""
            }`}
            aria-pressed={selected}
            onClick={() => onChange(variant)}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}
export function WidgetStyleFields({
  style,
  widgetId,
  onChange,
}: {
  style: WidgetStyle | undefined;
  widgetId: string;
  onChange: (style: WidgetStyle | undefined, historyKey?: string) => void;
}): ReactElement {
  const { t } = useTranslation();
  const color = style?.color;
  const variant = style?.variant ?? "fill";

  const applyStyle = (
    patch: Partial<WidgetStyle>,
    historyKey?: string,
  ): void => {
    const next: WidgetStyle = { color, variant, ...patch };
    onChange(
      next.color === undefined && next.variant === "fill" ? undefined : next,
      historyKey,
    );
  };

  return (
    <div className="ma-editor__subform">
      <span className="ma-editor__subform-title">
        {t("miniapps.editor.widgetStyle")}
      </span>
      <div className="form-field">
        <span className="form-field__label">
          {t("miniapps.editor.widgetColor")}
        </span>
        <ButtonColorPicker
          value={color}
          onChange={(nextColor) =>
            applyStyle({ color: nextColor }, `widgetColor:${widgetId}`)
          }
        />
      </div>
      <div className="form-field">
        <span className="form-field__label">
          {t("miniapps.editor.widgetStyle")}
        </span>
        <WidgetVariantSelector
          value={variant}
          onChange={(nextVariant) =>
            applyStyle({ variant: nextVariant }, `widgetVariant:${widgetId}`)
          }
        />
      </div>
    </div>
  );
}







