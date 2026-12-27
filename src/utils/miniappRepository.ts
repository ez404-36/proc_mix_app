// IPC wrapper around the Rust-side `miniapps` table.
//
// The Rust handlers (`list_miniapps`, `get_miniapp`, `save_miniapp`,
// `delete_miniapp`, registered in lib.rs) speak `MiniAppRecord`, a
// wire-format struct that uses `null` for absent optional fields (serde
// serialises `Option::None` as JSON `null` / omits it). The TS `MiniApp`
// type uses `undefined` for the same fields, so this module owns the
// `null <-> undefined` translation as a single boundary — exactly like
// `commandRepository` does for `Command` and `workflowRepository` for
// `Workflow`. UI code only ever sees `MiniApp` values.

import { invoke } from "@tauri-apps/api/core";
import type {
  MiniAppHttpSpec,
  MiniApp,
  MiniAppNotifyConfig,
  MiniAppAction,
  MiniAppWidget,
  PanelSize,
  Shell,
  StatusMapping,
  StatusSource,
  TextStyle,
  VariableSpec,
  WidgetLayout,
  WidgetStyle,
} from "../types";
import {
  mergeArtifactVariableSpecs,
  type ArtifactSpecSource,
} from "./miniappInlineCommand";
import { isPlatform } from "../types";
import {
  makeEnumGuard,
  nullToUndef,
  omitWhenUndefined,
  undefToNull,
} from "./repositoryHelpers";

/** Shell identifiers the Rust executor understands; narrows the wire string
 * so an unknown value decodes to `undefined` (executor falls back to its
 * per-platform default). Mirrors the guard in `commandRepository`. */
const isShell = makeEnumGuard<Shell>([
  "bash",
  "zsh",
  "fish",
  "sh",
  "pwsh",
  "powershell",
  "cmd",
]);

/** Status-mapping modes the runner understands; an unknown value falls back
 * to `"raw"` so a malformed mapping never crashes the decoder. */
const isStatusMode = makeEnumGuard<"raw" | "mapped" | "numeric">([
  "raw",
  "mapped",
  "numeric",
]);

/** Per-rule match strategies the poller understands; an unknown/absent value
 * falls back to `undefined` here (`applyStatusMapping` treats that as
 * `"exact"`), so a malformed record never crashes the decoder. */
const isMatchMode = makeEnumGuard<"exact" | "contains" | "regex">([
  "exact",
  "contains",
  "regex",
]);

/** HTTP methods the kernel-side probe accepts; an unknown value decodes to
 *  `"GET"` so a malformed record never crashes hydration (validation surfaces
 *  the real problem in the editor instead). */
const isHttpMethod = makeEnumGuard<"GET" | "POST">(["GET", "POST"]);

/** Artifact variants the UI renders; an unknown value falls back to `"text"`. */
const isArtifactVariant = makeEnumGuard<"path" | "text" | "secret">([
  "path",
  "text",
  "secret",
]);

/** Text-alignment values the text widget renders; an unknown value falls back
 * to `"left"`. */
const isTextAlign = makeEnumGuard<"left" | "center" | "right">([
  "left",
  "center",
  "right",
]);

/** Fill/outline variants a button or toggle widget's `style` renders; an
 * unknown value falls back to `"fill"`. */
const isWidgetVariant = makeEnumGuard<"fill" | "outline">([
  "fill",
  "outline",
]);

/** Guard for a persisted Interface tab: an id and non-empty label are the
 *  minimum useful shape; malformed entries are dropped at the IPC boundary. */
function isMiniAppTab(value: MiniAppTabRecord): boolean {
  return (
    typeof value.id === "string" &&
    value.id.trim() !== "" &&
    typeof value.label === "string" &&
    value.label.trim() !== ""
  );
}

/** Default panel size for a mini-app that carries no `panelSize` on the wire
 *  (legacy rows, or a payload built before the column existed). Mirrors the
 *  Rust `default_panel_size` so both sides agree on the compact-control-panel
 *  fallback without an extra round-trip. */
const DEFAULT_PANEL_SIZE: PanelSize = { w: 400, h: 320 };

/** Wire format matching the Rust `PanelSizeRecord` struct. */
export interface PanelSizeRecord {
  w: number;
  h: number;
}

/** Domain shape of a single `mapped`-rule entry (the element type of
 * `StatusMapping["rules"]`). */
type StatusRule = NonNullable<StatusMapping["rules"]>[number];

/** Domain shape of a toggle widget's optional poll config (the element type
 * of the `toggle` variant's `status` field). */
type ToggleStatus = NonNullable<
  Extract<MiniAppWidget, { kind: "toggle" }>["status"]
>;

/** Domain shape of a `status` widget's optional notify config (W5). */
type StatusNotify = NonNullable<
  Extract<MiniAppWidget, { kind: "status" }>["notify"]
>;

/**
 * Wire format that matches the Rust `MiniAppActionRecord` enum. It is a
 * single interface with `kind: string` (mirroring the `WorkflowNodeRecord`
 * convention) rather than a discriminated union: a `commandRef` carries
 * `commandId`; an `inline` carries `name` / `script` / etc. Optional fields
 * are `T | null` because serde serialises `Option<T>` as JSON `null`.
 */
export interface MiniAppActionRecord {
  kind: string;
  commandId?: string | null;
  name?: string;
  script?: string;
  shell?: string | null;
  args?: string[] | null;
  workingDir?: string | null;
  env?: Record<string, string> | null;
  runAsAdmin?: boolean;
  variables?: VariableSpec[];
  // `http` variant — the shared `MiniAppHttpSpec` fields, flattened onto the
  // same interface (the `WorkflowNodeRecord` convention).
  url?: string;
  method?: string;
  headers?: Record<string, string> | null;
  body?: string | null;
  intervalMs?: number | null;
}

/** Wire format matching the Rust `StatusSourceRecord` enum. */
export interface StatusSourceRecord {
  kind: string;
  commandId?: string | null;
  script?: string;
  shell?: string | null;
  variables?: VariableSpec[];
  // `http` variant — the shared `MiniAppHttpSpec` fields, flattened onto the
  // same interface (the `WorkflowNodeRecord` convention).
  url?: string;
  method?: string;
  headers?: Record<string, string> | null;
  body?: string | null;
  intervalMs?: number | null;
  // `self` variant carries no author-visible configuration.
}

/** Wire format matching the Rust `StatusRuleRecord` (`match_value` is
 * renamed to `match` on the wire, mirroring the TS shape verbatim). */
