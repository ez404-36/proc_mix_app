import { describe, expect, it } from "vitest";

import type { MiniApp, MiniAppWidget, WidgetLayout } from "../types";
import {
  FIELD_ARTIFACT_NAME,
  FIELD_ARTIFACT_PERSIST,
  FIELD_ARTIFACT_VALUE,
  FIELD_GAUGE_MAX,
  FIELD_HISTORY_DEPTH,
  FIELD_LABEL,
  FIELD_MAX_LINES,
  FIELD_NAME,
  FIELD_OPTIONS,
  FIELD_SLIDER_MAX,
  FIELD_SLIDER_DEFAULT,
  FIELD_SLIDER_NAME,
  FIELD_SLIDER_STEP,
  FIELD_VALUE_DEFAULT,
  FIELD_TEXT_CONTENT,
  FIELD_VALUE_NAME,
  FIELD_TEXT_FONT_SIZE,
  FIELD_TARGET_ARTIFACT,
  FIELD_URL,
  LOG_MAX_LINES_MAX,
  LOG_MAX_LINES_MIN,
  FIELD_COLUMNS,
  FIELD_ROW_ACTIONS,
  TABLE_ROW_ACTIONS_MAX,
  collectValidArtifactNames,
  findIssue,
  hasWidgetIssue,
  validateMiniApp,
} from "./validateMiniApp";

const LAYOUT: WidgetLayout = { x: 0, y: 0, w: 100, h: 40 };

function makeDraft(widgets: MiniAppWidget[] = [], name = "Panel"): MiniApp {
  const ts = "2026-07-31T00:00:00.000Z";
  return {
    id: "ma-1",
    name,
    widgets,
    tags: [],
    favorite: false,
    createdAt: ts,
    updatedAt: ts,
    runCount: 0,
    panelSize: { w: 400, h: 320 },
  };
}

function button(
  id: string,
  overrides: Partial<Extract<MiniAppWidget, { kind: "button" }>> = {},
): MiniAppWidget {
  return {
    id,
    kind: "button",
    layout: LAYOUT,
    label: "Connect",
    action: { kind: "commandRef", commandId: "cmd-1" },
    ...overrides,
  };
}

function artifact(
  id: string,
  overrides: Partial<Extract<MiniAppWidget, { kind: "artifact" }>> = {},
): MiniAppWidget {
  return {
    id,
    kind: "artifact",
    layout: LAYOUT,
    name: "configPath",
    label: "Config",
    value: "/etc/openvpn/client.ovpn",
    variant: "path",
    ...overrides,
  };
}

function statusWidget(
  id: string,
  overrides: Partial<Extract<MiniAppWidget, { kind: "status" }>> = {},
): MiniAppWidget {
  return {
    id,
    kind: "status",
    layout: LAYOUT,
    label: "VPN",
    source: { kind: "commandRef", commandId: "cmd-status" },
    intervalMs: 5000,
    mapping: { mode: "raw" },
    ...overrides,
  };
}

function toggle(
  id: string,
  overrides: Partial<Extract<MiniAppWidget, { kind: "toggle" }>> = {},
): MiniAppWidget {
  return {
    id,
    kind: "toggle",
    layout: LAYOUT,
    label: "VPN",
    onAction: { kind: "commandRef", commandId: "cmd-on" },
    offAction: { kind: "commandRef", commandId: "cmd-off" },
    ...overrides,
  };
}

function text(
  id: string,
  overrides: Partial<Extract<MiniAppWidget, { kind: "text" }>> = {},
): MiniAppWidget {
  return {
    id,
    kind: "text",
    layout: LAYOUT,
    label: "",
    content: "Hello",
    style: { fontSize: 14, bold: false, italic: false, align: "left" },
    ...overrides,
  };
}

describe("validateMiniApp — mini-app level", () => {
  it("accepts a fully-configured draft with no issues", () => {
    const draft = makeDraft([artifact("a1"), button("b1")]);
    expect(validateMiniApp(draft)).toEqual([]);
  });

  it("flags an empty mini-app name", () => {
    const issues = validateMiniApp(makeDraft([], ""));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      field: FIELD_NAME,
      messageKey: "miniapps.editor.nameRequired",
    });
    expect(issues[0].widgetId).toBeUndefined();
  });

  it("flags a whitespace-only mini-app name", () => {
    const issues = validateMiniApp(makeDraft([], "   "));
    expect(findIssue(issues, undefined, FIELD_NAME)).toBeDefined();
  });
});

describe("validateMiniApp — widget labels", () => {
  it("flags an empty label on every widget kind", () => {
    const draft = makeDraft([
      button("b1", { label: "" }),
      toggle("t1", { label: "" }),
      statusWidget("s1", { label: "" }),
      artifact("a1", { label: "" }),
    ]);
    const issues = validateMiniApp(draft);
    for (const id of ["b1", "t1", "s1", "a1"]) {
      expect(findIssue(issues, id, FIELD_LABEL)).toMatchObject({
        messageKey: "miniapps.editor.validation.labelRequired",
      });
    }
  });

  it("accepts a label interpolating a known artifact", () => {
    const draft = makeDraft([
      artifact("a1"),
      button("b1", { label: "Connect ${configPath}" }),
    ]);
    expect(validateMiniApp(draft)).toEqual([]);
  });

  it("flags a label interpolating an unknown artifact", () => {
    const draft = makeDraft([
      artifact("a1"),
      button("b1", { label: "Connect ${confgPath}" }),
    ]);
    const issue = findIssue(validateMiniApp(draft), "b1", FIELD_LABEL);
    expect(issue).toMatchObject({
      messageKey: "miniapps.editor.validation.unknownRef",
      params: { name: "confgPath" },
    });
  });
});

