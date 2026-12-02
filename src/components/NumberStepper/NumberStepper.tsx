// Numeric input with ghost-button steppers stacked vertically to the RIGHT
// of the field ([input] [+ / −], + on top).
//
// Extracted from the command form's timeout field so every numeric field in
// the app shares the same look: the browser's native number-spinner arrows
// are hidden (they don't match the app's button language) and replaced with
// `.btn--ghost` steppers. The text input keeps `type="number"` so direct
// typing and validation still work.
//
// Two modes:
//   - Default: operates on a plain numeric value clamped to `[min, max]`;
//     the field is never empty and never emits NaN/null.
//   - `allowEmpty`: the value may be `null` ("empty = no limit"). An empty
//     input renders the placeholder, emits `null`, and the decrement button
//     is disabled while empty (so it can't go below `min`). This powers the
//     command-form timeout field.
//
// Hold-to-repeat: pressing and holding "+" / "−" steps once on pointerdown,
// then keeps stepping after a short delay until the pointer is released,
// cancelled, or moved off the button. The repeat accelerates the longer the
// hold lasts (progressive stages below), so covering large ranges doesn't
// take forever. Keyboard activation (Enter / Space) still steps once via the
// button's native click (`event.detail === 0` distinguishes keyboard clicks
// from pointer clicks).

import { useEffect, useRef, type ReactElement } from "react";

/** Delay after pointerdown before auto-repeat starts (ms). */
const HOLD_REPEAT_DELAY_MS = 400;

/**
 * Repeat-rate progression, by hold duration (ms since pointerdown). The
 * first matching stage (greatest `afterMs` <= elapsed) sets the interval
 * until the next stage kicks in. Starts at native-spinner speed and ramps
 * up to ~5× so multi-second holds sweep big ranges quickly.
 */
const HOLD_ACCELERATION_STAGES: ReadonlyArray<{
  afterMs: number;
  intervalMs: number;
}> = [
  { afterMs: 0, intervalMs: 100 },
  { afterMs: 1000, intervalMs: 60 },
  { afterMs: 2500, intervalMs: 25 },
];

function holdRepeatInterval(elapsedMs: number): number {
  let interval = HOLD_ACCELERATION_STAGES[0]?.intervalMs ?? 100;
  for (const stage of HOLD_ACCELERATION_STAGES) {
    if (elapsedMs >= stage.afterMs) interval = stage.intervalMs;
  }
  return interval;
}

/**
 * Primary-button check. Real browsers always set `button` on pointer events
 * (0 = primary); some synthetic event environments omit the field entirely,
 * so absence is also treated as primary.
 */
function isPrimaryPointerButton(button: number | undefined): boolean {
  return button === 0 || button === undefined;
}

interface NumberStepperBaseProps {
  /** Inclusive lower bound. Omit for an unbounded-below field. */
  min?: number;
  /** Inclusive upper bound. Omit for an unbounded-above field. */
  max?: number;
  step?: number;
  /** Accessible label for the text input. */
  ariaLabel: string;
  /** Accessible label / tooltip for the decrement button. */
  decrementLabel: string;
  /** Accessible label / tooltip for the increment button. */
  incrementLabel: string;
  /**
   * When set, the displayed value is left-padded with zeros to this many
   * digits (e.g. `2` shows `9` as `09`). Used by the time picker so hours /
   * minutes read as `HH` / `MM`. The input switches to `type="text"`
   * (`inputMode="numeric"`) because a native number input can't render a
   * leading zero. Omit for a plain numeric field.
   */
  padLength?: number;
}

interface NumberStepperNumericProps extends NumberStepperBaseProps {
  allowEmpty?: false;
  value: number;
  onChange: (value: number) => void;
}

interface NumberStepperNullableProps extends NumberStepperBaseProps {
  /**
   * Opt-in "empty = no limit" mode: `value`/`onChange` accept `null`, an
   * empty input shows the `placeholder`, and decrementing is disabled while
   * empty.
   */
  allowEmpty: true;
  value: number | null;
  onChange: (value: number | null) => void;
  /** Placeholder shown when the value is `null` (e.g. "No limit"). */
  placeholder?: string;
  /**
   * When `true`, decrementing AT the floor (`value === min`) clears the field
   * to `null` ("no limit") instead of disabling the "−" button. Incrementing
   * from empty still lands on `min`. Use for fields where `min` is the lowest
   * meaningful value and the step below it means "unset" (e.g. table
   * `maxColumns`: min 1, "−" at 1 → no limit).
   */
  clearAtFloor?: boolean;
}

type NumberStepperProps = NumberStepperNumericProps | NumberStepperNullableProps;

function clamp(
  value: number,
  min: number | undefined,
  max: number | undefined,
): number {
  if (!Number.isFinite(value)) return min ?? 0;
  if (min !== undefined && value < min) return min;
  if (max !== undefined && value > max) return max;
  return value;
}

