export function minWidgetHeightFor(kind: MiniAppWidget["kind"]): number {
  return MIN_WIDGET_H_BY_KIND[kind];
}
import { MiniApp, MiniAppWidget, PanelSize, TextStyle, WidgetLayout, WidgetStyle } from "../../../types";
import type { Shell } from "../../../types";
import type { MiniAppHttpSpec } from "../../../types";
import { MiniAppValidationIssue } from "../../../utils/validateMiniApp";
import { DropdownOption } from "../../Dropdown";

export type ResizeHandle = "nw" | "ne" | "sw" | "se";
export type PaletteCoversAllKinds = Exclude<
  MiniAppWidget["kind"],
  (typeof WIDGET_KINDS)[number]
> extends never
  ? true
  : never;
export function snap(value: number): number {
  return Math.round(value / GRID_SIZE) * GRID_SIZE;
}
export function clamp(value: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(value, hi));
}
export function envToText(env?: Record<string, string>): string {
  return Object.entries(env ?? {})
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
}
export function textToEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1);
    if (key.length > 0) out[key] = value;
  }
  return out;
}
export function makeWidgetId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `maw-${Math.random().toString(36).slice(2)}-${Date.now()}`;
}
export function makeWidget(kind: MiniAppWidget["kind"]): MiniAppWidget {
  const id = makeWidgetId();
  switch (kind) {
    case "button":
      return {
        id,
        kind: "button",
        layout: { x: 16, y: 16, w: 140, h: 56 },
        label: "",
        action: { kind: "commandRef", commandId: "" },
      };
    case "toggle":
      return {
        id,
        kind: "toggle",
        layout: { x: 16, y: 16, w: 160, h: 56 },
        label: "",
        onAction: { kind: "commandRef", commandId: "" },
        offAction: { kind: "commandRef", commandId: "" },
      };
    case "status":
      return {
        id,
        kind: "status",
        layout: { x: 16, y: 16, w: 220, h: 60 },
        label: "",
        source: { kind: "commandRef", commandId: "" },
        intervalMs: DEFAULT_INTERVAL_MS,
        mapping: { mode: "raw" },
      };
    case "artifact":
      return {
        id,
        kind: "artifact",
        layout: { x: 16, y: 16, w: 200, h: 56 },
        name: "",
        label: "",
        value: "",
        // Default to "text", not "path": an artifact is a named VARIABLE, and
        // a fresh widget must not look like a file picker. Authors switch to
        // the "path" variant explicitly when they need Browse/Open.
        variant: "text",
      };
    case "text":
      return {
        id,
        kind: "text",
        layout: { x: 16, y: 16, w: 160, h: 40 },
        label: "",
        content: "",
        // `color` omitted — undefined means the default text colour.
        style: { fontSize: 14, bold: false, italic: false, align: "left" },
      };
    case "slider":
      return {
        id,
        kind: "slider",
        layout: { x: 16, y: 16, w: 180, h: 48 },
        label: "",
      // Own-variable storage by default: a fresh slider holds its value under
      // this name (init = max, i.e. "100%") with no artifact widget needed.
      name: "value",
      // `targetArtifact` omitted — projection into an artifact is opt-in.
        min: 0,
        max: 100,
        step: 1,
        // `unit` omitted — undefined means no unit suffix.
      };
    case "select":
      return {
        id,
        kind: "select",
        layout: { x: 16, y: 16, w: 180, h: 48 },
        label: "",
        name: "choice",
        // `targetArtifact` omitted — own storage by default (see slider).
        // One blank row so the author immediately sees the option inputs
        // (validation flags it until a label is typed).
        options: [{ value: "", label: "" }],
      };
    case "checklist":
      return {
        id,
        kind: "checklist",
        layout: { x: 16, y: 16, w: 180, h: 56 },
        label: "",
        name: "tags",
        // `targetArtifact` omitted — own storage by default (see slider).
        options: [{ value: "", label: "" }],
      };
    case "gauge":
      return {
        id,
        kind: "gauge",
        layout: { x: 16, y: 16, w: 220, h: 64 },
        label: "",
        source: { kind: "commandRef", commandId: "" },
        intervalMs: DEFAULT_INTERVAL_MS,
        mapping: { mode: "numeric" },
        min: 0,
        max: 100,
        // `unit` omitted — undefined means no unit suffix.
      };
    case "sparkline":
      return {
        id,
        kind: "sparkline",
        layout: { x: 16, y: 16, w: 220, h: 64 },
        label: "",
        source: { kind: "commandRef", commandId: "" },
        intervalMs: DEFAULT_INTERVAL_MS,
        mapping: { mode: "numeric" },
        historyDepth: 30,
        // `unit` omitted — undefined means no unit suffix.
      };
    case "table":
      return {
        id,
        kind: "table",
        layout: { x: 16, y: 16, w: 280, h: 160 },
        label: "",
        source: { kind: "commandRef", commandId: "" },
        intervalMs: DEFAULT_INTERVAL_MS,
        // One blank row so the author immediately sees the column inputs
        // (validation flags it until a name is typed). Actions start empty —
        // adding one is an explicit choice.
        columns: [{ name: "", index: 0 }],
        rowActions: [],
        // `delimiter` omitted — undefined means split on whitespace.
      };
    case "log-viewer":
      return {
        id,
        kind: "log-viewer",
        layout: { x: 16, y: 16, w: 240, h: 120 },
        label: "",
        source: { kind: "commandRef", commandId: "" },
        intervalMs: DEFAULT_INTERVAL_MS,
        maxLines: 100,
        autoScroll: true,
      };
    case "link":
      return {
        id,
        kind: "link",
        layout: { x: 16, y: 16, w: 160, h: 40 },
        label: "",
        url: "",
      };
  }
}
export function makeWidgetAt(
  kind: MiniAppWidget["kind"],
  x: number,
  y: number,
): MiniAppWidget {
  const base = makeWidget(kind);
  return {
    ...base,
    layout: {
      ...base.layout,
      x: Math.max(0, snap(x)),
      y: Math.max(0, snap(y)),
    },
  };
}