describe("validateMiniApp — button / toggle actions", () => {
  it("flags a missing button action instead of crashing", () => {
    const draft = makeDraft([button("b1", { action: undefined })]);
    expect(findIssue(validateMiniApp(draft), "b1", "action")).toMatchObject({
      messageKey: "miniapps.editor.validation.actionRequired",
    });
  });

  it("flags toggle actions that are missing entirely", () => {
    const draft = makeDraft([
      toggle("t1", { onAction: undefined, offAction: undefined }),
    ]);
    const issues = validateMiniApp(draft);
    expect(findIssue(issues, "t1", "onAction")).toMatchObject({
      messageKey: "miniapps.editor.validation.actionRequired",
    });
    expect(findIssue(issues, "t1", "offAction")).toMatchObject({
      messageKey: "miniapps.editor.validation.actionRequired",
    });
  });

  it("flags a commandRef action with an empty commandId", () => {
    const draft = makeDraft([
      button("b1", { action: { kind: "commandRef", commandId: "" } }),
    ]);
    expect(findIssue(validateMiniApp(draft), "b1", "action.commandId")).toMatchObject(
      { messageKey: "miniapps.editor.validation.commandRequired" },
    );
  });

  it("flags an inline action with an empty script", () => {
    const draft = makeDraft([
      button("b1", { action: { kind: "inline", name: "x", script: "  " } }),
    ]);
    expect(findIssue(validateMiniApp(draft), "b1", "action.script")).toMatchObject(
      { messageKey: "miniapps.editor.validation.scriptRequired" },
    );
  });

  it("flags both toggle actions independently", () => {
    const draft = makeDraft([
      toggle("t1", {
        onAction: { kind: "commandRef", commandId: "" },
        offAction: { kind: "inline", name: "", script: "" },
      }),
    ]);
    const issues = validateMiniApp(draft);
    expect(findIssue(issues, "t1", "onAction.commandId")).toBeDefined();
    expect(findIssue(issues, "t1", "offAction.script")).toBeDefined();
  });

  it("flags an unknown ${ref} in a button's confirm prompt", () => {
    const draft = makeDraft([
      artifact("a1"),
      button("b1", { confirm: "Kill ${nope}?" }),
    ]);
    expect(findIssue(validateMiniApp(draft), "b1", "confirm")).toMatchObject({
      messageKey: "miniapps.editor.validation.unknownRef",
      params: { name: "nope" },
    });
  });

  it("accepts a confirm prompt referencing a panel artifact", () => {
    const draft = makeDraft([
      artifact("a1"),
      button("b1", { confirm: "Reset ${configPath}?" }),
    ]);
    expect(findIssue(validateMiniApp(draft), "b1", "confirm")).toBeUndefined();
  });

  it("accepts an inline script referencing a panel artifact", () => {
    const draft = makeDraft([
      artifact("a1"),
      button("b1", {
        action: {
          kind: "inline",
          name: "connect",
          script: "openvpn3 --config ${configPath}",
        },
      }),
    ]);
    expect(validateMiniApp(draft)).toEqual([]);
  });

  it("flags an inline script referencing an unknown name", () => {
    const draft = makeDraft([
      artifact("a1"),
      button("b1", {
        action: {
          kind: "inline",
          name: "connect",
          script: "openvpn3 --config ${missingPath}",
        },
      }),
    ]);
    expect(findIssue(validateMiniApp(draft), "b1", "action.script")).toMatchObject({
      messageKey: "miniapps.editor.validation.unknownRef",
      params: { name: "missingPath" },
    });
  });

  it("accepts a reference declared as the action's own variable", () => {
    const draft = makeDraft([
      button("b1", {
        action: {
          kind: "inline",
          name: "greet",
          script: "echo ${who}",
          variables: [{ name: "who", defaultValue: "world" }],
        },
      }),
    ]);
    expect(validateMiniApp(draft)).toEqual([]);
  });

  it("scans workingDir, args, and env for unknown references", () => {
    const draft = makeDraft([
      button("b1", {
        action: {
          kind: "inline",
          name: "run",
          script: "echo ok",
          workingDir: "${wdRef}",
          args: ["--path", "${argRef}"],
          env: { KEY: "${envRef}" },
        },
      }),
    ]);
    const issues = validateMiniApp(draft);
    expect(findIssue(issues, "b1", "action.workingDir")).toBeDefined();
    expect(findIssue(issues, "b1", "action.args")).toBeDefined();
    expect(findIssue(issues, "b1", "action.env")).toBeDefined();
  });
});

describe("validateMiniApp — status sources and mapping", () => {
  it("flags a missing status source instead of crashing", () => {
    const draft = makeDraft([statusWidget("s1", { source: undefined })]);
    expect(findIssue(validateMiniApp(draft), "s1", "source")).toMatchObject({
      messageKey: "miniapps.editor.validation.sourceRequired",
    });
  });

  it("flags a status widget whose commandRef source is unset", () => {
    const draft = makeDraft([
      statusWidget("s1", { source: { kind: "commandRef", commandId: "" } }),
    ]);
    expect(findIssue(validateMiniApp(draft), "s1", "source.commandId")).toMatchObject(
      { messageKey: "miniapps.editor.validation.commandRequired" },
    );
  });

  it("flags a status widget whose inline source has no script", () => {
    const draft = makeDraft([
      statusWidget("s1", { source: { kind: "inline", script: "" } }),
    ]);
    expect(findIssue(validateMiniApp(draft), "s1", "source.script")).toMatchObject(
      { messageKey: "miniapps.editor.validation.scriptRequired" },
    );
  });

  it("flags an unknown reference in an inline status script", () => {
    const draft = makeDraft([
      statusWidget("s1", {
        source: { kind: "inline", script: "check ${nope}" },
      }),
    ]);
    expect(findIssue(validateMiniApp(draft), "s1", "source.script")).toMatchObject({
      messageKey: "miniapps.editor.validation.unknownRef",
      params: { name: "nope" },
    });
  });

  it("flags a toggle's status source and mapping", () => {
    const draft = makeDraft([
      toggle("t1", {
        status: {
          source: { kind: "commandRef", commandId: "" },
          mapping: { mode: "mapped", rules: [{ match: "", label: "On" }] },
        },
      }),
    ]);
    const issues = validateMiniApp(draft);
    expect(findIssue(issues, "t1", "source.commandId")).toBeDefined();
    expect(findIssue(issues, "t1", "mapping.rules.match")).toMatchObject({
      messageKey: "miniapps.editor.validation.ruleMatchRequired",
      params: { index: "1" },
    });
  });

  it("flags every mapping rule with an empty match", () => {
    const draft = makeDraft([
      statusWidget("s1", {
        mapping: {
          mode: "mapped",
          rules: [
            { match: "connected", label: "Connected" },
            { match: "", label: "Off" },
            { match: "  ", label: "Unknown" },
          ],
        },
      }),
    ]);
    const issues = validateMiniApp(draft).filter(
      (i) => i.field === "mapping.rules.match",
    );
    expect(issues).toHaveLength(2);
    expect(issues.map((i) => i.params?.index)).toEqual(["2", "3"]);
  });

  it("ignores rules when the mapping mode is raw", () => {
    const draft = makeDraft([
      statusWidget("s1", {
        mapping: { mode: "raw", rules: [{ match: "", label: "" }] },
      }),
    ]);
    expect(validateMiniApp(draft)).toEqual([]);
  });

  it("flags a regex-mode rule whose pattern fails to compile", () => {
    const draft = makeDraft([
      statusWidget("s1", {
        mapping: {
          mode: "mapped",
          rules: [
            { match: "connected", label: "OK", matchMode: "contains" },
            { match: "(unclosed", label: "Bad", matchMode: "regex" },
          ],
        },
      }),
    ]);
    const issues = validateMiniApp(draft);
    expect(findIssue(issues, "s1", "mapping.rules.regex")).toMatchObject({
      messageKey: "miniapps.editor.validation.invalidRegex",
      params: { index: "2" },
    });
    // The valid contains-mode rule must not be flagged.
    expect(
      issues.filter((i) => i.field === "mapping.rules.regex"),
    ).toHaveLength(1);
  });

  it("accepts a syntactically valid regex pattern", () => {
    const draft = makeDraft([
      statusWidget("s1", {
        mapping: {
          mode: "mapped",
          rules: [
            {
              match: "Status:.*Client (connected|disconnected)",
              label: "OK",
              matchMode: "regex",
            },
          ],
        },
      }),
    ]);
    expect(validateMiniApp(draft)).toEqual([]);
  });

  it("does not regex-validate exact/contains rules even with regex-special characters", () => {
    const draft = makeDraft([
      statusWidget("s1", {
        mapping: {
          mode: "mapped",
          rules: [
            { match: "(unclosed", label: "OK", matchMode: "exact" },
            { match: "(also unclosed", label: "OK2", matchMode: "contains" },
          ],
        },
      }),
    ]);
    expect(
      validateMiniApp(draft).filter((i) => i.field === "mapping.rules.regex"),
    ).toEqual([]);
  });
});