export interface StatusRuleRecord {
  match: string;
  matchMode?: string | null;
  label: string;
  color?: string | null;
}

/** Wire format matching the Rust `NumericThresholdRecord` — one lower bound
 *  of a numeric mapping's colour bands. */
export interface NumericThresholdRecord {
  from: number;
  fromVariable?: string | null;
  color?: string | null;
}

/** Wire format matching the Rust `MiniAppTableColumnRecord` — one column
 *  of a `table` widget. */
export interface MiniAppTableColumnRecord {
  name: string;
  index: number;
  title?: string | null;
}

/** Wire format matching the Rust `MiniAppTableRowActionRecord` — one
 *  per-row action button of a `table` widget (always inline; the row's
 *  `row.<column>` values reach the script via `variableValues`). */
export interface MiniAppTableRowActionRecord {
  label: string;
  icon?: string | null;
  script: string;
  runAsAdmin?: boolean;
  shell?: string | null;
}

/** Wire format matching the Rust `StatusMappingRecord`. */
export interface StatusMappingRecord {
  field?: string | null;
  mode: string;
  rules?: StatusRuleRecord[] | null;
  numericThresholds?: NumericThresholdRecord[] | null;
}
/** Wire format matching the Rust `ToggleStatusRecord` (the toggle widget's
 * optional poll config). */
export interface ToggleStatusRecord {
  source: StatusSourceRecord;
  intervalMs?: number | null;
  mapping: StatusMappingRecord;
  /** Status value that means "switch is ON"; `null` when unconfigured. */
  onValue?: string | null;
}

/** Wire format matching the Rust `MiniAppNotifyRuleRecord` — one W5 notify
 *  rule (the same match/matchMode pair as a mapping rule, without label). */
export interface MiniAppNotifyRuleRecord {
  match: string;
  matchMode?: string | null;
}

/** Wire format matching the Rust `MiniAppNotifyConfigRecord` — the `status`
 *  widget's optional system-notification rules plus title/body templates. */
export interface MiniAppNotifyConfigRecord {
  rules: MiniAppNotifyRuleRecord[];
  title: string;
  body: string;
}

/** Wire format matching the Rust `TextStyleRecord`. `color` is `T | null`
 * because serde serialises `Option<T>` as JSON `null`; the remaining fields
 * are plain (non-nullable) values. */
export interface TextStyleRecord {
  fontSize: number;
  color?: string | null;
  bold: boolean;
  italic: boolean;
  align: string;
}

/** Wire format matching the Rust `WidgetStyleRecord`. `color` is `T | null`
 * because serde serialises `Option<T>` as JSON `null`; `variant` is a plain
 * (non-nullable) value. */
export interface WidgetStyleRecord {
  color?: string | null;
  variant: string;
}

/**
 * Wire format matching the Rust `MiniAppWidgetRecord` enum — a single
 * interface with `kind: string` plus variant-specific optional fields,
 * mirroring `WorkflowNodeRecord`. `button` sets `action`; `toggle` sets
 * `onAction` / `offAction` / optional `status`; `status` sets `source` /
 * `intervalMs` / `mapping`; `artifact` sets `value` / `variant`; `text` sets
 * `content` / `style`; `table` sets `source` / `intervalMs` / `columns` /
 * `rowActions` / optional `delimiter`.
 *
 * `layout` carries the canvas position/size. It is optional on the wire
 * because the Rust side may not emit it yet (the column is added in a
 * follow-up); `recordToWidget` synthesises a kind-appropriate default when
 * absent so legacy rows still hydrate. When present it round-trips verbatim.
 */
export interface MiniAppWidgetRecord {
  id: string;
  kind: string;
  layout?: WidgetLayout;
  label: string;
  name?: string;
  icon?: string | null;
  action?: MiniAppActionRecord | null;
  // `button` only: optional confirmation prompt shown before the action
  // runs (`${name}` refs resolve at click time). Mirrors the Rust field's
  // `#[serde(default, skip_serializing_if = "Option::is_none")]` — `None`
  // is absent on the wire, so legacy rows decode with `undefined`.
  confirm?: string | null;
  onAction?: MiniAppActionRecord | null;
  offAction?: MiniAppActionRecord | null;
  status?: ToggleStatusRecord | null;
  // `toggle` only: widget ids whose polling pauses while the switch is not
  // ON. Absent / null / empty on the wire → no poll control.
  pausesPollingOf?: string[] | null;
  source?: StatusSourceRecord | null;
  intervalMs?: number;
  mapping?: StatusMappingRecord | null;
  value?: string;
  variant?: string;
  persist?: boolean;
  content?: string;
  // `slider` / `select` / `checklist` carry a target artifact name (the
  // artifact widget the value is written into) plus, per kind, the numeric
  // range (`slider`) or the option list (`select` / `checklist`).
  targetArtifact?: string;
  // `slider` carries a number (initial position); `select` / `checklist`
  // carry a string (initial choice / initial checks). Absent / null on the
  // wire → the legacy default (slider at `max`, choices unselected).
  defaultValue?: number | string | null;
  min?: number;
  max?: number;
  step?: number;
  unit?: string | null;
  options?: MiniAppOptionRecord[];
  // `sparkline` only: how many recent values the session history keeps.
  historyDepth?: number;
  // `sparkline` only: how many of the last samples fit the visible window
  // (1..120, default 20); the rest scrolls horizontally.
  visibleBars?: number | null;
  // `table` only: output columns, per-row actions, and the optional cell
  // delimiter (absent/null = split on whitespace).
  columns?: MiniAppTableColumnRecord[];
  rowActions?: MiniAppTableRowActionRecord[];
  delimiter?: string | null;
  // `log-viewer` only: session buffer cap and autoscroll (W5).
  maxLines?: number;
  autoScroll?: boolean;
  // `link` only: the URL template (supports `${name}` artifact refs).
  url?: string;
  // `status` only: optional system-notification rules (W5).
  notify?: MiniAppNotifyConfigRecord | null;
  // `text` sends a `TextStyleRecord`; `button` / `toggle` send a
  // `WidgetStyleRecord`. Both share the wire key `style` because each
  // widget `kind` is a distinct Rust enum variant with its own `style`
  // field — this flattened TS interface just needs to accept either shape.
  style?: TextStyleRecord | WidgetStyleRecord | null;
}

/** One option in a `select` / `checklist` widget — mirrors the Rust
 *  `MiniAppOptionRecord`. Both fields are plain required strings. */
export interface MiniAppOptionRecord {
  value: string;
  label: string;
}

