// `${name}` reference index for Mini-App panels.
//
// WHY THIS EXISTS: widget-to-widget wiring is textual — a slider's value is
// consumed wherever another widget's field contains `${threshold}`. That
// makes the coupling invisible in the editor: nothing showed WHICH widgets
// reference a name, and renaming a variable silently orphaned every
// consumer (the validator caught the breakage only after the fact).
//
// This module is the reverse index (`collectVariableRefs`) plus the
// atomic rename (`renameVariableRef`) that rewrites every `${old}` /
// `${old:default}` token across the SAME field set the validator checks —
// so a renamed variable can never leave a reference behind, and a rewritten
// panel is guaranteed to pass `checkRefs` unchanged.
//
// Tokens a field's OWN inline action declares as command variables
// (`action.variables`) resolve Rust-side under that name and must NOT be
// rewritten when it collides with the renamed widget name — the skip sets
// below preserve that precedence. `row.<col>` table references never match
// the `${name}` grammar (dots are excluded), so they are safe by
// construction.
//
// Pure and React-free, like every other `utils/miniapp*` module.

import type { MiniAppAction, MiniAppWidget, StatusSource } from "../types";

/** Mirror of the executor's `VAR_RE` grammar (name + optional `:default`). */
const REF_RE = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::([^}]*))?\}/g;

/** Coarse origin of a reference — one i18n key suffix per value. */
export type MiniAppRefField =
  | "label"
  | "confirm"
  | "content"
  | "value"
  | "url"
  | "script"
  | "notify"
  | "threshold"
  | "http";

export interface MiniAppRef {
  /** Owning widget. */
  widgetId: string;
  /** Coarse field the reference lives in (for the editor's usage hints). */
  field: MiniAppRefField;
  /** The referenced variable name. */
  name: string;
}

function declaredNames(action: MiniAppAction | undefined): Set<string> {
  if (action === undefined || action.kind !== "inline") return new Set();
  return new Set((action.variables ?? []).map((v) => v.name));
}


function declaredSourceNames(source: StatusSource): Set<string> {
  if (source.kind !== "inline") return new Set();
  return new Set((source.variables ?? []).map((v) => v.name));
}

/**
 * Rewrite `${old}` / `${old:default}` tokens, leaving references the
 * `skip` set resolves first (declared command variables shadow the widget
 * namespace for their own action) completely untouched.
 */
function rewriteRefs(
  text: string,
  oldName: string,
  newName: string,
  skip: ReadonlySet<string>,
): string {
  REF_RE.lastIndex = 0;
  return text.replace(REF_RE, (token, name: string, def?: string) => {
    if (name !== oldName || skip.has(name)) return token;
    return def !== undefined ? `\${${newName}:${def}}` : `\${${newName}}`;
  });
}

/**
 * Collect every `${name}` reference the way the validator resolves them,
 * grouped by variable name. Powers the editor's "used by" hints; NOT a
 * replacement for `checkRefs` (which also reports unknown names).
 */