describe("validateMiniApp — artifacts", () => {
  it("flags an empty artifact name", () => {
    const draft = makeDraft([artifact("a1", { name: "" })]);
    expect(findIssue(validateMiniApp(draft), "a1", FIELD_ARTIFACT_NAME)).toMatchObject(
      { messageKey: "miniapps.editor.validation.artifactNameRequired" },
    );
  });

  it.each(["2foo", "my-path", "with space", "π"])(
    "flags the invalid artifact name %s",
    (name) => {
      const draft = makeDraft([artifact("a1", { name })]);
      expect(
        findIssue(validateMiniApp(draft), "a1", FIELD_ARTIFACT_NAME),
      ).toMatchObject({ messageKey: "miniapps.editor.artifactNameInvalid" });
    },
  );

  it.each(["_foo", "foo", "Foo9", "a_B_2"])(
    "accepts the valid artifact name %s",
    (name) => {
      const draft = makeDraft([artifact("a1", { name })]);
      expect(validateMiniApp(draft)).toEqual([]);
    },
  );

  it("flags EVERY duplicate artifact name", () => {
    const draft = makeDraft([
      artifact("a1", { name: "path" }),
      artifact("a2", { name: "path" }),
      artifact("a3", { name: "other" }),
    ]);
    const issues = validateMiniApp(draft).filter(
      (i) => i.messageKey === "miniapps.editor.validation.duplicateArtifactName",
    );
    expect(issues.map((i) => i.widgetId)).toEqual(["a1", "a2"]);
    expect(issues[0].params).toEqual({ name: "path" });
  });

  it("does not report a duplicate as invalid-grammar too", () => {
    const draft = makeDraft([
      artifact("a1", { name: "path" }),
      artifact("a2", { name: "path" }),
    ]);
    const issues = validateMiniApp(draft);
    expect(
      issues.filter((i) => i.messageKey === "miniapps.editor.artifactNameInvalid"),
    ).toEqual([]);
  });

  it("flags an artifact value that references itself", () => {
    const draft = makeDraft([artifact("a1", { value: "${configPath}" })]);
    expect(
      findIssue(validateMiniApp(draft), "a1", FIELD_ARTIFACT_VALUE),
    ).toMatchObject({
      messageKey: "miniapps.editor.validation.unknownRef",
      params: { name: "configPath" },
    });
  });

  it("accepts an artifact value referencing another artifact", () => {
    const draft = makeDraft([
      artifact("a1", { name: "base", value: "/etc" }),
      artifact("a2", { name: "full", value: "${base}/client.ovpn" }),
    ]);
    expect(validateMiniApp(draft)).toEqual([]);
  });

  it("flags a secret artifact with persist: true", () => {
    const draft = makeDraft([
      artifact("a1", { variant: "secret", persist: true }),
    ]);
    expect(
      findIssue(validateMiniApp(draft), "a1", FIELD_ARTIFACT_PERSIST),
    ).toMatchObject({
      messageKey: "miniapps.editor.validation.secretCannotPersist",
    });
  });

  it.each([undefined, false])(
    "accepts a secret artifact with persist: %s",
    (persist) => {
      const draft = makeDraft([
        artifact("a1", { variant: "secret", persist }),
      ]);
      expect(
        findIssue(validateMiniApp(draft), "a1", FIELD_ARTIFACT_PERSIST),
      ).toBeUndefined();
    },
  );

  it.each(["path", "text"] as const)(
    "accepts a %s artifact with persist: true",
    (variant) => {
      const draft = makeDraft([artifact("a1", { variant, persist: true })]);
      expect(
        findIssue(validateMiniApp(draft), "a1", FIELD_ARTIFACT_PERSIST),
      ).toBeUndefined();
    },
  );

  it("treats a reference to an INVALIDLY-named artifact as unknown", () => {
    const draft = makeDraft([
      artifact("a1", { name: "2bad" }),
      button("b1", {
        action: { kind: "inline", name: "x", script: "echo ${2bad}" },
      }),
    ]);
    const issues = validateMiniApp(draft);
    // `${2bad}` isn't even a legal token, so no unknownRef is raised for it;
    // the artifact's own name is what gets flagged.
    expect(findIssue(issues, "a1", FIELD_ARTIFACT_NAME)).toMatchObject({
      messageKey: "miniapps.editor.artifactNameInvalid",
    });
  });
});

describe("validateMiniApp — text widgets", () => {
  it("accepts a text widget with content and a blank (editor-internal) label", () => {
    const draft = makeDraft([text("x1", { label: "", content: "Ready" })]);
    expect(validateMiniApp(draft)).toEqual([]);
  });

  it("does NOT require a label on a text widget", () => {
    const draft = makeDraft([text("x1", { label: "" })]);
    expect(findIssue(validateMiniApp(draft), "x1", FIELD_LABEL)).toBeUndefined();
  });

  it("flags an empty text content", () => {
    const draft = makeDraft([text("x1", { content: "" })]);
    expect(findIssue(validateMiniApp(draft), "x1", FIELD_TEXT_CONTENT)).toMatchObject(
      { messageKey: "miniapps.editor.validation.textContentRequired" },
    );
  });

  it("flags whitespace-only text content", () => {
    const draft = makeDraft([text("x1", { content: "   " })]);
    expect(
      findIssue(validateMiniApp(draft), "x1", FIELD_TEXT_CONTENT),
    ).toBeDefined();
  });

  it("accepts content interpolating a known artifact", () => {
    const draft = makeDraft([
      artifact("a1"),
      text("x1", { content: "Config: ${configPath}" }),
    ]);
    expect(validateMiniApp(draft)).toEqual([]);
  });

  it("flags content interpolating an unknown artifact", () => {
    const draft = makeDraft([
      artifact("a1"),
      text("x1", { content: "Config: ${confgPath}" }),
    ]);
    expect(findIssue(validateMiniApp(draft), "x1", FIELD_TEXT_CONTENT)).toMatchObject(
      {
        messageKey: "miniapps.editor.validation.unknownRef",
        params: { name: "confgPath" },
      },
    );
  });

  it.each([7, 0, -4, 97, 200, Number.NaN])(
    "flags an out-of-range font size %s",
    (fontSize) => {
      const draft = makeDraft([
        text("x1", {
          style: { fontSize, bold: false, italic: false, align: "left" },
        }),
      ]);
      expect(
        findIssue(validateMiniApp(draft), "x1", FIELD_TEXT_FONT_SIZE),
      ).toMatchObject({
        messageKey: "miniapps.editor.validation.fontSizeRange",
        params: { min: "8", max: "96" },
      });
    },
  );

  it.each([8, 14, 42, 96])("accepts the in-range font size %s", (fontSize) => {
    const draft = makeDraft([
      text("x1", {
        style: { fontSize, bold: false, italic: false, align: "left" },
      }),
    ]);
    expect(
      findIssue(validateMiniApp(draft), "x1", FIELD_TEXT_FONT_SIZE),
    ).toBeUndefined();
  });
});

