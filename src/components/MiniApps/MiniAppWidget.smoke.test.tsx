// Smoke tests for the Mini-App runtime widget renderer.
//
// `triggerCommandRun` (the execution boundary) and `@tauri-apps/plugin-opener`
// are mocked so nothing crosses the Tauri boundary; the command store and the
// widget itself run unchanged.
//
// The behaviours covered here are the ones a regression would be silent about:
// the artifact values reaching `RunOptions.variableValues` (the flagship
// "artifact as a variable" feature), the toggle's value-based on-state
// derivation (bug S3 — a probe exiting 0 must NOT mean "on"), the TRANSLATED
// status error with the raw backend text kept as a `title` (bug S8), and the
// broken/disabled state for a widget whose `commandRef` no longer resolves.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";

vi.mock("../../services/commandRunner", () => ({
  triggerCommandRun: vi.fn().mockResolvedValue("exec-1"),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openPath: vi.fn().mockResolvedValue(undefined),
  openUrl: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../services/miniappPathPicker", () => ({
  pickArtifactPath: vi.fn().mockResolvedValue(null),
}));

vi.mock("../../utils/commandRepository", () => ({
  listCommandsFromDb: vi.fn().mockResolvedValue([]),
  upsertCommandInDb: vi.fn().mockResolvedValue(undefined),
  deleteCommandInDb: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@arco-design/web-react", () => ({
  Message: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

import "../../i18n";
import { Message } from "@arco-design/web-react";
import { openPath, openUrl } from "@tauri-apps/plugin-opener";
import { pickArtifactPath } from "../../services/miniappPathPicker";
import { triggerCommandRun } from "../../services/commandRunner";
import type { StatusResult } from "../../services/miniappStatusPoller";
import { useCommandStore } from "../../stores/commandStore";
import type { Command, MiniAppWidget as WidgetSpec } from "../../types";
import { collectArtifactSpecSources } from "../../utils/miniappInlineCommand";
import { MiniAppWidget } from "./MiniAppWidget";

const LAYOUT = { x: 0, y: 0, w: 160, h: 44 };

function makeCommand(overrides: Partial<Command> = {}): Command {
  return {
    id: "cmd-1",
    name: "Deploy",
    script: "echo deploy",
    runAsAdmin: false,
    tags: [],
    favorite: false,
    createdAt: "2026-07-31T00:00:00.000Z",
    updatedAt: "2026-07-31T00:00:00.000Z",
    runCount: 0,
    ...overrides,
  };
}

interface RenderOptions {
  statusResult?: StatusResult;
  artifactValues?: Record<string, string>;
  onArtifactChange?: (name: string, value: string) => void;
  onActionComplete?: () => void;
  onExecutionStarted?: (executionId: string) => void;
  onRefreshStatus?: () => void;
  /** Mirrors the runner's live execution tracking for widget controls. */
  hasActiveExecution?: boolean;
  /** Artifact widgets whose specs the panel synthesizes for every action. */
  artifactWidgets?: WidgetSpec[];
  /** Defaults to `true` (the editor's bordered-card look), matching the
   * component's own default. */
  bordered?: boolean;
  /** Defaults to `"ma-test"` — the owning mini-app id, mirroring what
   * `MiniAppRunner` threads down in production. Pass `undefined` explicitly
   * to exercise the editor-preview path (no action ever tagged). */
  miniAppId?: string;
}

/**
 * Render a single widget with the artifact context the runner would supply.
 * `artifactValues` doubles as the execution map (that is exactly what the
 * runner does) and as the display-resolution source.
 */
function widgetElement(
  widget: WidgetSpec,
  opts: RenderOptions,
): ReactElement {
  const values = opts.artifactValues ?? {};
  return (
    <MiniAppWidget
      widget={widget}
      statusResult={opts.statusResult}
      onActionComplete={opts.onActionComplete}
      onExecutionStarted={opts.onExecutionStarted}
      onRefreshStatus={opts.onRefreshStatus}
      hasActiveExecution={opts.hasActiveExecution}
      artifactValues={values}
      onArtifactChange={opts.onArtifactChange ?? (() => {})}
      artifactNames={new Set(Object.keys(values))}
      valuesMap={new Map(Object.entries(values))}
      executionValues={values}
      artifactSpecs={collectArtifactSpecSources(opts.artifactWidgets ?? [])}
      miniAppId={"miniAppId" in opts ? opts.miniAppId : "ma-test"}
      bordered={opts.bordered}
    />
  );
}

function renderWidget(widget: WidgetSpec, opts: RenderOptions = {}): void {
  render(widgetElement(widget, opts));
}

/**
 * Like {@link renderWidget}, but returns a `rerender` that feeds the SAME
 * component instance a fresh `statusResult` — the only way to exercise state
 * (like a toggle's optimistic position) that must survive across polls.
 */
function renderWidgetWithRerender(
  widget: WidgetSpec,
  opts: RenderOptions = {},
): { rerender: (next: WidgetSpec, nextOpts?: RenderOptions) => void } {
  const view = render(widgetElement(widget, opts));
  return {
    rerender: (next: WidgetSpec, nextOpts: RenderOptions = {}) => {
      view.rerender(widgetElement(next, nextOpts));
    },
  };
}

beforeEach(() => {
  useCommandStore.setState({ commands: [] });
});

afterEach(() => {
  useCommandStore.setState({ commands: [] });
  vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// Button
// ---------------------------------------------------------------------------

describe("MiniAppWidget — button", () => {
  function buttonWidget(
    overrides: Partial<Extract<WidgetSpec, { kind: "button" }>> = {},
  ): WidgetSpec {
    return {
      id: "w-btn",
      kind: "button",
      layout: LAYOUT,
      label: "Connect",
      action: { kind: "inline", name: "Connect", script: "vpn up" },
      ...overrides,
    };
  }

  it("renders the label with the default run glyph", () => {
    renderWidget(buttonWidget());

    expect(screen.getByRole("button", { name: /Connect/ })).toBeTruthy();
    expect(document.querySelector(".miniapp-widget__button-icon")).toBeNull();
  });

  it("renders a configured emoji icon instead of the run glyph", () => {
    renderWidget(buttonWidget({ icon: "🚀" }));

    expect(screen.getByText("🚀")).toBeTruthy();
  });

  it("resolves ${artifact} references in the label", () => {
    renderWidget(buttonWidget({ label: "Connect to ${host}" }), {
      artifactValues: { host: "prod-1" },
    });

    expect(screen.getByRole("button", { name: /Connect to prod-1/ })).toBeTruthy();
  });

  it("click runs the inline action through triggerCommandRun", async () => {
    renderWidget(buttonWidget());

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Connect/ }));
    });

    expect(triggerCommandRun).toHaveBeenCalledTimes(1);
    const [cmd] = vi.mocked(triggerCommandRun).mock.calls[0];
    expect(cmd.script).toBe("vpn up");
    expect(cmd.name).toBe("Connect");
  });

  it("tags the run's executionId with the owning mini-app id, so useExecutionBridge can route it to this window only", async () => {
    renderWidget(buttonWidget(), { miniAppId: "ma-vpn" });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Connect/ }));
    });

    const [, opts] = vi.mocked(triggerCommandRun).mock.calls[0];
    expect(opts?.executionId).toMatch(/^mawin:ma-vpn:/);
  });

  it("leaves executionId unset when no miniAppId is provided (the editor preview path)", async () => {
    renderWidget(buttonWidget(), { miniAppId: undefined });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Connect/ }));
    });

    const [, opts] = vi.mocked(triggerCommandRun).mock.calls[0];
    expect(opts?.executionId).toBeUndefined();
  });

  it("forwards the current artifact values as variableValues", async () => {
    const artifact: WidgetSpec = {
      id: "w-art",
      kind: "artifact",
      layout: LAYOUT,
      name: "configPath",
      label: "Config",
      value: "",
      variant: "path",
    };
    renderWidget(
      buttonWidget({
        action: {
          kind: "inline",
          name: "Connect",
          script: "openvpn3 --config ${configPath}",
        },
      }),
      {
        artifactValues: { configPath: "/etc/client.ovpn" },
        artifactWidgets: [artifact],
      },
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Connect/ }));
    });

    const [, opts] = vi.mocked(triggerCommandRun).mock.calls[0];
    expect(opts?.variableValues).toEqual({ configPath: "/etc/client.ovpn" });
  });

  it("synthesizes a VariableSpec per artifact so a dropped value cannot hard-fail", async () => {
    const artifact: WidgetSpec = {
      id: "w-art",
      kind: "artifact",
      layout: LAYOUT,
      name: "configPath",
      label: "Config",
      value: "/default.ovpn",
      variant: "path",
    };
    renderWidget(buttonWidget(), { artifactWidgets: [artifact] });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Connect/ }));
    });

    const [cmd] = vi.mocked(triggerCommandRun).mock.calls[0];
    expect(cmd.variables).toEqual([
      { name: "configPath", defaultValue: "/default.ovpn" },
    ]);
  });

  it("marks a secret artifact's synthesized spec as sensitive", async () => {
    const artifact: WidgetSpec = {
      id: "w-art",
      kind: "artifact",
      layout: LAYOUT,
      name: "token",
      label: "Token",
      value: "",
      variant: "secret",
    };
    renderWidget(buttonWidget(), { artifactWidgets: [artifact] });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Connect/ }));
    });

    const [cmd] = vi.mocked(triggerCommandRun).mock.calls[0];
    expect(cmd.variables).toEqual([
      { name: "token", defaultValue: "", sensitive: true },
    ]);
  });

  it("resolves a commandRef action against the command store", async () => {
    useCommandStore.setState({ commands: [makeCommand({ id: "cmd-7" })] });
    renderWidget(
      buttonWidget({ action: { kind: "commandRef", commandId: "cmd-7" } }),
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Connect/ }));
    });

    const [cmd] = vi.mocked(triggerCommandRun).mock.calls[0];
    expect(cmd.id).toBe("cmd-7");
  });

  it("fires onActionComplete only when a run actually started", async () => {
    const onActionComplete = vi.fn();
    renderWidget(buttonWidget(), { onActionComplete });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Connect/ }));
    });

    expect(onActionComplete).toHaveBeenCalledTimes(1);
  });

  it("does not fire onActionComplete when the run was cancelled", async () => {
    vi.mocked(triggerCommandRun).mockResolvedValueOnce(null);
    const onActionComplete = vi.fn();
    renderWidget(buttonWidget(), { onActionComplete });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Connect/ }));
    });

    expect(onActionComplete).not.toHaveBeenCalled();
  });

  it("fires onExecutionStarted with the execution id once the run starts", async () => {
    vi.mocked(triggerCommandRun).mockResolvedValueOnce("exec-42");
    const onExecutionStarted = vi.fn();
    renderWidget(buttonWidget(), { onExecutionStarted });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Connect/ }));
    });

    expect(onExecutionStarted).toHaveBeenCalledWith("exec-42");
  });

  it("does not fire onExecutionStarted when the run was cancelled", async () => {
    vi.mocked(triggerCommandRun).mockResolvedValueOnce(null);
    const onExecutionStarted = vi.fn();
    renderWidget(buttonWidget(), { onExecutionStarted });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Connect/ }));
    });

    expect(onExecutionStarted).not.toHaveBeenCalled();
  });

  it("is disabled and shows 'Running…' while a run is in flight", async () => {
    let settle: (id: string | null) => void = () => {};
    vi.mocked(triggerCommandRun).mockReturnValueOnce(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );
    renderWidget(buttonWidget());

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /Connect/ }));
    });

    const running = screen.getByRole("button", { name: /Connect/ });
    expect((running as HTMLButtonElement).disabled).toBe(true);
    expect(within(running).getByText("Connect")).toBeTruthy();

    await act(async () => {
      settle("exec-1");
    });
    expect(
      (screen.getByRole("button", { name: /Connect/ }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it("stays disabled with a loader while the spawned process is still active", async () => {
    renderWidget(buttonWidget(), { hasActiveExecution: true });

    const running = screen.getByRole("button", { name: /Connect/ });
    expect((running as HTMLButtonElement).disabled).toBe(true);
    expect(running.getAttribute("aria-busy")).toBe("true");
    expect(running.className).toContain("is-running");
    expect(running.querySelector("svg")).not.toBeNull();

    await act(async () => {
      fireEvent.click(running);
    });

    expect(triggerCommandRun).not.toHaveBeenCalled();
  });

  it("re-enables once the execution is no longer active", async () => {
    const { rerender } = render(
      widgetElement(buttonWidget(), { hasActiveExecution: true }),
    );

    const running = screen.getByRole("button", { name: /Connect/ });
    expect((running as HTMLButtonElement).disabled).toBe(true);

    rerender(widgetElement(buttonWidget(), { hasActiveExecution: false }));

    const idle = screen.getByRole("button", { name: /Connect/ });
    expect((idle as HTMLButtonElement).disabled).toBe(false);
    expect(idle.getAttribute("aria-busy")).toBe("false");
    expect(idle.className).not.toContain("is-running");
  });

  it("renders disabled with a warning marker when the referenced command is gone", () => {
    renderWidget(
      buttonWidget({ action: { kind: "commandRef", commandId: "missing" } }),
    );

    const button = screen.getByRole("button", { name: /Connect/ });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(button.className).toContain("is-broken");
    expect(
      screen.getByRole("img", { name: "Linked command is missing" }),
    ).toBeTruthy();
  });

  it("never runs a broken commandRef, even if the click lands", () => {
    renderWidget(
      buttonWidget({ action: { kind: "commandRef", commandId: "missing" } }),
    );

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /Connect/ }));
    });

    expect(triggerCommandRun).not.toHaveBeenCalled();
  });

  it("a confirm prompt blocks the run until the dialog confirms", async () => {
    renderWidget(buttonWidget({ confirm: "Really connect to ${host}?" }), {
      artifactValues: { host: "prod-1" },
    });

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /Connect/ }));
    });

    // No run until the dialog says yes, and the `${artifact}` reference is
    // resolved at click time against the current values.
    expect(triggerCommandRun).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(
      within(screen.getByRole("dialog")).getByText("Really connect to prod-1?"),
    ).toBeTruthy();

    await act(async () => {
      fireEvent.click(
        within(screen.getByRole("dialog")).getByRole("button", {
          name: "Confirm",
        }),
      );
    });

    expect(triggerCommandRun).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("cancelling the confirm dialog does not run the action", async () => {
    renderWidget(buttonWidget({ confirm: "Really connect?" }));

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /Connect/ }));
    });
    expect(triggerCommandRun).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(
        within(screen.getByRole("dialog")).getByRole("button", {
          name: "Cancel",
        }),
      );
    });

    expect(triggerCommandRun).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a broken button never reaches the confirm dialog", () => {
    renderWidget(
      buttonWidget({
        confirm: "Really connect?",
        action: { kind: "commandRef", commandId: "missing" },
      }),
    );

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /Connect/ }));
    });

    expect(triggerCommandRun).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("surfaces a toast when triggerCommandRun throws unexpectedly", async () => {
    vi.mocked(triggerCommandRun).mockRejectedValueOnce(new Error("boom"));
    renderWidget(buttonWidget());

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Connect/ }));
    });

    expect(Message.error).toHaveBeenCalledWith("Failed to run: boom");
  });

  it("renders no inline style when style is unset (regression check)", () => {
    renderWidget(buttonWidget());

    const button = screen.getByRole("button", { name: /Connect/ });
    expect((button as HTMLButtonElement).getAttribute("style")).toBeNull();
  });

  it("applies a custom fill color as background/border with white text", () => {
    renderWidget(
      buttonWidget({
        style: { variant: "fill", color: "var(--color-danger)" },
      }),
    );

    const button = screen.getByRole(
      "button",
      { name: /Connect/ },
    ) as HTMLButtonElement;
    expect(button.style.backgroundColor).toBe("var(--color-danger)");
    expect(button.style.borderColor).toBe("var(--color-danger)");
    expect(button.style.color).toBe("rgb(255, 255, 255)");
  });

  it("applies an outline variant as transparent background with colored border/text", () => {
    renderWidget(
      buttonWidget({
        style: { variant: "outline", color: "var(--color-danger)" },
      }),
    );

    const button = screen.getByRole(
      "button",
      { name: /Connect/ },
    ) as HTMLButtonElement;
    expect(button.style.backgroundColor).toBe("transparent");
    expect(button.style.borderColor).toBe("var(--color-danger)");
    expect(button.style.color).toBe("var(--color-danger)");
  });
});