export function collectVariableRefs(
  widgets: ReadonlyArray<MiniAppWidget>,
): Map<string, MiniAppRef[]> {
  const index = new Map<string, MiniAppRef[]>();
  const add = (widgetId: string, field: MiniAppRefField, text: string): void => {
    REF_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = REF_RE.exec(text)) !== null) {
      const ref: MiniAppRef = { widgetId, field, name: match[1] };
      const list = index.get(ref.name);
      if (list === undefined) index.set(ref.name, [ref]);
      else if (!list.some((r) => r.widgetId === ref.widgetId && r.field === ref.field)) {
        list.push(ref);
      }
    }
  };
  const addAction = (widgetId: string, action: MiniAppAction): void => {
    if (action.kind === "inline") {
      add(widgetId, "script", action.script);
      for (const arg of action.args ?? []) add(widgetId, "script", arg);
      for (const value of Object.values(action.env ?? {})) {
        add(widgetId, "script", value);
      }
    } else if (action.kind === "http") {
      add(widgetId, "http", action.url);
      for (const value of Object.values(action.headers ?? {})) {
        add(widgetId, "http", value);
      }
      add(widgetId, "http", action.body ?? "");
    }
  };
  const addSource = (widgetId: string, source: StatusSource): void => {
    if (source.kind === "inline") add(widgetId, "script", source.script);
    else if (source.kind === "http") {
      add(widgetId, "http", source.url);
      for (const value of Object.values(source.headers ?? {})) {
        add(widgetId, "http", value);
      }
      add(widgetId, "http", source.body ?? "");
    }
  };

  for (const widget of widgets) {
    const id = widget.id;
    switch (widget.kind) {
      case "button":
        add(id, "label", widget.label);
        if (widget.confirm !== undefined) add(id, "confirm", widget.confirm);
        addAction(id, widget.action);
        break;
      case "toggle":
        add(id, "label", widget.label);
        addAction(id, widget.onAction);
        addAction(id, widget.offAction);
        if (widget.status !== undefined) addSource(id, widget.status.source);
        break;
      case "status":
        add(id, "label", widget.label);
        addSource(id, widget.source);
        if (widget.notify !== undefined) {
          add(id, "notify", widget.notify.title);
          add(id, "notify", widget.notify.body);
        }
        break;
      case "artifact":
        add(id, "label", widget.label);
        add(id, "value", widget.value);
        break;
      case "text":
        add(id, "label", widget.label);
        add(id, "content", widget.content);
        break;
      case "slider":
      case "select":
      case "checklist":
        add(id, "label", widget.label);
        break;
      case "gauge":
      case "sparkline":
        add(id, "label", widget.label);
        addSource(id, widget.source);
        for (const threshold of widget.mapping.numericThresholds ?? []) {
          const variable = (threshold.fromVariable ?? "").trim();
          if (variable === "") continue;
          const list = index.get(variable) ?? [];
          if (!list.some((r) => r.widgetId === id && r.field === "threshold")) {
            list.push({ widgetId: id, field: "threshold", name: variable });
          }
          index.set(variable, list);
        }
        break;
      case "table":
        add(id, "label", widget.label);
        addSource(id, widget.source);
        for (const rowAction of widget.rowActions) {
          add(id, "script", rowAction.script);
        }
        break;
      case "log-viewer":
        add(id, "label", widget.label);
        addSource(id, widget.source);
        break;
      case "link":
        add(id, "label", widget.label);
        add(id, "url", widget.url);
        break;
    }
  }
  return index;
}

/**
 * Rename a referenceable variable atomically: the owning widget's `name`
 * becomes `newName` AND every `${old}` / `${old:default}` token across the
 * panel is rewritten (except tokens an inline action resolves as its own
 * declared command variable). Returns the SAME array when nothing changes.
 */