describe("validateMiniApp — slider widgets", () => {
  function slider(
    id: string,
    overrides: Partial<Extract<MiniAppWidget, { kind: "slider" }>> = {},
  ): MiniAppWidget {
    return {
      id,
      kind: "slider",
      layout: LAYOUT,
      label: "Brightness",
      name: "volume",
      targetArtifact: "configPath",
      min: 0,
      max: 100,
      step: 1,
      ...overrides,
    };
  }

  it("accepts a slider bound to an existing artifact", () => {
    const draft = makeDraft([artifact("a1"), slider("s1")]);
    expect(validateMiniApp(draft)).toEqual([]);
  });

  it("accepts a self-storing slider with no targetArtifact", () => {
    const draft = makeDraft([
      slider("s1", { name: "volume", targetArtifact: undefined }),
    ]);
    expect(validateMiniApp(draft)).toEqual([]);
  });

  it("flags an unnamed self-storing slider", () => {
    const draft = makeDraft([
      slider("s1", { name: "", targetArtifact: undefined }),
    ]);
    expect(
      findIssue(validateMiniApp(draft), "s1", FIELD_SLIDER_NAME),
    ).toMatchObject({
      messageKey: "miniapps.editor.validation.artifactNameRequired",
    });
  });

  it("flags an invalid self-storing slider name", () => {
    const draft = makeDraft([
      slider("s1", { name: "1bad", targetArtifact: undefined }),
    ]);
    expect(
      findIssue(validateMiniApp(draft), "s1", FIELD_SLIDER_NAME),
    ).toMatchObject({
      messageKey: "miniapps.editor.artifactNameInvalid",
    });
  });

  it("flags a slider name taken by an artifact", () => {
    const draft = makeDraft([
      artifact("a1", { name: "volume" }),
      slider("s1", { name: "volume", targetArtifact: undefined }),
    ]);
    expect(
      validateMiniApp(draft).filter((i) => i.field === FIELD_SLIDER_NAME),
    ).toHaveLength(1);
  });

  it("flags a slider name taken by another self-storing slider", () => {
    const draft = makeDraft([
      slider("s1", { name: "volume", targetArtifact: undefined }),
      slider("s2", { name: "volume", targetArtifact: undefined }),
    ]);
    expect(
      validateMiniApp(draft).filter((i) => i.field === FIELD_SLIDER_NAME),
    ).toHaveLength(2);
  });

  it("does NOT flag a slider name that only a projected slider reuses", () => {
    // Two sliders BOTH projecting into artifacts may share a name: self
    // storage is off, so the names never collide in the value map.
    const draft = makeDraft([
      artifact("a1"),
      slider("s1", { name: "shared", targetArtifact: "a" }),
      slider("s2", { name: "shared", targetArtifact: "a" }),
    ]);
    expect(
      validateMiniApp(draft).filter((i) => i.field === FIELD_SLIDER_NAME),
    ).toHaveLength(0);
  });

  it("flags a targetArtifact no artifact widget declares", () => {
    const draft = makeDraft([
      slider("s1", { name: "volume", targetArtifact: "brightness" }),
    ]);
    expect(
      findIssue(validateMiniApp(draft), "s1", FIELD_TARGET_ARTIFACT),
    ).toMatchObject({
      messageKey: "miniapps.editor.validation.targetArtifactUnknown",
      params: { name: "brightness" },
    });
  });

  it("accepts a targetArtifact name only a later artifact widget declares", () => {
    // Widget order must not matter: the artifact list is panel-wide.
    const draft = makeDraft([
      slider("s1", { name: "volume", targetArtifact: "configPath" }),
      artifact("a1"),
    ]);
    expect(validateMiniApp(draft)).toEqual([]);
  });

  it.each([
    { min: 50, max: 50 },
    { min: 100, max: 0 },
  ])("flags min >= max ($min..$max)", (range) => {
    const draft = makeDraft([artifact("a1"), slider("s1", range)]);
    expect(
      findIssue(validateMiniApp(draft), "s1", FIELD_SLIDER_MAX),
    ).toMatchObject({
      messageKey: "miniapps.editor.validation.sliderRange",
    });
  });

  it.each([
    { step: 0 },
    { step: -1 },
    { step: Number.NaN },
  ])("flags a non-positive / non-finite step ($step)", (stepOverride) => {
    const draft = makeDraft([artifact("a1"), slider("s1", stepOverride)]);
    expect(
      findIssue(validateMiniApp(draft), "s1", FIELD_SLIDER_STEP),
    ).toMatchObject({
      messageKey: "miniapps.editor.validation.sliderStep",
    });
  });

  it("flags a step larger than the range", () => {
    const draft = makeDraft([
      artifact("a1"),
      slider("s1", { min: 0, max: 10, step: 20 }),
    ]);
    expect(
      findIssue(validateMiniApp(draft), "s1", FIELD_SLIDER_STEP),
    ).toMatchObject({
      messageKey: "miniapps.editor.validation.sliderStepRange",
    });
  });

  it("accepts a step exactly equal to the range", () => {
    const draft = makeDraft([
      artifact("a1"),
      slider("s1", { min: 0, max: 10, step: 10 }),
    ]);
    expect(validateMiniApp(draft)).toEqual([]);
  });

  it("accepts negative ranges", () => {
    const draft = makeDraft([
      artifact("a1"),
      slider("s1", { min: -100, max: 100, step: 5 }),
    ]);
    expect(validateMiniApp(draft)).toEqual([]);
  });

  it("accepts an in-range explicit defaultValue", () => {
    const draft = makeDraft([
      artifact("a1"),
      slider("s1", { targetArtifact: undefined, defaultValue: 80 }),
    ]);
    expect(validateMiniApp(draft)).toEqual([]);
  });

  it.each([
    { defaultValue: 500 },
    { defaultValue: -5 },
    { defaultValue: Number.NaN },
  ])("flags an out-of-range / non-finite defaultValue ($defaultValue)", (range) => {
    const draft = makeDraft([
      artifact("a1"),
      slider("s1", { targetArtifact: undefined, ...range }),
    ]);
    expect(
      findIssue(validateMiniApp(draft), "s1", FIELD_SLIDER_DEFAULT),
    ).toMatchObject({
      messageKey: "miniapps.editor.validation.sliderDefaultRange",
    });
  });

  it("accepts a slider without a defaultValue (legacy max behaviour)", () => {
    const draft = makeDraft([
      artifact("a1"),
      slider("s1", { targetArtifact: undefined }),
    ]);
    expect(
      findIssue(validateMiniApp(draft), "s1", FIELD_SLIDER_DEFAULT),
    ).toBeUndefined();
  });
});

