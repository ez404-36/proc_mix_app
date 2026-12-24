// Structural validation for a Mini-App draft.
//
// WHY THIS EXISTS: the editor used to gate Save on a single check (the
// mini-app's `name` is non-empty), so a panel whose buttons pointed at no
// command, whose inline scripts were empty, or whose artifacts had invalid /
// duplicated names persisted happily and only failed at run time with an
// opaque backend error. Validation belongs at the point where the data is
// authored, not at the point where it is executed.
//
// The module is deliberately pure and React-free: it returns i18n KEYS plus
// params, and the editor resolves them with `t()` at the render site (service
// and util modules never format user-facing text).

import type {
  MiniApp,
  MiniAppAction,
  MiniAppWidget,
  MiniAppHttpSpec,
  StatusMapping,
  StatusSource,
} from "../types";
import { VAR_RE } from "./commandFormState";
import { ARTIFACT_NAME_PATTERN } from "./miniappInlineCommand";

/**
 * A single problem found in a draft.
 *
 * `widgetId` is `undefined` for a mini-app-level issue (currently only the
 * name). `field` is a stable, machine-readable path the editor matches on to
 * decorate the offending input; `messageKey` + `params` are handed to `t()`.
 */
export interface MiniAppValidationIssue {
  /** Owning widget, or `undefined` for a mini-app-level issue. */
  widgetId?: string;
  /** Stable field path, e.g. `"name"`, `"action.commandId"`, `"source.script"`. */
  field: string;
  /** i18next key for the human-readable message. */
  messageKey: string;
  /** Interpolation params for `messageKey`. */
  params?: Record<string, string>;
}

/** Field path for the mini-app's own name. */
export const FIELD_NAME = "name";
/** Field path for any widget's `label`. */
export const FIELD_LABEL = "label";
/** Field path for a button widget's `confirm` prompt. */
export const FIELD_CONFIRM = "confirm";
/** Field path for an artifact widget's reference `name`. */
export const FIELD_ARTIFACT_NAME = "artifactName";
/** Field path for an artifact widget's `value`. */
export const FIELD_ARTIFACT_VALUE = "artifactValue";
/** Field path for an artifact widget's `persist` flag. */
export const FIELD_ARTIFACT_PERSIST = "artifactPersist";
/** Field path for a text widget's displayed `content`. */
export const FIELD_TEXT_CONTENT = "textContent";
/** Field path for a text widget's `style.fontSize`. */
export const FIELD_TEXT_FONT_SIZE = "textFontSize";
/** Field path for a value widget's `targetArtifact`. */
export const FIELD_TARGET_ARTIFACT = "targetArtifact";
/** Field path for a slider widget's own variable `name`. */
export const FIELD_SLIDER_NAME = "sliderName";
/** Field path for a select/checklist widget's own variable `name`. */
export const FIELD_VALUE_NAME = "valueName";
/** Field path for a slider widget's `min`. */
export const FIELD_SLIDER_MIN = "sliderMin";
/** Field path for a slider widget's `max`. */
export const FIELD_SLIDER_MAX = "sliderMax";
/** Field path for a slider widget's `step`. */
export const FIELD_SLIDER_STEP = "sliderStep";
/** Field path for a slider widget's explicit `defaultValue`. */
export const FIELD_SLIDER_DEFAULT = "sliderDefault";
/** Field path for a select/checklist widget's explicit `defaultValue`. */
export const FIELD_VALUE_DEFAULT = "valueDefault";
/** Field path for a select/checklist widget's `options`. */
export const FIELD_OPTIONS = "options";
/** Field path for a gauge widget's `min`. */
export const FIELD_GAUGE_MIN = "gaugeMin";
/** Field path for a gauge widget's `max`. */
export const FIELD_GAUGE_MAX = "gaugeMax";
/** Field path for a sparkline widget's `historyDepth`. */
export const FIELD_HISTORY_DEPTH = "historyDepth";
/** Field path for a sparkline's visible-window width (`visibleBars`). */
export const FIELD_SPARKLINE_VISIBLE = "sparklineVisibleBars";
/** Field path for a table widget's `columns` list (and per-column rows). */
export const FIELD_COLUMNS = "columns";
/** Field path for a table widget's `rowActions` list (and per-action rows). */
export const FIELD_ROW_ACTIONS = "rowActions";
/** Field path for a log-viewer widget's session buffer cap (W5). */
export const FIELD_MAX_LINES = "maxLines";
/** Field path for a log-viewer widget's autoscroll flag (W5). */
export const FIELD_AUTO_SCROLL = "autoScroll";
/** Field path for a link widget's `url` (W5). */
export const FIELD_URL = "url";
/** Field path for a toggle widget's `pausesPollingOf` list. */
export const FIELD_PAUSE_TARGETS = "pausesPollingOf";
/** Widget kinds whose polling a toggle may pause. Mirrors the runner's
 *  poller config kinds (a toggle never pauses itself, and a switch cannot
 *  pause another switch). */
export const MINIAPP_POLLABLE_KINDS: ReadonlyArray<MiniAppWidget["kind"]> = [
  "status",
  "gauge",
  "sparkline",
  "table",
  "log-viewer",
];
/** Field path for a status widget's `notify` config and its sub-fields (W5). */
export const FIELD_NOTIFY = "notify";

/** Inclusive bounds for a text widget's font size (px). Mirrors the editor's
 *  `NumberField` min/max, so a value the editor cannot produce is still caught
 *  if it arrives via import. */
export const TEXT_FONT_SIZE_MIN = 8;
export const TEXT_FONT_SIZE_MAX = 96;

/** Hard cap on the number of options a select/checklist widget may carry.
 *  Keeps an accidental paste or a malformed import from producing an
 *  unusable panel; the checklist renders one row per option. */
