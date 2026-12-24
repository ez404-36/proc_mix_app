import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

vi.mock("../utils/miniappRepository", () => ({
  runStatusProbe: vi.fn(),
}));

import "../i18n";
import { runStatusProbe } from "../utils/miniappRepository";
import { ProcMixSelfMetricsTooltip } from "./ProcMixSelfMetricsTooltip";

beforeEach(() => {
  vi.mocked(runStatusProbe).mockResolvedValue({
    status: "succeeded",
    exitCode: 0,
    fields: {
      appCpuPercent: 2,
      appMemoryMiB: 100,
      descendantCpuPercent: 3,
      descendantMemoryMiB: 200,
      descendantProcessCount: 4,
    },
    returnValue: 2,
    stdoutTail: null,
  });
});

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("ProcMixSelfMetricsTooltip", () => {
  it("loads the whole-application metrics only on hover", async () => {
    render(<ProcMixSelfMetricsTooltip />);
    expect(vi.mocked(runStatusProbe)).not.toHaveBeenCalled();

    fireEvent.mouseEnter(screen.getByRole("button"));
    const tooltip = await screen.findByRole("tooltip");

    expect(tooltip.textContent).toContain("ProcMix");
    expect(tooltip.textContent).toContain("Child processes (4)");
    expect(tooltip.textContent).toContain("2.0%");
    expect(tooltip.textContent).toContain("100.0 MiB");
    expect(tooltip.textContent).toContain("200.0 MiB");
    expect(tooltip.textContent).not.toContain("Total:");
    expect(vi.mocked(runStatusProbe)).toHaveBeenCalledWith({ kind: "self" });

    fireEvent.mouseLeave(screen.getByRole("button"));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("polls only while the tooltip is visible", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    render(<ProcMixSelfMetricsTooltip />);
    expect(vi.mocked(runStatusProbe)).not.toHaveBeenCalled();

    act(() => {
      fireEvent.mouseEnter(screen.getByRole("button"));
    });
    await act(async () => {});
    await screen.findByRole("tooltip");
    expect(vi.mocked(runStatusProbe)).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(vi.mocked(runStatusProbe)).toHaveBeenCalledTimes(2);

    act(() => {
      fireEvent.mouseLeave(screen.getByRole("button"));
    });
    await act(async () => {});
    await vi.advanceTimersByTimeAsync(4_000);
    expect(vi.mocked(runStatusProbe)).toHaveBeenCalledTimes(2);
  });
});