/**
 * Wire format matching the Rust `StatusProbeResult` struct returned by the
 * headless `run_miniapp_status_probe` command (`#[serde(rename_all =
 * "camelCase")]`). `fields` carries the extracted output-schema values,
 * `returnValue` the command's chosen return value, and `stdoutTail` a
 * trimmed stdout slice for a no-schema probe. Structurally identical to the
 * `StatusProbeResult` interface the status poller consumes — they are kept
 * as separate declarations so this repository stays the single owner of the
 * wire vocabulary (`*Record`), matching the encode/decode convention used
 * for every other Rust-facing struct in this module.
 */
export interface StatusProbeResultRecord {
  status: string;
  exitCode: number | null;
  fields: Record<string, unknown>;
  returnValue: unknown | null;
  stdoutTail: string | null;
  /** HTTP probes only: the response body exceeded the kernel-side 1 MiB cap
   *  and was cut. Shell probes never set it (absent = not truncated). */
  truncated?: boolean;
}

/**
 * Wire format that matches the Rust `MiniAppRecord` struct exactly.
 * Optional fields are `T | null` (not `T | undefined`) because serde
 * serialises `Option<T>` as JSON `null`. `widgets` may be absent on a
 * minimal wire payload (Rust `#[serde(default)]`) and defaults to `[]`.
 */
export interface MiniAppRecord {
  id: string;
  name: string;
  /** i18next key for the display name; set only by built-in seeds. */
  nameKey?: string | null;
  description?: string | null;
  /** i18next key for the display description; set only by built-in seeds. */
  descriptionKey?: string | null;
  icon?: string | null;
  widgets?: MiniAppWidgetRecord[];
  tabs?: MiniAppTabsRecord | null;
  tags: string[];
  categoryId?: string | null;
  favorite: boolean;
  createdAt: string;
  updatedAt: string;
  lastRunAt?: string | null;
  runCount: number;
  os?: string[] | null;
  panelSize?: PanelSizeRecord;
}

/** Wire format matching the Rust `MiniAppTabRecord`. */
export interface MiniAppTabRecord {
  id: string;
  label: string;
  icon?: string | null;
}

/** Wire format matching the Rust `MiniAppTabsRecord`. */
export interface MiniAppTabsRecord {
  tabs?: MiniAppTabRecord[] | null;
  widgetTabs?: Record<string, string> | null;
  tabLayouts?: Record<string, Record<string, WidgetLayout>> | null;
  tabPanelSizes?: Record<string, PanelSizeRecord> | null;
}

/**
 * One mini-app row that exists in SQLite but could not be decoded by THIS
 * build (mirrors the Rust `SkippedMiniAppRow` struct). The row is NOT
 * deleted — the backend reports it so the UI can warn the user instead of
 * silently hiding their data.
 */
export interface SkippedMiniAppRow {
  id: string;
  name: string;
  /** The backend decode failure that caused the row to be skipped. */
  error: string;
}

/**
 * Wire format of the `list_miniapps` command result (mirrors the Rust
 * `MiniAppListResult` struct). `miniapps` is already mapped to app-domain
 * `MiniApp` objects by `listMiniAppsFromDb`; `skipped` rows stay raw so the
 * caller can surface exactly what could not be loaded.
 */
export interface MiniAppListResult {
  miniapps: MiniApp[];
  skipped: SkippedMiniAppRow[];
}

function actionToRecord(a: MiniAppAction): MiniAppActionRecord {
  if (a.kind === "commandRef") {
    return { kind: "commandRef", commandId: a.commandId };
  }
  if (a.kind === "http") {
    return httpSpecToRecord(a);
  }
  return {
    kind: "inline",
    name: a.name,
    script: a.script,
    shell: undefToNull(a.shell),
    args: undefToNull(a.args),
    workingDir: undefToNull(a.workingDir),
    env: undefToNull(a.env),
    // `runAsAdmin` is a plain bool on the Rust side (`#[serde(default)]`),
    // so always send it — toggling it OFF must persist (a `?? false` omit
    // would otherwise leave a stale `true` in SQLite).
    runAsAdmin: a.runAsAdmin ?? false,
    // Omit `variables` when absent to mirror the Rust
    // `skip_serializing_if = "Option::is_none"` contract — the same choice
    // `commandRepository` makes for the `Command.variables` column.
    ...omitWhenUndefined("variables", a.variables),
  };
}

function recordToAction(r: MiniAppActionRecord): MiniAppAction {
  if (r.kind === "commandRef") {
    return { kind: "commandRef", commandId: r.commandId ?? "" };
  }
  if (r.kind === "http") {
    return recordToHttpSpec(r);
  }
  // "inline" — and the defensive fallback for any unrecognised kind: a
  // malformed action decodes to a no-op inline rather than crashing
  // hydration (the editor surfaces the real problem to the user).
  const shellValue =
    r.shell !== null && r.shell !== undefined && isShell(r.shell)
      ? r.shell
      : undefined;
  return {
    kind: "inline",
    name: r.name ?? "",
    script: r.script ?? "",
    shell: shellValue,
    args: nullToUndef(r.args),
    workingDir: nullToUndef(r.workingDir),
    env: nullToUndef(r.env),
    runAsAdmin: r.runAsAdmin ?? false,
    // `variables` collapses to `undefined` when the record carries no value,
    // an empty array, OR an explicit `null` — matching the
    // `commandRepository` convention for ergonomic `action.variables?.length`.
    variables:
      r.variables !== undefined &&
      r.variables !== null &&
      r.variables.length > 0
        ? r.variables
        : undefined,
  };
}

function sourceToRecord(s: StatusSource): StatusSourceRecord {
  if (s.kind === "commandRef") {
    return { kind: "commandRef", commandId: s.commandId };
  }
  if (s.kind === "self") {
    return { kind: "self" };
  }
  if (s.kind === "http") {
    return httpSpecToRecord(s);
  }
  return {
    kind: "inline",
    script: s.script,
    shell: undefToNull(s.shell),
    ...omitWhenUndefined("variables", s.variables),
  };
}

function recordToSource(r: StatusSourceRecord): StatusSource {
  if (r.kind === "commandRef") {
    return { kind: "commandRef", commandId: r.commandId ?? "" };
  }
  if (r.kind === "self") {
    return { kind: "self" };
  }
  if (r.kind === "http") {
    return recordToHttpSpec(r);
  }
  const shellValue =
    r.shell !== null && r.shell !== undefined && isShell(r.shell)
      ? r.shell
      : undefined;
  return {
    kind: "inline",
    script: r.script ?? "",
    shell: shellValue,
    variables:
      r.variables !== undefined &&
      r.variables !== null &&
      r.variables.length > 0
        ? r.variables
        : undefined,
  };
}