export function NumberStepper(props: NumberStepperProps): ReactElement {
  const {
    value,
    min,
    max,
    step = 1,
    ariaLabel,
    decrementLabel,
    incrementLabel,
    padLength,
  } = props;

  const allowEmpty = props.allowEmpty === true;
  const isEmpty = allowEmpty && value === null;
  const clearAtFloor = props.allowEmpty === true && props.clearAtFloor === true;

  // Latest value ref so hold-to-repeat callbacks (created once at
  // pointerdown) always step from the current value, not a stale closure.
  const valueRef = useRef(value);
  valueRef.current = value;

  const holdTimerRef = useRef<number | null>(null);

  const stopHold = (): void => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    window.removeEventListener("pointerup", stopHold);
    window.removeEventListener("pointercancel", stopHold);
  };

  // Safety net: never leave timers or window listeners running after unmount.
  useEffect(() => {
    return () => {
      if (holdTimerRef.current !== null)
        window.clearTimeout(holdTimerRef.current);
      window.removeEventListener("pointerup", stopHold);
      window.removeEventListener("pointercancel", stopHold);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const commit = (next: number): number => {
    const applied = clamp(Math.trunc(next), min, max);
    props.onChange(applied);
    return applied;
  };

  // One step in `direction`, and remember the applied result immediately so
  // back-to-back repeat ticks never read a stale pre-render value. `source`
  // defaults to the tracked ref (hold-to-repeat); plain clicks pass the
  // render-time `value` so they always step from what is displayed.
  // Stops an active hold when the step would do nothing (button disabled /
  // clamped floor).
  // From an empty value the first "+" lands on `min` (the floor), matching
  // the timeout field's original "empty → 1" behaviour; otherwise step from
  // the current value. Decrement is disabled while empty, so it always has a
  // concrete value to step down from.
  // Returns true when a step was actually applied (or the field cleared);
  // false means the hold must not continue (bound reached while stepping).
  const stepOnce = (direction: 1 | -1, source?: number | null): boolean => {
    const current = source !== undefined ? source : valueRef.current;
    if (direction === 1) {
      if (current !== null && max !== undefined && current >= max) {
        stopHold();
        return false;
      }
      if (current === null) {
        valueRef.current = commit(min ?? 0);
        return true;
      }
      valueRef.current = commit(current + step);
      return true;
    }
    if (current === null) {
      stopHold();
      return false;
    }
    // In `clearAtFloor` mode, stepping down from the floor clears the field
    // ("no limit") instead of clamping back to `min`.
    if (clearAtFloor && min !== undefined && current <= min) {
      props.onChange(null);
      valueRef.current = null;
      stopHold();
      return false;
    }
    if (min !== undefined && current <= min) {
      stopHold();
      return false;
    }
    valueRef.current = commit(current - step);
    return true;
  };

  const startHold = (direction: 1 | -1): void => {
    stopHold();
    stepOnce(direction);
    // Self-rescheduling timeout (not setInterval) so each tick picks the
    // interval from the CURRENT hold duration — that is the acceleration.
    const startedAt = performance.now();
    const tick = (): void => {
      if (!stepOnce(direction)) return; // bound reached: hold already stopped
      const elapsed = performance.now() - startedAt;
      holdTimerRef.current = window.setTimeout(
        tick,
        holdRepeatInterval(elapsed),
      );
    };
    holdTimerRef.current = window.setTimeout(tick, HOLD_REPEAT_DELAY_MS);
    // Release outside the button (or no pointerup reaching it) must stop the
    // repeat; window-level listeners cover both mouse and touch.
    window.addEventListener("pointerup", stopHold);
    window.addEventListener("pointercancel", stopHold);
  };

  const handleStepClick = (direction: 1 | -1, event: {
    detail: number;
  }): void => {
    // Pointer presses are handled by pointerdown (hold-to-repeat); only
    // keyboard activation (Enter / Space) produces `detail === 0`.
    if (event.detail === 0) stepOnce(direction, value);
  };

  const handleInput = (raw: string): void => {
    if (props.allowEmpty === true && raw.trim() === "") {
      props.onChange(null);
      return;
    }
    const parsed = Number.parseInt(raw, 10);
    // Non-numeric input falls back to the floor rather than producing NaN;
    // the field never holds an invalid value. An unbounded-below field keeps
    // its current value instead (there is no floor to fall back to).
    if (Number.isNaN(parsed)) {
      if (min !== undefined) commit(min);
      return;
    }
    commit(parsed);
  };

  const displayValue =
    value === null
      ? ""
      : padLength !== undefined
        ? String(value).padStart(padLength, "0")
        : value;

  // Disabled only while empty; at the floor it's still enabled in
  // `clearAtFloor` mode (it clears the field) but disabled otherwise.
  const decrementDisabled =
    isEmpty ||
    (!clearAtFloor && value !== null && min !== undefined && value <= min);
  const incrementDisabled = value !== null && max !== undefined && value >= max;

  return (
    <div className="number-stepper">
      <input
        // A native number input can't render a leading zero, so the padded
        // variant uses a numeric text input instead.
        type={padLength !== undefined ? "text" : "number"}
        inputMode="numeric"
        className="input number-stepper__input"
        min={min}
        max={max}
        step={step}
        value={displayValue}
        aria-label={ariaLabel}
        placeholder={props.allowEmpty === true ? props.placeholder : undefined}
        onChange={(e) => handleInput(e.target.value)}
      />
      {/* Steppers stacked to the right of the input, + on top of −. */}
      <div className="number-stepper__buttons">
        <button
          type="button"
          className="btn btn--ghost btn--icon number-stepper__step"
          onClick={(e) => handleStepClick(1, e)}
          onPointerDown={(e) => {
            if (isPrimaryPointerButton(e.button)) startHold(1);
          }}
          onPointerUp={stopHold}
          onPointerCancel={stopHold}
          onPointerLeave={stopHold}
          disabled={incrementDisabled}
          aria-label={incrementLabel}
          title={incrementLabel}
        >
          +
        </button>
        <button
          type="button"
          className="btn btn--ghost btn--icon number-stepper__step"
          onClick={(e) => handleStepClick(-1, e)}
          onPointerDown={(e) => {
            if (isPrimaryPointerButton(e.button)) startHold(-1);
          }}
          onPointerUp={stopHold}
          onPointerCancel={stopHold}
          onPointerLeave={stopHold}
          disabled={decrementDisabled}
          aria-label={decrementLabel}
          title={decrementLabel}
        >
          −
        </button>
      </div>
    </div>
  );
}
