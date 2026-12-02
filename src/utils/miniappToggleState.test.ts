import { describe, expect, it } from "vitest";

import type { MiniAppWidget } from "../types";

import type { StatusResult } from "../services/miniappStatusPoller";
import {
  collectPausedWidgetIds,
  resolveToggleOnState,
} from "./miniappToggleState";

function ok(label: string, rawValue: unknown = label): StatusResult {
  return { state: "ok", label, rawValue };
}

const ERROR_RESULT: StatusResult = {
  state: "error",
  messageKey: "miniapps.runner.status.probeError",
};

describe("resolveToggleOnState — onValue configured", () => {
  it("is ON when the mapped LABEL matches onValue", () => {
    expect(resolveToggleOnState(ok("Connected", "up"), "Connected")).toEqual({
      isOn: true,
      matched: true,
    });
  });

  it("is ON when the RAW value matches onValue", () => {
    expect(resolveToggleOnState(ok("Connected", "up"), "up")).toEqual({
      isOn: true,
      matched: true,
    });
  });

  it("is OFF when a SUCCESSFUL probe reports a different value", () => {
    // The S3 regression: a `disconnected` probe still exits 0. It must NOT
    // render as ON, or clicking would fire the OFF action against an
    // already-off service.
    expect(resolveToggleOnState(ok("Disconnected"), "Connected")).toEqual({
      isOn: false,
      matched: true,
    });
  });

  it("matches case-insensitively and ignores surrounding whitespace", () => {
    expect(resolveToggleOnState(ok("  CONNECTED  "), "connected").isOn).toBe(
      true,
    );
    expect(resolveToggleOnState(ok("connected"), "  Connected ").isOn).toBe(
      true,
    );
  });

  it("compares a numeric raw value by its string form", () => {
    expect(resolveToggleOnState(ok("1", 1), "1").isOn).toBe(true);
    expect(resolveToggleOnState(ok("0", 0), "1").isOn).toBe(false);
  });

  it("compares a boolean raw value by its string form", () => {
    expect(resolveToggleOnState(ok("true", true), "true").isOn).toBe(true);
  });

  it("does not match a non-primitive raw value against onValue", () => {
    const result = resolveToggleOnState(
      { state: "ok", label: "obj", rawValue: { a: 1 } },
      "[object Object]",
    );
    expect(result).toEqual({ isOn: false, matched: true });
  });

  it("is OFF for a failed probe (an unreachable service is not ON)", () => {
    expect(resolveToggleOnState(ERROR_RESULT, "Connected")).toEqual({
      isOn: false,
      matched: true,
    });
  });

  it("is OFF while loading and while idle", () => {
    expect(
      resolveToggleOnState({ state: "loading" }, "Connected").isOn,
    ).toBe(false);
    expect(resolveToggleOnState({ state: "idle" }, "Connected").isOn).toBe(
      false,
    );
  });

  it("is OFF with no status result at all", () => {
    expect(resolveToggleOnState(undefined, "Connected")).toEqual({
      isOn: false,
      matched: true,
    });
  });

  it("treats a whitespace-only onValue as NOT configured", () => {
    expect(resolveToggleOnState(ok("Disconnected"), "   ")).toEqual({
      isOn: true,
      matched: false,
    });
  });
});

describe("resolveToggleOnState — no onValue (legacy heuristic)", () => {
  it("falls back to 'the probe succeeded' and reports it as unverified", () => {
    expect(resolveToggleOnState(ok("Disconnected"), undefined)).toEqual({
      isOn: true,
      matched: false,
    });
  });

  it("is OFF and unverified for a failed probe", () => {
    expect(resolveToggleOnState(ERROR_RESULT, undefined)).toEqual({
      isOn: false,
      matched: false,
    });
  });

  it("is OFF and unverified with no status result", () => {
    expect(resolveToggleOnState(undefined, undefined)).toEqual({
      isOn: false,
      matched: false,
    });
  });
});

describe("collectPausedWidgetIds", () => {
  function toggle(
    overrides: Partial<Extract<MiniAppWidget, { kind: "toggle" }>> = {},
  ): MiniAppWidget {
    return {
      id: "t1",
      kind: "toggle",
      layout: { x: 0, y: 0, w: 100, h: 40 },
      label: "Recording",
      onAction: { kind: "commandRef", commandId: "c" },
      offAction: { kind: "commandRef", commandId: "c" },
      ...overrides,
    };
  }
  const okOn = { state: "ok" as const, label: "Recording", rawValue: "Recording" };
  const okOff = { state: "ok" as const, label: "Paused", rawValue: "Paused" };

  it("pauses the listed targets only while the switch is known-OFF", () => {
    const widgets = [
      toggle({
        status: {
          source: { kind: "inline", script: "echo Recording" },
          intervalMs: 10000,
          mapping: { mode: "raw" },
          onValue: "Recording",
        },
        pausesPollingOf: ["log1", "gauge1"],
      }),
    ];
    // Unsettled probe → no pause (panel starts fully running).
    expect(collectPausedWidgetIds(widgets, {})).toEqual(new Set());
    expect(
      collectPausedWidgetIds(widgets, { t1: { state: "loading" } }),
    ).toEqual(new Set());
    // Known ON → nothing paused.
    expect(
      collectPausedWidgetIds(widgets, { t1: okOn }),
    ).toEqual(new Set());
    // Known OFF → both targets.
    expect(
      collectPausedWidgetIds(widgets, { t1: okOff }),
    ).toEqual(new Set(["log1", "gauge1"]));
  });

  it("never pauses without a status probe, and never the toggle itself", () => {
    const selfTargeted = [
      toggle({
        status: {
          source: { kind: "inline", script: "echo Recording" },
          intervalMs: 10000,
          mapping: { mode: "raw" },
          onValue: "Recording",
        },
        pausesPollingOf: ["t1"],
      }),
    ];
    expect(
      collectPausedWidgetIds(selfTargeted, { t1: okOff }),
    ).toEqual(new Set());
    const statusless = [toggle({ pausesPollingOf: ["log1"] })];
    expect(
      collectPausedWidgetIds(statusless, { t1: okOff }),
    ).toEqual(new Set());
  });
});