/**
 * Encode the shared `MiniAppHttpSpec` fields for the `http` variant of either
 * discriminated union (`MiniAppAction` / `StatusSource`). Optional fields
 * collapse to `null` per the wire convention; `method` is a plain literal.
 */
function httpSpecToRecord(
  spec: MiniAppHttpSpec,
): MiniAppActionRecord & StatusSourceRecord {
  return {
    kind: "http",
    url: spec.url,
    method: spec.method,
    headers: undefToNull(spec.headers),
    body: undefToNull(spec.body),
    intervalMs: undefToNull(spec.intervalMs),
  };
}

/**
 * Decode the `http` variant of either wire record into the shared domain
 * shape. A malformed `method` falls back to `"GET"` (see the guard above); an
 * absent `url` decodes to the empty string so validation reports a
 * repairable `urlRequired` issue instead of the decoder crashing.
 */
function recordToHttpSpec(
  r: MiniAppActionRecord | StatusSourceRecord,
): Extract<MiniAppAction, { kind: "http" }> {
  const method =
    r.method !== undefined && r.method !== null && isHttpMethod(r.method)
      ? r.method
      : "GET";
  return {
    kind: "http",
    url: r.url ?? "",
    method,
    headers: nullToUndef(r.headers),
    body: nullToUndef(r.body),
    intervalMs: nullToUndef(r.intervalMs),
  };
}

function ruleToRecord(rule: StatusRule): StatusRuleRecord {
  return {
    match: rule.match,
    matchMode: undefToNull(rule.matchMode),
    label: rule.label,
    color: undefToNull(rule.color),
  };
}

function recordToRule(r: StatusRuleRecord): StatusRule {
  const matchMode = r.matchMode;
  return {
    match: r.match,
    matchMode:
      matchMode !== null && matchMode !== undefined && isMatchMode(matchMode)
        ? matchMode
        : undefined,
    label: r.label,
    color: nullToUndef(r.color),
  };
}

function mappingToRecord(m: StatusMapping): StatusMappingRecord {
  return {
    field: undefToNull(m.field),
    mode: m.mode,
    rules: m.rules ? m.rules.map(ruleToRecord) : null,
    numericThresholds: m.numericThresholds
      ? m.numericThresholds.map((threshold) => ({
          from: threshold.from,
          fromVariable: undefToNull(threshold.fromVariable),
          color: undefToNull(threshold.color),
        }))
      : null,
  };
}

function recordToMapping(r: StatusMappingRecord): StatusMapping {
  return {
    field: nullToUndef(r.field),
    mode: isStatusMode(r.mode) ? r.mode : "raw",
    rules: r.rules ? r.rules.map(recordToRule) : undefined,
    numericThresholds: r.numericThresholds
      ? r.numericThresholds
          .filter((threshold) => Number.isFinite(threshold.from))
          .map((threshold) => ({
            from: threshold.from,
            fromVariable: nullToUndef(threshold.fromVariable),
            color: nullToUndef(threshold.color),
          }))
      : undefined,
  };
}

function toggleStatusToRecord(s: ToggleStatus): ToggleStatusRecord {
  return {
    source: sourceToRecord(s.source),
    intervalMs: undefToNull(s.intervalMs),
    mapping: mappingToRecord(s.mapping),
    onValue: undefToNull(s.onValue),
  };
}

function recordToToggleStatus(r: ToggleStatusRecord): ToggleStatus {
  return {
    source: recordToSource(r.source),
    intervalMs: nullToUndef(r.intervalMs),
    mapping: recordToMapping(r.mapping),
    onValue: nullToUndef(r.onValue),
  };
}

/**
 * Encode a `status` widget's notify config. Rules keep their author's
 * match/matchMode verbatim; `matchMode` collapses to `null` when absent so
 * the Rust `Option<MatchMode>` decodes to `None` (the poller then treats it
 * as `"exact"`, the pre-W2 default).
 */
function notifyToRecord(n: StatusNotify): MiniAppNotifyConfigRecord {
  return {
    rules: n.rules.map((rule) => ({
      match: rule.match,
      matchMode: undefToNull(rule.matchMode),
    })),
    title: n.title,
    body: n.body,
  };
}

/**
 * Decode a notify config defensively: an unknown `matchMode` falls back to
 * `undefined` (`"exact"` at evaluation time) and a non-array `rules` collapses
 * to `[]` rather than crashing hydration — the editor surfaces real problems
 * through validation instead.
 */
function recordToNotify(r: MiniAppNotifyConfigRecord): StatusNotify {
  return {
    rules: (Array.isArray(r.rules) ? r.rules : []).map((rule) => {
      const matchMode = rule.matchMode;
      return {
        match: rule.match,
        matchMode:
          matchMode !== null && matchMode !== undefined && isMatchMode(matchMode)
            ? matchMode
            : undefined,
      };
    }),
    title: r.title,
    body: r.body,
  };
}

/**
 * Kind-appropriate canvas layout used when a wire record carries no `layout`
 * (legacy rows persisted before the canvas editor, or a Rust side that has
 * not yet learned the column). Sizes mirror the editor's `makeWidget`
 * defaults so a freshly-loaded widget renders at the same footprint a
 * newly-created one would.
 */
function defaultWidgetLayout(kind: string): WidgetLayout {
  switch (kind) {
    case "button":
      return { x: 16, y: 16, w: 140, h: 44 };
    case "toggle":
      return { x: 16, y: 16, w: 160, h: 44 };
    case "status":
      return { x: 16, y: 16, w: 220, h: 60 };
    case "artifact":
      return { x: 16, y: 16, w: 200, h: 56 };
    case "text":
      return { x: 16, y: 16, w: 200, h: 40 };
    case "slider":
    case "select":
      return { x: 16, y: 16, w: 180, h: 48 };
    case "checklist":
      return { x: 16, y: 16, w: 180, h: 56 };
    case "gauge":
    case "sparkline":
      return { x: 16, y: 16, w: 220, h: 64 };
    case "table":
      return { x: 16, y: 16, w: 280, h: 160 };
    case "log-viewer":
      return { x: 16, y: 16, w: 240, h: 120 };
    case "link":
      return { x: 16, y: 16, w: 160, h: 40 };
    default:
      return { x: 16, y: 16, w: 200, h: 60 };
  }
}