export const WIDGET_OPTIONS_MAX = 100;

/** Hard cap on the number of row actions a table widget may carry. Mirrors
 *  {@link WIDGET_OPTIONS_MAX}'s rationale: a paste or malformed import must
 *  not turn every table row into a wall of buttons. */
export const TABLE_ROW_ACTIONS_MAX = 20;

/** Inclusive bounds for a sparkline's session history depth. Mirrors the
 *  runtime clamp in the renderer, so a value the editor cannot produce is
 *  still caught if it arrives via import. */
export const SPARKLINE_DEPTH_MIN = 2;
export const SPARKLINE_DEPTH_MAX = 120;

/** Inclusive bounds for a log-viewer's session buffer cap. Mirrors the
 *  runtime clamp in the renderer, so a value the editor cannot produce is
 *  still caught if it arrives via import (W5). */
export const LOG_MAX_LINES_MIN = 1;
export const LOG_MAX_LINES_MAX = 500;

/** Scheme gate for an http source/action `url`: only http(s) may be probed
 *  by the kernel command. Only the SCHEME is checked here — the rest of the
 *  URL can legitimately be a `${artifact}` template (e.g. the host), which
 *  a full `new URL()` parse would reject even though it resolves at run time.
 *  The Rust command re-checks the SUBSTITUTED url before sending. */
const HTTP_URL_SCHEME_RE = /^https?:\/\//i;

/**
 * Collect the artifact names a `${ref}` token may legitimately resolve to.
 * Only names matching {@link ARTIFACT_NAME_PATTERN} count — an invalid name
 * can never be substituted by the Rust parser, so referencing it is still an
 * unknown reference (and the name itself is reported separately).
 */
export function collectValidArtifactNames(
  widgets: ReadonlyArray<MiniAppWidget>,
): Set<string> {
  const names = new Set<string>();
  for (const w of widgets) {
    if (w.kind !== "artifact") continue;
    if (!ARTIFACT_NAME_PATTERN.test(w.name)) continue;
    names.add(w.name);
  }
  return names;
}

