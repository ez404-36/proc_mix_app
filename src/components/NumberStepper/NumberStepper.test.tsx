// Behavioural tests for the shared NumberStepper. Covers the plain numeric
// mode (clamping, no-NaN, stepper enable/disable) and the opt-in `allowEmpty`
// ("empty = no limit") mode used by the command-form timeout field
// (empty → null, clear → null, type → clamped, decrement disabled while empty).

import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NumberStepper } from "./NumberStepper";

const labels = {
  ariaLabel: "Value",
  decrementLabel: "Decrement",
  incrementLabel: "Increment",
};

describe("NumberStepper — numeric mode", () => {
  it("increments / decrements within [min, max]", () => {
    const onChange = vi.fn();
    render(
      <NumberStepper value={5} min={1} max={10} onChange={onChange} {...labels} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Increment" }));
    expect(onChange).toHaveBeenLastCalledWith(6);
    fireEvent.click(screen.getByRole("button", { name: "Decrement" }));
    expect(onChange).toHaveBeenLastCalledWith(4);
  });

  it("disables the steppers at the bounds", () => {
    const { rerender } = render(
      <NumberStepper value={1} min={1} max={10} onChange={vi.fn()} {...labels} />,
    );
    expect(
      (screen.getByRole("button", { name: "Decrement" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    rerender(
      <NumberStepper value={10} min={1} max={10} onChange={vi.fn()} {...labels} />,
    );
    expect(
      (screen.getByRole("button", { name: "Increment" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("clamps typed input and never emits NaN", () => {
    const onChange = vi.fn();
    render(
      <NumberStepper value={5} min={1} max={10} onChange={onChange} {...labels} />,
    );
    const input = screen.getByLabelText("Value");
    fireEvent.change(input, { target: { value: "99" } });
    expect(onChange).toHaveBeenLastCalledWith(10);
    fireEvent.change(input, { target: { value: "" } });
    // Empty / non-numeric falls back to the floor (min) in numeric mode.
    expect(onChange).toHaveBeenLastCalledWith(1);
  });

  it("supports unbounded sides: steps freely and keeps the value on garbage", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <NumberStepper value={5} onChange={onChange} {...labels} />,
    );
    expect(
      (screen.getByRole("button", { name: "Decrement" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    expect(
      (screen.getByRole("button", { name: "Increment" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Decrement" }));
    expect(onChange).toHaveBeenLastCalledWith(4);
    // No floor exists, so non-numeric input keeps the current value.
    fireEvent.change(screen.getByLabelText("Value"), {
      target: { value: "abc" },
    });
    expect(onChange).not.toHaveBeenCalledWith(NaN);

    rerender(<NumberStepper value={5} min={0} onChange={onChange} {...labels} />);
    fireEvent.change(screen.getByLabelText("Value"), {
      target: { value: "abc" },
    });
    expect(onChange).toHaveBeenLastCalledWith(0);
  });
});

describe("NumberStepper — allowEmpty mode", () => {
  it("clearing the field emits null", () => {
    const onChange = vi.fn();
    render(
      <NumberStepper
        allowEmpty
        value={30}
        min={1}
        max={100}
        onChange={onChange}
        placeholder="No limit"
        {...labels}
      />,
    );
    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "" } });
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("renders empty (placeholder) when value is null", () => {
    render(
      <NumberStepper
        allowEmpty
        value={null}
        min={1}
        max={100}
        onChange={vi.fn()}
        placeholder="No limit"
        {...labels}
      />,
    );
    const input = screen.getByLabelText("Value") as HTMLInputElement;
    expect(input.value).toBe("");
    expect(input.placeholder).toBe("No limit");
  });

  it("disables decrement while empty", () => {
    render(
      <NumberStepper
        allowEmpty
        value={null}
        min={1}
        max={100}
        onChange={vi.fn()}
        placeholder="No limit"
        {...labels}
      />,
    );
    expect(
      (screen.getByRole("button", { name: "Decrement" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("incrementing from empty lands on min", () => {
    const onChange = vi.fn();
    render(
      <NumberStepper
        allowEmpty
        value={null}
        min={1}
        max={100}
        onChange={onChange}
        placeholder="No limit"
        {...labels}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Increment" }));
    expect(onChange).toHaveBeenLastCalledWith(1);
  });

  it("typing a number clamps to [min, max]", () => {
    const onChange = vi.fn();
    render(
      <NumberStepper
        allowEmpty
        value={null}
        min={1}
        max={100}
        onChange={onChange}
        placeholder="No limit"
        {...labels}
      />,
    );
    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "999" } });
    expect(onChange).toHaveBeenLastCalledWith(100);
  });
});

describe("NumberStepper — allowEmpty + clearAtFloor", () => {
  it("keeps decrement enabled at the floor", () => {
    render(
      <NumberStepper
        allowEmpty
        clearAtFloor
        value={1}
        min={1}
        max={100}
        onChange={vi.fn()}
        placeholder="No limit"
        {...labels}
      />,
    );
    expect(
      (screen.getByRole("button", { name: "Decrement" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it("decrementing at the floor clears to null", () => {
    const onChange = vi.fn();
    render(
      <NumberStepper
        allowEmpty
        clearAtFloor
        value={1}
        min={1}
        max={100}
        onChange={onChange}
        placeholder="No limit"
        {...labels}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Decrement" }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("incrementing from empty still lands on min (1)", () => {
    const onChange = vi.fn();
    render(
      <NumberStepper
        allowEmpty
        clearAtFloor
        value={null}
        min={1}
        max={100}
        onChange={onChange}
        placeholder="No limit"
        {...labels}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Increment" }));
    expect(onChange).toHaveBeenLastCalledWith(1);
  });
});

describe("NumberStepper — hold to repeat", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /**
   * Controlled harness: holds real state so every repeat tick steps from the
   * new value (in the app the parent re-renders on each onChange).
   */
  function HoldHarness(props: { min?: number; max?: number }): ReactElement {
    const [value, setValue] = useState(5);
    return (
      <NumberStepper
        value={value}
        min={props.min}
        max={props.max}
        onChange={setValue}
        {...labels}
      />
    );
  }

  it("steps once on press, then repeats while held", () => {
    vi.useFakeTimers();
    const { getByRole, getByLabelText } = render(<HoldHarness min={0} max={20} />);
    const increment = getByRole("button", { name: "Increment" });
    const inputValue = (): string =>
      (getByLabelText(labels.ariaLabel) as HTMLInputElement).value;
    // pointerdown steps immediately (5 → 6).
    fireEvent.pointerDown(increment, { button: 0 });
    expect(inputValue()).toBe("6");
    // Delay elapsed: first repeat tick lands exactly at the delay mark.
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(inputValue()).toBe("7");
    // Repeat ticks at 500 / 600 / 700 ms → 8, 9, 10.
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(inputValue()).toBe("10");
    // Release stops the repeat.
    fireEvent.pointerUp(increment);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(inputValue()).toBe("10");
  });

  it("steps once on press, then repeats while held (mock calls)", () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    render(
      <NumberStepper value={5} min={0} max={20} onChange={onChange} {...labels} />,
    );
    const increment = screen.getByRole("button", { name: "Increment" });
    // pointerdown steps immediately.
    fireEvent.pointerDown(increment, { button: 0 });
    expect(onChange).toHaveBeenLastCalledWith(6);
    // The follow-up synthetic click from the pointer press does not step again.
    fireEvent.click(increment, { detail: 1 });
    expect(onChange).toHaveBeenCalledTimes(1);
    // Delay elapsed: the first repeat tick fires at the delay mark.
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(onChange).toHaveBeenLastCalledWith(7);
    // Repeat ticks: 500, 600, 700 (compounding from the tracked value).
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(onChange).toHaveBeenLastCalledWith(10);
    // Release stops the repeat.
    fireEvent.pointerUp(increment);
    const callsAtRelease = onChange.mock.calls.length;
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(onChange).toHaveBeenCalledTimes(callsAtRelease);
  });

  it("stops repeating at the bound while held", () => {
    vi.useFakeTimers();
    const { getByRole, getByLabelText } = render(<HoldHarness min={0} max={7} />);
    const increment = getByRole("button", { name: "Increment" });
    fireEvent.pointerDown(increment, { button: 0 });
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    // Held far past the time needed to reach max=7; never exceeds it.
    expect((getByLabelText(labels.ariaLabel) as HTMLInputElement).value).toBe("7");
    expect((increment as HTMLButtonElement).disabled).toBe(true);
  });

  it("accelerates the longer the hold lasts", () => {
    vi.useFakeTimers();
    const { getByRole, getByLabelText } = render(<HoldHarness min={0} max={200} />);
    const increment = getByRole("button", { name: "Increment" });
    const inputValue = (): string =>
      (getByLabelText(labels.ariaLabel) as HTMLInputElement).value;
    fireEvent.pointerDown(increment, { button: 0 });
    // First second repeats at the base 100 ms: press step + 7 ticks.
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(inputValue()).toBe("13");
    // Stage 2 (60 ms) after 1 s, stage 3 (25 ms) after 2.5 s: by 3 s the
    // value reaches 58 — a fixed 100 ms rate would only reach 33 here.
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(inputValue()).toBe("58");
    // Release stops everything.
    fireEvent.pointerUp(increment);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(inputValue()).toBe("58");
  });

  it("keyboard activation still steps (click with detail 0)", () => {
    const onChange = vi.fn();
    render(
      <NumberStepper value={5} min={0} max={10} onChange={onChange} {...labels} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Increment" }));
    expect(onChange).toHaveBeenLastCalledWith(6);
  });
});