describe("validateMiniApp — select / checklist widgets", () => {
  function choice(
    id: string,
    kind: "select" | "checklist",
    overrides: Partial<
      Extract<MiniAppWidget, { kind: "select" | "checklist" }>
    > = {},
  ): MiniAppWidget {
    return {
      id,
      kind,
      layout: LAYOUT,
      label: "Mode",
      name: kind === "select" ? "modeChoice" : "tags",
      targetArtifact: "configPath",
      options: [{ value: "on", label: "Enabled" }],
      ...overrides,
    };
  }

  it("accepts a select / checklist bound to an existing artifact", () => {
    const draft = makeDraft([
      artifact("a1"),
      choice("sel1", "select"),
      choice("chk1", "checklist"),
    ]);
    expect(validateMiniApp(draft)).toEqual([]);
  });

  it("flags a select with no options", () => {
    const draft = makeDraft([
      artifact("a1"),
      choice("sel1", "select", { options: [] }),
    ]);
    expect(findIssue(validateMiniApp(draft), "sel1", FIELD_OPTIONS)).toMatchObject(
      { messageKey: "miniapps.editor.validation.optionsRequired" },
    );
  });

  it("flags a checklist option with an empty label", () => {
    const draft = makeDraft([
      artifact("a1"),
      choice("chk1", "checklist", {
        options: [
          { value: "a", label: "First" },
          { value: "", label: "" },
        ],
      }),
    ]);
    expect(
      findIssue(validateMiniApp(draft), "chk1", `${FIELD_OPTIONS}.label`),
    ).toMatchObject({
      messageKey: "miniapps.editor.validation.optionLabelRequired",
      params: { index: "2" },
    });
  });

  it("accepts an option with an empty value (falls back to its label)", () => {
    const draft = makeDraft([
      artifact("a1"),
      choice("sel1", "select", { options: [{ value: "", label: "Enabled" }] }),
    ]);
    expect(validateMiniApp(draft)).toEqual([]);
  });

  it("accepts a whitespace-only value (falls back to its label)", () => {
    const draft = makeDraft([
      artifact("a1"),
      choice("sel1", "select", { options: [{ value: "  ", label: "Enabled" }] }),
    ]);
    expect(validateMiniApp(draft)).toEqual([]);
  });

  it("flags a checklist option value containing a comma", () => {
    // A comma would corrupt the ", "-joined artifact round-trip.
    const draft = makeDraft([
      artifact("a1"),
      choice("chk1", "checklist", {
        options: [{ value: "a,b", label: "Both" }],
      }),
    ]);
    expect(
      findIssue(validateMiniApp(draft), "chk1", `${FIELD_OPTIONS}.value`),
    ).toMatchObject({
      messageKey: "miniapps.editor.validation.optionValueComma",
      params: { index: "1" },
    });
  });

  it("reports BOTH a missing label and a comma value on the same option", () => {
    const draft = makeDraft([
      artifact("a1"),
      choice("chk1", "checklist", {
        options: [{ value: "a,b", label: "" }],
      }),
    ]);
    const issues = validateMiniApp(draft);
    expect(
      findIssue(issues, "chk1", `${FIELD_OPTIONS}.label`),
    ).toBeDefined();
    expect(
      findIssue(issues, "chk1", `${FIELD_OPTIONS}.value`),
    ).toBeDefined();
  });

  it("accepts a self-storing select with no targetArtifact", () => {
    const draft = makeDraft([
      choice("sel1", "select", { targetArtifact: undefined }),
    ]);
    expect(validateMiniApp(draft)).toEqual([]);
  });

  it("flags an unnamed self-storing checklist", () => {
    const draft = makeDraft([
      choice("chk1", "checklist", { name: "", targetArtifact: undefined }),
    ]);
    expect(
      findIssue(validateMiniApp(draft), "chk1", FIELD_VALUE_NAME),
    ).toMatchObject({
      messageKey: "miniapps.editor.validation.artifactNameRequired",
    });
  });

  it("flags a select name colliding with a slider name", () => {
    const draft = makeDraft([
      {
        id: "s1",
        kind: "slider",
        layout: LAYOUT,
        label: "Volume",
        name: "shared",
        targetArtifact: undefined,
        min: 0,
        max: 100,
        step: 1,
      },
      choice("sel1", "select", { name: "shared", targetArtifact: undefined }),
    ]);
    expect(
      validateMiniApp(draft).filter((i) => i.field === FIELD_VALUE_NAME),
    ).toHaveLength(1);
  });

  it("requires a label on both kinds (they render it)", () => {
    const draft = makeDraft([
      choice("sel1", "select", { label: "" }),
      choice("chk1", "checklist", { label: "" }),
    ]);
    const issues = validateMiniApp(draft);
    expect(findIssue(issues, "sel1", FIELD_LABEL)).toBeDefined();
    expect(findIssue(issues, "chk1", FIELD_LABEL)).toBeDefined();
  });

  it("accepts a select defaultValue matching an option value", () => {
    const draft = makeDraft([
      choice("sel1", "select", { targetArtifact: undefined, defaultValue: "on" }),
    ]);
    expect(validateMiniApp(draft)).toEqual([]);
  });

  it("flags a select defaultValue that matches no option", () => {
    const draft = makeDraft([
      choice("sel1", "select", {
        targetArtifact: undefined,
        defaultValue: "off",
      }),
    ]);
    expect(
      findIssue(validateMiniApp(draft), "sel1", FIELD_VALUE_DEFAULT),
    ).toMatchObject({
      messageKey: "miniapps.editor.validation.selectDefaultInvalid",
    });
  });

  it("accepts a checklist defaultValue subset and flags stale tokens", () => {
    const okDraft = makeDraft([
      choice("chk1", "checklist", {
        targetArtifact: undefined,
        options: [
          { value: "cpu", label: "CPU" },
          { value: "mem", label: "Memory" },
        ],
        defaultValue: "cpu, mem",
      }),
    ]);
    expect(validateMiniApp(okDraft)).toEqual([]);

    const staleDraft = makeDraft([
      choice("chk1", "checklist", {
        targetArtifact: undefined,
        options: [{ value: "cpu", label: "CPU" }],
        defaultValue: "cpu, gone",
      }),
    ]);
    expect(
      findIssue(validateMiniApp(staleDraft), "chk1", FIELD_VALUE_DEFAULT),
    ).toMatchObject({
      messageKey: "miniapps.editor.validation.checklistDefaultInvalid",
    });
  });
});

describe("collectValidArtifactNames", () => {
  it("returns only grammar-valid, non-empty names", () => {
    const names = collectValidArtifactNames([
      artifact("a1", { name: "good" }),
      artifact("a2", { name: "" }),
      artifact("a3", { name: "2bad" }),
      button("b1"),
    ]);
    expect([...names]).toEqual(["good"]);
  });
});

