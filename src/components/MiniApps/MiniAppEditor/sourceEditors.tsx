import { Dropdown } from "../../Dropdown";
import { ReactElement, useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  StatusResult,
  applyStatusMapping,
  resolveNumericThresholdVariables,
} from "../../../services/miniappStatusPoller";
import { MiniAppAction, MiniAppHttpSpec, Shell, StatusMapping, StatusSource } from "../../../types";
import { StatusProbeResultRecord, runStatusProbe } from "../../../utils/miniappRepository";
import { MiniAppValidationIssue, findIssue } from "../../../utils/validateMiniApp";
import { DropdownOption } from "../../Dropdown";
import { InfoIcon, RunIcon, SpinnerIcon, StatusCheckIcon, StatusCrossIcon } from "../../icons";
import { ToggleSwitch } from "../../ToggleSwitch";
import { NumberStepper } from "../../NumberStepper";
import { ArtifactRefInput } from "../ArtifactRefInput";
import { HTTP_METHOD_OPTIONS, SHELL_OPTIONS, envToText, textToEnv } from "./constants";
import { FieldHint } from "./fields";

export interface StatusConfigFieldsProps {
  source: StatusSource;
  intervalMs: number;
  /**
   * The panel's initial `${name}` values (artifacts + value widgets, via
   * `widgetDefaultValues`). The tester substitutes them into the probe the
   * same way the runner will, so a probe referencing `${threshold}` behaves
   * in the editor exactly as it will at run time instead of failing with a
   * missing-variable error.
   */
  probeValues: Readonly<Record<string, string>>;
  /**
   * Optional mapping for the "Test probe now" live preview. Status-backed
   * widgets pass their mapping; the `table` widget omits it (it has none —
   * the probe output is consumed line-by-line) and the tester then shows
   * only the raw output, without a "mapped to" badge that would imply rules
   * that do not exist.
   */
  mapping?: StatusMapping;
  commandOptions: ReadonlyArray<DropdownOption>;
  artifactNames: ReadonlyArray<string>;
  issues: ReadonlyArray<MiniAppValidationIssue>;
  widgetId: string;
  onSource: (source: StatusSource, historyKey?: string) => void;
  onIntervalMs: (intervalMs: number) => void;
}
export function StatusConfigFields({
  source,
  intervalMs,
  mapping,
  probeValues,
  commandOptions,
  artifactNames,
  issues,
  widgetId,
  onSource,
  onIntervalMs,
}: StatusConfigFieldsProps): ReactElement {
  const { t } = useTranslation();
  return (
    <div className="ma-editor__subform">
      <StatusSourceEditor
        source={source}
        commandOptions={commandOptions}
        artifactNames={artifactNames}
        issues={issues}
        widgetId={widgetId}
        onChange={onSource}
      />

      <StatusProbeTester
        source={source}
        mapping={mapping}
        variableValues={probeValues}
      />

      {/* `<div class="form-field">` + `aria-label`, not a `<label>`: the
          field carries a `<p class="form-hint">`, and a `<p>` inside a
          `<label>` is invalid HTML. Mirrors `ScheduleForm`. */}
      <div className="form-field">
        <span className="form-field__label">
          {t("miniapps.editor.intervalMs")}
        </span>
        <NumberStepper
          min={1000}
          step={500}
          value={intervalMs}
          ariaLabel={t("miniapps.editor.intervalMs")}
          incrementLabel={t("common.increment")}
          decrementLabel={t("common.decrement")}
          onChange={onIntervalMs}
        />
        <p className="form-hint">{t("miniapps.editor.intervalMsHint")}</p>
      </div>
    </div>
  );
}
export function StatusProbeTester({
  source,
  mapping,
  variableValues,
}: {
  source: StatusSource;
  mapping?: StatusMapping;
  variableValues: Readonly<Record<string, string>>;
}): ReactElement {
  const { t } = useTranslation();
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<StatusProbeResultRecord | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runProbe = useCallback((): void => {
    setRunning(true);
    setError(null);
    void (async (): Promise<void> => {
      try {
        const probeResult = await runStatusProbe(source, variableValues);
        setResult(probeResult);
      } catch (err) {
        setResult(null);
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setRunning(false);
      }
    })();
  }, [source, variableValues]);

  const preview = useMemo(() => {
    if (result === null || mapping === undefined) return null;
    // Mirror the poller: numeric thresholds may reference a live variable
    // (`fromVariable`) — resolve it against the SAME default values the
    // probe just ran with.
    const effectiveMapping: StatusMapping =
      mapping.mode === "numeric"
        ? {
            ...mapping,
            numericThresholds: resolveNumericThresholdVariables(
              mapping.numericThresholds,
              variableValues,
            ) as StatusMapping["numericThresholds"],
          }
        : mapping;
    return applyStatusMapping(result, effectiveMapping);
  }, [result, mapping, variableValues]);

  return (
    <div className="form-field">
      <button
        type="button"
        className="btn btn--ghost"
        onClick={runProbe}
        disabled={running}
      >
        {running ? <SpinnerIcon /> : <RunIcon />}
        {t("miniapps.editor.testProbe")}
      </button>
      <p className="form-hint">{t("miniapps.editor.testProbeHint")}</p>

      {error !== null ? (
        <div className="ma-editor__probe-result ma-editor__probe-result--error">
          <StatusCrossIcon />
          <span>{error}</span>
        </div>
      ) : null}

      {result !== null ? (
        <div className="ma-editor__probe-result">
          <span className="form-field__label">
            {t("miniapps.editor.testProbeRawOutput")}
          </span>
          <pre className="ma-editor__probe-output">
            {result.stdoutTail ?? ""}
          </pre>
          {preview !== null ? (
            <div className="ma-editor__probe-preview">
              <span className="form-field__label">
                {t("miniapps.editor.testProbePreview")}
              </span>
              <ProbePreviewBadge result={preview} />
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
export function ProbePreviewBadge({ result }: { result: StatusResult }): ReactElement {
  const { t } = useTranslation();
  switch (result.state) {
    case "error":
      return (
        <span
          className="ma-editor__probe-badge ma-editor__probe-badge--error"
          title={result.detail}
        >
          <StatusCrossIcon />
          <span>{t(result.messageKey, result.params ?? {})}</span>
        </span>
      );
    case "ok":
      return (
        <span
          className="ma-editor__probe-badge ma-editor__probe-badge--ok"
          style={result.color !== undefined ? { color: result.color } : undefined}
        >
          <StatusCheckIcon />
          <span>{result.label}</span>
        </span>
      );
    case "unmatched":
      return (
        <span
          className="ma-editor__probe-badge ma-editor__probe-badge--unmatched"
          title={result.rawString}
        >
          <InfoIcon />
          <span>
            {result.messageKey !== undefined ? t(result.messageKey) : result.label}
          </span>
        </span>
      );
    default:
      return <span className="ma-editor__probe-badge" />;
  }
}
export function HttpSpecFields({
  spec,
  artifactNames,
  issues,
  widgetId,
  fieldPrefix,
  onChange,
}: {
  spec: MiniAppHttpSpec;
  artifactNames: ReadonlyArray<string>;
  issues: ReadonlyArray<MiniAppValidationIssue>;
  widgetId: string;
  /** Field-path prefix used by the validator (`source` / `action` / …). */
  fieldPrefix: string;
  onChange: (spec: MiniAppHttpSpec, historyKey?: string) => void;
}): ReactElement {
  const { t } = useTranslation();
  const urlIssue = findIssue(issues, widgetId, `${fieldPrefix}.url`);
  const headersIssue = findIssue(issues, widgetId, `${fieldPrefix}.headers`);
  const bodyIssue = findIssue(issues, widgetId, `${fieldPrefix}.body`);

  return (
    <>
      <div className="form-field">
        <span className="form-field__label">
          {t("miniapps.editor.httpUrl")}
        </span>
        <ArtifactRefInput
          value={spec.url}
          onChange={(url) => onChange({ ...spec, url }, `${fieldPrefix}Url:${widgetId}`)}
          artifactNames={artifactNames}
          invalid={urlIssue !== undefined}
          placeholder={t("miniapps.editor.httpUrlPlaceholder")}
          ariaLabel={t("miniapps.editor.httpUrl")}
        />
        <FieldHint issue={urlIssue} />
      </div>

      {/* `<div>` around a `Dropdown` — a `<label>` cannot label the
          `<button aria-haspopup>` it renders. */}
      <div className="form-field">
        <span className="form-field__label">
          {t("miniapps.editor.httpMethod")}
        </span>
        <Dropdown
          value={spec.method}
          options={HTTP_METHOD_OPTIONS}
          onChange={(method) =>
            onChange({ ...spec, method: method as MiniAppHttpSpec["method"] })
          }
          ariaLabel={t("miniapps.editor.httpMethod")}
        />
      </div>

      {/* Headers reuse the env KEY=VALUE textarea pattern (`envToText` /
          `textToEnv`); only the VALUES are substituted on the Rust side —
          the same keys-are-literal convention env has. */}
      <div className="form-field">
        <span className="form-field__label">
          {t("miniapps.editor.httpHeaders")}
        </span>
        <textarea
          className={`input${headersIssue !== undefined ? " input--error" : ""}`}
          rows={2}
          value={envToText(spec.headers)}
          aria-label={t("miniapps.editor.httpHeaders")}
          aria-invalid={headersIssue !== undefined}
          placeholder={t("miniapps.editor.httpHeadersPlaceholder")}
          onChange={(e) =>
            onChange(
              { ...spec, headers: textToEnv(e.target.value) },
              `${fieldPrefix}Headers:${widgetId}`,
            )
          }
        />
        <FieldHint
          issue={headersIssue}
          hint={t("miniapps.editor.httpHeadersHint")}
        />
      </div>

      {spec.method === "POST" ? (
        <div className="form-field">
          <span className="form-field__label">
            {t("miniapps.editor.httpBody")}
          </span>
          <ArtifactRefInput
            value={spec.body ?? ""}
            onChange={(body) =>
              onChange(
                { ...spec, body: body === "" ? undefined : body },
                `${fieldPrefix}Body:${widgetId}`,
              )
            }
            artifactNames={artifactNames}
            invalid={bodyIssue !== undefined}
            multiline
            rows={3}
            placeholder={t("miniapps.editor.httpBodyPlaceholder")}
            ariaLabel={t("miniapps.editor.httpBody")}
          />
          <FieldHint
            issue={bodyIssue}
            hint={t("miniapps.editor.httpBodyHint")}
          />
        </div>
      ) : null}
    </>
  );
}
export function StatusSourceEditor({
  source,
  commandOptions,
  artifactNames,
  issues,
  widgetId,
  onChange,
}: {
  source: StatusSource;
  commandOptions: ReadonlyArray<DropdownOption>;
  artifactNames: ReadonlyArray<string>;
  issues: ReadonlyArray<MiniAppValidationIssue>;
  widgetId: string;
  onChange: (source: StatusSource, historyKey?: string) => void;
}): ReactElement {
  const { t } = useTranslation();

  // The branch the user is NOT currently editing, kept alive so flipping the
  // type dropdown to look at the other option and flipping back restores the
  // script (or the selected command) instead of handing back a blank form.
  // There is no undo in this editor, so a destructive switch is unrecoverable.
  const [stashedCommandRef, setStashedCommandRef] = useState<
    Extract<StatusSource, { kind: "commandRef" }> | null
  >(source.kind === "commandRef" ? source : null);
  const [stashedInline, setStashedInline] = useState<
    Extract<StatusSource, { kind: "inline" }> | null
  >(source.kind === "inline" ? source : null);
  const [stashedHttp, setStashedHttp] = useState<
    Extract<StatusSource, { kind: "http" }> | null
  >(source.kind === "http" ? source : null);

  const commandIdIssue = findIssue(issues, widgetId, "source.commandId");
  const scriptIssue = findIssue(issues, widgetId, "source.script");

  const options: ReadonlyArray<DropdownOption> = [
    {
      value: "commandRef",
      label: t("miniapps.editor.actionType.commandRef"),
    },
    {
      value: "inline",
      label: t("miniapps.editor.actionType.inline"),
    },
    {
      value: "http",
      label: t("miniapps.editor.actionType.http"),
    },
    {
      value: "self",
      label: t("miniapps.editor.actionType.self"),
    },
  ];

  const emit = (next: StatusSource, historyKey?: string): void => {
    if (next.kind === "commandRef") {
      setStashedCommandRef(next);
    } else if (next.kind === "inline") {
      setStashedInline(next);
    } else if (next.kind === "http") {
      setStashedHttp(next);
    }
    onChange(next, historyKey);
  };

  return (
    <div className="form-field">
      <span className="form-field__label">{t("miniapps.editor.source")}</span>
      <Dropdown
        value={source.kind}
        options={options}
        onChange={(kind) => {
          if (kind === source.kind) return;
          // Stash the branch the user is LEAVING so it survives the round
          // trip (same contract as the commandRef/inline pair below).
          if (source.kind === "commandRef") {
            setStashedCommandRef(source);
          } else if (source.kind === "inline") {
            setStashedInline(source);
          } else if (source.kind === "http") {
            setStashedHttp(source);
          }
          if (kind === "commandRef") {
            onChange(
              stashedCommandRef ?? { kind: "commandRef", commandId: "" },
            );
          } else if (kind === "inline") {
            onChange(stashedInline ?? { kind: "inline", script: "" });
          } else if (kind === "self") {
            onChange({ kind: "self" });
          } else {
            onChange(
              stashedHttp ?? { kind: "http", url: "", method: "GET" },
            );
          }
        }}
        ariaLabel={t("miniapps.editor.source")}
      />

      {source.kind === "commandRef" ? (
        <>
          <Dropdown
            value={source.commandId}
            options={commandOptions}
            onChange={(commandId) => emit({ kind: "commandRef", commandId })}
            ariaLabel={t("miniapps.editor.selectCommand")}
          />
          <FieldHint issue={commandIdIssue} />
        </>
      ) : source.kind === "inline" ? (
        <>
          <div className="form-field">
            <span className="form-field__label">
              {t("miniapps.editor.inlineScript")}
            </span>
            <ArtifactRefInput
              value={source.script}
              onChange={(script) =>
                emit({ ...source, script }, `sourceScript:${widgetId}`)
              }
              artifactNames={artifactNames}
              invalid={scriptIssue !== undefined}
              multiline
              shellSyntax
              rows={3}
              placeholder={t("miniapps.editor.scriptPlaceholder")}
              ariaLabel={t("miniapps.editor.inlineScript")}
            />
            <FieldHint
              issue={scriptIssue}
              hint={t("miniapps.editor.statusScriptHint")}
            />
          </div>
          {/* `<div>` around a `Dropdown` — a `<label>` cannot label the
              `<button aria-haspopup>` it renders. */}
          <div className="form-field">
            <span className="form-field__label">
              {t("miniapps.editor.shell")}
            </span>
            <Dropdown
              value={source.shell ?? "bash"}
              options={SHELL_OPTIONS}
              onChange={(sh) => emit({ ...source, shell: sh as Shell })}
              ariaLabel={t("miniapps.editor.shell")}
            />
          </div>
        </>
      ) : null}
      {source.kind === "self" ? (
        <p className="form-hint">{t("miniapps.editor.selfSourceHint")}</p>
      ) : null}
      {source.kind === "http" ? (
        <HttpSpecFields
          spec={source}
          artifactNames={artifactNames}
          issues={issues}
          widgetId={widgetId}
          fieldPrefix="source"
          onChange={(spec, historyKey) => emit({ kind: "http", ...spec }, historyKey)}
        />
      ) : null}
    </div>
  );
}
export function ActionEditor({
  action,
  commandOptions,
  artifactNames,
  issues,
  widgetId,
  fieldPrefix,
  labelKey,
  onChange,
}: {
  action: MiniAppAction;
  commandOptions: ReadonlyArray<DropdownOption>;
  artifactNames: ReadonlyArray<string>;
  issues: ReadonlyArray<MiniAppValidationIssue>;
  widgetId: string;
  /** Field-path prefix used by the validator (`action` / `onAction` / …). */
  fieldPrefix: string;
  labelKey: "action" | "onAction" | "offAction";
  onChange: (action: MiniAppAction, historyKey?: string) => void;
}): ReactElement {
  const { t } = useTranslation();
  const label = t(`miniapps.editor.${labelKey}`);

  // Hold the non-active branch so flipping the type dropdown and flipping back
  // restores the inline script (or the selected command) rather than a blank
  // form. Without this a 20-line script is destroyed by one dropdown click,
  // with no undo and no confirm.
  const [stashedCommandRef, setStashedCommandRef] = useState<
    Extract<MiniAppAction, { kind: "commandRef" }> | null
  >(action.kind === "commandRef" ? action : null);
  const [stashedInline, setStashedInline] = useState<
    Extract<MiniAppAction, { kind: "inline" }> | null
  >(action.kind === "inline" ? action : null);
  const [stashedHttp, setStashedHttp] = useState<
    Extract<MiniAppAction, { kind: "http" }> | null
  >(action.kind === "http" ? action : null);

  const commandIdIssue = findIssue(
    issues,
    widgetId,
    `${fieldPrefix}.commandId`,
  );

  const options: ReadonlyArray<DropdownOption> = [
    {
      value: "commandRef",
      label: t("miniapps.editor.actionType.commandRef"),
    },
    {
      value: "inline",
      label: t("miniapps.editor.actionType.inline"),
    },
    {
      value: "http",
      label: t("miniapps.editor.actionType.http"),
    },
  ];

  const emit = (next: MiniAppAction, historyKey?: string): void => {
    if (next.kind === "commandRef") {
      setStashedCommandRef(next);
    } else if (next.kind === "inline") {
      setStashedInline(next);
    } else {
      setStashedHttp(next);
    }
    onChange(next, historyKey);
  };

  const stashCurrent = (current: MiniAppAction): void => {
    if (current.kind === "commandRef") setStashedCommandRef(current);
    else if (current.kind === "inline") setStashedInline(current);
    else setStashedHttp(current);
  };

  return (
    <div className="ma-editor__subform">
      <span className="ma-editor__subform-title">{label}</span>
      <div className="form-field">
        <span className="form-field__label">
          {t("miniapps.editor.actionType.label")}
        </span>
        <Dropdown
          value={action.kind}
          options={options}
          onChange={(kind) => {
            if (kind === action.kind) return;
            stashCurrent(action);
            if (kind === "commandRef") {
              onChange(
                stashedCommandRef ?? { kind: "commandRef", commandId: "" },
              );
            } else if (kind === "inline") {
              onChange(stashedInline ?? { kind: "inline", name: "", script: "" });
            } else {
              onChange(stashedHttp ?? { kind: "http", url: "", method: "GET" });
            }
          }}
          ariaLabel={t("miniapps.editor.actionType.label")}
        />
      </div>

      {action.kind === "commandRef" ? (
        // `<div>`, not `<label>`: the body is either a `Dropdown` (a
        // `<button aria-haspopup>`, which a `<label>` cannot label) or a
        // `<p class="form-hint">` — a paragraph inside a label is invalid HTML.
        <div className="form-field">
          <span className="form-field__label">
            {t("miniapps.editor.selectCommand")}
          </span>
          {commandOptions.length > 1 ? (
            <>
              <Dropdown
                value={action.commandId}
                options={commandOptions}
                onChange={(commandId) => emit({ kind: "commandRef", commandId })}
                ariaLabel={t("miniapps.editor.selectCommand")}
              />
              <FieldHint issue={commandIdIssue} />
            </>
          ) : (
            <p className="form-hint">{t("miniapps.editor.noCommands")}</p>
          )}
        </div>
      ) : action.kind === "inline" ? (
        <InlineActionFields
          action={action}
          artifactNames={artifactNames}
          issues={issues}
          widgetId={widgetId}
          fieldPrefix={fieldPrefix}
          onChange={emit}
        />
      ) : (
        <HttpSpecFields
          spec={action}
          artifactNames={artifactNames}
          issues={issues}
          widgetId={widgetId}
          fieldPrefix={fieldPrefix}
          onChange={(spec, historyKey) =>
            emit({ kind: "http", ...spec }, historyKey)
          }
        />
      )}
    </div>
  );
}
export function InlineActionFields({
  action,
  artifactNames,
  issues,
  widgetId,
  fieldPrefix,
  onChange,
}: {
  action: Extract<MiniAppAction, { kind: "inline" }>;
  artifactNames: ReadonlyArray<string>;
  issues: ReadonlyArray<MiniAppValidationIssue>;
  widgetId: string;
  fieldPrefix: string;
  onChange: (
    action: Extract<MiniAppAction, { kind: "inline" }>,
    historyKey?: string,
  ) => void;
}): ReactElement {
  const { t } = useTranslation();
  const scriptIssue = findIssue(issues, widgetId, `${fieldPrefix}.script`);
  const workingDirIssue = findIssue(
    issues,
    widgetId,
    `${fieldPrefix}.workingDir`,
  );
  const envIssue = findIssue(issues, widgetId, `${fieldPrefix}.env`);
  return (
    <>
      <div className="form-field">
        <span className="form-field__label">{t("miniapps.editor.inlineScript")}</span>
        <ArtifactRefInput
          value={action.script}
          onChange={(script) =>
            onChange({ ...action, script }, `${fieldPrefix}Script:${widgetId}`)
          }
          artifactNames={artifactNames}
          invalid={scriptIssue !== undefined}
          multiline
          shellSyntax
          rows={4}
          placeholder={t("miniapps.editor.scriptPlaceholder")}
          ariaLabel={t("miniapps.editor.inlineScript")}
        />
        <FieldHint issue={scriptIssue} />
      </div>

      <div className="ma-editor__row">
        <label className="form-field">
          <span className="form-field__label">
            {t("miniapps.editor.inlineName")}
          </span>
          <input
            className="input"
            type="text"
            value={action.name}
            placeholder={t("miniapps.editor.inlineNamePlaceholder")}
            onChange={(e) =>
              onChange(
                { ...action, name: e.target.value },
                `${fieldPrefix}Name:${widgetId}`,
              )
            }
          />
        </label>

        {/* `<div>` around a `Dropdown` — a `<label>` cannot label the
            `<button aria-haspopup>` it renders. */}
        <div className="form-field">
          <span className="form-field__label">{t("miniapps.editor.shell")}</span>
          <Dropdown
            value={action.shell ?? "bash"}
            options={SHELL_OPTIONS}
            onChange={(sh) => onChange({ ...action, shell: sh as Shell })}
            ariaLabel={t("miniapps.editor.shell")}
          />
        </div>
      </div>

      {/* Working dir and env are all `<div class="form-field">` +
          `aria-label`, NOT `<label>`: each can render a `<p class="form-hint">`
          (an inline error, or a static hint), and a `<p>` inside a `<label>` is
          invalid HTML and breaks label-activation. Mirrors `ScheduleForm`. */}
      <div className="form-field">
        <span className="form-field__label">
          {t("miniapps.editor.workingDir")}
        </span>
        <input
          className={`input${workingDirIssue !== undefined ? " input--error" : ""}`}
          type="text"
          value={action.workingDir ?? ""}
          aria-label={t("miniapps.editor.workingDir")}
          aria-invalid={workingDirIssue !== undefined}
          placeholder={t("miniapps.editor.workingDirPlaceholder")}
          onChange={(e) =>
            onChange(
              { ...action, workingDir: e.target.value || undefined },
              `${fieldPrefix}Dir:${widgetId}`,
            )
          }
        />
        <FieldHint issue={workingDirIssue} />
      </div>

      <div className="form-field">
        <span className="form-field__label">{t("miniapps.editor.env")}</span>
        <textarea
          className={`input${envIssue !== undefined ? " input--error" : ""}`}
          rows={2}
          value={envToText(action.env)}
          aria-label={t("miniapps.editor.env")}
          aria-invalid={envIssue !== undefined}
          placeholder={t("miniapps.editor.envPlaceholder")}
          onChange={(e) =>
            onChange(
              { ...action, env: textToEnv(e.target.value) },
              `${fieldPrefix}Env:${widgetId}`,
            )
          }
        />
        <FieldHint issue={envIssue} hint={t("miniapps.editor.envHint")} />
      </div>

      <div className="form-checkbox">
        <ToggleSwitch
          checked={action.runAsAdmin ?? false}
          onChange={(runAsAdmin) => onChange({ ...action, runAsAdmin })}
          ariaLabel={t("miniapps.editor.runAsAdmin")}
        />
        <span>{t("miniapps.editor.runAsAdmin")}</span>
      </div>
    </>
  );
}