/** Fallback text style used when a wire record carries no `style` (legacy
 * rows, or a payload built before the text widget existed). Mirrors the
 * `TextStyle` defaults documented on the domain type. */
const DEFAULT_TEXT_STYLE: TextStyle = {
  fontSize: 14,
  color: undefined,
  bold: false,
  italic: false,
  align: "left",
};

function textStyleToRecord(s: TextStyle): TextStyleRecord {
  return {
    fontSize: s.fontSize,
    color: undefToNull(s.color),
    bold: s.bold,
    italic: s.italic,
    align: s.align,
  };
}

function recordToTextStyle(
  r: TextStyleRecord | WidgetStyleRecord | null | undefined,
): TextStyle {
  if (r === null || r === undefined || "variant" in r) {
    return { ...DEFAULT_TEXT_STYLE };
  }
  return {
    fontSize:
      typeof r.fontSize === "number" && Number.isFinite(r.fontSize)
        ? r.fontSize
        : DEFAULT_TEXT_STYLE.fontSize,
    color: nullToUndef(r.color),
    bold: r.bold ?? DEFAULT_TEXT_STYLE.bold,
    italic: r.italic ?? DEFAULT_TEXT_STYLE.italic,
    align: isTextAlign(r.align) ? r.align : DEFAULT_TEXT_STYLE.align,
  };
}

/** Wire numbers for the slider range may be absent (older/newer builds) or
 *  non-finite (corrupt data); collapse both to the caller's fallback so the
 *  hydrated widget always carries concrete finite numbers. */
function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function widgetStyleToRecord(s: WidgetStyle): WidgetStyleRecord {
  return {
    color: undefToNull(s.color),
    variant: s.variant,
  };
}

/** Decode a wire `style` for a button/toggle widget. The `MiniAppWidgetRecord`
 * field is shared across widget kinds (`text` sends a `TextStyleRecord`,
 * `button`/`toggle` send a `WidgetStyleRecord`), so this narrows via the
 * `variant` key — unique to `WidgetStyleRecord` — before decoding. Unlike
 * `recordToTextStyle`, `style` is OPTIONAL at the domain level: an absent or
 * mismatched record collapses to `undefined` (fully default rendering)
 * rather than a concrete default object — mirroring `WidgetStyle`'s
 * optionality on `MiniAppWidget`. */
function recordToWidgetStyle(
  r: TextStyleRecord | WidgetStyleRecord | null | undefined,
): WidgetStyle | undefined {
  if (r === null || r === undefined || !("variant" in r)) {
    return undefined;
  }
  return {
    color: nullToUndef(r.color),
    variant: isWidgetVariant(r.variant) ? r.variant : "fill",
  };
}

/** Encode a `table` widget's columns for the wire. `title` collapses to
 *  `null` when absent (the renderer falls back to the column `name`). */
function tableColumnsToRecord(
  columns: Extract<MiniAppWidget, { kind: "table" }>["columns"],
): MiniAppTableColumnRecord[] {
  return columns.map((column) => ({
    name: column.name,
    index: column.index,
    title: undefToNull(column.title),
  }));
}

/** Decode wire columns defensively: a non-finite `index` (corrupt data)
 *  collapses to `0` so the hydrated column always picks a concrete cell. */
function recordToTableColumns(
  columns: MiniAppTableColumnRecord[] | undefined,
): Extract<MiniAppWidget, { kind: "table" }>["columns"] {
  return (columns ?? []).map((column) => ({
    name: column.name,
    index: finiteOr(column.index, 0),
    title: nullToUndef(column.title),
  }));
}

/** Encode a `table` widget's row actions for the wire. `runAsAdmin` is a
 *  plain bool on the Rust side, so it is always sent (same rule as
 *  {@link actionToRecord}). */
function rowActionsToRecord(
  actions: Extract<MiniAppWidget, { kind: "table" }>["rowActions"],
): MiniAppTableRowActionRecord[] {
  return actions.map((action) => ({
    label: action.label,
    icon: undefToNull(action.icon),
    script: action.script,
    runAsAdmin: action.runAsAdmin ?? false,
    shell: undefToNull(action.shell),
  }));
}

/** Decode wire row actions defensively: an unknown shell value falls back
 *  to `undefined` (the executor picks its per-platform default), mirroring
 *  {@link recordToAction}. */
function recordToRowActions(
  actions: MiniAppTableRowActionRecord[] | undefined,
): Extract<MiniAppWidget, { kind: "table" }>["rowActions"] {
  return (actions ?? []).map((action) => ({
    label: action.label,
    icon: nullToUndef(action.icon),
    script: action.script,
    runAsAdmin: action.runAsAdmin ?? false,
    shell:
      action.shell !== null && action.shell !== undefined && isShell(action.shell)
        ? action.shell
        : undefined,
  }));
}

