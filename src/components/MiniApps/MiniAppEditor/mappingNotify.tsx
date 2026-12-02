import { Dropdown } from "../../Dropdown";
import { ReactElement, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { MiniAppWidget, StatusMapping } from "../../../types";
import { MiniAppValidationIssue, findIssue } from "../../../utils/validateMiniApp";
import { PlusIcon, TrashIcon } from "../../icons";
import { ToggleSwitch } from "../../ToggleSwitch";
import { ArtifactRefInput } from "../ArtifactRefInput";
import { RuleColorPicker } from "./colorPickers";
import { FieldHint } from "./fields";

export function NotifyEditor({
  notify,
  issues,
  widgetId,
  artifactNames,
  onChange,
}: {
  notify: Extract<MiniAppWidget, { kind: "status" }>["notify"];
  issues: ReadonlyArray<MiniAppValidationIssue>;
  widgetId: string;
  artifactNames: ReadonlyArray<string>;
  onChange: (
    notify: Extract<MiniAppWidget, { kind: "status" }>["notify"],
  ) => void;
}): ReactElement {
  const { t } = useTranslation();
  const enabled = notify !== undefined;
  const rules = notify?.rules ?? [];

  // Rows whose match is empty / whose regex fails, keyed by 0-based index —
  // the same per-row highlight contract `MappingEditor` uses (via the
  // validator's `notify.`-prefixed field paths).
  const invalidRuleRows = useMemo(() => {
    const rows = new Set<number>();
    for (const issue of issues) {
      if (issue.widgetId !== widgetId) continue;
      if (issue.field !== "notify.rules.match") continue;
      const index = Number.parseInt(issue.params?.index ?? "", 10);
      if (Number.isFinite(index)) rows.add(index - 1);
    }
    return rows;
  }, [issues, widgetId]);
  const invalidRegexRows = useMemo(() => {
    const rows = new Set<number>();
    for (const issue of issues) {
      if (issue.widgetId !== widgetId) continue;
      if (issue.field !== "notify.rules.regex") continue;
      const index = Number.parseInt(issue.params?.index ?? "", 10);
      if (Number.isFinite(index)) rows.add(index - 1);
    }
    return rows;
  }, [issues, widgetId]);

  const updateRule = (
    index: number,
    patch: Partial<{ match: string; matchMode: "exact" | "contains" | "regex" }>,
  ): void => {
    if (notify === undefined) return;
    const next = rules.map((rule, i) => (i === index ? { ...rule, ...patch } : rule));
    onChange({ ...notify, rules: next });
  };

  const removeRule = (index: number): void => {
    if (notify === undefined) return;
    onChange({ ...notify, rules: rules.filter((_, i) => i !== index) });
  };

  const addRule = (): void => {
    if (notify === undefined) return;
    onChange({
      ...notify,
      rules: [...rules, { match: "", matchMode: "exact" }],
    });
  };

  return (
    <>
      <div className="form-checkbox">
        <ToggleSwitch
          checked={enabled}
          onChange={(nextEnabled) => {
            if (nextEnabled) {
              onChange({
                rules: [{ match: "", matchMode: "exact" }],
                title: "",
                body: "",
              });
            } else {
              onChange(undefined);
            }
          }}
          ariaLabel={t("miniapps.editor.notify.enable")}
        />
        <span>{t("miniapps.editor.notify.enable")}</span>
      </div>

      {notify !== undefined ? (
        <div className="ma-editor__rules">
          <span className="form-field__label">{t("miniapps.editor.rules")}</span>
          <p className="form-hint">{t("miniapps.editor.notify.rulesHint")}</p>
          {rules.map((rule, index) => {
            const matchMode = rule.matchMode ?? "exact";
            const regexInvalid = invalidRegexRows.has(index);
            return (
              <div className="ma-editor__rule-row" key={index}>
                <div className="ma-editor__rule">
                  <Dropdown
                    value={matchMode}
                    options={[
                      {
                        value: "exact",
                        label: t("miniapps.editor.matchModeExact"),
                        description: t("miniapps.editor.matchModeHint.exact"),
                      },
                      {
                        value: "contains",
                        label: t("miniapps.editor.matchModeContains"),
                        description: t("miniapps.editor.matchModeHint.contains"),
                      },
                      {
                        value: "regex",
                        label: t("miniapps.editor.matchModeRegex"),
                        description: t("miniapps.editor.matchModeHint.regex"),
                      },
                    ]}
                    onChange={(mode) =>
                      updateRule(
                        index,
                        { matchMode: mode as "exact" | "contains" | "regex" },
                      )
                    }
                    ariaLabel={t("miniapps.editor.matchMode")}
                    className="ma-editor__match-mode"
                  />
                  <input
                    className={`input${
                      invalidRuleRows.has(index) || regexInvalid
                        ? " input--error"
                        : ""
                    }`}
                    type="text"
                    value={rule.match}
                    aria-invalid={invalidRuleRows.has(index) || regexInvalid}
                    placeholder={t(
                      `miniapps.editor.ruleMatchPlaceholder.${matchMode}`,
                    )}
                    aria-label={t("miniapps.editor.ruleMatch")}
                    onChange={(e) => updateRule(index, { match: e.target.value })}
                  />
                  <button
                    type="button"
                    className="btn btn--danger btn--icon"
                    onClick={() => removeRule(index)}
                    aria-label={t("miniapps.editor.removeRule")}
                    title={t("miniapps.editor.removeRule")}
                  >
                    <TrashIcon />
                  </button>
                </div>
                {regexInvalid ? (
                  <p className="form-hint ma-editor__field-error">
                    {t("miniapps.editor.validation.invalidRegex", {
                      index: index + 1,
                    })}
                  </p>
                ) : null}
              </div>
            );
          })}
          <button type="button" className="btn btn--ghost" onClick={addRule}>
            <PlusIcon />
            {t("miniapps.editor.addRule")}
          </button>

          <div className="form-field">
            <span className="form-field__label">
              {t("miniapps.editor.notify.title")}
            </span>
            <ArtifactRefInput
              value={notify.title}
              onChange={(title) => onChange({ ...notify, title })}
              artifactNames={artifactNames}
              invalid={
                findIssue(issues, widgetId, "notify.title") !== undefined
              }
              placeholder={t("miniapps.editor.notify.titlePlaceholder")}
              ariaLabel={t("miniapps.editor.notify.title")}
            />
            <FieldHint
              issue={findIssue(issues, widgetId, "notify.title")}
            />
          </div>
          <div className="form-field">
            <span className="form-field__label">
              {t("miniapps.editor.notify.body")}
            </span>
            <ArtifactRefInput
              value={notify.body}
              onChange={(body) => onChange({ ...notify, body })}
              artifactNames={artifactNames}
              invalid={findIssue(issues, widgetId, "notify.body") !== undefined}
              multiline
              rows={2}
              placeholder={t("miniapps.editor.notify.bodyPlaceholder")}
              ariaLabel={t("miniapps.editor.notify.body")}
            />
            <FieldHint issue={findIssue(issues, widgetId, "notify.body")} />
          </div>
          <p className="form-hint">{t("miniapps.editor.notify.dedupHint")}</p>
        </div>
      ) : null}
    </>
  );
}
export function MappingEditor({
  mapping,
  issues,
  widgetId,
  artifactNames,
  onChange,
}: {
  mapping: StatusMapping;
  issues: ReadonlyArray<MiniAppValidationIssue>;
  widgetId: string;
  /** Referenceable `${name}` values for the live threshold variable. */
  artifactNames: ReadonlyArray<string>;
  onChange: (mapping: StatusMapping, historyKey?: string) => void;
}): ReactElement {
  const { t } = useTranslation();
  const rules = mapping.rules ?? [];
  // Every empty-`match` rule produces its own issue, carrying the 1-based row
  // index — so the right row is highlighted rather than all of them.
  const invalidRuleRows = useMemo(() => {
    const rows = new Set<number>();
    for (const issue of issues) {
      if (issue.widgetId !== widgetId) continue;
      if (issue.field !== "mapping.rules.match") continue;
      const index = Number.parseInt(issue.params?.index ?? "", 10);
      if (Number.isFinite(index)) rows.add(index - 1);
    }
    return rows;
  }, [issues, widgetId]);

  // Rows whose `matchMode` is `"regex"` and whose `match` fails to compile —
  // reported the same way as an empty-match issue (own Set, keyed by row).
  const invalidRegexRows = useMemo(() => {
    const rows = new Set<number>();
    for (const issue of issues) {
      if (issue.widgetId !== widgetId) continue;
      if (issue.field !== "mapping.rules.regex") continue;
      const index = Number.parseInt(issue.params?.index ?? "", 10);
      if (Number.isFinite(index)) rows.add(index - 1);
    }
    return rows;
  }, [issues, widgetId]);

  const updateRule = (
    index: number,
    patch: Partial<{
      match: string;
      label: string;
      color?: string;
      matchMode: "exact" | "contains" | "regex";
    }>,
    historyKey?: string,
  ): void => {
    const next = rules.map((rule, i) =>
      i === index ? { ...rule, ...patch } : rule,
    );
    onChange({ ...mapping, rules: next }, historyKey);
  };

  const removeRule = (index: number): void => {
    onChange({ ...mapping, rules: rules.filter((_, i) => i !== index) });
  };

  const addRule = (): void => {
    onChange({
      ...mapping,
      rules: [...rules, { match: "", label: "", matchMode: "exact" }],
    });
  };

  // --- numeric mode: threshold bands ---------------------------------------
  const thresholds = mapping.numericThresholds ?? [];
  const invalidThresholdRows = useMemo(() => {
    const rows = new Set<number>();
    for (const issue of issues) {
      if (issue.widgetId !== widgetId) continue;
      if (issue.field !== "mapping.numericThresholds.from") continue;
      const index = Number.parseInt(issue.params?.index ?? "", 10);
      if (Number.isFinite(index)) rows.add(index - 1);
    }
    return rows;
  }, [issues, widgetId]);
  // Rows whose `fromVariable` names no artifact / value widget on the panel
  // — the band would silently fall back to the static `from` forever.
  const invalidThresholdVariableRows = useMemo(() => {
    const rows = new Set<number>();
    for (const issue of issues) {
      if (issue.widgetId !== widgetId) continue;
      if (issue.field !== "mapping.numericThresholds.fromVariable") continue;
      const index = Number.parseInt(issue.params?.index ?? "", 10);
      if (Number.isFinite(index)) rows.add(index - 1);
    }
    return rows;
  }, [issues, widgetId]);

  const updateThreshold = (
    index: number,
    patch: Partial<{ from: number; fromVariable?: string; color?: string }>,
    historyKey?: string,
  ): void => {
    const next = thresholds.map((threshold, i) =>
      i === index ? { ...threshold, ...patch } : threshold,
    );
    onChange({ ...mapping, numericThresholds: next }, historyKey);
  };

  const removeThreshold = (index: number): void => {
    onChange({
      ...mapping,
      numericThresholds: thresholds.filter((_, i) => i !== index),
    });
  };

  const addThreshold = (): void => {
    onChange({
      ...mapping,
      mode: "numeric",
      numericThresholds: [
        ...thresholds,
        { from: 80, color: "var(--color-danger)" },
      ],
    });
  };

  return (
    <div className="form-field">
      <div className="ma-editor__row">
        <label className="form-field">
          <span className="form-field__label">{t("miniapps.editor.field")}</span>
          <input
            className="input"
            type="text"
            value={mapping.field ?? ""}
            placeholder={t("miniapps.editor.fieldPlaceholder")}
            onChange={(e) =>
              onChange(
                { ...mapping, field: e.target.value || undefined },
                `mappingField:${widgetId}`,
              )
            }
          />
        </label>
        {/* `<div>` around a `Dropdown` — a `<label>` cannot label the
            `<button aria-haspopup>` it renders. */}
        <div className="form-field">
          <span className="form-field__label">
            {t("miniapps.editor.mode.label")}
          </span>
          <Dropdown
            value={mapping.mode}
            options={[
              { value: "raw", label: t("miniapps.editor.mode.raw") },
              { value: "mapped", label: t("miniapps.editor.mode.mapped") },
              { value: "numeric", label: t("miniapps.editor.mode.numeric") },
            ]}
            onChange={(mode) =>
              onChange({ ...mapping, mode: mode as StatusMapping["mode"] })
            }
            ariaLabel={t("miniapps.editor.mode.label")}
          />
          {/* The numeric hint lives inside the bands table below — showing
              the raw/mapped text under the dropdown while numeric is active
              would describe the wrong UI. */}
          {mapping.mode !== "numeric" ? (
            <p className="form-hint">{t("miniapps.editor.mode.hint")}</p>
          ) : null}
        </div>
      </div>

      {mapping.mode === "mapped" ? (
        <div className="ma-editor__rules">
          <span className="form-field__label">{t("miniapps.editor.rules")}</span>
          <p className="form-hint">{t("miniapps.editor.rulesHint")}</p>
          {rules.length === 0 ? (
            <p className="form-hint">{t("miniapps.editor.rulesEmpty")}</p>
          ) : null}
          {rules.map((rule, index) => {
            const matchMode = rule.matchMode ?? "exact";
            const regexInvalid = invalidRegexRows.has(index);
            return (
              <div className="ma-editor__rule-row" key={index}>
                <div
                  className="ma-editor__rule"
                  title={t(`miniapps.editor.matchModeHint.${matchMode}`)}
                >
                  <Dropdown
                    value={matchMode}
                    options={[
                      {
                        value: "exact",
                        label: t("miniapps.editor.matchModeExact"),
                        description: t("miniapps.editor.matchModeHint.exact"),
                      },
                      {
                        value: "contains",
                        label: t("miniapps.editor.matchModeContains"),
                        description: t(
                          "miniapps.editor.matchModeHint.contains",
                        ),
                      },
                      {
                        value: "regex",
                        label: t("miniapps.editor.matchModeRegex"),
                        description: t("miniapps.editor.matchModeHint.regex"),
                      },
                    ]}
                    onChange={(mode) =>
                      updateRule(
                        index,
                        { matchMode: mode as "exact" | "contains" | "regex" },
                        `ruleMatchMode:${widgetId}:${index}`,
                      )
                    }
                    ariaLabel={t("miniapps.editor.matchMode")}
                    className="ma-editor__match-mode"
                  />
                  <input
                    className={`input${
                      invalidRuleRows.has(index) || regexInvalid
                        ? " input--error"
                        : ""
                    }`}
                    type="text"
                    value={rule.match}
                    aria-invalid={invalidRuleRows.has(index) || regexInvalid}
                    placeholder={t(
                      `miniapps.editor.ruleMatchPlaceholder.${matchMode}`,
                    )}
                    aria-label={t("miniapps.editor.ruleMatch")}
                    onChange={(e) =>
                      updateRule(
                        index,
                        { match: e.target.value },
                        `ruleMatch:${widgetId}:${index}`,
                      )
                    }
                  />
                  <input
                    className="input"
                    type="text"
                    value={rule.label}
                    placeholder={t("miniapps.editor.ruleLabelPlaceholder")}
                    aria-label={t("miniapps.editor.ruleLabel")}
                    onChange={(e) =>
                      updateRule(
                        index,
                        { label: e.target.value },
                        `ruleLabel:${widgetId}:${index}`,
                      )
                    }
                  />
                  <RuleColorPicker
                    value={rule.color ?? ""}
                    onChange={(color) =>
                      updateRule(
                        index,
                        { color },
                        `ruleColor:${widgetId}:${index}`,
                      )
                    }
                  />
                  <button
                    type="button"
                    className="btn btn--danger btn--icon"
                    onClick={() => removeRule(index)}
                    aria-label={t("miniapps.editor.removeRule")}
                    title={t("miniapps.editor.removeRule")}
                  >
                    <TrashIcon />
                  </button>
                </div>
                {regexInvalid ? (
                  <p className="form-hint ma-editor__field-error">
                    {t("miniapps.editor.validation.invalidRegex", {
                      index: index + 1,
                    })}
                  </p>
                ) : null}
              </div>
            );
          })}
          <button type="button" className="btn btn--ghost" onClick={addRule}>
            <PlusIcon />
            {t("miniapps.editor.addRule")}
          </button>
        </div>
      ) : null}
      {mapping.mode === "numeric" ? (
        <div className="ma-editor__rules">
          <span className="form-field__label">
            {t("miniapps.editor.thresholds")}
          </span>
          <p className="form-hint">{t("miniapps.editor.mode.numericHint")}</p>
          {thresholds.length === 0 ? (
            <p className="form-hint">{t("miniapps.editor.thresholdsEmpty")}</p>
          ) : null}
          {thresholds.map((threshold, index) => {
            const fromInvalid = invalidThresholdRows.has(index);
            return (
              <div className="ma-editor__rule-row" key={index}>
                <div className="ma-editor__rule">
                  <input
                    className={`input${fromInvalid ? " input--error" : ""}`}
                    type="number"
                    value={Number.isFinite(threshold.from) ? threshold.from : ""}
                    aria-invalid={fromInvalid}
                    placeholder={t("miniapps.editor.thresholdFrom")}
                    aria-label={t("miniapps.editor.thresholdFrom")}
                    onChange={(e) => {
                      const parsed = Number.parseFloat(e.target.value);
                      updateThreshold(
                        index,
                        { from: Number.isFinite(parsed) ? parsed : Number.NaN },
                        `thresholdFrom:${widgetId}:${index}`,
                      );
                    }}
                  />
                  <input
                    className={`input${
                      invalidThresholdVariableRows.has(index)
                        ? " input--error"
                        : ""
                    }`}
                    type="text"
                    value={threshold.fromVariable ?? ""}
                    aria-invalid={invalidThresholdVariableRows.has(index)}
                    placeholder={t("miniapps.editor.thresholdFromVariable")}
                    aria-label={t("miniapps.editor.thresholdFromVariable")}
                    list={`ma-threshold-vars-${widgetId}`}
                    onChange={(e) =>
                      updateThreshold(
                        index,
                        { fromVariable: e.target.value || undefined },
                        `thresholdFromVariable:${widgetId}:${index}`,
                      )
                    }
                  />
                  <RuleColorPicker
                    value={threshold.color ?? ""}
                    onChange={(color) =>
                      updateThreshold(
                        index,
                        { color },
                        `thresholdColor:${widgetId}:${index}`,
                      )
                    }
                  />
                  <button
                    type="button"
                    className="btn btn--danger btn--icon"
                    onClick={() => removeThreshold(index)}
                    aria-label={t("miniapps.editor.removeThreshold")}
                    title={t("miniapps.editor.removeThreshold")}
                  >
                    <TrashIcon />
                  </button>
                </div>
                {fromInvalid ? (
                  <p className="form-hint ma-editor__field-error">
                    {t("miniapps.editor.validation.thresholdFromRequired", {
                      index: index + 1,
                    })}
                  </p>
                ) : null}
                {invalidThresholdVariableRows.has(index) ? (
                  <p className="form-hint ma-editor__field-error">
                    {t(
                      "miniapps.editor.validation.thresholdFromVariableUnknown",
                      { index: index + 1 },
                    )}
                  </p>
                ) : null}
              </div>
            );
          })}
          <datalist id={`ma-threshold-vars-${widgetId}`}>
            {artifactNames.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
          <button type="button" className="btn btn--ghost" onClick={addThreshold}>
            <PlusIcon />
            {t("miniapps.editor.addThreshold")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