// ---------------------------------------------------------------------------
// Toggle
// ---------------------------------------------------------------------------

describe("MiniAppWidget — toggle", () => {
  function toggleWidget(
    overrides: Partial<Extract<WidgetSpec, { kind: "toggle" }>> = {},
  ): WidgetSpec {
    return {
      id: "w-tgl",
      kind: "toggle",
      layout: LAYOUT,
      label: "VPN",
      onAction: { kind: "inline", name: "on", script: "vpn up" },
      offAction: { kind: "inline", name: "off", script: "vpn down" },
      ...overrides,
    };
  }

  const statusConfig = (onValue?: string) => ({
    source: { kind: "inline" as const, script: "vpn status" },
    intervalMs: 5000,
    mapping: {
      mode: "mapped" as const,
      rules: [{ match: "up", label: "Connected" }],
    },
    ...(onValue !== undefined ? { onValue } : {}),
  });

  it("renders the shared ToggleSwitch labelled by the widget label", () => {
    renderWidget(toggleWidget());

    expect(screen.getByRole("switch", { name: "VPN" })).toBeTruthy();
    expect(document.querySelector(".toggle-switch")).not.toBeNull();
  });

  it("switching on runs the ON action", async () => {
    renderWidget(toggleWidget());

    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "VPN" }));
    });

    const [cmd] = vi.mocked(triggerCommandRun).mock.calls[0];
    expect(cmd.script).toBe("vpn up");
  });

  it("tags a toggle action's executionId with the owning mini-app id", async () => {
    renderWidget(toggleWidget(), { miniAppId: "ma-vpn" });

    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "VPN" }));
    });

    const [, opts] = vi.mocked(triggerCommandRun).mock.calls[0];
    expect(opts?.executionId).toMatch(/^mawin:ma-vpn:/);
  });

  it("switching off runs the OFF action", async () => {
    renderWidget(
      toggleWidget({ status: statusConfig("Connected") }),
      {
        statusResult: {
          state: "ok",
          label: "Connected",
          rawValue: "up",
        },
      },
    );

    expect(
      screen.getByRole("switch", { name: "VPN" }).getAttribute("aria-checked"),
    ).toBe("true");

    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "VPN" }));
    });

    const [cmd] = vi.mocked(triggerCommandRun).mock.calls[0];
    expect(cmd.script).toBe("vpn down");
  });

  it("shows is-pending and ignores clicks while the on/off action runs", async () => {
    let settle: (id: string | null) => void = () => {};
    vi.mocked(triggerCommandRun).mockReturnValueOnce(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );
    renderWidget(toggleWidget());

    const rootBefore = document.querySelector(".miniapp-widget__toggle");
    expect(rootBefore?.className).not.toContain("is-pending");

    act(() => {
      fireEvent.click(screen.getByRole("switch", { name: "VPN" }));
    });

    // Pending is runtime-only state on the widget root: the row is dimmed
    // via the class, the switch is disabled, and a second click during the
    // run cannot fire another action.
    const root = document.querySelector(".miniapp-widget__toggle");
    expect(root?.className).toContain("is-pending");
    const toggle = screen.getByRole("switch", { name: "VPN" });
    expect((toggle as HTMLButtonElement).disabled).toBe(true);
    await act(async () => {
      fireEvent.click(toggle);
    });
    expect(triggerCommandRun).toHaveBeenCalledTimes(1);

    // Settling clears the pending state (the optimistic transition after
    // the spawn is separate and needs a status source — not tested here).
    await act(async () => {
      settle("exec-1");
    });
    const rootAfter = document.querySelector(".miniapp-widget__toggle");
    expect(rootAfter?.className).not.toContain("is-pending");
  });

  it("derives ON from an onValue match on the mapped LABEL", () => {
    renderWidget(toggleWidget({ status: statusConfig("Connected") }), {
      statusResult: { state: "ok", label: "Connected", rawValue: "up" },
    });

    expect(
      screen.getByRole("switch", { name: "VPN" }).getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("derives ON from an onValue match on the RAW probe value", () => {
    renderWidget(toggleWidget({ status: statusConfig("up") }), {
      statusResult: { state: "ok", label: "Connected", rawValue: "up" },
    });

    expect(
      screen.getByRole("switch", { name: "VPN" }).getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("stays OFF for a SUCCESSFUL probe whose value does not match onValue", () => {
    // Bug S3: a status command that reports "disconnected" still exits 0. The
    // switch must follow the VALUE, not the exit code.
    renderWidget(toggleWidget({ status: statusConfig("Connected") }), {
      statusResult: { state: "ok", label: "Disconnected", rawValue: "down" },
    });

    expect(
      screen.getByRole("switch", { name: "VPN" }).getAttribute("aria-checked"),
    ).toBe("false");
  });

  it("does not mark a matched, status-backed position as unverified", () => {
    renderWidget(toggleWidget({ status: statusConfig("Connected") }), {
      statusResult: { state: "ok", label: "Connected", rawValue: "up" },
    });

    expect(screen.queryByText("unverified")).toBeNull();
  });

  it("marks a status source with no onValue as unverified", () => {
    renderWidget(toggleWidget({ status: statusConfig() }), {
      statusResult: { state: "ok", label: "Connected", rawValue: "up" },
    });

    expect(screen.getByText("unverified")).toBeTruthy();
  });

  it("marks a status-less toggle as unverified", () => {
    renderWidget(toggleWidget());

    expect(screen.getByText("unverified")).toBeTruthy();
  });

  it("a status-less toggle tracks its own local position optimistically", async () => {
    renderWidget(toggleWidget());
    const toggle = screen.getByRole("switch", { name: "VPN" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");

    await act(async () => {
      fireEvent.click(toggle);
    });

    expect(
      screen.getByRole("switch", { name: "VPN" }).getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("renders the inline status badge alongside the switch", () => {
    renderWidget(toggleWidget({ status: statusConfig("Connected") }), {
      statusResult: { state: "ok", label: "Connected", rawValue: "up" },
    });

    expect(screen.getByText("Connected")).toBeTruthy();
    expect(
      document.querySelector(".miniapp-widget__status-inline"),
    ).not.toBeNull();
  });

  it("a status-backed switch flips IMMEDIATELY and HOLDS while the probe still reports the old state", async () => {
    // `triggerCommandRun` resolves on SPAWN, long before the underlying tool
    // (and therefore the probe) can observe the new state. The switch must
    // stay where the user put it instead of snapping back the instant the
    // spawn returns.
    const { rerender } = renderWidgetWithRerender(
      toggleWidget({ status: statusConfig("Connected") }),
      { statusResult: { state: "ok", label: "Disconnected", rawValue: "down" } },
    );
    const toggle = screen.getByRole("switch", { name: "VPN" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");

    await act(async () => {
      fireEvent.click(toggle);
    });

    // Spawn has resolved; the probe still says "Disconnected" — yet the
    // switch holds the user's requested ON position.
    rerender(toggleWidget({ status: statusConfig("Connected") }), {
      statusResult: { state: "ok", label: "Disconnected", rawValue: "down" },
    });
    expect(
      screen.getByRole("switch", { name: "VPN" }).getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("hands the real probe result back control once it CONFIRMS the new state", async () => {
    const { rerender } = renderWidgetWithRerender(
      toggleWidget({ status: statusConfig("Connected") }),
      { statusResult: { state: "ok", label: "Disconnected", rawValue: "down" } },
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "VPN" }));
    });

    await act(async () => {
      rerender(toggleWidget({ status: statusConfig("Connected") }), {
        statusResult: { state: "ok", label: "Connected", rawValue: "up" },
      });
    });

    expect(
      screen.getByRole("switch", { name: "VPN" }).getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("self-corrects to the real state when the action never takes effect", async () => {
    // The optimistic position must never become a permanent lie: if the probe
    // still disagrees once the grace window expires, the real state wins.
    vi.useFakeTimers();
    try {
      renderWidget(toggleWidget({ status: statusConfig("Connected") }), {
        statusResult: {
          state: "ok",
          label: "Disconnected",
          rawValue: "down",
        },
      });

      await act(async () => {
        fireEvent.click(screen.getByRole("switch", { name: "VPN" }));
      });
      expect(
        screen.getByRole("switch", { name: "VPN" }).getAttribute("aria-checked"),
      ).toBe("true");

      await act(async () => {
        vi.advanceTimersByTime(30_000);
      });

      expect(
        screen.getByRole("switch", { name: "VPN" }).getAttribute("aria-checked"),
      ).toBe("false");
    } finally {
      vi.useRealTimers();
    }
  });

  it("requests an immediate status re-probe once the action settles", async () => {
    const onRefreshStatus = vi.fn();
    renderWidget(toggleWidget({ status: statusConfig("Connected") }), {
      statusResult: { state: "ok", label: "Disconnected", rawValue: "down" },
      onRefreshStatus,
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "VPN" }));
    });

    expect(onRefreshStatus).toHaveBeenCalledTimes(1);
  });

  it("shows a spinner for the WHOLE transition, not just the spawn", async () => {
    // `triggerCommandRun` resolves on spawn (milliseconds), long before the
    // real state changes. The loader must span the entire unconfirmed window
    // — otherwise it flashes invisibly and the user stares at the stale
    // pre-click status while the action is still taking effect.
    const { rerender } = renderWidgetWithRerender(
      toggleWidget({ status: statusConfig("Connected") }),
      { statusResult: { state: "ok", label: "Disconnected", rawValue: "down" } },
    );
    expect(document.querySelector(".miniapp-widget__badge--loading")).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "VPN" }));
    });

    // Spawn already resolved, yet the spinner is still up because the probe
    // has not confirmed the new state.
    expect(
      document.querySelector(".miniapp-widget__badge--loading"),
    ).not.toBeNull();
    expect(screen.queryByText("Disconnected")).toBeNull();

    // The confirming probe lands → spinner gives way to the real status.
    await act(async () => {
      rerender(toggleWidget({ status: statusConfig("Connected") }), {
        statusResult: { state: "ok", label: "Connected", rawValue: "up" },
      });
    });

    expect(document.querySelector(".miniapp-widget__badge--loading")).toBeNull();
    expect(screen.getByText("Connected")).toBeTruthy();
  });

  it("toggling BACK mid-transition re-arms the transition instead of settling early", async () => {
    // Real state is OFF. Click ON (transition starts), then click back to OFF
    // before any fresh probe lands. The STALE probe still reports
    // "Disconnected", which coincidentally matches the second click's target
    // — but it ran BEFORE that action, so it must not be accepted as
    // confirmation. The widget must stay in transition until a genuinely new
    // probe settles it.
    const stale: StatusResult = {
      state: "ok",
      label: "Disconnected",
      rawValue: "down",
    };
    const { rerender } = renderWidgetWithRerender(
      toggleWidget({ status: statusConfig("Connected") }),
      { statusResult: stale },
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "VPN" }));
    });
    expect(
      screen.getByRole("switch", { name: "VPN" }).getAttribute("aria-checked"),
    ).toBe("true");

    // Toggle back. Same stale result object is still the latest one.
    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "VPN" }));
    });
    await act(async () => {
      rerender(toggleWidget({ status: statusConfig("Connected") }), {
        statusResult: stale,
      });
    });

    expect(
      screen.getByRole("switch", { name: "VPN" }).getAttribute("aria-checked"),
    ).toBe("false");
    expect(
      document.querySelector(".miniapp-widget__badge--loading"),
    ).not.toBeNull();

    // A genuinely NEW probe (new object identity) confirming OFF settles it.
    await act(async () => {
      rerender(toggleWidget({ status: statusConfig("Connected") }), {
        statusResult: { state: "ok", label: "Disconnected", rawValue: "down" },
      });
    });

    expect(document.querySelector(".miniapp-widget__badge--loading")).toBeNull();
    expect(
      screen.getByRole("switch", { name: "VPN" }).getAttribute("aria-checked"),
    ).toBe("false");
  });

  it("restarts the grace window on the second click instead of inheriting the first deadline", async () => {
    vi.useFakeTimers();
    try {
      renderWidget(toggleWidget({ status: statusConfig("Connected") }), {
        statusResult: {
          state: "ok",
          label: "Disconnected",
          rawValue: "down",
        },
      });

      await act(async () => {
        fireEvent.click(screen.getByRole("switch", { name: "VPN" }));
      });
      // Burn most of the first click's window.
      await act(async () => {
        vi.advanceTimersByTime(25_000);
      });

      // Toggle back — this must get a FULL fresh window, not the 5s left over.
      await act(async () => {
        fireEvent.click(screen.getByRole("switch", { name: "VPN" }));
      });
      await act(async () => {
        vi.advanceTimersByTime(25_000);
      });

      // Still transitioning: 25s < the full 30s window.
      expect(
        document.querySelector(".miniapp-widget__badge--loading"),
      ).not.toBeNull();

      await act(async () => {
        vi.advanceTimersByTime(5_000);
      });
      expect(
        document.querySelector(".miniapp-widget__badge--loading"),
      ).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("runs the OFF action when toggled back mid-transition", async () => {
    renderWidget(toggleWidget({ status: statusConfig("Connected") }), {
      statusResult: { state: "ok", label: "Disconnected", rawValue: "down" },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "VPN" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "VPN" }));
    });

    const scripts = vi
      .mocked(triggerCommandRun)
      .mock.calls.map(([cmd]) => cmd.script);
    expect(scripts).toEqual(["vpn up", "vpn down"]);
  });

  it("never spins for a routine background re-poll", () => {
    // The poller keeps reporting the last settled result rather than a
    // `loading` flash, so the only spinner a user sees is one their click
    // caused — never one a background tick caused.
    renderWidget(toggleWidget({ status: statusConfig("Connected") }), {
      statusResult: { state: "loading" },
    });

    expect(document.querySelector(".miniapp-widget__badge--loading")).toBeNull();
  });

  it("is disabled and marked broken when an action references a missing command", () => {
    renderWidget(
      toggleWidget({
        offAction: { kind: "commandRef", commandId: "missing" },
      }),
    );

    const toggle = screen.getByRole("switch", { name: "VPN" });
    expect((toggle as HTMLButtonElement).disabled).toBe(true);
    expect(
      screen.getByRole("img", { name: "Linked command is missing" }),
    ).toBeTruthy();
  });

  it("is disabled when the STATUS SOURCE references a missing command", () => {
    renderWidget(
      toggleWidget({
        status: {
          source: { kind: "commandRef", commandId: "missing" },
          intervalMs: 5000,
          mapping: { mode: "raw" },
        },
      }),
    );

    expect(
      (screen.getByRole("switch", { name: "VPN" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("passes the widget's style color/variant through to ToggleSwitch when ON", async () => {
    renderWidget(
      toggleWidget({ style: { variant: "outline", color: "var(--color-danger)" } }),
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "VPN" }));
    });

    const track = screen.getByRole("switch", { name: "VPN" }) as HTMLButtonElement;
    expect(track.style.borderColor).toBe("var(--color-danger)");
    expect(track.style.background).toBe("transparent");
  });

  it("does not customize ToggleSwitch appearance when style is unset", async () => {
    renderWidget(toggleWidget());

    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "VPN" }));
    });

    const track = screen.getByRole("switch", { name: "VPN" }) as HTMLButtonElement;
    expect(track.getAttribute("style")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

describe("MiniAppWidget — status", () => {
  function statusWidget(
    overrides: Partial<Extract<WidgetSpec, { kind: "status" }>> = {},
  ): WidgetSpec {
    return {
      id: "w-status",
      kind: "status",
      layout: LAYOUT,
      label: "Connection",
      source: { kind: "inline", script: "vpn status" },
      intervalMs: 5000,
      mapping: { mode: "raw" },
      ...overrides,
    };
  }

  it("renders the label and an idle placeholder before the first probe", () => {
    renderWidget(statusWidget());

    expect(screen.getByText("Connection")).toBeTruthy();
    expect(
      document.querySelector(".miniapp-widget__badge--idle"),
    ).not.toBeNull();
  });

  it("shows the neutral idle placeholder — NOT a spinner — while a probe runs", () => {
    renderWidget(statusWidget(), { statusResult: { state: "loading" } });

    // A status widget must never render a spinner: the poller only ever
    // reports `loading` for a widget's FIRST probe (every re-poll keeps the
    // last settled result), so a spinner here would be a purposeless flash on
    // panel open. The only spinner in the runtime belongs to a toggle whose
    // own on/off action is in flight.
    expect(document.querySelector(".miniapp-widget__badge--loading")).toBeNull();
    expect(
      document.querySelector(".miniapp-widget__badge--idle"),
    ).not.toBeNull();
  });

  it("renders the resolved label for an ok probe", () => {
    renderWidget(statusWidget(), {
      statusResult: { state: "ok", label: "Connected", rawValue: "up" },
    });

    expect(screen.getByText("Connected")).toBeTruthy();
    expect(document.querySelector(".miniapp-widget__badge--ok")).not.toBeNull();
  });

  it("applies a mapped rule colour to the ok badge", () => {
    renderWidget(statusWidget(), {
      statusResult: {
        state: "ok",
        label: "Connected",
        color: "var(--color-success)",
        rawValue: "up",
      },
    });

    const badge = document.querySelector(".miniapp-widget__badge--ok");
    expect((badge as HTMLElement).style.color).toBe("var(--color-success)");
  });

  it("renders a TRANSLATED error message, not the raw backend literal", () => {
    // Bug S8: the poller is React-free and returns a translation KEY; only the
    // widget may format it.
    renderWidget(statusWidget(), {
      statusResult: {
        state: "error",
        messageKey: "miniapps.runner.status.probeFailed",
        params: { status: "failed" },
        detail: "ParseError::MissingVariable(configPath)",
      },
    });

    expect(
      screen.getByText("Status check did not succeed (failed)"),
    ).toBeTruthy();
    expect(
      screen.queryByText("miniapps.runner.status.probeFailed"),
    ).toBeNull();
  });

  it("keeps the raw backend detail available as a title tooltip", () => {
    renderWidget(statusWidget(), {
      statusResult: {
        state: "error",
        messageKey: "miniapps.runner.status.probeError",
        detail: "ParseError::MissingVariable(configPath)",
      },
    });

    const badge = document.querySelector(".miniapp-widget__badge--error");
    expect(badge?.getAttribute("title")).toBe(
      "ParseError::MissingVariable(configPath)",
    );
    expect(screen.getByText("Status check could not run")).toBeTruthy();
  });

  it("renders a short unmatched raw value as-is, distinct from a real ok match", () => {
    renderWidget(statusWidget(), {
      statusResult: {
        state: "unmatched",
        label: "connecting",
        rawValue: "connecting",
        rawString: "connecting",
      },
    });

    expect(screen.getByText("connecting")).toBeTruthy();
    expect(
      document.querySelector(".miniapp-widget__badge--unmatched"),
    ).not.toBeNull();
    expect(document.querySelector(".miniapp-widget__badge--ok")).toBeNull();
  });

  it("does not dump a multi-line unmatched raw value into the badge label", () => {
    const rawDump = [
      "1: /net/openvpn/v3/sessions/abc123",
      "    Status: Connection, Client connected",
    ].join("\n");
    renderWidget(statusWidget(), {
      statusResult: {
        state: "unmatched",
        label: "",
        messageKey: "miniapps.runner.status.unmatched",
        rawValue: rawDump,
        rawString: rawDump,
      },
    });

    expect(screen.getByText("Unmatched")).toBeTruthy();
    expect(screen.queryByText(rawDump)).toBeNull();
    const badge = document.querySelector(".miniapp-widget__badge--unmatched");
    expect(badge?.getAttribute("title")).toBe(rawDump);
  });

  it("names the missing command rather than showing a generic probe error", () => {
    renderWidget(
      statusWidget({ source: { kind: "commandRef", commandId: "missing" } }),
    );

    expect(screen.getByText("Linked command is missing")).toBeTruthy();
    expect(
      document.querySelector(".miniapp-widget__status.is-broken"),
    ).not.toBeNull();
  });

  it("resolves ${artifact} references in the status label", () => {
    renderWidget(statusWidget({ label: "Status of ${host}" }), {
      artifactValues: { host: "prod-1" },
    });

    expect(screen.getByText("Status of prod-1")).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Artifact
// ---------------------------------------------------------------------------

describe("MiniAppWidget — artifact", () => {
  function artifactWidget(
    overrides: Partial<Extract<WidgetSpec, { kind: "artifact" }>> = {},
  ): WidgetSpec {
    return {
      id: "w-art",
      kind: "artifact",
      layout: LAYOUT,
      name: "configPath",
      label: "Config File",
      value: "",
      variant: "path",
      ...overrides,
    };
  }

  it("path renders an editable input plus DISTINCT Browse and Open actions", () => {
    renderWidget(artifactWidget());

    expect(screen.getByLabelText("Config File")).toBeTruthy();
    const browse = screen.getByRole("button", { name: "Browse…" });
    const open = screen.getByRole("button", { name: "Open" });
    // Distinct glyphs — the two actions must not share an icon.
    expect(browse.innerHTML).not.toBe(open.innerHTML);
  });

  it("path shows the current value and reports edits via onArtifactChange", () => {
    const onArtifactChange = vi.fn();
    renderWidget(artifactWidget(), {
      artifactValues: { configPath: "/etc/a.ovpn" },
      onArtifactChange,
    });

    const input = screen.getByLabelText("Config File") as HTMLInputElement;
    expect(input.value).toBe("/etc/a.ovpn");

    act(() => {
      fireEvent.change(input, { target: { value: "/etc/b.ovpn" } });
    });

    expect(onArtifactChange).toHaveBeenCalledWith("configPath", "/etc/b.ovpn");
  });

  it("path falls back to the editor default before the runner hydrates", () => {
    renderWidget(artifactWidget({ value: "/default.ovpn" }));

    expect(
      (screen.getByLabelText("Config File") as HTMLInputElement).value,
    ).toBe("/default.ovpn");
  });

  it("Open is disabled while the path is empty", () => {
    renderWidget(artifactWidget());

    expect(
      (screen.getByRole("button", { name: "Open" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("Open launches the current path through the OS opener", async () => {
    renderWidget(artifactWidget(), {
      artifactValues: { configPath: "/etc/a.ovpn" },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Open" }));
    });

    expect(openPath).toHaveBeenCalledWith("/etc/a.ovpn");
  });

  it("Open surfaces a toast when the OS cannot open the path", async () => {
    vi.mocked(openPath).mockRejectedValueOnce(new Error("no such file"));
    renderWidget(artifactWidget(), {
      artifactValues: { configPath: "/etc/missing.ovpn" },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Open" }));
    });

    expect(Message.error).toHaveBeenCalledWith("Failed to open: no such file");
  });

  it("Browse stores the ABSOLUTE path returned by the native dialog", async () => {
    vi.mocked(pickArtifactPath).mockResolvedValueOnce(
      "/home/user/vpn/config.ovpn",
    );
    const onArtifactChange = vi.fn();
    renderWidget(artifactWidget(), { onArtifactChange });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Browse…" }));
    });

    expect(pickArtifactPath).toHaveBeenCalledTimes(1);
    expect(onArtifactChange).toHaveBeenCalledWith(
      "configPath",
      "/home/user/vpn/config.ovpn",
    );
  });

  it("Browse is a no-op when the dialog is cancelled", async () => {
    vi.mocked(pickArtifactPath).mockResolvedValueOnce(null);
    const onArtifactChange = vi.fn();
    renderWidget(artifactWidget(), { onArtifactChange });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Browse…" }));
    });

    expect(pickArtifactPath).toHaveBeenCalledTimes(1);
    expect(onArtifactChange).not.toHaveBeenCalled();
  });

  it("text renders a plain editable input with no Browse / Open", () => {
    const onArtifactChange = vi.fn();
    renderWidget(
      artifactWidget({ variant: "text", name: "region", label: "Region" }),
      { onArtifactChange },
    );

    expect(screen.queryByRole("button", { name: "Browse…" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open" })).toBeNull();

    act(() => {
      fireEvent.change(screen.getByLabelText("Region"), {
        target: { value: "eu-west" },
      });
    });
    expect(onArtifactChange).toHaveBeenCalledWith("region", "eu-west");
  });

  it("secret renders a password input hidden by default", () => {
    renderWidget(
      artifactWidget({ variant: "secret", name: "token", label: "API Token" }),
      { artifactValues: { token: "s3cret" } },
    );

    const input = screen.getByLabelText("API Token") as HTMLInputElement;
    expect(input.type).toBe("password");
    expect(input.value).toBe("s3cret");
  });

  it("secret's reveal toggle flips the input between password and text", () => {
    renderWidget(
      artifactWidget({ variant: "secret", name: "token", label: "API Token" }),
      { artifactValues: { token: "s3cret" } },
    );

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Show" }));
    });
    expect(
      (screen.getByLabelText("API Token") as HTMLInputElement).type,
    ).toBe("text");

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Hide" }));
    });
    expect(
      (screen.getByLabelText("API Token") as HTMLInputElement).type,
    ).toBe("password");
  });

  it("secret stays editable while masked", () => {
    const onArtifactChange = vi.fn();
    renderWidget(
      artifactWidget({ variant: "secret", name: "token", label: "API Token" }),
      { onArtifactChange },
    );

    act(() => {
      fireEvent.change(screen.getByLabelText("API Token"), {
        target: { value: "new-token" },
      });
    });

    expect(onArtifactChange).toHaveBeenCalledWith("token", "new-token");
  });

  it("resolves ${artifact} references in the artifact's own LABEL", () => {
    renderWidget(
      artifactWidget({ variant: "text", name: "path", label: "Path in ${env}" }),
      { artifactValues: { env: "prod" } },
    );

    expect(screen.getByLabelText("Path in prod")).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

describe("MiniAppWidget — text", () => {
  function textWidget(
    overrides: Partial<Extract<WidgetSpec, { kind: "text" }>> = {},
  ): WidgetSpec {
    return {
      id: "w-text",
      kind: "text",
      layout: LAYOUT,
      label: "Heading",
      content: "Hello world",
      style: { fontSize: 14, bold: false, italic: false, align: "left" },
      ...overrides,
    };
  }

  it("renders its content", () => {
    renderWidget(textWidget());

    expect(screen.getByText("Hello world")).toBeTruthy();
    expect(document.querySelector(".miniapp-widget__text")).not.toBeNull();
  });

  it("resolves ${artifact} references in the content", () => {
    renderWidget(textWidget({ content: "Connected to ${host}" }), {
      artifactValues: { host: "prod-1" },
    });

    expect(screen.getByText("Connected to prod-1")).toBeTruthy();
  });

  it("applies fontSize and textAlign from the style", () => {
    renderWidget(
      textWidget({
        style: { fontSize: 22, bold: false, italic: false, align: "center" },
      }),
    );

    const el = document.querySelector(".miniapp-widget__text") as HTMLElement;
    expect(el.style.fontSize).toBe("22px");
    expect(el.style.textAlign).toBe("center");
  });

  it("applies fontWeight bold and fontStyle italic when set", () => {
    renderWidget(
      textWidget({
        style: { fontSize: 14, bold: true, italic: true, align: "left" },
      }),
    );

    const el = document.querySelector(".miniapp-widget__text") as HTMLElement;
    expect(el.style.fontWeight).toBe("bold");
    expect(el.style.fontStyle).toBe("italic");
  });

  it("does not force fontWeight / fontStyle when bold / italic are false", () => {
    renderWidget(textWidget());

    const el = document.querySelector(".miniapp-widget__text") as HTMLElement;
    expect(el.style.fontWeight).toBe("");
    expect(el.style.fontStyle).toBe("");
  });

  it("applies an explicit color when set", () => {
    renderWidget(
      textWidget({
        style: {
          fontSize: 14,
          color: "var(--color-danger)",
          bold: false,
          italic: false,
          align: "left",
        },
      }),
    );

    const el = document.querySelector(".miniapp-widget__text") as HTMLElement;
    expect(el.style.color).toBe("var(--color-danger)");
  });

  it("does not force a color when color is unset (inherits)", () => {
    renderWidget(textWidget());

    const el = document.querySelector(".miniapp-widget__text") as HTMLElement;
    expect(el.style.color).toBe("");
  });
});

// ---------------------------------------------------------------------------
// Card chrome (`bordered` prop) — Runner vs Editor preview
// ---------------------------------------------------------------------------

describe("MiniAppWidget — card chrome", () => {
  function buttonWidget(
    overrides: Partial<Extract<WidgetSpec, { kind: "button" }>> = {},
  ): WidgetSpec {
    return {
      id: "w-btn",
      kind: "button",
      layout: LAYOUT,
      label: "Connect",
      action: { kind: "inline", name: "Connect", script: "vpn up" },
      ...overrides,
    };
  }

  it("renders the bordered card by default (editor preview usage)", () => {
    renderWidget(buttonWidget());

    const el = document.querySelector(".miniapp-widget");
    expect(el).not.toBeNull();
    expect(el?.className).not.toContain("miniapp-widget--chromeless");
  });

  it("renders chromeless when bordered=false (Runner usage)", () => {
    renderWidget(buttonWidget(), { bordered: false });

    const el = document.querySelector(".miniapp-widget");
    expect(el).not.toBeNull();
    expect(el?.className).toContain("miniapp-widget--chromeless");
  });
});

// --- W1 value widgets: slider / select / checklist -------------------------

describe("value widgets", () => {
  function sliderWidget(
    overrides: Partial<Extract<WidgetSpec, { kind: "slider" }>> = {},
  ): WidgetSpec {
    return {
      id: "slider-1",
      kind: "slider",
      layout: LAYOUT,
      label: "Brightness",
      name: "volume",
      targetArtifact: "configPath",
      min: 0,
      max: 100,
      step: 5,
      ...overrides,
    };
  }

  it("slider shows the stored value and writes edits into the artifact", () => {
    const onArtifactChange = vi.fn();
    renderWidget(sliderWidget(), {
      artifactValues: { configPath: "40" },
      onArtifactChange,
    });

    const range = screen.getByLabelText("Brightness") as HTMLInputElement;
    expect(range.value).toBe("40");

    act(() => {
      fireEvent.change(range, { target: { value: "65" } });
    });
    expect(onArtifactChange).toHaveBeenCalledWith("configPath", "65");
  });

  it("a self-storing slider writes into its own name", () => {
    const onArtifactChange = vi.fn();
    renderWidget(
      sliderWidget({ name: "volume", targetArtifact: undefined }),
      { artifactValues: { volume: "40" }, onArtifactChange },
    );

    const range = screen.getByLabelText("Brightness") as HTMLInputElement;
    expect(range.value).toBe("40");

    act(() => {
      fireEvent.change(range, { target: { value: "65" } });
    });
    expect(onArtifactChange).toHaveBeenCalledWith("volume", "65");
  });

  it("slider falls back to min when the artifact holds a non-numeric value", () => {
    renderWidget(sliderWidget(), { artifactValues: { configPath: "abc" } });

    expect((screen.getByLabelText("Brightness") as HTMLInputElement).value).toBe(
      "0",
    );
  });

  it("slider defaults to max (100%) when no value is stored yet", () => {
    renderWidget(sliderWidget(), {});

    expect((screen.getByLabelText("Brightness") as HTMLInputElement).value).toBe(
      "100",
    );
  });

  it("slider clamps an out-of-range stored value", () => {
    renderWidget(sliderWidget(), { artifactValues: { configPath: "500" } });

    expect((screen.getByLabelText("Brightness") as HTMLInputElement).value).toBe(
      "100",
    );
  });

  it("slider displays the unit next to the value", () => {
    renderWidget(sliderWidget({ unit: "%" }), {
      artifactValues: { configPath: "40" },
    });

    expect(screen.getByText("40%")).toBeTruthy();
  });

  function selectWidget(
    overrides: Partial<Extract<WidgetSpec, { kind: "select" }>> = {},
  ): WidgetSpec {
    return {
      id: "select-1",
      kind: "select",
      layout: LAYOUT,
      label: "Mode",
      name: "modeChoice",
      targetArtifact: "configPath",
      options: [
        { value: "on", label: "Enabled" },
        { value: "", label: "Disabled" },
      ],
      ...overrides,
    };
  }

  // The runner select hosts the app's own `Dropdown` (portal popup, themed
  // trigger) instead of a native `<select>`: pick = open trigger, click the
  // portal option row. The trigger BUTTON carries the aria-label.
  function openSelectAndGetOptions(): HTMLElement[] {
    fireEvent.click(screen.getByRole("button", { name: "Mode" }));
    return screen.getAllByRole("option");
  }

  it("select writes the picked option's VALUE (not its label)", () => {
    const onArtifactChange = vi.fn();
    renderWidget(selectWidget(), {
      // Start unselected — the Dropdown is a no-op when the picked value is
      // already committed, so the pick must come from a different state.
      artifactValues: { configPath: "" },
      onArtifactChange,
    });

    const options = openSelectAndGetOptions();
    // Picking the "Enabled" row writes its explicit value, not its label.
    fireEvent.click(options.find((o) => o.textContent?.startsWith("Enabled"))!);
    expect(onArtifactChange).toHaveBeenCalledWith("configPath", "on");
  });

  it("a self-storing select writes into its own name", () => {
    const onArtifactChange = vi.fn();
    renderWidget(
      selectWidget({ name: "modeChoice", targetArtifact: undefined }),
      { artifactValues: { modeChoice: "" }, onArtifactChange },
    );

    const options = openSelectAndGetOptions();
    fireEvent.click(options.find((o) => o.textContent?.startsWith("Enabled"))!);
    expect(onArtifactChange).toHaveBeenCalledWith("modeChoice", "on");
  });

  it("select falls back to the label when the option has no explicit value", () => {
    const onArtifactChange = vi.fn();
    renderWidget(selectWidget(), {
      artifactValues: { configPath: "" },
      onArtifactChange,
    });

    const options = openSelectAndGetOptions();
    fireEvent.click(options.find((o) => o.textContent?.startsWith("Disabled"))!);
    expect(onArtifactChange).toHaveBeenCalledWith("configPath", "Disabled");
  });

  it("select renders unselected when the stored value matches no option", () => {
    renderWidget(selectWidget(), { artifactValues: { configPath: "gone" } });

    // The closed trigger shows the "—" unset placeholder for a stale value
    // (plus the dropdown's decorative chevron).
    expect(screen.getByRole("button", { name: "Mode" }).textContent).toContain("—");
  });

  function checklistWidget(
    overrides: Partial<Extract<WidgetSpec, { kind: "checklist" }>> = {},
  ): WidgetSpec {
    return {
      id: "checklist-1",
      kind: "checklist",
      layout: LAYOUT,
      label: "Categories",
      name: "tags",
      targetArtifact: "configPath",
      options: [
        { value: "cache", label: "Cache" },
        { value: "logs", label: "Logs" },
      ],
      ...overrides,
    };
  }

  it("checklist derives checked rows from the comma-joined artifact", () => {
    renderWidget(checklistWidget(), {
      artifactValues: { configPath: "cache, logs" },
    });

    expect(
      (screen.getByLabelText("Cache") as HTMLInputElement).checked,
    ).toBe(true);
    expect(
      (screen.getByLabelText("Logs") as HTMLInputElement).checked,
    ).toBe(true);
  });

  it("checklist checks a row by writing the joined artifact value", () => {
    const onArtifactChange = vi.fn();
    renderWidget(checklistWidget(), {
      artifactValues: { configPath: "cache" },
      onArtifactChange,
    });

    act(() => {
      fireEvent.click(screen.getByLabelText("Logs"));
    });
    expect(onArtifactChange).toHaveBeenCalledWith("configPath", "cache, logs");
  });

  it("checklist unchecks a row by removing it from the joined value", () => {
    const onArtifactChange = vi.fn();
    renderWidget(checklistWidget(), {
      artifactValues: { configPath: "cache, logs" },
      onArtifactChange,
    });

    act(() => {
      fireEvent.click(screen.getByLabelText("Logs"));
    });
    expect(onArtifactChange).toHaveBeenCalledWith("configPath", "cache");
  });
});

// --- W2 numeric widgets: gauge / sparkline ---------------------------------

describe("numeric widgets", () => {
  // The gauge/sparkline renderers resolve their source against the command
  // store; the suite-wide beforeEach empties it, so seed the referenced id.
  beforeEach(() => {
    useCommandStore.setState({ commands: [makeCommand()] });
  });

  const OK_RESULT: StatusResult = {
    state: "ok",
    label: "42",
    color: "var(--color-danger)",
    rawValue: 42,
  };

  function gaugeWidget(
    overrides: Partial<Extract<WidgetSpec, { kind: "gauge" }>> = {},
  ): WidgetSpec {
    return {
      id: "gauge-1",
      kind: "gauge",
      layout: LAYOUT,
      label: "CPU",
      source: { kind: "commandRef", commandId: "cmd-1" },
      intervalMs: 5000,
      mapping: { mode: "numeric" },
      min: 0,
      max: 100,
      unit: "%",
      ...overrides,
    };
  }

  it("gauge shows the formatted value + unit and colours the fill", () => {
    renderWidget(gaugeWidget(), { statusResult: OK_RESULT });

    expect(screen.getByText("42%")).toBeTruthy();
    const fill = document.querySelector(
      ".miniapp-widget__gauge-fill",
    ) as HTMLElement;
    expect(fill.style.width).toBe("42%");
    expect(fill.style.backgroundColor).toContain("var(--color-danger)");
  });

  it("gauge clamps an out-of-scale value to the bar", () => {
    renderWidget(gaugeWidget(), {
      statusResult: { state: "ok", label: "500", rawValue: 500 },
    });
    const fill = document.querySelector(
      ".miniapp-widget__gauge-fill",
    ) as HTMLElement;
    expect(fill.style.width).toBe("100%");
  });

  it("gauge shows a placeholder before the first probe settles", () => {
    renderWidget(gaugeWidget());
    expect(screen.getByText("—")).toBeTruthy();
  });

  function sparklineWidget(
    overrides: Partial<Extract<WidgetSpec, { kind: "sparkline" }>> = {},
  ): WidgetSpec {
    return {
      id: "spark-1",
      kind: "sparkline",
      layout: LAYOUT,
      label: "Load",
      source: { kind: "commandRef", commandId: "cmd-1" },
      intervalMs: 5000,
      mapping: { mode: "numeric" },
      historyDepth: 3,
      ...overrides,
    };
  }

  it("sparkline accumulates session history across probe ticks", () => {
    const { rerender } = render(widgetElement(sparklineWidget(), {}));
    rerender(
      widgetElement(sparklineWidget(), {
        statusResult: { state: "ok", label: "1", rawValue: 1 },
      }),
    );
    rerender(
      widgetElement(sparklineWidget(), {
        statusResult: { state: "ok", label: "2", rawValue: 2 },
      }),
    );
    rerender(
      widgetElement(sparklineWidget(), {
        statusResult: { state: "ok", label: "3", rawValue: 3 },
      }),
    );

    expect(screen.getByText("3")).toBeTruthy();
    // historyDepth 3 — the oldest sample is evicted, so exactly 3 bars remain.
    const bars = document.querySelectorAll(".miniapp-widget__sparkline-bar");
    expect(bars.length).toBe(3);
  });

  it("sparkline ignores a non-numeric probe value", () => {
    const { rerender } = render(widgetElement(sparklineWidget(), {}));
    rerender(
      widgetElement(sparklineWidget(), {
        statusResult: { state: "ok", label: "down", rawValue: "down" },
      }),
    );
    expect(screen.getByText("—")).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Table
// ---------------------------------------------------------------------------

describe("MiniAppWidget — table", () => {
  function tableWidget(
    overrides: Partial<Extract<WidgetSpec, { kind: "table" }>> = {},
  ): WidgetSpec {
    return {
      id: "w-table",
      kind: "table",
      layout: LAYOUT,
      label: "Processes",
      source: { kind: "inline", script: "ps -eo pid,comm" },
      intervalMs: 5000,
      columns: [
        { name: "pid", index: 0 },
        { name: "name", index: 1 },
      ],
      rowActions: [
        { label: "Kill", script: "kill ${row.pid}", shell: "bash" },
      ],
      ...overrides,
    };
  }

  const settledRows = (rawValue: unknown) =>
    ({ state: "ok", label: "Processes", rawValue }) as const;

  it("renders header titles (falling back to names) and one row per output line", () => {
    renderWidget(
      tableWidget({ columns: [
        { name: "pid", index: 0, title: "PID" },
        { name: "name", index: 1 },
      ] }),
      { statusResult: settledRows("123 firefox\n456 chrome") },
    );

    expect(screen.getByText("PID")).toBeTruthy();
    expect(screen.getByText("name")).toBeTruthy();
    expect(screen.getByText("123")).toBeTruthy();
    expect(screen.getByText("firefox")).toBeTruthy();
    expect(screen.getByText("456")).toBeTruthy();
    expect(screen.getByText("chrome")).toBeTruthy();
  });

  it("clicking a row action passes the row's cells as row.* variableValues", async () => {
    renderWidget(tableWidget(), {
      statusResult: settledRows("123 firefox"),
      artifactValues: { configPath: "/etc/app.conf" },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Kill" }));
    });

    expect(triggerCommandRun).toHaveBeenCalledTimes(1);
    const [cmd, opts] = vi.mocked(triggerCommandRun).mock.calls[0];
    expect(cmd.script).toBe("kill ${row.pid}");
    expect(opts?.variableValues).toEqual({
      configPath: "/etc/app.conf",
      "row.pid": "123",
      "row.name": "firefox",
    });
  });

  it("applies a row action's runAsAdmin and shell to the inline command", async () => {
    renderWidget(
      tableWidget({
        rowActions: [{ label: "Kill", script: "kill ${row.pid}", runAsAdmin: true, shell: "bash" }],
      }),
      { statusResult: settledRows("123 firefox") },
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Kill" }));
    });

    const [cmd] = vi.mocked(triggerCommandRun).mock.calls[0];
    expect(cmd.runAsAdmin).toBe(true);
    expect(cmd.shell).toBe("bash");
  });

  it("skips output lines whose cells do not cover every column", () => {
    renderWidget(tableWidget(), {
      // "one-cell" / "junk" produce fewer cells than the two configured
      // columns → skipped entirely, never rendered with holes.
      statusResult: settledRows("one-cell\n123 firefox\njunk"),
    });

    expect(screen.queryByText("one-cell")).toBeNull();
    expect(screen.queryByText("junk")).toBeNull();
    expect(screen.getByText("123")).toBeTruthy();
    expect(screen.getByText("firefox")).toBeTruthy();
  });

  it("splits cells by the configured delimiter instead of whitespace", () => {
    renderWidget(
      tableWidget({
        delimiter: "|",
        columns: [
          { name: "pid", index: 0 },
          { name: "name", index: 1 },
        ],
      }),
      { statusResult: settledRows("123|firefox") },
    );

    expect(screen.getByText("123")).toBeTruthy();
    expect(screen.getByText("firefox")).toBeTruthy();
  });

  it("renders the broken-source badge instead of a table", () => {
    useCommandStore.setState({ commands: [] });
    renderWidget(
      tableWidget({ source: { kind: "commandRef", commandId: "gone" } }),
      { statusResult: settledRows("123 firefox") },
    );

    expect(document.querySelector(".miniapp-widget__table")).toBeNull();
    expect(screen.getByText("Linked command is missing")).toBeTruthy();
  });

  it("renders the probe-error badge when the probe failed", () => {
    renderWidget(tableWidget(), {
      statusResult: {
        state: "error",
        messageKey: "miniapps.runner.status.probeFailed",
        params: { status: "failed" },
      },
    });

    expect(document.querySelector(".miniapp-widget__table")).toBeNull();
    expect(screen.getByText(/Status check did not succeed/)).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// W5 — log viewer
// ---------------------------------------------------------------------------

describe("MiniAppWidget — log viewer (W5)", () => {
  function logViewerWidget(
    overrides: Partial<Extract<WidgetSpec, { kind: "log-viewer" }>> = {},
  ): WidgetSpec {
    return {
      id: "w-log",
      kind: "log-viewer",
      layout: LAYOUT,
      label: "Journal",
      source: { kind: "inline", script: "journalctl -n 5" },
      intervalMs: 5000,
      maxLines: 100,
      autoScroll: true,
      ...overrides,
    };
  }

  function okOutput(text: string): StatusResult {
    return { state: "ok", label: "", rawValue: text };
  }

  it("appends each probe tick's output into the session buffer", () => {
    const { rerender } = renderWidgetWithRerender(logViewerWidget(), {
      statusResult: okOutput("line-1"),
    });

    rerender(logViewerWidget(), { statusResult: okOutput("line-2") });
    rerender(logViewerWidget(), { statusResult: okOutput("line-3") });

    const body = document.querySelector(".miniapp-widget__log");
    expect(body).not.toBeNull();
    expect(body?.textContent).toContain("line-1");
    expect(body?.textContent).toContain("line-2");
    expect(body?.textContent).toContain("line-3");
  });

  it("caps the buffer at maxLines (oldest lines drop off)", () => {
    const { rerender } = renderWidgetWithRerender(logViewerWidget({ maxLines: 2 }), {
      statusResult: okOutput("a"),
    });
    rerender(logViewerWidget({ maxLines: 2 }), { statusResult: okOutput("b") });
    rerender(logViewerWidget({ maxLines: 2 }), { statusResult: okOutput("c") });

    const body = document.querySelector(".miniapp-widget__log");
    expect(body?.textContent).not.toContain("a");
    expect(body?.textContent).toContain("b");
    expect(body?.textContent).toContain("c");
  });

  it("splits multi-line probe output into separate lines", () => {
    renderWidget(logViewerWidget(), { statusResult: okOutput("l1\nl2\n") });

    expect(document.querySelectorAll(".miniapp-widget__log-line")).toHaveLength(2);
  });

  it("the clear button empties the buffer without stopping polling", () => {
    const { rerender } = renderWidgetWithRerender(logViewerWidget(), {
      statusResult: okOutput("first"),
    });
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(document.querySelector(".miniapp-widget__log")?.textContent).not.toContain("first");

    // A later probe tick appends again — clearing did not detach the widget.
    rerender(logViewerWidget(), { statusResult: okOutput("second") });
    expect(document.querySelector(".miniapp-widget__log")?.textContent).toContain("second");
  });

  it("renders the broken-source badge instead of the log body", () => {
    useCommandStore.setState({ commands: [] });
    renderWidget(
      logViewerWidget({ source: { kind: "commandRef", commandId: "gone" } }),
      { statusResult: okOutput("ignored") },
    );

    expect(document.querySelector(".miniapp-widget__log")).toBeNull();
    expect(screen.getByText("Linked command is missing")).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// W5 — link
// ---------------------------------------------------------------------------

describe("MiniAppWidget — link (W5)", () => {
  function linkWidget(
    overrides: Partial<Extract<WidgetSpec, { kind: "link" }>> = {},
  ): WidgetSpec {
    return {
      id: "w-link",
      kind: "link",
      layout: LAYOUT,
      label: "Docs",
      url: "https://${host}/docs",
      ...overrides,
    };
  }

  it("resolves ${artifact} references at display time and opens through openUrl", async () => {
    renderWidget(linkWidget(), { artifactValues: { host: "example.com" } });

    const button = screen.getByRole("button", {
      name: "https://example.com/docs",
    });
    expect(button.textContent).toContain("https://example.com/docs");
    fireEvent.click(button);
    await vi.waitFor(() => {
      expect(openUrl).toHaveBeenCalledWith("https://example.com/docs");
    });
  });

  it("opens a plain url verbatim", async () => {
    renderWidget(linkWidget({ url: "https://example.com/plain" }));

    fireEvent.click(
      screen.getByRole("button", { name: "https://example.com/plain" }),
    );
    await vi.waitFor(() => {
      expect(openUrl).toHaveBeenCalledWith("https://example.com/plain");
    });
  });

  it("surfaces an opener failure through the Arco toast", async () => {
    vi.mocked(openUrl).mockRejectedValueOnce(new Error("no handler"));
    renderWidget(linkWidget({ url: "https://example.com/plain" }));

    fireEvent.click(
      screen.getByRole("button", { name: "https://example.com/plain" }),
    );
    await vi.waitFor(() => {
      expect(Message.error).toHaveBeenCalledWith(
        expect.stringContaining("no handler"),
      );
    });
  });

});