export function renameVariableRef(
  widgets: ReadonlyArray<MiniAppWidget>,
  widgetId: string,
  newName: string,
): MiniAppWidget[] {
  const owner = widgets.find((w) => w.id === widgetId);
  if (owner === undefined) return [...widgets];
  // Only kinds that HAVE a referenceable `name` can own a rename.
  const oldName =
    owner.kind === "artifact" ||
    owner.kind === "slider" ||
    owner.kind === "select" ||
    owner.kind === "checklist"
      ? owner.name
      : "";
  if (oldName === "" || newName === "" || oldName === newName) {
    return [...widgets];
  }
  const rewriteWidget = (widget: MiniAppWidget): MiniAppWidget => {
    // Per-context skip sets: refs this field resolves as a DECLARED command
    // variable keep pointing at that variable, never at the renamed widget.
    const rewriteScript = (text: string, skip: ReadonlySet<string>): string =>
      rewriteRefs(text, oldName, newName, skip);
    const rewritePlain = (text: string): string =>
      rewriteRefs(text, oldName, newName, new Set());

    switch (widget.kind) {
      case "button": {
        const action =
          widget.action.kind === "inline"
            ? {
                ...widget.action,
                script: rewriteScript(
                  widget.action.script,
                  declaredNames(widget.action),
                ),
                args: widget.action.args?.map((arg) =>
                  rewriteScript(arg, declaredNames(widget.action)),
                ),
                env: widget.action.env === undefined
                  ? undefined
                  : Object.fromEntries(
                      Object.entries(widget.action.env).map(([key, value]) => [
                        key,
                        rewriteScript(value, declaredNames(widget.action)),
                      ]),
                    ),
              }
            : widget.action;
        return {
          ...widget,
          label: rewritePlain(widget.label),
          confirm: widget.confirm === undefined ? undefined : rewritePlain(widget.confirm),
          action,
        };
      }
      case "toggle": {
        const mapAction = (action: MiniAppAction): MiniAppAction =>
          action.kind === "inline"
            ? {
                ...action,
                script: rewriteScript(action.script, declaredNames(action)),
                args: action.args?.map((arg) =>
                  rewriteScript(arg, declaredNames(action)),
                ),
                env: action.env === undefined
                  ? undefined
                  : Object.fromEntries(
                      Object.entries(action.env).map(([key, value]) => [
                        key,
                        rewriteScript(value, declaredNames(action)),
                      ]),
                    ),
              }
            : action;
        return {
          ...widget,
          label: rewritePlain(widget.label),
          onAction: mapAction(widget.onAction),
          offAction: mapAction(widget.offAction),
          status:
            widget.status === undefined
              ? undefined
              : {
                  ...widget.status,
                  source:
                    widget.status.source.kind === "inline"
                      ? {
                          ...widget.status.source,
                          script: rewriteScript(
                            widget.status.source.script,
                            declaredSourceNames(widget.status.source),
                          ),
                        }
                      : widget.status.source,
                },
        };
      }
      case "status":
        return {
          ...widget,
          label: rewritePlain(widget.label),
          source:
            widget.source.kind === "inline"
              ? {
                  ...widget.source,
                  script: rewriteScript(
                    widget.source.script,
                    declaredSourceNames(widget.source),
                  ),
                }
              : widget.source,
          notify:
            widget.notify === undefined
              ? undefined
              : {
                  ...widget.notify,
                  title: rewritePlain(widget.notify.title),
                  body: rewritePlain(widget.notify.body),
                },
        };
      case "artifact":
        return {
          ...widget,
          name: widget.id === widgetId ? newName : widget.name,
          label: rewritePlain(widget.label),
          value: rewritePlain(widget.value),
        };
      case "text":
        return {
          ...widget,
          label: rewritePlain(widget.label),
          content: rewritePlain(widget.content),
        };
      case "slider":
      case "select":
      case "checklist":
        return {
          ...widget,
          name: widget.id === widgetId ? newName : widget.name,
          label: rewritePlain(widget.label),
        };
      case "gauge":
      case "sparkline": {
        const thresholds = widget.mapping.numericThresholds?.map((threshold) =>
          (threshold.fromVariable ?? "").trim() === oldName
            ? { ...threshold, fromVariable: newName }
            : threshold,
        );
        return {
          ...widget,
          label: rewritePlain(widget.label),
          source:
            widget.source.kind === "inline"
              ? {
                  ...widget.source,
                  script: rewriteScript(
                    widget.source.script,
                    declaredSourceNames(widget.source),
                  ),
                }
              : widget.source,
          mapping:
            thresholds === undefined
              ? widget.mapping
              : { ...widget.mapping, numericThresholds: thresholds },
        };
      }
      case "table":
        return {
          ...widget,
          label: rewritePlain(widget.label),
          source:
            widget.source.kind === "inline"
              ? {
                  ...widget.source,
                  script: rewriteScript(
                    widget.source.script,
                    declaredSourceNames(widget.source),
                  ),
                }
              : widget.source,
          rowActions: widget.rowActions.map((rowAction) => ({
            ...rowAction,
            script: rewritePlain(rowAction.script),
          })),
        };
      case "log-viewer":
        return {
          ...widget,
          label: rewritePlain(widget.label),
          source:
            widget.source.kind === "inline"
              ? {
                  ...widget.source,
                  script: rewriteScript(
                    widget.source.script,
                    declaredSourceNames(widget.source),
                  ),
                }
              : widget.source,
        };
      case "link":
        return {
          ...widget,
          label: rewritePlain(widget.label),
          url: rewritePlain(widget.url),
        };
    }
  };
  const changed = widgets.map(rewriteWidget);
  // Identity-preserving fast path: nothing actually referenced the old name
  // and the owner is a kind without a `name` (defensive) — return the input.
  const touched = changed.some(
    (widget, index) => widget !== widgets[index],
  );
  return touched ? changed : [...widgets];
}
