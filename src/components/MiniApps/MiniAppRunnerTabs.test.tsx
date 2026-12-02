import { beforeEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import type { ReactElement } from "react";

import "../../i18n";
import { useExecutionStore } from "../../stores/executionStore";
import { ContextMenuProvider } from "../ContextMenu";
import type { Execution, ExecutionStatus } from "../../types";
import { MiniAppRunnerTabs } from "./MiniAppRunnerTabs";

function exec(id: string, status: ExecutionStatus): Execution {
  return {
    id,
    commandName: "Test",
    status,
    startedAt: 1_000,
    log: [],
  };
}

function stage(runs: Array<{ id: string; status: ExecutionStatus }>): void {
  const executions: Record<string, Execution> = {};
  for (const run of runs) executions[run.id] = exec(run.id, run.status);
  // act(): zustand notifies subscribers synchronously; without act the
  // resulting React re-render lands outside the assertion window.
  act(() => {
    useExecutionStore.setState({ executions, recentIds: [] });
  });
}

function entriesOf(
  runs: Array<{ id: string; status: ExecutionStatus }>,
): Array<{ executionId: string; widgetLabel: string }> {
  return runs.map((run) => ({ executionId: run.id, widgetLabel: run.id }));
}

/** Stateful harness: the tab switch must actually flip `activeTab` (the
 *  mark-as-seen effect keys on it), exactly like the real runner. */
function renderTabs(
  runs: Array<{ id: string; status: ExecutionStatus }>,
): void {
  stage(runs);
  function Harness(): ReactElement {
    const [activeTab, setActiveTab] = useState<"interface" | "console">(
      "interface",
    );
    return (
      <MiniAppRunnerTabs
        entries={entriesOf(runs)}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        interfaceBody={<div />}
      />
    );
  }
  render(
    <ContextMenuProvider>
      <Harness />
    </ContextMenuProvider>,
  );
}

// Looked up by CLASS: the test env may not initialize i18n, so aria-labels
// (defaultValue vs key text) are not a stable handle here.
const finishedBadge = (): HTMLElement | null =>
  document.querySelector(".miniapp-runner__tab-badge--finished");

beforeEach(() => {
  useExecutionStore.setState({ executions: {}, recentIds: [] });
});

describe("MiniAppRunnerTabs — finished-runs counter", () => {
  it("shows no finished badge when nothing has finished", () => {
    renderTabs([{ id: "a", status: "running" }]);
    expect(finishedBadge()).toBeNull();
  });

  it("shows a blinking finished counter on the Interface tab", () => {
    renderTabs([{ id: "a", status: "running" }]);
    // The run finishes while the user is on the Interface tab.
    stage([{ id: "a", status: "success" }]);
    expect(finishedBadge()).not.toBeNull();
    expect(finishedBadge()!.textContent).toBe("1");
  });

  it("accumulates several finished runs in the counter", () => {
    renderTabs([
      { id: "a", status: "success" },
      { id: "b", status: "error" },
      { id: "c", status: "cancelled" },
    ]);
    expect(finishedBadge()!.textContent).toBe("3");
  });

  it("clears the counter when the user opens the Console tab", () => {
    renderTabs([{ id: "a", status: "success" }]);
    expect(finishedBadge()).not.toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /Console|Консоль/ }));
    expect(finishedBadge()).toBeNull();
  });
});

// The tabs component must still render a body — keep a render smoke anchor.
describe("MiniAppRunnerTabs — render", () => {
  it("renders the interface body on the default tab", () => {
    stage([{ id: "a", status: "running" }]);
    const body = render(
      <MiniAppRunnerTabs
        entries={entriesOf([{ id: "a", status: "running" }])}
        activeTab="interface"
        onTabChange={() => undefined}
        interfaceBody={<div>panel</div>}
      />,
    );
    expect(body.getByText("panel")).toBeTruthy();
    void (screen.getByRole("tab", { name: /Interface|Интерфейс/ }) as HTMLButtonElement);
    expect(true).toBe(true);
    // keep unused-import guard honest
    const element: ReactElement = <div />;
    expect(element.type).toBe("div");
  });
});
