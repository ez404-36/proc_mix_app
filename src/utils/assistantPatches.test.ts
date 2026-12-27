import { describe, expect, it } from "vitest";

import type { AssistantPatch, AssistantPatchOperation } from "../types/assistant";
import type { FormState } from "../types/commandForm";
import type { MiniApp } from "../types/miniapp";
import {
  applyAssistantPatchToCommandForm,
  applyAssistantPatchToMiniApp,
  applyAssistantPatchToWorkflowDraft,
} from "./assistantPatches";

function patch(path: string, value: unknown): AssistantPatch {
  const operation: AssistantPatchOperation = { op: "replace", path, value };
  return { summary: "test", operations: [operation] };
}

const form: FormState = {
  name: "Old",
  description: "",
  script: "echo old",
  shell: "bash",
  tags: [],
  category: "",
  runAsAdmin: false,
  variables: [],
  timeoutSeconds: "",
  disableHints: false,
  envRows: [],
  workingDir: "",
  promptWorkingDir: false,
  target: { kind: "local" },
  promptSshPassword: false,
  apiEnabled: false,
  apiSlug: "",
  explorerEnabled: false,
  explorerPathVariable: "",
  outputSchema: undefined,
  sound: undefined,
};

describe("assistant patch adapters", () => {
  it("applies a command scalar and converts variable specs to editable rows", () => {
    const result = applyAssistantPatchToCommandForm(
      {
        summary: "Update",
        operations: [
          { op: "replace", path: "script", value: "echo new" },
          {
            op: "replace",
            path: "variables",
            value: [{ name: "TOKEN", sensitive: true }],
          },
        ],
      },
      form,
    );

    expect(result).toMatchObject({ ok: true });
    if (result.ok) {
      expect(result.value.script).toBe("echo new");
      expect(result.value.variables[0]).toMatchObject({
        name: "TOKEN",
        sensitive: true,
        promptAtRuntime: true,
      });
    }
  });

  it("appends one variable via variables.append and keeps existing rows", () => {
    const withExisting: FormState = {
      ...form,
      variables: [
        {
          rowId: "row-1",
          name: "HOST",
          defaultValue: "localhost",
          description: "",
          sensitive: false,
          promptAtRuntime: false,
          nameTouched: true,
        },
      ],
    };
    const result = applyAssistantPatchToCommandForm(
      {
        summary: "Add port variable",
        operations: [
          {
            op: "add",
            path: "variables.append",
            value: { name: "port" },
          },
        ],
      },
      withExisting,
    );

    expect(result).toMatchObject({ ok: true });
    if (result.ok) {
      expect(result.value.variables).toHaveLength(2);
      expect(result.value.variables[0]).toMatchObject({
        name: "HOST",
        defaultValue: "localhost",
      });
      expect(result.value.variables[1]).toMatchObject({
        name: "port",
        defaultValue: "",
        promptAtRuntime: true,
      });
    }
  });

  it("rejects a malformed variables.append payload", () => {
    expect(
      applyAssistantPatchToCommandForm(patch("variables.append", "port"), form),
    ).toEqual({ ok: false, error: "invalidValue" });
  });

  it("rejects protected and unsupported command paths", () => {
    expect(applyAssistantPatchToCommandForm(patch("id", "new"), form)).toEqual({
      ok: false,
      error: "unsupportedPath",
    });
    expect(
      applyAssistantPatchToCommandForm(patch("sound.volume", 1), form),
    ).toEqual({ ok: false, error: "unsupportedPath" });
  });

  it("rejects workflow edges with unknown node references", () => {
    const result = applyAssistantPatchToWorkflowDraft(
      patch("edges", [{ id: "edge", source: "a", target: "missing", sourceHandle: "out" }]),
      { name: "Flow", nodes: [{ id: "a", type: "end", position: { x: 0, y: 0 }, data: { kind: "end" } }], edges: [], tags: [] },
    );

    expect(result).toEqual({ ok: false, error: "invalidValue" });
  });

  it("applies a workflow patch containing valid inline nodes", () => {
    const result = applyAssistantPatchToWorkflowDraft(
      {
        summary: "Build a cleanup workflow",
        operations: [
          {
            op: "replace",
            path: "nodes",
            value: [
              { id: "start", type: "start", position: { x: 0, y: 0 }, data: { kind: "start" } },
              {
                id: "step-1",
                type: "inline",
                position: { x: 100, y: 0 },
                data: {
                  kind: "inline",
                  inline: { name: "npm clean", script: "npm cache clean --force" },
                },
              },
            ],
          },
          {
            op: "replace",
            path: "edges",
            value: [
              {
                id: "edge-1",
                source: "start",
                target: "step-1",
                sourceHandle: "out",
              },
            ],
          },
        ],
      },
      {
        name: "Flow",
        nodes: [],
        edges: [],
        tags: ["cleanup"],
      },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const nodes = result.value.nodes as Array<{ id?: string }>;
    const step = nodes.find(
      (node) => node.id === "step-1",
    );
    expect(step).toBeDefined();
    expect(result.value.edges).toHaveLength(1);
  });

  it("rejects an inline node without a script", () => {
    const result = applyAssistantPatchToWorkflowDraft(
      patch("nodes", [
        { id: "step", type: "inline", position: { x: 0, y: 0 }, data: { kind: "inline" } },
      ]),
      { name: "Flow", nodes: [], edges: [], tags: [] },
    );

    expect(result).toEqual({ ok: false, error: "invalidValue" });
  });

  it("rejects an inline node with an oversized script", () => {
    const result = applyAssistantPatchToWorkflowDraft(
      patch("nodes", [
        {
          id: "step",
          type: "inline",
          position: { x: 0, y: 0 },
          data: { kind: "inline", inline: { script: "x".repeat(20_001) } },
        },
      ]),
      { name: "Flow", nodes: [], edges: [], tags: [] },
    );

    expect(result).toEqual({ ok: false, error: "invalidValue" });
  });

  it("rejects mini-app widgets that lack layout geometry", () => {
    const result = applyAssistantPatchToMiniApp(
      patch("widgets", [{ id: "widget", kind: "button" }]),
      miniAppDraft(),
    );

    expect(result).toEqual({
      ok: false,
      error: "invalidValue",
      details: "widgets[0].layout",
    });
  });

  it("reports the exact missing fields for a flat start/stop widget shape", () => {
    const result = applyAssistantPatchToMiniApp(
      patch("widgets", [
        { kind: "toggle", label: "Serve", start: "./serve.sh", stop: "pkill" },
      ]),
      miniAppDraft(),
    );

    expect(result).toEqual({
      ok: false,
      error: "invalidValue",
      details: "widgets[0].id, widgets[0].layout",
    });
  });
});

function miniAppDraft(): MiniApp {
  return {
    name: "Panel",
    widgets: [],
    tags: [],
    panelSize: { w: 400, h: 300 },
  } as unknown as MiniApp;
}
