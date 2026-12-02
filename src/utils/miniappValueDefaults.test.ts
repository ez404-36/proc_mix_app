import { describe, expect, it } from "vitest";

import type { MiniAppWidget } from "../types";
import {
  resolveChecklistDefault,
  resolveSelectDefault,
  resolveSliderDefault,
  widgetDefaultValues,
} from "./miniappValueDefaults";

const LAYOUT = { x: 0, y: 0, w: 100, h: 40 };

function slider(
  overrides: Partial<Extract<MiniAppWidget, { kind: "slider" }>> = {},
): Extract<MiniAppWidget, { kind: "slider" }> {
  return {
    id: "s1",
    kind: "slider",
    layout: LAYOUT,
    label: "Threshold",
    name: "threshold",
    min: 40,
    max: 90,
    step: 5,
    ...overrides,
  };
}

describe("resolveSliderDefault", () => {
  it("falls back to the legacy max default when unset", () => {
    expect(resolveSliderDefault(slider())).toBe(90);
  });

  it("uses the explicit default, clamped into the range", () => {
    expect(resolveSliderDefault(slider({ defaultValue: 80 }))).toBe(80);
    expect(resolveSliderDefault(slider({ defaultValue: 10 }))).toBe(40);
    expect(resolveSliderDefault(slider({ defaultValue: 500 }))).toBe(90);
    expect(resolveSliderDefault(slider({ defaultValue: Number.NaN }))).toBe(90);
  });
});

function select(
  overrides: Partial<Extract<MiniAppWidget, { kind: "select" }>> = {},
): Extract<MiniAppWidget, { kind: "select" }> {
  return {
    id: "s2",
    kind: "select",
    layout: LAYOUT,
    label: "Detail",
    name: "detail",
    options: [
      { value: "short", label: "Brief" },
      { value: "full", label: "Detailed" },
    ],
    ...overrides,
  };
}

describe("resolveSelectDefault", () => {
  it("is unselected when unset or stale", () => {
    expect(resolveSelectDefault(select())).toBe("");
    expect(resolveSelectDefault(select({ defaultValue: "gone" }))).toBe("");
  });

  it("accepts a declared option value (label fallback included)", () => {
    expect(resolveSelectDefault(select({ defaultValue: "full" }))).toBe("full");
    expect(
      resolveSelectDefault(
        select({
          options: [{ value: "", label: "Brief" }],
          defaultValue: "Brief",
        }),
      ),
    ).toBe("Brief");
  });
});

function checklist(
  overrides: Partial<Extract<MiniAppWidget, { kind: "checklist" }>> = {},
): Extract<MiniAppWidget, { kind: "checklist" }> {
  return {
    id: "c1",
    kind: "checklist",
    layout: LAYOUT,
    label: "Sections",
    name: "sections",
    options: [
      { value: "cpu", label: "CPU" },
      { value: "mem", label: "Memory" },
      { value: "disk", label: "Disks" },
    ],
    ...overrides,
  };
}

describe("resolveChecklistDefault", () => {
  it("is empty when unset, blank, or stale", () => {
    expect(resolveChecklistDefault(checklist())).toBe("");
    expect(resolveChecklistDefault(checklist({ defaultValue: "cpu, gone" }))).toBe("");
    expect(resolveChecklistDefault(checklist({ defaultValue: "  " }))).toBe("");
  });

  it("normalises a valid subset into the runtime format", () => {
    expect(resolveChecklistDefault(checklist({ defaultValue: "mem,cpu" }))).toBe(
      "mem, cpu",
    );
  });
});

describe("widgetDefaultValues", () => {
  it("collects artifacts and self-storing value widgets, skipping projections", () => {
    const values = widgetDefaultValues([
      {
        id: "a1",
        kind: "artifact",
        layout: LAYOUT,
        name: "reportPath",
        label: "Report file",
        value: "/tmp/report.txt",
        variant: "path",
      },
      slider({ defaultValue: 80 }),
      select({ defaultValue: "full" }),
      checklist({ defaultValue: "cpu" }),
      slider({ id: "s3", name: "projected", targetArtifact: "reportPath" }),
    ]);
    expect(values).toEqual({
      reportPath: "/tmp/report.txt",
      threshold: "80",
      detail: "full",
      sections: "cpu",
    });
  });
});