/** Extract every `${name}` reference from `text`, in order, deduplicated. */
function referencedNames(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  VAR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = VAR_RE.exec(text)) !== null) {
    const name = match[1];
    if (seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}

/**
 * Push an `unknownRef` issue for every `${name}` in `text` that is neither a
 * panel artifact nor a variable the owning action declares itself.
 */
function checkRefs(
  issues: MiniAppValidationIssue[],
  text: string,
  widgetId: string,
  field: string,
  artifactNames: ReadonlySet<string>,
  declaredNames: ReadonlySet<string>,
): void {
  for (const name of referencedNames(text)) {
    if (artifactNames.has(name)) continue;
    if (declaredNames.has(name)) continue;
    issues.push({
      widgetId,
      field,
      messageKey: "miniapps.editor.validation.unknownRef",
      params: { name },
    });
  }
}

/** The variable names an inline action declares for itself. */
function declaredVariableNames(action: MiniAppAction): Set<string> {
  if (action.kind !== "inline") return new Set<string>();
  return new Set((action.variables ?? []).map((v) => v.name));
}

/** The variable names an inline status source declares for itself. */
function declaredSourceNames(source: StatusSource): Set<string> {
  if (source.kind !== "inline") return new Set<string>();
  return new Set((source.variables ?? []).map((v) => v.name));
}

/**
 * Validate the shared `http` request template (`MiniAppHttpSpec`) — used by
 * both the action editor path and the status source path, since the variant
 * shape is identical. Rules:
 * - `url` is required and must start with an http(s) scheme;
 * - every header must have a non-empty KEY (values may be empty);
 * - `body` is only meaningful for POST.
 * `${name}` references in the url, header VALUES and body resolve against
 * panel artifacts exactly like an inline script's.
 */
function validateHttpSpec(
  issues: MiniAppValidationIssue[],
  spec: MiniAppHttpSpec,
  widgetId: string,
  prefix: string,
  artifactNames: ReadonlySet<string>,
): void {
  if (spec.url.trim() === "") {
    issues.push({
      widgetId,
      field: `${prefix}.url`,
      messageKey: "miniapps.editor.validation.urlRequired",
    });
  } else if (!HTTP_URL_SCHEME_RE.test(spec.url.trim())) {
    issues.push({
      widgetId,
      field: `${prefix}.url`,
      messageKey: "miniapps.editor.validation.urlScheme",
    });
  } else {
    checkRefs(
      issues,
      spec.url,
      widgetId,
      `${prefix}.url`,
      artifactNames,
      new Set<string>(),
    );
  }
  for (const [key, value] of Object.entries(spec.headers ?? {})) {
    if (key.trim() === "") {
      issues.push({
        widgetId,
        field: `${prefix}.headers`,
        messageKey: "miniapps.editor.validation.headerKeyRequired",
      });
    }
    checkRefs(
      issues,
      value,
      widgetId,
      `${prefix}.headers`,
      artifactNames,
      new Set<string>(),
    );
  }
  if (spec.method === "GET" && (spec.body ?? "").trim() !== "") {
    issues.push({
      widgetId,
      field: `${prefix}.body`,
      messageKey: "miniapps.editor.validation.bodyPostOnly",
    });
    return;
  }
  if (spec.body !== undefined) {
    checkRefs(
      issues,
      spec.body,
      widgetId,
      `${prefix}.body`,
      artifactNames,
      new Set<string>(),
    );
  }
}

/**
 * Validate one action (a button's `action`, or a toggle's `onAction` /
 * `offAction`). `prefix` names the field path segment (`"action"`,
 * `"onAction"`, `"offAction"`).
 */
function validateAction(
  issues: MiniAppValidationIssue[],
  action: MiniAppAction,
  widgetId: string,
  prefix: string,
  artifactNames: ReadonlySet<string>,
): void {
  // Assistant patches cross this boundary as unknown data: a structurally
  // shape-checked widget can still arrive without its action object, and
  // reading `.kind` on it would crash instead of producing a repairable issue.
  if (typeof action !== "object" || action === null) {
    issues.push({
      widgetId,
      field: prefix,
      messageKey: "miniapps.editor.validation.actionRequired",
    });
    return;
  }
  if (action.kind === "commandRef") {
    if (action.commandId.trim() === "") {
      issues.push({
        widgetId,
        field: `${prefix}.commandId`,
        messageKey: "miniapps.editor.validation.commandRequired",
      });
    }
    return;
  }
  if (action.kind === "http") {
    validateHttpSpec(issues, action, widgetId, prefix, artifactNames);
    return;
  }
  const declared = declaredVariableNames(action);
  if (action.script.trim() === "") {
    issues.push({
      widgetId,
      field: `${prefix}.script`,
      messageKey: "miniapps.editor.validation.scriptRequired",
    });
  } else {
    checkRefs(
      issues,
      action.script,
      widgetId,
      `${prefix}.script`,
      artifactNames,
      declared,
    );
  }
  if (action.workingDir !== undefined) {
    checkRefs(
      issues,
      action.workingDir,
      widgetId,
      `${prefix}.workingDir`,
      artifactNames,
      declared,
    );
  }
  for (const arg of action.args ?? []) {
    checkRefs(issues, arg, widgetId, `${prefix}.args`, artifactNames, declared);
  }
  for (const value of Object.values(action.env ?? {})) {
    checkRefs(issues, value, widgetId, `${prefix}.env`, artifactNames, declared);
  }
}

/** Validate a status source (a status widget's, or a toggle's status one). */
function validateSource(
  issues: MiniAppValidationIssue[],
  source: StatusSource,
  widgetId: string,
  prefix: string,
  artifactNames: ReadonlySet<string>,
): void {
  if (typeof source !== "object" || source === null) {
    issues.push({
      widgetId,
      field: prefix,
      messageKey: "miniapps.editor.validation.sourceRequired",
    });
    return;
  }
  if (source.kind === "commandRef") {
    if (source.commandId.trim() === "") {
      issues.push({
        widgetId,
        field: `${prefix}.commandId`,
        messageKey: "miniapps.editor.validation.commandRequired",
      });
    }
    return;
  }
  if (source.kind === "http") {
    validateHttpSpec(issues, source, widgetId, prefix, artifactNames);
    return;
  }
  if (source.kind === "self") {
    return;
  }
  if (source.script.trim() === "") {
    issues.push({
      widgetId,
      field: `${prefix}.script`,
      messageKey: "miniapps.editor.validation.scriptRequired",
    });
    return;
  }
  checkRefs(
    issues,
    source.script,
    widgetId,
    `${prefix}.script`,
    artifactNames,
    declaredSourceNames(source),
  );
}

/**
 * Validate a status mapping's rule rows: an empty `match` matches nothing,
 * and a `matchMode: "regex"` rule whose `match` fails to compile as a
 * `RegExp` can never match anything either — both are reported per-row so
 * the editor highlights the offending rule rather than a generic message.
 */
function validateMapping(
  issues: MiniAppValidationIssue[],
  mapping: StatusMapping,
  widgetId: string,
  prefix: string,
  artifactNames: ReadonlySet<string>,
): void {
  // Numeric bands: every lower bound must be a finite number — a NaN/∞
  // threshold can never match and would silently dead-colour the band.
  // A band may instead (or additionally) name a live variable
  // (`fromVariable`): it must reference an artifact / self-storing value
  // widget, and the static `from` stays the required fallback.
  if (mapping.mode === "numeric") {
    const thresholds = mapping.numericThresholds ?? [];
    thresholds.forEach((threshold, index) => {
      if (Number.isFinite(threshold.from)) return;
      issues.push({
        widgetId,
        field: `${prefix}.numericThresholds.from`,
        messageKey: "miniapps.editor.validation.thresholdFromRequired",
        params: { index: String(index + 1) },
      });
    });
    thresholds.forEach((threshold, index) => {
      const variable = (threshold.fromVariable ?? "").trim();
      if (variable === "") return;
      if (artifactNames.has(variable)) return;
      issues.push({
        widgetId,
        field: `${prefix}.numericThresholds.fromVariable`,
        messageKey: "miniapps.editor.validation.thresholdFromVariableUnknown",
        params: { index: String(index + 1), name: variable },
      });
    });
    return;
  }
  if (mapping.mode !== "mapped") return;
  const rules = mapping.rules ?? [];
  rules.forEach((rule, index) => {
    if (rule.match.trim() === "") {
      issues.push({
        widgetId,
        field: `${prefix}.rules.match`,
        messageKey: "miniapps.editor.validation.ruleMatchRequired",
        params: { index: String(index + 1) },
      });
      return;
    }
    if (rule.matchMode !== "regex") return;
    try {
      new RegExp(rule.match);
    } catch {
      issues.push({
        widgetId,
        field: `${prefix}.rules.regex`,
        messageKey: "miniapps.editor.validation.invalidRegex",
        params: { index: String(index + 1) },
      });
    }
  });
}

/**
 * Validate a `status` widget's optional notify config (W5). Rules:
 * - at least one rule with a non-empty `match` (an all-empty config would
 *   never fire and is almost certainly an unfinished draft);
 * - every rule's `matchMode: "regex"` pattern must compile (same rule as
 *   mapping rules);
 * - `title` / `body` must be non-empty (an empty notification is noise);
 * - `${name}` references in title/body resolve against panel artifacts —
 *   the kernel command resolves them with `core/parser.rs`, so an unknown
 *   name would degrade to a raw template in the notification.
 */
function validateNotify(
  issues: MiniAppValidationIssue[],
  notify: NonNullable<Extract<MiniAppWidget, { kind: "status" }>["notify"]>,
  widgetId: string,
  prefix: string,
  artifactNames: ReadonlySet<string>,
): void {
  const rules = notify.rules ?? [];
  if (rules.length === 0) {
    issues.push({
      widgetId,
      field: `${prefix}.rules`,
      messageKey: "miniapps.editor.validation.notifyRuleRequired",
    });
  }
  rules.forEach((rule, index) => {
    if (rule.match.trim() === "") {
      issues.push({
        widgetId,
        field: `${prefix}.rules.match`,
        messageKey: "miniapps.editor.validation.notifyRuleMatchRequired",
        params: { index: String(index + 1) },
      });
      return;
    }
    if (rule.matchMode !== "regex") return;
    try {
      new RegExp(rule.match);
    } catch {
      issues.push({
        widgetId,
        field: `${prefix}.rules.regex`,
        messageKey: "miniapps.editor.validation.invalidRegex",
        params: { index: String(index + 1) },
      });
    }
  });
  if (notify.title.trim() === "") {
    issues.push({
      widgetId,
      field: `${prefix}.title`,
      messageKey: "miniapps.editor.validation.notifyTitleRequired",
    });
  } else {
    checkRefs(
      issues,
      notify.title,
      widgetId,
      `${prefix}.title`,
      artifactNames,
      new Set<string>(),
    );
  }
  if (notify.body.trim() === "") {
    issues.push({
      widgetId,
      field: `${prefix}.body`,
      messageKey: "miniapps.editor.validation.notifyBodyRequired",
    });
  } else {
    checkRefs(
      issues,
      notify.body,
      widgetId,
      `${prefix}.body`,
      artifactNames,
      new Set<string>(),
    );
  }
}

/** Shared bounds check for a numeric scale (`slider` range, gauge scale):
  * finite bounds with `min < max`. */
function validateRangeBounds(
  issues: MiniAppValidationIssue[],
  min: number,
  max: number,
  widgetId: string,
  minField: string,
  maxField: string,
): boolean {
  if (!Number.isFinite(min)) {
    issues.push({
      widgetId,
      field: minField,
      messageKey: "miniapps.editor.validation.numberRequired",
    });
  }
  if (!Number.isFinite(max)) {
    issues.push({
      widgetId,
      field: maxField,
      messageKey: "miniapps.editor.validation.numberRequired",
    });
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return false;
  if (min >= max) {
    issues.push({
      widgetId,
      field: maxField,
      messageKey: "miniapps.editor.validation.sliderRange",
    });
    return false;
  }
  return true;
}

/**
 * Validate a value widget's `targetArtifact`: it must name an artifact
 * declared by a sibling artifact widget, so the value actually lands in the
 * runner's artifact map (and from there into `${name}` resolution). An
 * unknown name is the value-widget analogue of a broken `commandRef`.
 */
function validateTargetArtifact(
  issues: MiniAppValidationIssue[],
  targetArtifact: string,
  widgetId: string,
  artifactNames: ReadonlySet<string>,
): void {
  if (targetArtifact.trim() === "") {
    issues.push({
      widgetId,
      field: FIELD_TARGET_ARTIFACT,
      messageKey: "miniapps.editor.validation.targetArtifactRequired",
    });
    return;
  }
  if (!artifactNames.has(targetArtifact)) {
    issues.push({
      widgetId,
      field: FIELD_TARGET_ARTIFACT,
      messageKey: "miniapps.editor.validation.targetArtifactUnknown",
      params: { name: targetArtifact },
    });
  }
}

/**
 * Validate a self-storing value widget's own `name` (slider / select /
 * checklist in self-storage mode): same identifier grammar and uniqueness
 * contract as an artifact name. `selfNameCounts` counts self-storing widgets
 * across ALL three kinds, so a select and a slider colliding is flagged too.
 */
function validateValueWidgetName(
  issues: MiniAppValidationIssue[],
  name: string,
  widgetId: string,
  field: string,
  artifactNames: ReadonlySet<string>,
  selfNameCounts: ReadonlyMap<string, number>,
): void {
  if (name.trim() === "") {
    issues.push({
      widgetId,
      field,
      messageKey: "miniapps.editor.validation.artifactNameRequired",
    });
  } else if (!ARTIFACT_NAME_PATTERN.test(name)) {
    issues.push({
      widgetId,
      field,
      messageKey: "miniapps.editor.artifactNameInvalid",
    });
  } else if (
    artifactNames.has(name) ||
    (selfNameCounts.get(name) ?? 0) > 1
  ) {
    issues.push({
      widgetId,
      field,
      messageKey: "miniapps.editor.validation.valueNameDuplicate",
    });
  }
}

/**
 * Validate the shared option list of a select/checklist widget: at least one
 * option, every option's `label` non-empty (it is what the user sees), and
 * the list bounded by {@link WIDGET_OPTIONS_MAX}. An empty `value` is legal —
 * the renderer falls back to `label` as the value written to the artifact.
 */
function validateOptions(
  issues: MiniAppValidationIssue[],
  options: ReadonlyArray<{ value: string; label: string }>,
  widgetId: string,
): void {
  if (options.length === 0) {
    issues.push({
      widgetId,
      field: FIELD_OPTIONS,
      messageKey: "miniapps.editor.validation.optionsRequired",
    });
    return;
  }
  if (options.length > WIDGET_OPTIONS_MAX) {
    issues.push({
      widgetId,
      field: FIELD_OPTIONS,
      messageKey: "miniapps.editor.validation.optionsTooMany",
      params: { max: String(WIDGET_OPTIONS_MAX) },
    });
  }
  options.forEach((option, index) => {
    if (option.label.trim() === "") {
      issues.push({
        widgetId,
        field: `${FIELD_OPTIONS}.label`,
        messageKey: "miniapps.editor.validation.optionLabelRequired",
        params: { index: String(index + 1) },
      });
    }
    // A comma in the VALUE would corrupt the checklist round-trip: values
    // are joined with ", " into the artifact and split back on "," at
    // render, so "a,b" re-parses as two phantom entries. The join separator
    // is a documented convention; validation keeps authoring inside it.
    if (option.value.includes(",")) {
      issues.push({
        widgetId,
        field: `${FIELD_OPTIONS}.value`,
        messageKey: "miniapps.editor.validation.optionValueComma",
        params: { index: String(index + 1) },
      });
    }
  });
}

/**
 * Validate a toggle's `pausesPollingOf` targets: every entry must name a
 * DIFFERENT, existing widget of a pollable kind (a toggle cannot pause
 * itself — its own probe defines its position — and cannot pause another
 * toggle, whose probe defines that one's position instead).
 */
function validatePauseTargets(
  issues: MiniAppValidationIssue[],
  targets: ReadonlyArray<string>,
  widgetId: string,
  widgets: ReadonlyArray<MiniAppWidget>,
): void {
  const seen = new Set<string>();
  for (const target of targets) {
    if (seen.has(target)) {
      issues.push({
        widgetId,
        field: FIELD_PAUSE_TARGETS,
        messageKey: "miniapps.editor.validation.pauseTargetDuplicate",
        params: { name: target },
      });
      continue;
    }
    seen.add(target);
    if (target === widgetId) {
      issues.push({
        widgetId,
        field: FIELD_PAUSE_TARGETS,
        messageKey: "miniapps.editor.validation.pauseTargetSelf",
      });
      continue;
    }
    const targetWidget = widgets.find((w) => w.id === target);
    if (targetWidget === undefined) {
      issues.push({
        widgetId,
        field: FIELD_PAUSE_TARGETS,
        messageKey: "miniapps.editor.validation.pauseTargetUnknown",
      });
      continue;
    }
    if (!MINIAPP_POLLABLE_KINDS.includes(targetWidget.kind)) {
      issues.push({
        widgetId,
        field: FIELD_PAUSE_TARGETS,
        messageKey: "miniapps.editor.validation.pauseTargetKind",
      });
    }
  }
}

/**
 * Validate a table widget's probe source, column list, and row actions.
 *
 * - the source follows the shared {@link validateSource} rules;
 * - at least one column; every column `name` is a valid identifier (the
 *   same alphabet as an artifact name — it becomes the `row.<name>`
 *   variable key substituted by Rust's `core/parser.rs`) and unique;
 * - every column `index` is a finite non-negative cell position;
 * - at most {@link TABLE_ROW_ACTIONS_MAX} actions, each with a non-empty
 *   `label` and `script`.
 *
 * `${row.<col>}` references inside an action script are NOT checked here:
 * `VAR_RE`'s grammar does not span the dot, so the reference is invisible
 * to {@link checkRefs} (never a false unknownRef), and a typo'd column
 * fails only that action's run at click time (Rust `MissingVariable`) —
 * exactly the "one action fails, the panel survives" contract.
 */
function validateTable(
  issues: MiniAppValidationIssue[],
  widget: Extract<MiniAppWidget, { kind: "table" }>,
  artifactNames: ReadonlySet<string>,
): void {
  validateSource(issues, widget.source, widget.id, "source", artifactNames);

  if (widget.columns.length === 0) {
    issues.push({
      widgetId: widget.id,
      field: FIELD_COLUMNS,
      messageKey: "miniapps.editor.validation.columnsRequired",
    });
  }
  const nameCounts = new Map<string, number>();
  for (const column of widget.columns) {
    nameCounts.set(column.name, (nameCounts.get(column.name) ?? 0) + 1);
  }
  widget.columns.forEach((column, index) => {
    const rowParams = { index: String(index + 1) };
    if (column.name.trim() === "") {
      issues.push({
        widgetId: widget.id,
        field: `${FIELD_COLUMNS}.name`,
        messageKey: "miniapps.editor.validation.columnNameRequired",
        params: rowParams,
      });
    } else if (!ARTIFACT_NAME_PATTERN.test(column.name)) {
      issues.push({
        widgetId: widget.id,
        field: `${FIELD_COLUMNS}.name`,
        messageKey: "miniapps.editor.validation.columnNameInvalid",
        params: rowParams,
      });
    } else if ((nameCounts.get(column.name) ?? 0) > 1) {
      issues.push({
        widgetId: widget.id,
        field: `${FIELD_COLUMNS}.name`,
        messageKey: "miniapps.editor.validation.duplicateColumnName",
        params: { ...rowParams, name: column.name },
      });
    }
    if (!Number.isFinite(column.index) || column.index < 0) {
      issues.push({
        widgetId: widget.id,
        field: `${FIELD_COLUMNS}.index`,
        messageKey: "miniapps.editor.validation.columnIndexInvalid",
        params: rowParams,
      });
    }
  });

  if (widget.rowActions.length > TABLE_ROW_ACTIONS_MAX) {
    issues.push({
      widgetId: widget.id,
      field: FIELD_ROW_ACTIONS,
      messageKey: "miniapps.editor.validation.rowActionsTooMany",
      params: { max: String(TABLE_ROW_ACTIONS_MAX) },
    });
  }
  widget.rowActions.forEach((action, index) => {
    const rowParams = { index: String(index + 1) };
    if (action.label.trim() === "") {
      issues.push({
        widgetId: widget.id,
        field: `${FIELD_ROW_ACTIONS}.label`,
        messageKey: "miniapps.editor.validation.rowActionLabelRequired",
        params: rowParams,
      });
    }
    if (action.script.trim() === "") {
      issues.push({
        widgetId: widget.id,
        field: `${FIELD_ROW_ACTIONS}.script`,
        messageKey: "miniapps.editor.validation.rowActionScriptRequired",
        params: rowParams,
      });
    } else {
      // Row variables (`${row.pid}`) are invisible to VAR_RE (dot not in
      // its grammar); panel-artifact refs still get the standard check.
      checkRefs(
        issues,
        action.script,
        widget.id,
        `${FIELD_ROW_ACTIONS}.script`,
        artifactNames,
        new Set<string>(),
      );
    }
  });
}

/**
 * Validate a slider's numeric range: finite bounds with `min < max`, and a
 * positive `step` that actually divides into the range (a `step` larger than
 * the range would make every position snap to `min`, silently ignoring the
 * author's intent).
 */
function validateSliderRange(
  issues: MiniAppValidationIssue[],
  min: number,
  max: number,
  step: number,
  widgetId: string,
): void {
  const boundsOk = validateRangeBounds(
    issues,
    min,
    max,
    widgetId,
    FIELD_SLIDER_MIN,
    FIELD_SLIDER_MAX,
  );
  if (!boundsOk) return;
  if (!Number.isFinite(step) || step <= 0) {
    issues.push({
      widgetId,
      field: FIELD_SLIDER_STEP,
      messageKey: "miniapps.editor.validation.sliderStep",
    });
  } else if (step > max - min) {
    issues.push({
      widgetId,
      field: FIELD_SLIDER_STEP,
      messageKey: "miniapps.editor.validation.sliderStepRange",
    });
  }
}

/**
 * Validate a slider's explicit `defaultValue`: it must be finite and fall
 * inside `[min, max]` (the runtime clamps a drifted value, but the editor
 * should flag the authoring mistake instead of silently moving the
 * thumb). Skipped entirely when no default is declared — `undefined`
 * keeps the legacy max-position behaviour.
 */
function validateSliderDefault(
  issues: MiniAppValidationIssue[],
  defaultValue: number | undefined,
  min: number,
  max: number,
  widgetId: string,
): void {
  if (defaultValue === undefined) return;
  if (!Number.isFinite(defaultValue)) {
    issues.push({
      widgetId,
      field: FIELD_SLIDER_DEFAULT,
      messageKey: "miniapps.editor.validation.sliderDefaultRange",
      params: { min: String(min), max: String(max) },
    });
    return;
  }
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  if (defaultValue < lo || defaultValue > hi) {
    issues.push({
      widgetId,
      field: FIELD_SLIDER_DEFAULT,
      messageKey: "miniapps.editor.validation.sliderDefaultRange",
      params: { min: String(lo), max: String(hi) },
    });
  }
}

/**
 * Validate a select/checklist's explicit `defaultValue` against the
 * widget's options. A select's default must equal exactly one option's
 * runtime value (`value`, falling back to `label`); a checklist's default
 * must be a ", "-joined subset of them. An empty / absent default is the
 * legacy "start unselected" behaviour and always passes.
 */
function validateChoiceDefault(
  issues: MiniAppValidationIssue[],
  defaultValue: string | undefined,
  options: ReadonlyArray<{ value: string; label: string }>,
  widgetId: string,
  kind: "select" | "checklist",
): void {
  const declared = defaultValue ?? "";
  if (declared.trim() === "") return;
  const known = new Set(
    options.map((option) =>
      option.value.trim() !== "" ? option.value : option.label,
    ),
  );
  if (kind === "select") {
    if (!known.has(declared)) {
      issues.push({
        widgetId,
        field: FIELD_VALUE_DEFAULT,
        messageKey: "miniapps.editor.validation.selectDefaultInvalid",
      });
    }
    return;
  }
  const tokens = declared
    .split(",")
    .map((token) => token.trim())
    .filter((token) => token !== "");
  if (tokens.length === 0 || !tokens.every((token) => known.has(token))) {
    issues.push({
      widgetId,
      field: FIELD_VALUE_DEFAULT,
      messageKey: "miniapps.editor.validation.checklistDefaultInvalid",
    });
  }
}

/**
 * Validate a whole mini-app draft. Returns every problem found, in document
 * order (mini-app level first, then per widget in layout order). An empty
 * array means the draft is safe to persist.
 *
 * Rules:
 * - the mini-app `name` is non-empty;
 * - every widget `label` is non-empty;
 * - a `commandRef` action/source names a command; an `inline` one has a script;
 * - an `http` action/source has an http(s) `url`, and a `body` only for POST;
 * - an artifact `name` is non-empty, a valid identifier, and unique;
 * - a `secret`-variant artifact never has `persist: true`;
 * - a `mapped` mapping's rules all carry a non-empty `match`;
 * - a `table` has ≥1 well-named column and ≤ bounded row actions;
 * - every `${ref}` token resolves to a panel artifact or a declared variable.
 */
export function validateMiniApp(draft: MiniApp): MiniAppValidationIssue[] {
  const issues: MiniAppValidationIssue[] = [];

  if (draft.name.trim() === "") {
    issues.push({
      field: FIELD_NAME,
      messageKey: "miniapps.editor.nameRequired",
    });
  }

  // ARTIFACTS only: the set a `targetArtifact` projection must name.
  const artifactOnlyNames = collectValidArtifactNames(draft.widgets);

  // Referenceable `${name}` set: artifacts PLUS self-storing value widgets
  // (slider / select / checklist without a projection target store their
  // value under their own `name` and resolve `${name}` exactly like an
  // artifact).
  const artifactNames = new Set(artifactOnlyNames);
  for (const w of draft.widgets) {
    if (
      (w.kind === "slider" ||
        w.kind === "select" ||
        w.kind === "checklist") &&
      (w.targetArtifact ?? "").trim() === "" &&
      ARTIFACT_NAME_PATTERN.test(w.name)
    ) {
      artifactNames.add(w.name);
    }
  }

  // Names claimed by MORE than one artifact. Both (all) occurrences are
  // reported so the user can see which rows collide — the runner keeps only
  // one of them in its value map, so the others silently desync.
  const nameCounts = new Map<string, number>();
  for (const w of draft.widgets) {
    if (w.kind !== "artifact") continue;
    nameCounts.set(w.name, (nameCounts.get(w.name) ?? 0) + 1);
  }
  // Self-storing value-widget names: two widgets (or a widget and an
  // sharing a name collide in the runner's single value map — the editor
  // must surface that instead of letting one value silently shadow the other.
  const sliderNameCounts = new Map<string, number>();
  for (const w of draft.widgets) {
    if (w.kind !== "slider" && w.kind !== "select" && w.kind !== "checklist") {
      continue;
    }
    if ((w.targetArtifact ?? "").trim() !== "") continue;
    sliderNameCounts.set(w.name, (sliderNameCounts.get(w.name) ?? 0) + 1);
  }

  for (const widget of draft.widgets) {
    // A text widget's `label` is an editor-internal name (the panel shows its
    // `content`, not its label), so a blank label is legal for it — the other
    // kinds render the label and therefore require one.
    if (widget.label.trim() === "") {
      if (widget.kind !== "text") {
        issues.push({
          widgetId: widget.id,
          field: FIELD_LABEL,
          messageKey: "miniapps.editor.validation.labelRequired",
        });
      }
    } else {
      checkRefs(
        issues,
        widget.label,
        widget.id,
        FIELD_LABEL,
        artifactNames,
        new Set<string>(),
      );
    }

    switch (widget.kind) {
      case "button":
        validateAction(issues, widget.action, widget.id, "action", artifactNames);
        if (widget.confirm !== undefined) {
          checkRefs(
            issues,
            widget.confirm,
            widget.id,
            FIELD_CONFIRM,
            artifactNames,
            new Set<string>(),
          );
        }
        break;
      case "toggle":
        validateAction(
          issues,
          widget.onAction,
          widget.id,
          "onAction",
          artifactNames,
        );
        validateAction(
          issues,
          widget.offAction,
          widget.id,
          "offAction",
          artifactNames,
        );
        if (widget.status !== undefined) {
          validateSource(
            issues,
            widget.status.source,
            widget.id,
            "source",
            artifactNames,
          );
          validateMapping(issues, widget.status.mapping, widget.id, "mapping", artifactNames);
        }
        validatePauseTargets(issues, widget.pausesPollingOf ?? [], widget.id, draft.widgets);
        break;
      case "status":
        validateSource(issues, widget.source, widget.id, "source", artifactNames);
        validateMapping(issues, widget.mapping, widget.id, "mapping", artifactNames);
        if (widget.notify !== undefined) {
          validateNotify(
            issues,
            widget.notify,
            widget.id,
            FIELD_NOTIFY,
            artifactNames,
          );
        }
        break;
      case "artifact": {
        if (widget.name.trim() === "") {
          issues.push({
            widgetId: widget.id,
            field: FIELD_ARTIFACT_NAME,
            messageKey: "miniapps.editor.validation.artifactNameRequired",
          });
        } else if (!ARTIFACT_NAME_PATTERN.test(widget.name)) {
          issues.push({
            widgetId: widget.id,
            field: FIELD_ARTIFACT_NAME,
            messageKey: "miniapps.editor.artifactNameInvalid",
          });
        } else if ((nameCounts.get(widget.name) ?? 0) > 1) {
          issues.push({
            widgetId: widget.id,
            field: FIELD_ARTIFACT_NAME,
            messageKey: "miniapps.editor.validation.duplicateArtifactName",
            params: { name: widget.name },
          });
        }
        // An artifact's value may itself interpolate ANOTHER artifact — but
        // never itself, which would be an unresolvable cycle.
        const selfExcluded = new Set(artifactNames);
        selfExcluded.delete(widget.name);
        checkRefs(
          issues,
          widget.value,
          widget.id,
          FIELD_ARTIFACT_VALUE,
          selfExcluded,
          new Set<string>(),
        );
        if (widget.variant === "secret" && widget.persist === true) {
          issues.push({
            widgetId: widget.id,
            field: FIELD_ARTIFACT_PERSIST,
            messageKey: "miniapps.editor.validation.secretCannotPersist",
          });
        }
        break;
      }
      case "text": {
        // A text widget with no content is useless — the panel would render an
        // empty box.
        if (widget.content.trim() === "") {
          issues.push({
            widgetId: widget.id,
            field: FIELD_TEXT_CONTENT,
            messageKey: "miniapps.editor.validation.textContentRequired",
          });
        } else {
          checkRefs(
            issues,
            widget.content,
            widget.id,
            FIELD_TEXT_CONTENT,
            artifactNames,
            new Set<string>(),
          );
        }
        const size = widget.style.fontSize;
        if (
          !Number.isFinite(size) ||
          size < TEXT_FONT_SIZE_MIN ||
          size > TEXT_FONT_SIZE_MAX
        ) {
          issues.push({
            widgetId: widget.id,
            field: FIELD_TEXT_FONT_SIZE,
            messageKey: "miniapps.editor.validation.fontSizeRange",
            params: {
              min: String(TEXT_FONT_SIZE_MIN),
              max: String(TEXT_FONT_SIZE_MAX),
            },
          });
        }
        break;
      }
      case "slider": {
        if ((widget.targetArtifact ?? "").trim() === "") {
          // Self-storage mode: the slider's own `name` is the variable.
          validateValueWidgetName(
            issues,
            widget.name,
            widget.id,
            FIELD_SLIDER_NAME,
            artifactOnlyNames,
            sliderNameCounts,
          );
        } else if (widget.targetArtifact !== undefined) {
          // Projection mode: unchanged contract — the target must be an
          // artifact widget on the same panel.
          validateTargetArtifact(
            issues,
            widget.targetArtifact,
            widget.id,
            artifactOnlyNames,
          );
        }
        validateSliderRange(
          issues,
          widget.min,
          widget.max,
          widget.step,
          widget.id,
        );
        validateSliderDefault(
          issues,
          widget.defaultValue,
          widget.min,
          widget.max,
          widget.id,
        );
        break;
      }
      case "select":
      case "checklist": {
        if ((widget.targetArtifact ?? "").trim() === "") {
          // Self-storage mode (the default): the widget's own `name` is the
          // variable. See the slider case for the shared contract.
          validateValueWidgetName(
            issues,
            widget.name,
            widget.id,
            FIELD_VALUE_NAME,
            artifactOnlyNames,
            sliderNameCounts,
          );
        } else if (widget.targetArtifact !== undefined) {
          // Projection mode: unchanged contract — the target must be an
          // artifact widget on the same panel.
          validateTargetArtifact(
            issues,
            widget.targetArtifact,
            widget.id,
            artifactOnlyNames,
          );
        }
        validateOptions(issues, widget.options, widget.id);
        validateChoiceDefault(
          issues,
          widget.defaultValue,
          widget.options,
          widget.id,
          widget.kind,
        );
        break;
      }
      case "gauge": {
        validateSource(issues, widget.source, widget.id, "source", artifactNames);
        validateMapping(issues, widget.mapping, widget.id, "mapping", artifactNames);
        validateRangeBounds(
          issues,
          widget.min,
          widget.max,
          widget.id,
          FIELD_GAUGE_MIN,
          FIELD_GAUGE_MAX,
        );
        break;
      }
      case "sparkline": {
        validateSource(issues, widget.source, widget.id, "source", artifactNames);
        validateMapping(issues, widget.mapping, widget.id, "mapping", artifactNames);
        const depth = widget.historyDepth;
        if (
          !Number.isFinite(depth) ||
          depth < SPARKLINE_DEPTH_MIN ||
          depth > SPARKLINE_DEPTH_MAX
        ) {
          issues.push({
            widgetId: widget.id,
            field: FIELD_HISTORY_DEPTH,
            messageKey: "miniapps.editor.validation.historyDepthRange",
            params: {
              min: String(SPARKLINE_DEPTH_MIN),
              max: String(SPARKLINE_DEPTH_MAX),
            },
          });
        }
        // The visible window: how many of the last samples fit on screen
        // before horizontal scrolling kicks in. Same 1..120 envelope as the
        // depth (the editor clamps; imports must not smuggle garbage).
        const visible = widget.visibleBars;
        if (visible !== undefined) {
          if (
            !Number.isFinite(visible) ||
            visible < 1 ||
            visible > SPARKLINE_DEPTH_MAX
          ) {
            issues.push({
              widgetId: widget.id,
              field: FIELD_SPARKLINE_VISIBLE,
              messageKey: "miniapps.editor.validation.sparklineVisibleRange",
              params: {
                min: "1",
                max: String(SPARKLINE_DEPTH_MAX),
              },
            });
          }
        }
        break;
      }
      case "table": {
        validateTable(issues, widget, artifactNames);
        break;
      }
      case "log-viewer": {
        validateSource(issues, widget.source, widget.id, "source", artifactNames);
        const maxLines = widget.maxLines;
        if (
          !Number.isFinite(maxLines) ||
          maxLines < LOG_MAX_LINES_MIN ||
          maxLines > LOG_MAX_LINES_MAX
        ) {
          issues.push({
            widgetId: widget.id,
            field: FIELD_MAX_LINES,
            messageKey: "miniapps.editor.validation.logMaxLinesRange",
            params: {
              min: String(LOG_MAX_LINES_MIN),
              max: String(LOG_MAX_LINES_MAX),
            },
          });
        }
        break;
      }
      case "link": {
        if (widget.url.trim() === "") {
          issues.push({
            widgetId: widget.id,
            field: FIELD_URL,
            messageKey: "miniapps.editor.validation.urlRequired",
          });
        } else if (!HTTP_URL_SCHEME_RE.test(widget.url.trim())) {
          issues.push({
            widgetId: widget.id,
            field: FIELD_URL,
            messageKey: "miniapps.editor.validation.urlScheme",
          });
        } else {
          checkRefs(
            issues,
            widget.url,
            widget.id,
            FIELD_URL,
            artifactNames,
            new Set<string>(),
          );
        }
        break;
      }
    }
  }

  return issues;
}

/** Whether `issues` contains an entry for `widgetId` (any field). */
export function hasWidgetIssue(
  issues: ReadonlyArray<MiniAppValidationIssue>,
  widgetId: string,
): boolean {
  return issues.some((issue) => issue.widgetId === widgetId);
}

/**
 * The first issue matching `widgetId` + `field`, or `undefined`. `widgetId`
 * is `undefined` for mini-app-level fields.
 */
export function findIssue(
  issues: ReadonlyArray<MiniAppValidationIssue>,
  widgetId: string | undefined,
  field: string,
): MiniAppValidationIssue | undefined {
  return issues.find(
    (issue) => issue.widgetId === widgetId && issue.field === field,
  );
}