function widgetToRecord(w: MiniAppWidget): MiniAppWidgetRecord {
  switch (w.kind) {
    case "button":
      return {
        kind: "button",
        id: w.id,
        layout: w.layout,
        label: w.label,
        icon: undefToNull(w.icon),
        action: actionToRecord(w.action),
        confirm: undefToNull(w.confirm),
        style: w.style ? widgetStyleToRecord(w.style) : null,
      };
    case "toggle":
      return {
        kind: "toggle",
        id: w.id,
        layout: w.layout,
        label: w.label,
        onAction: actionToRecord(w.onAction),
        offAction: actionToRecord(w.offAction),
        status: w.status ? toggleStatusToRecord(w.status) : null,
        pausesPollingOf:
          w.pausesPollingOf !== undefined && w.pausesPollingOf.length > 0
            ? w.pausesPollingOf
            : null,
        style: w.style ? widgetStyleToRecord(w.style) : null,
      };
    case "status":
      return {
        kind: "status",
        id: w.id,
        layout: w.layout,
        label: w.label,
        source: sourceToRecord(w.source),
        intervalMs: w.intervalMs,
        mapping: mappingToRecord(w.mapping),
        notify: w.notify ? notifyToRecord(w.notify) : null,
      };
    case "artifact":
      return {
        kind: "artifact",
        id: w.id,
        layout: w.layout,
        name: w.name,
        label: w.label,
        value: w.value,
        variant: w.variant,
        persist: w.persist ?? false,
      };
    case "text":
      return {
        kind: "text",
        id: w.id,
        layout: w.layout,
        label: w.label,
        content: w.content,
        style: textStyleToRecord(w.style),
      };
    case "slider":
      return {
        kind: "slider",
        id: w.id,
        layout: w.layout,
        label: w.label,
        name: w.name,
        targetArtifact: w.targetArtifact,
        defaultValue: w.defaultValue ?? null,
        min: w.min,
        max: w.max,
        step: w.step,
        unit: undefToNull(w.unit),
      };
    case "select":
    case "checklist":
      return {
        kind: w.kind,
        id: w.id,
        layout: w.layout,
        label: w.label,
        name: w.name,
        targetArtifact: w.targetArtifact,
        defaultValue: w.defaultValue ?? null,
        options: w.options.map((option) => ({
          value: option.value,
          label: option.label,
        })),
      };
    case "gauge":
      return {
        kind: "gauge",
        id: w.id,
        layout: w.layout,
        label: w.label,
        source: sourceToRecord(w.source),
        intervalMs: w.intervalMs,
        mapping: mappingToRecord(w.mapping),
        min: w.min,
        max: w.max,
        unit: undefToNull(w.unit),
      };
    case "sparkline":
      return {
        kind: "sparkline",
        id: w.id,
        layout: w.layout,
        label: w.label,
        source: sourceToRecord(w.source),
        intervalMs: w.intervalMs,
        mapping: mappingToRecord(w.mapping),
        historyDepth: w.historyDepth,
        visibleBars: w.visibleBars ?? null,
        unit: undefToNull(w.unit),
      };
    case "table":
      return {
        kind: "table",
        id: w.id,
        layout: w.layout,
        label: w.label,
        source: sourceToRecord(w.source),
        intervalMs: w.intervalMs,
        columns: tableColumnsToRecord(w.columns),
        rowActions: rowActionsToRecord(w.rowActions),
        delimiter: undefToNull(w.delimiter),
      };
    case "log-viewer":
      return {
        kind: "log-viewer",
        id: w.id,
        layout: w.layout,
        label: w.label,
        source: sourceToRecord(w.source),
        intervalMs: w.intervalMs,
        maxLines: w.maxLines,
        autoScroll: w.autoScroll,
      };
    case "link":
      return {
        kind: "link",
        id: w.id,
        layout: w.layout,
        label: w.label,
        url: w.url,
      };
  }
}

function recordToWidget(r: MiniAppWidgetRecord): MiniAppWidget {
  const layout = r.layout ?? defaultWidgetLayout(r.kind);
  switch (r.kind) {
    case "button":
      return {
        kind: "button",
        id: r.id,
        layout,
        label: r.label,
        icon: nullToUndef(r.icon),
        action: r.action
          ? recordToAction(r.action)
          : { kind: "commandRef", commandId: "" },
        confirm: nullToUndef(r.confirm),
        style: recordToWidgetStyle(r.style),
      };
    case "toggle":
      return {
        kind: "toggle",
        id: r.id,
        layout,
        label: r.label,
        onAction: r.onAction
          ? recordToAction(r.onAction)
          : { kind: "commandRef", commandId: "" },
        offAction: r.offAction
          ? recordToAction(r.offAction)
          : { kind: "commandRef", commandId: "" },
        status: r.status ? recordToToggleStatus(r.status) : undefined,
        pausesPollingOf:
          Array.isArray(r.pausesPollingOf) && r.pausesPollingOf.length > 0
            ? r.pausesPollingOf.filter((id) => typeof id === "string")
            : undefined,
        style: recordToWidgetStyle(r.style),
      };
    case "status":
      return {
        kind: "status",
        id: r.id,
        layout,
        label: r.label,
        source: r.source
          ? recordToSource(r.source)
          : { kind: "commandRef", commandId: "" },
        intervalMs: r.intervalMs ?? 0,
        mapping: r.mapping ? recordToMapping(r.mapping) : { mode: "raw" },
        notify: r.notify ? recordToNotify(r.notify) : undefined,
      };
    case "artifact":
      return {
        kind: "artifact",
        id: r.id,
        layout,
        name: r.name ?? "",
        label: r.label,
        value: r.value ?? "",
        variant:
          r.variant !== undefined && isArtifactVariant(r.variant)
            ? r.variant
            : "text",
        persist: r.persist ?? false,
      };
    case "text":
      return {
        kind: "text",
        id: r.id,
        layout,
        label: r.label,
        content: r.content ?? "",
        style: recordToTextStyle(r.style),
      };
    case "slider":
      return {
        kind: "slider",
        id: r.id,
        layout,
        label: r.label,
        name: r.name ?? "",
        targetArtifact: r.targetArtifact ?? "",
        defaultValue:
          typeof r.defaultValue === "number" && Number.isFinite(r.defaultValue)
            ? r.defaultValue
            : undefined,
        min: finiteOr(r.min, 0),
        max: finiteOr(r.max, 100),
        step: finiteOr(r.step, 1),
        unit: nullToUndef(r.unit),
      };
    case "select":
    case "checklist":
      return {
        kind: r.kind === "checklist" ? "checklist" : "select",
        id: r.id,
        layout,
        label: r.label,
        name: r.name ?? "",
        targetArtifact: r.targetArtifact ?? "",
        defaultValue:
          typeof r.defaultValue === "string" ? r.defaultValue : undefined,
        options: (r.options ?? []).map((option) => ({
          value: option.value,
          label: option.label,
        })),
      };
    case "gauge":
      return {
        kind: "gauge",
        id: r.id,
        layout,
        label: r.label,
        source: r.source
          ? recordToSource(r.source)
          : { kind: "commandRef", commandId: "" },
        intervalMs: r.intervalMs ?? 0,
        mapping: r.mapping ? recordToMapping(r.mapping) : { mode: "numeric" },
        min: finiteOr(r.min, 0),
        max: finiteOr(r.max, 100),
        unit: nullToUndef(r.unit),
      };
    case "sparkline":
      return {
        kind: "sparkline",
        id: r.id,
        layout,
        label: r.label,
        source: r.source
          ? recordToSource(r.source)
          : { kind: "commandRef", commandId: "" },
        intervalMs: r.intervalMs ?? 0,
        mapping: r.mapping ? recordToMapping(r.mapping) : { mode: "numeric" },
        historyDepth: finiteOr(r.historyDepth, 30),
        visibleBars:
          typeof r.visibleBars === "number" && Number.isFinite(r.visibleBars)
            ? r.visibleBars
            : undefined,
        unit: nullToUndef(r.unit),
      };
    case "table":
      return {
        kind: "table",
        id: r.id,
        layout,
        label: r.label,
        source: r.source
          ? recordToSource(r.source)
          : { kind: "commandRef", commandId: "" },
        intervalMs: r.intervalMs ?? 0,
        columns: recordToTableColumns(r.columns),
        rowActions: recordToRowActions(r.rowActions),
        delimiter: nullToUndef(r.delimiter),
      };
    case "log-viewer":
      return {
        kind: "log-viewer",
        id: r.id,
        layout,
        label: r.label,
        source: r.source
          ? recordToSource(r.source)
          : { kind: "commandRef", commandId: "" },
        intervalMs: r.intervalMs ?? 0,
        maxLines: finiteOr(r.maxLines, 100),
        autoScroll: r.autoScroll ?? true,
      };
    case "link":
      return {
        kind: "link",
        id: r.id,
        layout,
        label: r.label,
        url: r.url ?? "",
      };
    default:
      // Unknown widget kind — fall back to a minimal artifact so a malformed
      // record never crashes hydration. Preserves id/label for traceability.
      return {
        kind: "artifact",
        id: r.id,
        layout,
        name: r.name ?? "",
        label: r.label,
        value: "",
        variant: "text",
        persist: false,
      };
  }
}