/** Deterministic JSON (object keys sorted), used only for structural widget
 *  comparison: drafts deserialized from SQLite may carry keys in a different
 *  order than the literals `makeWidget` builds. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(
      ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0),
    );
    return `{${entries
      .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

/** True while a widget still matches its freshly-created default (position
 *  ignored — drop placement is not user content). Such a widget carries no
 *  configured action / source / mapping, so deleting it needs no confirm. */
export function isPristineWidget(widget: MiniAppWidget): boolean {
  const withoutPlacement = (w: MiniAppWidget): Record<string, unknown> => {
    const clone = structuredClone(w) as unknown as Record<string, unknown>;
    delete clone.id;
    delete clone.layout;
    return clone;
  };
  return (
    stableStringify(withoutPlacement(widget)) ===
    stableStringify(withoutPlacement(makeWidget(widget.kind)))
  );
}
export function blankDraft(): MiniApp {
  const ts = new Date().toISOString();
  return {
    id: "",
    name: "",
    widgets: [],
    tags: [],
    favorite: false,
    createdAt: ts,
    updatedAt: ts,
    runCount: 0,
    panelSize: { ...DEFAULT_PANEL_SIZE },
  };
}
export function isArtifactWidget(
  w: MiniAppWidget,
): w is Extract<MiniAppWidget, { kind: "artifact" }> {
  return w.kind === "artifact";
}
export function collectArtifactNames(widgets: ReadonlyArray<MiniAppWidget>): string[] {
  return widgets
    .filter(isArtifactWidget)
    .map((w) => w.name)
    .filter((name) => name.length > 0);
}
export function fingerprintDraft(draft: MiniApp): string {
  return JSON.stringify({
    name: draft.name,
    description: draft.description ?? null,
    icon: draft.icon ?? null,
    widgets: draft.widgets,
    tabs: draft.tabs ?? null,
    widgetTabs: draft.widgetTabs ?? null,
    tabLayouts: draft.tabLayouts ?? null,
    tabPanelSizes: draft.tabPanelSizes ?? null,
    tags: draft.tags,
    categoryId: draft.categoryId ?? null,
    favorite: draft.favorite,
    os: draft.os ?? null,
    panelSize: draft.panelSize,
  });
}
export function clampLayoutToPanel(
  layout: WidgetLayout,
  panel: PanelSize,
  minH: number = MIN_WIDGET_H,
): WidgetLayout {
  const w = clamp(layout.w, MIN_WIDGET_W, Math.max(MIN_WIDGET_W, panel.w));
  const h = clamp(layout.h, minH, Math.max(minH, panel.h));
  return {
    w,
    h,
    x: clamp(layout.x, 0, Math.max(0, panel.w - w)),
    y: clamp(layout.y, 0, Math.max(0, panel.h - h)),
  };
}
export function clampWidgetsToPanel(
  widgets: ReadonlyArray<MiniAppWidget>,
  panel: PanelSize,
): MiniAppWidget[] {
  let changed = false;
  const next = widgets.map((widget) => {
    const layout = clampLayoutToPanel(
      widget.layout,
      panel,
      minWidgetHeightFor(widget.kind),
    );
    if (
      layout.x === widget.layout.x &&
      layout.y === widget.layout.y &&
      layout.w === widget.layout.w &&
      layout.h === widget.layout.h
    ) {
      return widget;
    }
    changed = true;
    return { ...widget, layout };
  });
  return changed ? next : (widgets as MiniAppWidget[]);
}

/** Resolve a widget's geometry for `tabId`, falling back to its shared
 *  layout. This is the single rule used by both the editor canvas and runner. */
export function resolveWidgetTabLayout(
  widget: MiniAppWidget,
  tabId: string | null,
  tabLayouts: MiniApp["tabLayouts"],
): WidgetLayout {
  return (tabId === null ? undefined : tabLayouts?.[tabId]?.[widget.id]) ?? widget.layout;
}

