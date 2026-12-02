import { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { RULE_COLOR_SWATCHES, TEXT_COLOR_SWATCHES } from "./constants";

export function WidgetColorPicker({
  value,
  swatches,
  groupLabel,
  defaultLabel,
  swatchLabel,
  customLabel,
  onChange,
}: {
  /** The current colour, or `undefined` for the theme default. */
  value: string | undefined;
  swatches: ReadonlyArray<{ value: string; i18nKey: string }>;
  /** `aria-label` for the swatch row's `role="group"`. */
  groupLabel: string;
  /** Label for the "clear colour" swatch. */
  defaultLabel: string;
  /** Resolves a swatch's `i18nKey` to its displayed/aria label. */
  swatchLabel: (i18nKey: string) => string;
  /** `aria-label` for the free-text custom-colour input. */
  customLabel: string;
  onChange: (color: string | undefined) => void;
}): ReactElement {
  const { t } = useTranslation();
  return (
    <div className="ma-editor__rule-color">
      <div className="ma-editor__swatches" role="group" aria-label={groupLabel}>
        <button
          type="button"
          className={`ma-editor__swatch ma-editor__swatch--default${
            value === undefined ? " is-selected" : ""
          }`}
          aria-pressed={value === undefined}
          aria-label={defaultLabel}
          title={defaultLabel}
          onClick={() => onChange(undefined)}
        />
        {swatches.map((swatch) => {
          const label = swatchLabel(swatch.i18nKey);
          const selected = value === swatch.value;
          return (
            <button
              key={swatch.i18nKey}
              type="button"
              className={`ma-editor__swatch${selected ? " is-selected" : ""}`}
              // The swatch's fill IS the value being chosen — a genuinely
              // dynamic style, and always a token reference here.
              style={{ backgroundColor: swatch.value }}
              aria-pressed={selected}
              aria-label={label}
              title={label}
              onClick={() => onChange(selected ? undefined : swatch.value)}
            />
          );
        })}
      </div>
      <input
        className="input ma-editor__rule-color-input"
        type="text"
        value={value ?? ""}
        aria-label={customLabel}
        placeholder={t("miniapps.editor.ruleColorPlaceholder")}
        onChange={(e) => onChange(e.target.value || undefined)}
      />
    </div>
  );
}
export function TextColorPicker({
  value,
  onChange,
}: {
  /** The current colour, or `undefined` for the theme default. */
  value: string | undefined;
  onChange: (color: string | undefined) => void;
}): ReactElement {
  const { t } = useTranslation();
  return (
    <WidgetColorPicker
      value={value}
      swatches={TEXT_COLOR_SWATCHES}
      groupLabel={t("miniapps.editor.textColor")}
      defaultLabel={t("miniapps.editor.textColorDefault")}
      swatchLabel={(i18nKey) => t(`miniapps.editor.textColorSwatch.${i18nKey}`)}
      customLabel={t("miniapps.editor.textColorCustom")}
      onChange={onChange}
    />
  );
}
export function ButtonColorPicker({
  value,
  onChange,
}: {
  /** The current colour, or `undefined` for the theme default (`--app-color-run`). */
  value: string | undefined;
  onChange: (color: string | undefined) => void;
}): ReactElement {
  const { t } = useTranslation();
  return (
    <WidgetColorPicker
      value={value}
      swatches={RULE_COLOR_SWATCHES}
      groupLabel={t("miniapps.editor.widgetColor")}
      defaultLabel={t("miniapps.editor.widgetColorDefault")}
      swatchLabel={(i18nKey) => t(`miniapps.editor.ruleColorSwatch.${i18nKey}`)}
      customLabel={t("miniapps.editor.ruleColorCustom")}
      onChange={onChange}
    />
  );
}
export function RuleColorPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (color: string | undefined) => void;
}): ReactElement {
  const { t } = useTranslation();
  return (
    <div className="ma-editor__rule-color">
      <div
        className="ma-editor__swatches"
        role="group"
        aria-label={t("miniapps.editor.ruleColor")}
      >
        {RULE_COLOR_SWATCHES.map((swatch) => {
          const label = t(`miniapps.editor.ruleColorSwatch.${swatch.i18nKey}`);
          const selected = value === swatch.value;
          return (
            <button
              key={swatch.i18nKey}
              type="button"
              className={`ma-editor__swatch${selected ? " is-selected" : ""}`}
              // The swatch's fill IS the value being chosen — a genuinely
              // dynamic style, and always a token reference here.
              style={{ backgroundColor: swatch.value }}
              aria-pressed={selected}
              aria-label={label}
              title={label}
              onClick={() => onChange(selected ? undefined : swatch.value)}
            />
          );
        })}
      </div>
      <input
        className="input ma-editor__rule-color-input"
        type="text"
        value={value}
        aria-label={t("miniapps.editor.ruleColorCustom")}
        placeholder={t("miniapps.editor.ruleColorPlaceholder")}
        onChange={(e) => onChange(e.target.value || undefined)}
      />
    </div>
  );
}



