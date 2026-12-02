import { describe, expect, it } from "vitest";

import type { MiniAppWidget } from "../types";
import {
  collectVariableRefs,
  renameVariableRef,
} from "./miniappRefs";

const LAYOUT = { x: 0, y: 0, w: 100, h: 40 };

function slider(
  overrides: Partial<Extract<MiniAppWidget, { kind: "slider" }>> = {},
): MiniAppWidget {
  return {
    id: "s1",
    kind: "slider",
    layout: LAYOUT,
    label: "Threshold ${threshold} %",
    name: "threshold",
    min: 0,
    max: 100,
    step: 1,
    ...overrides,
  };
}

function status(
  script: string,
  overrides: Partial<Extract<MiniAppWidget, { kind: "status" }>> = {},
): MiniAppWidget {
  return {
    id: "st1",
    kind: "status",
    layout: LAYOUT,
    label: "Load",
    source: { kind: "inline", script },
    intervalMs: 5000,
    mapping: { mode: "raw" },
    ...overrides,
  };
}

describe("collectVariableRefs", () => {
  it("indexes labels, scripts, notify templates, urls, and threshold variables", () => {
    const refs = collectVariableRefs([
      slider(),
      status("load=$(( ${threshold} ))", {
        notify: {
          rules: [{ match: "High" }],
          title: "${threshold} exceeded",
          body: "now ${threshold}%",
        },
      }),
      {
        id: "g1",
        kind: "gauge",
        layout: LAYOUT,
        label: "CPU",
        source: { kind: "inline", script: "echo 50" },
        intervalMs: 5000,
        mapping: {
          mode: "numeric",
          numericThresholds: [{ from: 80, fromVariable: "threshold" }],
        },
        min: 0,
        max: 100,
      },
      {
        id: "l1",
        kind: "link",
        layout: LAYOUT,
        label: "Docs",
        url: "http://x/${threshold}",
      },
    ]);
    const names = refs.get("threshold") ?? [];
    // One entry per (widget, field) pair: the status widget contributes a
    // script ref AND notify-template refs; the gauge contributes the
    // threshold variable; label / url round it out.
    expect(names).toEqual([
      { widgetId: "s1", field: "label", name: "threshold" },
      { widgetId: "st1", field: "script", name: "threshold" },
      { widgetId: "st1", field: "notify", name: "threshold" },
      { widgetId: "g1", field: "threshold", name: "threshold" },
      { widgetId: "l1", field: "url", name: "threshold" },
    ]);
    expect(names.find((r) => r.widgetId === "g1")?.field).toBe("threshold");
  });

  it("deduplicates per widget + field", () => {
    const refs = collectVariableRefs([
      status("echo ${threshold} ${threshold}"),
    ]);
    expect(refs.get("threshold")).toHaveLength(1);
  });
});

describe("renameVariableRef", () => {
  it("renames the owner and rewrites every consumer token", () => {
    const [renamed, consumer] = renameVariableRef(
      [slider(), status("awk -v t=${threshold} 'END{print t}'")],
      "s1",
      "limit",
    );
    expect((renamed as Extract<MiniAppWidget, { kind: "slider" }>).name).toBe("limit");
    expect((renamed as Extract<MiniAppWidget, { kind: "slider" }>).label).toBe(
      "Threshold ${limit} %",
    );
    const script = (consumer as Extract<MiniAppWidget, { kind: "status" }>).source;
    if (script.kind !== "inline") throw new Error("expected inline");
    expect(script.script).toBe("awk -v t=${limit} 'END{print t}'");
  });

  it("preserves ${old:default} defaults through the rewrite", () => {
    const [, consumer] = renameVariableRef(
      [slider(), status("echo ${threshold:80}")],
      "s1",
      "limit",
    );
    const source = (consumer as Extract<MiniAppWidget, { kind: "status" }>).source;
    if (source.kind !== "inline") throw new Error("expected inline");
    expect(source.script).toBe("echo ${limit:80}");
  });

  it("leaves tokens resolved as the action's OWN declared variables", () => {
    const [renamed, consumer] = renameVariableRef(
      [
        slider(),
        status("echo ${threshold}", {
          source: {
            kind: "inline",
            script: "echo ${threshold}",
            variables: [{ name: "threshold" }],
          },
        }),
      ],
      "s1",
      "limit",
    );
    expect((renamed as Extract<MiniAppWidget, { kind: "slider" }>).label).toBe(
      "Threshold ${limit} %",
    );
    const source = (consumer as Extract<MiniAppWidget, { kind: "status" }>).source;
    if (source.kind !== "inline") throw new Error("expected inline");
    // The declared command variable shadows the widget name for this script.
    expect(source.script).toBe("echo ${threshold}");
  });

  it("repoints gauge threshold fromVariable", () => {
    // The gauge only consumes the variable — the OWNER must be in the list
    // too, or the rename is a no-op.
    const gauge: MiniAppWidget = {
      id: "g1",
      kind: "gauge",
      layout: LAYOUT,
      label: "CPU",
      source: { kind: "inline", script: "echo 50" },
      intervalMs: 5000,
      mapping: {
        mode: "numeric",
        numericThresholds: [{ from: 80, fromVariable: "threshold" }],
      },
      min: 0,
      max: 100,
    };
    const [, gUntyped] = renameVariableRef([slider(), gauge], "s1", "limit");
    const g = gUntyped as Extract<MiniAppWidget, { kind: "gauge" }>;
    expect(g.mapping.numericThresholds?.[0]?.fromVariable).toBe("limit");
  });

  it("returns an equal array when the owner has no name or the name is unchanged", () => {
    const widgets = [slider({ name: "" }), status("echo ${threshold}")];
    expect(renameVariableRef(widgets, "s1", "limit")).toEqual(widgets);
    expect(renameVariableRef([slider()], "s1", "threshold")).toEqual([slider()]);
  });
});