/** Resolve a page's panel size, falling back to the shared panel. */
export function resolveTabPanelSize(
  tabId: string | null,
  tabPanelSizes: MiniApp["tabPanelSizes"],
  fallback: PanelSize,
): PanelSize {
  return (tabId === null ? undefined : tabPanelSizes?.[tabId]) ?? fallback;
}
export interface LogViewerFormProps {
  section: WidgetFormSection;
  widget: Extract<MiniAppWidget, { kind: "log-viewer" }>;
  commandOptions: ReadonlyArray<DropdownOption>;
  probeValues: Readonly<Record<string, string>>;
  artifactNames: ReadonlyArray<string>;
  issues: ReadonlyArray<MiniAppValidationIssue>;
  onChange: (
    updater: (w: MiniAppWidget) => MiniAppWidget,
    historyKey?: string,
  ) => void;
}
export interface LinkFormProps {
  section: WidgetFormSection;
  widget: Extract<MiniAppWidget, { kind: "link" }>;
  artifactNames: ReadonlyArray<string>;
  issues: ReadonlyArray<MiniAppValidationIssue>;
  onChange: (
    updater: (w: MiniAppWidget) => MiniAppWidget,
    historyKey?: string,
  ) => void;
}
export const SHELLS: readonly Shell[] = [
  "bash",
  "zsh",
  "fish",
  "sh",
  "pwsh",
  "powershell",
  "cmd",
];
export const SHELL_OPTIONS: ReadonlyArray<DropdownOption> = SHELLS.map((sh) => ({
  value: sh,
  label: sh,
}));
export const HTTP_METHODS: readonly MiniAppHttpSpec["method"][] = ["GET", "POST"];
export const HTTP_METHOD_OPTIONS: ReadonlyArray<DropdownOption> = HTTP_METHODS.map(
  (method) => ({
    value: method,
    label: method,
  }),
);
export const DEFAULT_INTERVAL_MS = 5000;
export const DEFAULT_PANEL_SIZE = { w: 400, h: 320 };
export const TEXT_COLOR_SWATCHES: ReadonlyArray<{
  /** The value persisted into `TextStyle.color`. */
  value: string;
  /** Suffix of the `miniapps.editor.textColorSwatch.*` translation key. */
  i18nKey: string;
}> = [
  { value: "var(--color-text)", i18nKey: "text" },
  { value: "var(--color-text-muted)", i18nKey: "muted" },
  { value: "var(--color-primary)", i18nKey: "primary" },
  { value: "var(--color-success)", i18nKey: "success" },
  { value: "var(--app-color-edit)", i18nKey: "warning" },
  { value: "var(--color-danger)", i18nKey: "danger" },
];
export const TEXT_ALIGNMENTS: ReadonlyArray<TextStyle["align"]> = [
  "left",
  "center",
  "right",
];
export const WIDGET_STYLE_VARIANTS: ReadonlyArray<WidgetStyle["variant"]> = [
  "fill",
  "outline",
];
export const RULE_COLOR_SWATCHES: ReadonlyArray<{
  /** The value persisted into `StatusMapping.rules[].color`. */
  value: string;
  /** Suffix of the `miniapps.editor.ruleColorSwatch.*` translation key. */
  i18nKey: string;
}> = [
  { value: "var(--color-success)", i18nKey: "success" },
  { value: "var(--color-danger)", i18nKey: "danger" },
  { value: "var(--app-color-edit)", i18nKey: "warning" },
  { value: "var(--color-primary)", i18nKey: "primary" },
  { value: "var(--color-text-muted)", i18nKey: "muted" },
];
export const WIDGET_KINDS: readonly MiniAppWidget["kind"][] = [
  "button",
  "toggle",
  "status",
  "artifact",
  "text",
  "slider",
  "select",
  "checklist",
  "gauge",
  "sparkline",
  "table",
  "log-viewer",
  "link",
];
export const GRID_SIZE = 8;
export const MIN_WIDGET_H = 40;
export const MIN_WIDGET_W = 48;
export const MIN_WIDGET_H_BY_KIND: Record<MiniAppWidget["kind"], number> = {
  button: 56,
  toggle: 56,
  status: MIN_WIDGET_H,
  artifact: MIN_WIDGET_H,
  text: MIN_WIDGET_H,
  slider: 48,
  select: 48,
  checklist: 56,
  gauge: 64,
  sparkline: 64,
  // Label + column headers + ~2 compact rows; the table body scrolls.
  table: 96,
  // Label + the scrollable log body (which owns the remaining height); the
  // same reasoning as the table floor.
  "log-viewer": 96,
  link: MIN_WIDGET_H,
};
export const MIN_PANEL_WIDTH = 200;
export const MIN_PANEL_HEIGHT = 160;

















export const EMPTY_ISSUES: MiniAppValidationIssue[] = [];

export type WidgetFormSection = "content" | "status" | "mapping" | "notify";