describe("hasWidgetIssue / findIssue", () => {
  it("hasWidgetIssue reports per-widget problems", () => {
    const draft = makeDraft([button("b1", { label: "" }), button("b2")]);
    const issues = validateMiniApp(draft);
    expect(hasWidgetIssue(issues, "b1")).toBe(true);
    expect(hasWidgetIssue(issues, "b2")).toBe(false);
  });

  it("findIssue matches on widgetId + field", () => {
    const draft = makeDraft([button("b1", { label: "" })], "");
    const issues = validateMiniApp(draft);
    expect(findIssue(issues, undefined, FIELD_NAME)).toBeDefined();
    expect(findIssue(issues, "b1", FIELD_LABEL)).toBeDefined();
    expect(findIssue(issues, "b1", FIELD_NAME)).toBeUndefined();
  });
});

describe("validateMiniApp — VAR_RE statefulness", () => {
  it("produces the same result across repeated calls", () => {
    const draft = makeDraft([
      artifact("a1"),
      button("b1", {
        action: {
          kind: "inline",
          name: "c",
          script: "run ${configPath} ${missing}",
        },
      }),
    ]);
    const first = validateMiniApp(draft);
    const second = validateMiniApp(draft);
    expect(second).toEqual(first);
    expect(first).toHaveLength(1);
  });
});

describe("validateMiniApp — numeric widgets (gauge / sparkline)", () => {
  function gauge(
    id: string,
    overrides: Partial<Extract<MiniAppWidget, { kind: "gauge" }>> = {},
  ): MiniAppWidget {
    return {
      id,
      kind: "gauge",
      layout: LAYOUT,
      label: "CPU",
      source: { kind: "commandRef", commandId: "cmd-1" },
      intervalMs: 5000,
      mapping: { mode: "numeric" },
      min: 0,
      max: 100,
      ...overrides,
    };
  }

  it("accepts a well-formed gauge and sparkline", () => {
    const draft = makeDraft([
      gauge("g1"),
      {
        id: "sp1",
        kind: "sparkline",
        layout: LAYOUT,
        label: "Load",
        source: { kind: "commandRef", commandId: "cmd-1" },
        intervalMs: 5000,
        mapping: { mode: "numeric" },
        historyDepth: 30,
      },
    ]);
    expect(validateMiniApp(draft)).toEqual([]);
  });

  it("flags gauge min >= max", () => {
    const draft = makeDraft([gauge("g1", { min: 100, max: 100 })]);
    expect(
      findIssue(validateMiniApp(draft), "g1", FIELD_GAUGE_MAX),
    ).toMatchObject({
      messageKey: "miniapps.editor.validation.sliderRange",
    });
  });

  it("flags a gauge source without a command", () => {
    const draft = makeDraft([
      gauge("g1", { source: { kind: "commandRef", commandId: "" } }),
    ]);
    expect(
      findIssue(validateMiniApp(draft), "g1", "source.commandId"),
    ).toMatchObject({
      messageKey: "miniapps.editor.validation.commandRequired",
    });
  });

  it("flags a numeric threshold with a non-finite bound", () => {
    const draft = makeDraft([
      gauge("g1", {
        mapping: {
          mode: "numeric",
          numericThresholds: [{ from: Number.NaN, color: "x" }],
        },
      }),
    ]);
    expect(
      findIssue(
        validateMiniApp(draft),
        "g1",
        "mapping.numericThresholds.from",
      ),
    ).toMatchObject({
      messageKey: "miniapps.editor.validation.thresholdFromRequired",
      params: { index: "1" },
    });
  });

  function sparkline(
    id: string,
    overrides: Partial<Extract<MiniAppWidget, { kind: "sparkline" }>> = {},
  ): MiniAppWidget {
    return {
      id,
      kind: "sparkline",
      layout: LAYOUT,
      label: "Load",
      source: { kind: "commandRef", commandId: "cmd-1" },
      intervalMs: 5000,
      mapping: { mode: "numeric" },
      historyDepth: 30,
      ...overrides,
    };
  }

  it.each([
    { visibleBars: 0 },
    { visibleBars: 121 },
    { visibleBars: Number.NaN },
  ])("flags an out-of-range sparkline visibleBars ($visibleBars)", (range) => {
    const draft = makeDraft([sparkline("sp1", { ...range })]);
    expect(
      findIssue(validateMiniApp(draft), "sp1", "sparklineVisibleBars"),
    ).toMatchObject({
      messageKey: "miniapps.editor.validation.sparklineVisibleRange",
    });
  });

  it("accepts visibleBars within 1..120 and an absent visibleBars", () => {
    expect(
      validateMiniApp(makeDraft([sparkline("sp1", { visibleBars: 20 })])),
    ).toEqual([]);
    expect(
      validateMiniApp(makeDraft([sparkline("sp1", { visibleBars: 1 })])),
    ).toEqual([]);
    expect(
      validateMiniApp(makeDraft([sparkline("sp1", { visibleBars: undefined })])),
    ).toEqual([]);
  });

  it("flags an out-of-bounds sparkline history depth", () => {
    const draft = makeDraft([sparkline("sp1", { historyDepth: 500 })]);
    expect(
      findIssue(validateMiniApp(draft), "sp1", FIELD_HISTORY_DEPTH),
    ).toMatchObject({
      messageKey: "miniapps.editor.validation.historyDepthRange",
    });
  });
});