/**
 * Coerce an arbitrary wire `panelSize` into a valid `PanelSize`, falling back
 * to {@link DEFAULT_PANEL_SIZE} when the value is absent or malformed (a
 * non-finite `w`/`h`). The boundary guard is here — at the entry point from
 * the wire — so consumers always see a concrete, finite size.
 */
function normalizePanelSize(value: PanelSizeRecord | undefined): PanelSize {
  if (
    value !== undefined &&
    typeof value.w === "number" &&
    Number.isFinite(value.w) &&
    typeof value.h === "number" &&
    Number.isFinite(value.h)
  ) {
    return { w: value.w, h: value.h };
  }
  return { ...DEFAULT_PANEL_SIZE };
}

/**
 * Coerce persisted per-tab geometry at the IPC boundary. Entries with no
 * finite layout values are dropped rather than allowing a corrupt record to
 * paint a widget at NaN; unknown widget ids are harmless and are pruned by
 * the editor when the owning widget is removed.
 */
function normalizeTabLayouts(
  value: MiniAppTabsRecord["tabLayouts"],
): MiniApp["tabLayouts"] {
  if (!value) return undefined;
  const next: NonNullable<MiniApp["tabLayouts"]> = {};
  let count = 0;
  for (const [tabId, layouts] of Object.entries(value)) {
    if (tabId === "" || !layouts) continue;
    const tabLayouts: Record<string, WidgetLayout> = {};
    for (const [widgetId, layout] of Object.entries(layouts)) {
      if (widgetId === "" || !layout) continue;
      tabLayouts[widgetId] = {
        x: finiteOr(layout.x, 0),
        y: finiteOr(layout.y, 0),
        w: finiteOr(layout.w, 160),
        h: finiteOr(layout.h, 48),
      };
      count += 1;
    }
    if (Object.keys(tabLayouts).length > 0) next[tabId] = tabLayouts;
  }
  return count > 0 ? next : undefined;
}