describe("validateMiniApp — table widget", () => {
  function table(
    id: string,
    overrides: Partial<Extract<MiniAppWidget, { kind: "table" }>> = {},
  ): MiniAppWidget {
    return {
      id,
      kind: "table",
      layout: LAYOUT,
      label: "Processes",
      source: { kind: "commandRef", commandId: "cmd-1" },
      intervalMs: 5000,
      columns: [
        { name: "pid", index: 0 },
        { name: "name", index: 1 },
      ],
      rowActions: [{ label: "Kill", script: "kill ${row.pid}" }],
      ...overrides,
    };
  }

  it("accepts a well-formed table", () => {
    const draft = makeDraft([table("t1")]);
    expect(validateMiniApp(draft)).toEqual([]);
  });

  it("flags a table without any column", () => {
    const draft = makeDraft([table("t1", { columns: [] })]);
    expect(findIssue(validateMiniApp(draft), "t1", FIELD_COLUMNS)).toMatchObject({
      messageKey: "miniapps.editor.validation.columnsRequired",
    });
  });

  it("flags an empty column name on the offending row", () => {
    const draft = makeDraft([
      table("t1", {
        columns: [{ name: "pid", index: 0 }, { name: "", index: 1 }],
      }),
    ]);
    const issues = validateMiniApp(draft).filter(
      (issue) => issue.field === `${FIELD_COLUMNS}.name`,
    );
    expect(issues).toEqual([
      {
        widgetId: "t1",
        field: "columns.name",
        messageKey: "miniapps.editor.validation.columnNameRequired",
        params: { index: "2" },
      },
    ]);
  });

  it("flags a column name that can never substitute as ${row.<name>}", () => {
    const draft = makeDraft([
      table("t1", { columns: [{ name: "row.pid", index: 0 }] }),
    ]);
    expect(
      findIssue(validateMiniApp(draft), "t1", `${FIELD_COLUMNS}.name`),
    ).toMatchObject({
      messageKey: "miniapps.editor.validation.columnNameInvalid",
      params: { index: "1" },
    });
  });

  it("flags duplicate column names on every affected row", () => {
    const draft = makeDraft([
      table("t1", {
        columns: [
          { name: "pid", index: 0 },
          { name: "pid", index: 1 },
        ],
      }),
    ]);
    const issues = validateMiniApp(draft).filter(
      (issue) =>
        issue.field === `${FIELD_COLUMNS}.name` &&
        issue.messageKey === "miniapps.editor.validation.duplicateColumnName",
    );
    expect(issues).toHaveLength(2);
  });

  it("flags a negative column index", () => {
    const draft = makeDraft([
      table("t1", { columns: [{ name: "pid", index: -1 }] }),
    ]);
    expect(
      findIssue(validateMiniApp(draft), "t1", `${FIELD_COLUMNS}.index`),
    ).toMatchObject({
      messageKey: "miniapps.editor.validation.columnIndexInvalid",
    });
  });

  it("caps the number of row actions", () => {
    const rowActions = Array.from(
      { length: TABLE_ROW_ACTIONS_MAX + 1 },
      (_, i) => ({ label: `Action ${i + 1}`, script: `echo ${i}` }),
    );
    const draft = makeDraft([table("t1", { rowActions })]);
    expect(
      findIssue(validateMiniApp(draft), "t1", FIELD_ROW_ACTIONS),
    ).toMatchObject({
      messageKey: "miniapps.editor.validation.rowActionsTooMany",
    });
  });

  it("flags a row action with an empty label or script", () => {
    const draft = makeDraft([
      table("t1", {
        rowActions: [
          { label: "", script: "kill ${row.pid}" },
          { label: "Kill", script: "  " },
        ],
      }),
    ]);
    const issues = validateMiniApp(draft);
    expect(
      findIssue(issues, "t1", `${FIELD_ROW_ACTIONS}.label`),
    ).toMatchObject({ params: { index: "1" } });
    expect(
      findIssue(issues, "t1", `${FIELD_ROW_ACTIONS}.script`),
    ).toMatchObject({ params: { index: "2" } });
  });

  it("does not flag ${row.<col>} references as unknown variables", () => {
    const draft = makeDraft([table("t1")]);
    const issues = validateMiniApp(draft).filter(
      (issue) => issue.field === `${FIELD_ROW_ACTIONS}.script`,
    );
    expect(issues).toEqual([]);
  });

  it("flags a table source without a command", () => {
    const draft = makeDraft([
      table("t1", { source: { kind: "commandRef", commandId: "" } }),
    ]);
    expect(
      findIssue(validateMiniApp(draft), "t1", "source.commandId"),
    ).toMatchObject({
      messageKey: "miniapps.editor.validation.commandRequired",
    });
  });
});

describe("validateMiniApp — http sources and actions", () => {
  function httpStatus(
    id: string,
    overrides: Partial<Extract<MiniAppWidget, { kind: "status" }>> = {},
  ): MiniAppWidget {
    return statusWidget(id, {
      source: {
        kind: "http",
        url: "https://api.example.com/status",
        method: "GET",
      },
      ...overrides,
    });
  }

  function httpButton(
    id: string,
    action: Extract<MiniAppWidget, { kind: "button" }>["action"],
  ): MiniAppWidget {
    return button(id, { action });
  }

  it("accepts a well-formed http source", () => {
    expect(validateMiniApp(makeDraft([httpStatus("s1")]))).toEqual([]);
  });

  it("requires a URL", () => {
    const draft = makeDraft([
      httpStatus("s1", { source: { kind: "http", url: "", method: "GET" } }),
    ]);
    expect(findIssue(validateMiniApp(draft), "s1", "source.url")).toMatchObject({
      messageKey: "miniapps.editor.validation.urlRequired",
    });
  });

  it("rejects non-http(s) URL schemes", () => {
    const draft = makeDraft([
      httpStatus("s1", {
        source: { kind: "http", url: "ftp://example.com/file", method: "GET" },
      }),
    ]);
    expect(findIssue(validateMiniApp(draft), "s1", "source.url")).toMatchObject({
      messageKey: "miniapps.editor.validation.urlScheme",
    });
  });

  it("accepts an artifact-templated https URL with a known reference", () => {
    const draft = makeDraft([
      artifact("a1", { name: "host" }),
      httpStatus("s1", {
        source: { kind: "http", url: "https://${host}/api", method: "GET" },
      }),
    ]);
    expect(validateMiniApp(draft)).toEqual([]);
  });

  it("flags an unknown artifact reference in the URL as unknownRef", () => {
    const draft = makeDraft([
      httpStatus("s1", {
        source: { kind: "http", url: "https://${host}/api", method: "GET" },
      }),
    ]);
    expect(findIssue(validateMiniApp(draft), "s1", "source.url")).toMatchObject({
      messageKey: "miniapps.editor.validation.unknownRef",
      params: { name: "host" },
    });
  });

  it("rejects a body on GET but allows it on POST", () => {
    const getDraft = makeDraft([
      httpStatus("s1", {
        source: {
          kind: "http",
          url: "https://api.example.com",
          method: "GET",
          body: '{"q": 1}',
        },
      }),
    ]);
    expect(findIssue(validateMiniApp(getDraft), "s1", "source.body")).toMatchObject({
      messageKey: "miniapps.editor.validation.bodyPostOnly",
    });

    const postDraft = makeDraft([
      httpStatus("s1", {
        source: {
          kind: "http",
          url: "https://api.example.com/search",
          method: "POST",
          body: '{"q": 1}',
        },
      }),
    ]);
    expect(validateMiniApp(postDraft)).toEqual([]);
  });

  it("flags a header with an empty key and resolves header value references", () => {
    const draft = makeDraft([
      artifact("a1", { name: "apiToken" }),
      httpStatus("s1", {
        source: {
          kind: "http",
          url: "https://api.example.com",
          method: "GET",
          headers: { "": "ignored", Authorization: "Bearer ${apiToken}" },
        },
      }),
    ]);
    const issues = validateMiniApp(draft);
    expect(findIssue(issues, "s1", "source.headers")).toMatchObject({
      messageKey: "miniapps.editor.validation.headerKeyRequired",
    });
    // The known ${apiToken} reference produces no unknownRef.
    expect(issues.filter((issue) => issue.field === "source.headers")).toHaveLength(
      1,
    );
  });

  it("applies the same rules to an http button action (action.* field paths)", () => {
    const draft = makeDraft([
      httpButton("b1", { kind: "http", url: "ftp://example.com", method: "POST" }),
    ]);
    expect(findIssue(validateMiniApp(draft), "b1", "action.url")).toMatchObject({
      messageKey: "miniapps.editor.validation.urlScheme",
    });

    const ok = makeDraft([
      httpButton("b1", {
        kind: "http",
        url: "https://hooks.example.com/trigger",
        method: "POST",
        body: "hello",
      }),
    ]);
    expect(validateMiniApp(ok)).toEqual([]);
  });
});

describe("W5 — log-viewer widget validation", () => {
  function logViewer(
    overrides: Partial<Extract<MiniAppWidget, { kind: "log-viewer" }>> = {},
  ): MiniAppWidget {
    return {
      id: "lg1",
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

  it("accepts a fully-configured log-viewer", () => {
    expect(validateMiniApp(makeDraft([logViewer()]))).toEqual([]);
  });

  it("requires a source", () => {
    const draft = makeDraft([
      logViewer({ source: { kind: "commandRef", commandId: "" } }),
    ]);
    expect(findIssue(validateMiniApp(draft), "lg1", "source.commandId")).toMatchObject({
      messageKey: "miniapps.editor.validation.commandRequired",
    });
  });

  it("bounds maxLines to 1..500", () => {
    for (const maxLines of [0, -5, 501, Number.NaN]) {
      const draft = makeDraft([logViewer({ maxLines })]);
      expect(findIssue(validateMiniApp(draft), "lg1", FIELD_MAX_LINES)).toMatchObject({
        messageKey: "miniapps.editor.validation.logMaxLinesRange",
        params: { min: String(LOG_MAX_LINES_MIN), max: String(LOG_MAX_LINES_MAX) },
      });
    }
    expect(
      findIssue(validateMiniApp(makeDraft([logViewer({ maxLines: 500 })])), "lg1", FIELD_MAX_LINES),
    ).toBeUndefined();
    expect(
      findIssue(validateMiniApp(makeDraft([logViewer({ maxLines: 1 })])), "lg1", FIELD_MAX_LINES),
    ).toBeUndefined();
  });
});

describe("W5 — link widget validation", () => {
  function link(
    overrides: Partial<Extract<MiniAppWidget, { kind: "link" }>> = {},
  ): MiniAppWidget {
    return {
      id: "lk1",
      kind: "link",
      layout: LAYOUT,
      label: "Docs",
      url: "https://example.com",
      ...overrides,
    };
  }

  it("accepts a plain https url and an ${artifact} template", () => {
    const draft = makeDraft([
      artifact("a1", { name: "host", value: "example.com" }),
      link({ url: "https://${host}/dashboard" }),
    ]);
    expect(validateMiniApp(draft)).toEqual([]);
  });

  it("requires a non-empty url", () => {
    const draft = makeDraft([link({ url: "" })]);
    expect(findIssue(validateMiniApp(draft), "lk1", FIELD_URL)).toMatchObject({
      messageKey: "miniapps.editor.validation.urlRequired",
    });
  });

  it("enforces the http(s) scheme on the template (like validateHttpSpec)", () => {
    for (const url of ["ftp://example.com", "example.com/page", "file:///etc/passwd"]) {
      const draft = makeDraft([link({ url })]);
      expect(findIssue(validateMiniApp(draft), "lk1", FIELD_URL)).toMatchObject({
        messageKey: "miniapps.editor.validation.urlScheme",
      });
    }
  });

  it("flags unknown ${name} references", () => {
    const draft = makeDraft([link({ url: "https://${missing}/x" })]);
    expect(findIssue(validateMiniApp(draft), "lk1", FIELD_URL)).toMatchObject({
      messageKey: "miniapps.editor.validation.unknownRef",
      params: { name: "missing" },
    });
  });
});

describe("W5 — status notify validation", () => {
  function statusWithNotify(
    notify: Extract<MiniAppWidget, { kind: "status" }>["notify"],
  ): MiniAppWidget {
    return {
      id: "st1",
      kind: "status",
      layout: LAYOUT,
      label: "Ping",
      source: { kind: "inline", script: "echo up" },
      intervalMs: 5000,
      mapping: { mode: "raw" },
      notify,
    };
  }

  it("accepts a complete notify config and a widget without one", () => {
    const withNotify = makeDraft([
      artifact("a1", { name: "host", value: "core" }),
      statusWithNotify({
        rules: [{ match: "down", matchMode: "contains" }],
        title: "${host} is down",
        body: "Check ${host}",
      }),
    ]);
    expect(validateMiniApp(withNotify)).toEqual([]);
    expect(validateMiniApp(makeDraft([statusWidget("st1")]))).toEqual([]);
  });

  it("requires at least one rule", () => {
    const draft = makeDraft([
      statusWithNotify({ rules: [], title: "t", body: "b" }),
    ]);
    expect(findIssue(validateMiniApp(draft), "st1", "notify.rules")).toMatchObject({
      messageKey: "miniapps.editor.validation.notifyRuleRequired",
    });
  });

  it("requires a non-empty match per rule (1-based index)", () => {
    const draft = makeDraft([
      statusWithNotify({
        rules: [{ match: "down" }, { match: "" }],
        title: "t",
        body: "b",
      }),
    ]);
    expect(findIssue(validateMiniApp(draft), "st1", "notify.rules.match")).toMatchObject({
      messageKey: "miniapps.editor.validation.notifyRuleMatchRequired",
      params: { index: "2" },
    });
  });

  it("validates regex match modes", () => {
    const draft = makeDraft([
      statusWithNotify({
        rules: [{ match: "([bad", matchMode: "regex" }],
        title: "t",
        body: "b",
      }),
    ]);
    expect(findIssue(validateMiniApp(draft), "st1", "notify.rules.regex")).toMatchObject({
      messageKey: "miniapps.editor.validation.invalidRegex",
      params: { index: "1" },
    });
  });

  it("requires non-empty title and body", () => {
    const base = { rules: [{ match: "down" }] };
    const noTitle = makeDraft([statusWithNotify({ ...base, title: "", body: "b" })]);
    expect(findIssue(validateMiniApp(noTitle), "st1", "notify.title")).toMatchObject({
      messageKey: "miniapps.editor.validation.notifyTitleRequired",
    });
    const noBody = makeDraft([statusWithNotify({ ...base, title: "t", body: "  " })]);
    expect(findIssue(validateMiniApp(noBody), "st1", "notify.body")).toMatchObject({
      messageKey: "miniapps.editor.validation.notifyBodyRequired",
    });
  });

  it("flags unknown ${name} references in title and body", () => {
    const draft = makeDraft([
      statusWithNotify({
        rules: [{ match: "down" }],
        title: "${missing} down",
        body: "${alsoMissing}",
      }),
    ]);
    expect(findIssue(validateMiniApp(draft), "st1", "notify.title")).toMatchObject({
      messageKey: "miniapps.editor.validation.unknownRef",
      params: { name: "missing" },
    });
    expect(findIssue(validateMiniApp(draft), "st1", "notify.body")).toMatchObject({
      messageKey: "miniapps.editor.validation.unknownRef",
      params: { name: "alsoMissing" },
    });
  });
});