/** Coerce per-tab panel sizes, falling back to the shared panel on bad data. */
function normalizeTabPanelSizes(
  value: MiniAppTabsRecord["tabPanelSizes"],
): MiniApp["tabPanelSizes"] {
  if (!value) return undefined;
  const next: NonNullable<MiniApp["tabPanelSizes"]> = {};
  for (const [tabId, size] of Object.entries(value)) {
    if (tabId === "" || !size) continue;
    next[tabId] = normalizePanelSize(size);
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

/**
 * Convert a UI `MiniApp` into the wire-format record sent to Rust.
 * `undefined` fields collapse to `null` so the JSON payload always carries
 * an explicit value for every column.
 */
export function miniappToRecord(ma: MiniApp): MiniAppRecord {
  return {
    id: ma.id,
    name: ma.name,
    nameKey: undefToNull(ma.nameKey),
    description: undefToNull(ma.description),
    descriptionKey: undefToNull(ma.descriptionKey),
    icon: undefToNull(ma.icon),
    widgets: ma.widgets.map(widgetToRecord),
    tabs:
      (ma.tabs?.length ?? 0) > 0 ||
      ma.widgetTabs !== undefined ||
      ma.tabLayouts !== undefined ||
      ma.tabPanelSizes !== undefined
        ? {
            tabs: ma.tabs ?? [],
            widgetTabs: ma.widgetTabs ?? {},
            tabLayouts: ma.tabLayouts ?? {},
            tabPanelSizes: ma.tabPanelSizes ?? {},
          }
        : undefined,
    tags: ma.tags,
    categoryId: undefToNull(ma.categoryId),
    favorite: ma.favorite,
    createdAt: ma.createdAt,
    updatedAt: ma.updatedAt,
    lastRunAt: undefToNull(ma.lastRunAt),
    runCount: ma.runCount,
    os: undefToNull(ma.os),
    panelSize: { w: ma.panelSize.w, h: ma.panelSize.h },
  };
}

/**
 * Decode a wire-format record into a UI `MiniApp`. Null collapses to
 * `undefined` so consumers can use `??` / `?.` idiomatically; absent
 * `widgets` becomes an empty array so callers can always iterate.
 */
export function recordToMiniApp(r: MiniAppRecord): MiniApp {
  const osRecord = nullToUndef(r.os);
  return {
    id: r.id,
    name: r.name,
    nameKey: nullToUndef(r.nameKey),
    description: nullToUndef(r.description),
    descriptionKey: nullToUndef(r.descriptionKey),
    icon: nullToUndef(r.icon),
    widgets: (r.widgets ?? []).map(recordToWidget),
    tabs: r.tabs?.tabs?.length
      ? r.tabs.tabs.filter(isMiniAppTab).map((tab) => ({
          id: tab.id,
          label: tab.label,
          icon: nullToUndef(tab.icon),
        }))
      : undefined,
    widgetTabs:
      r.tabs?.tabs?.length && r.tabs.widgetTabs
        ? Object.fromEntries(
            Object.entries(r.tabs.widgetTabs).filter(([id, tabId]) =>
              r.tabs?.tabs?.some((tab) => tab.id === tabId && id !== ""),
            ),
          )
        : undefined,
    tabLayouts: normalizeTabLayouts(r.tabs?.tabLayouts),
    tabPanelSizes: normalizeTabPanelSizes(r.tabs?.tabPanelSizes),
    tags: r.tags,
    categoryId: nullToUndef(r.categoryId),
    favorite: r.favorite,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    lastRunAt: nullToUndef(r.lastRunAt),
    runCount: r.runCount,
    // `os` collapses to `undefined` (universal — no OS restriction) when the
    // record carries no value or an explicit `null`/empty array; each
    // surviving element is narrowed to `Platform` so a corrupt entry is dropped.
    os:
      osRecord && osRecord.length > 0
        ? osRecord.filter(isPlatform)
        : undefined,
    // `panelSize` defaults to the compact-control-panel size when the wire
    // payload omits it (legacy row, or a non-finite value) so the editor /
    // runner always render a concrete panel.
    panelSize: normalizePanelSize(r.panelSize),
  };
}

/**
 * Load every persisted mini-app from SQLite, oldest first, plus the rows
 * this build could not decode (mirrors the Rust `list_all_detailed`): the
 * store warns about `skipped` rows instead of silently hiding them.
 */
export async function listMiniAppsFromDb(): Promise<MiniAppListResult> {
  const result = await invoke<{
    miniapps: MiniAppRecord[];
    skipped: SkippedMiniAppRow[];
  }>("list_miniapps");
  return {
    miniapps: result.miniapps.map(recordToMiniApp),
    skipped: result.skipped,
  };
}

/** Fetch a single mini-app by id, or `null` when it does not exist. */
export async function getMiniAppFromDb(id: string): Promise<MiniApp | null> {
  const record = await invoke<MiniAppRecord | null>("get_miniapp", { id });
  return record ? recordToMiniApp(record) : null;
}

/** Insert-or-update a single mini-app. */
export async function saveMiniAppInDb(ma: MiniApp): Promise<void> {
  await invoke("save_miniapp", { miniapp: miniappToRecord(ma) });
}

/** Remove a mini-app by id. Idempotent — missing ids are not an error. */
export async function deleteMiniAppInDb(id: string): Promise<void> {
  await invoke("delete_miniapp", { id });
}

/**
 * Run a status source headlessly via the `run_miniapp_status_probe` command
 * and return its extracted status. The probe is silent (no execution-event
 * stream, no History row); admin elevation is rejected server-side. This is
 * the single IPC boundary the status poller calls — UI code never invokes
 * the command directly.
 *
 * `variableValues` is omitted from the wire payload when absent so it maps
 * to the Rust handler's `#[serde(default)]` empty map (mirroring the
 * `omitWhenUndefined` convention used for inline-script variables).
 *
 * @param source the status source (library command by id, an inline script,
 *   or an http request — dispatched to `run_miniapp_http_probe`).
 * @param variableValues optional `${var}` resolutions for the probe run.
 */
export async function runStatusProbe(
  source: StatusSource,
  variableValues?: Record<string, string>,
): Promise<StatusProbeResultRecord> {
  if (source.kind === "self") {
    return invoke<StatusProbeResultRecord>("run_miniapp_self_metrics");
  }
  // HTTP sources NEVER run through the shell executor or the renderer's
  // `fetch` — they dispatch to the kernel-side probe command, which performs
  // the substitution and the request itself (see `run_miniapp_http_probe`).
  if (source.kind === "http") {
    return invokeHttpProbe(
      {
        url: source.url,
        method: source.method,
        headers: source.headers,
        body: source.body,
        intervalMs: source.intervalMs,
      },
      variableValues,
    );
  }
  return invoke<StatusProbeResultRecord>("run_miniapp_status_probe", {
    input: {
      source: sourceToRecord(source),
      ...omitWhenUndefined("variableValues", variableValues),
    },
  });
}

/**
 * Run a widget ACTION's HTTP request headlessly via the same kernel command
 * the status poller uses (`run_miniapp_http_probe`). Buttons / toggles with an
 * `http` action fire webhooks and API calls without spawning a shell — still
 * no `fetch` from the renderer: this is the single IPC boundary for HTTP
 * execution, shared with {@link runStatusProbe}'s http dispatch.
 *
 * The command returns the same probe shape (the response body in
 * `returnValue`, `statusCode` / `durationMs` in `fields`); widget actions
 * only care that the request settled — the result is returned for callers
 * that want to inspect it.
 *
 * @param spec the action's HTTP request template (`${name}` substituted
 *   kernel-side).
 * @param variableValues optional artifact values for the substitution.
 */
export async function runMiniAppHttpAction(
  spec: MiniAppHttpSpec,
  variableValues?: Record<string, string>,
): Promise<StatusProbeResultRecord> {
  return invokeHttpProbe(spec, variableValues);
}

/**
 * Fire a mini-app system notification via the kernel command
 * (`miniapp_notify`). The renderer never touches the OS notification API —
 * the same "Rust owns system calls" boundary as `openPath` / sound playback:
 * Rust resolves the `${name}` templates in `title` / `body` through the same
 * `core/parser.rs` the executor uses, redacts secret artifact values, and
 * shows the notification through the existing `NotificationExt` path.
 *
 * `artifactSpecs` is the panel's artifact list: a `secret`-variant artifact
 * becomes a `sensitive` variable spec, which is what puts its value into the
 * kernel-side redaction set. Called by the status poller on a notify-rule
 * transition — never from widget code directly.
 *
 * @param config the notify rules plus title/body templates.
 * @param variableValues current artifact values for `${name}` resolution.
 * @param artifactSpecs the panel's artifacts (secret → sensitive spec).
 */
export async function sendMiniAppNotification(
  config: MiniAppNotifyConfig,
  variableValues: Readonly<Record<string, string>>,
  artifactSpecs: ReadonlyArray<ArtifactSpecSource>,
): Promise<void> {
  await invoke("miniapp_notify", {
    input: {
      title: config.title,
      body: config.body,
      ...omitWhenUndefined("variableValues", { ...variableValues }),
      variables: mergeArtifactVariableSpecs(undefined, artifactSpecs),
    },
  });
}

/** Shared IPC invocation for both http entry points above. Optional fields
 *  collapse to `null` per the wire convention; `variableValues` is omitted
 *  when absent so it maps to the Rust handler's `#[serde(default)]` empty
 *  map. */
async function invokeHttpProbe(
  spec: MiniAppHttpSpec,
  variableValues?: Record<string, string>,
): Promise<StatusProbeResultRecord> {
  return invoke<StatusProbeResultRecord>("run_miniapp_http_probe", {
    input: {
      probe: {
        url: spec.url,
        method: spec.method,
        headers: undefToNull(spec.headers),
        body: undefToNull(spec.body),
        intervalMs: undefToNull(spec.intervalMs),
      },
      ...omitWhenUndefined("variableValues", variableValues),
    },
  });
}
