import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MiniApp, MiniAppWidget } from "../types";
import type { MiniAppAction, StatusSource } from "../types";
import {
  miniappToRecord,
  recordToMiniApp,
  runMiniAppHttpAction,
  runStatusProbe,
  type MiniAppWidgetRecord,
} from "./miniappRepository";

// Mock the Tauri IPC layer so the http dispatch tests below can assert the
// exact command + payload without a running backend.
const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

const TABLE_WIDGET: MiniAppWidget = {
  id: "w-table",
  kind: "table",
  layout: { x: 16, y: 16, w: 280, h: 160 },
  label: "Processes",
  source: { kind: "inline", script: "ps -eo pid,comm" },
  intervalMs: 5000,
  columns: [
    { name: "pid", index: 0 },
    { name: "name", index: 1, title: "Process" },
  ],
  rowActions: [
    {
      label: "Kill",
      script: "kill ${row.pid}",
      runAsAdmin: true,
      shell: "bash",
    },
    { label: "Info", script: "ps -p ${row.pid} -o args=", icon: "📋" },
  ],
};

/**
 * What the decode side produces for {@link TABLE_WIDGET}. The repository's
 * established convention builds CONCRETE decoded objects: every optional
 * field is set explicitly, with `undefined` for an absent value. Declared
 * here verbatim so the round-trip equality documents that contract.
 */
const DECODED_TABLE: MiniAppWidget = {
  ...TABLE_WIDGET,
  source: {
    kind: "inline",
    script: "ps -eo pid,comm",
    shell: undefined,
    variables: undefined,
  },
  columns: [
    { name: "pid", index: 0, title: undefined },
    { name: "name", index: 1, title: "Process" },
  ],
  rowActions: [
    {
      label: "Kill",
      script: "kill ${row.pid}",
      runAsAdmin: true,
      shell: "bash",
      icon: undefined,
    },
    {
      label: "Info",
      script: "ps -p ${row.pid} -o args=",
      icon: "📋",
      runAsAdmin: false,
      shell: undefined,
    },
  ],
  delimiter: undefined,
};
/** Round-trip a widget through the module's PUBLIC encode/decode surface:
 *  wrap it in a minimal persisted mini-app, encode, decode. */
function roundTripWidget(widget: MiniAppWidget): MiniAppWidget {
  const ts = "2026-11-24T00:00:00.000Z";
  const miniapp: MiniApp = {
    id: "ma-1",
    name: "Panel",
    widgets: [widget],
    tags: [],
    favorite: false,
    createdAt: ts,
    updatedAt: ts,
    runCount: 0,
    panelSize: { w: 400, h: 320 },
  };
  const record = miniappToRecord(miniapp);
  return recordToMiniApp(record).widgets[0];
}

describe("miniappRepository — table widget wire round trip", () => {
  it("round-trips a fully-populated table widget verbatim", () => {
    expect(roundTripWidget(TABLE_WIDGET)).toEqual(DECODED_TABLE);
  });

  it("encodes columns/actions camelCase with null-absent optionals", () => {
    const record = miniappToRecord({
      id: "ma-1",
      name: "Panel",
      widgets: [TABLE_WIDGET],
      tags: [],
      favorite: false,
      createdAt: "2026-11-24T00:00:00.000Z",
      updatedAt: "2026-11-24T00:00:00.000Z",
      runCount: 0,
      panelSize: { w: 400, h: 320 },
    });
    const wire = record.widgets?.[0];
    expect(wire?.kind).toBe("table");
    expect(wire?.intervalMs).toBe(5000);
    expect(wire?.columns).toEqual([
      { name: "pid", index: 0, title: null },
      { name: "name", index: 1, title: "Process" },
    ]);
    expect(wire?.rowActions).toEqual([
      {
        label: "Kill",
        icon: null,
        script: "kill ${row.pid}",
        runAsAdmin: true,
        shell: "bash",
      },
      {
        label: "Info",
        icon: "📋",
        script: "ps -p ${row.pid} -o args=",
        runAsAdmin: false,
        shell: null,
      },
    ]);
    // No explicit delimiter → null on the wire (serde Option::None), absent
    // again after decode (whitespace-split contract).
    expect(wire?.delimiter).toBeNull();
    expect(roundTripWidget(TABLE_WIDGET)).toEqual(DECODED_TABLE);
  });

  it("round-trips an explicit delimiter", () => {
    const widget: MiniAppWidget = { ...TABLE_WIDGET, delimiter: "|" };
    expect(roundTripWidget(widget)).toEqual({ ...DECODED_TABLE, delimiter: "|" });
  });

  it("falls back to the table default layout when the record omits it", () => {
    const ts = "2026-11-24T00:00:00.000Z";
    const record = miniappToRecord({
      id: "ma-1",
      name: "Panel",
      widgets: [{ ...TABLE_WIDGET }],
      tags: [],
      favorite: false,
      createdAt: ts,
      updatedAt: ts,
      runCount: 0,
      panelSize: { w: 400, h: 320 },
    });
    const wireWidget = record.widgets?.[0];
    if (wireWidget === undefined) throw new Error("expected a widget");
    const bare = { ...record, widgets: [{ ...wireWidget, layout: undefined }] };
    const widget = recordToMiniApp(bare).widgets[0];
    expect(widget.layout).toEqual({ x: 16, y: 16, w: 280, h: 160 });
  });

  it("decodes defensively: unknown shell collapses to undefined, bad index to 0", () => {
    const ts = "2026-11-24T00:00:00.000Z";
    const record = miniappToRecord({
      id: "ma-1",
      name: "Panel",
      widgets: [{ ...TABLE_WIDGET }],
      tags: [],
      favorite: false,
      createdAt: ts,
      updatedAt: ts,
      runCount: 0,
      panelSize: { w: 400, h: 320 },
    });
    const corrupt = {
      ...record,
      widgets: [
        {
          ...(record.widgets?.[0] as MiniAppWidgetRecord),
          rowActions: [
            { label: "Kill", script: "kill ${row.pid}", shell: "tcsh" },
          ],
          columns: [{ name: "pid", index: Number.NaN }],
        },
      ],
    };
    const widget = recordToMiniApp(corrupt).widgets[0];
    expect(widget.kind).toBe("table");
    if (widget.kind !== "table") throw new Error("expected a table widget");
    expect(widget.rowActions[0]?.shell).toBeUndefined();
    expect(widget.columns[0]?.index).toBe(0);
  });
});

describe("miniappRepository — http source / action wire round trip", () => {
  const HTTP_SOURCE: StatusSource = {
    kind: "http",
    url: "https://api.example.com/status?token=${apiToken}",
    method: "POST",
    headers: { Authorization: "Bearer ${apiToken}" },
    body: '{"city": "${city}"}',
    intervalMs: 5000,
  };

  const HTTP_ACTION: MiniAppAction = {
    kind: "http",
    url: "https://hooks.example.com/trigger",
    method: "GET",
  };

  /** Wrap a widget in a minimal persisted mini-app and round-trip it. */
  function roundTrip(widget: MiniAppWidget): MiniAppWidget {
    const ts = "2026-11-24T00:00:00.000Z";
    const miniapp: MiniApp = {
      id: "ma-http",
      name: "Panel",
      widgets: [widget],
      tags: [],
      favorite: false,
      createdAt: ts,
      updatedAt: ts,
      runCount: 0,
      panelSize: { w: 400, h: 320 },
    };
    return recordToMiniApp(miniappToRecord(miniapp)).widgets[0];
  }

  it("round-trips an http status source verbatim", () => {
    const widget = roundTrip({
      id: "w-s",
      kind: "status",
      layout: { x: 0, y: 0, w: 200, h: 60 },
      label: "API",
      source: HTTP_SOURCE,
      intervalMs: 5000,
      mapping: { mode: "raw" },
    });
    if (widget.kind !== "status") throw new Error("expected a status widget");
    expect(widget.source).toEqual(HTTP_SOURCE);
  });

  it("round-trips an http button action verbatim", () => {
    const widget = roundTrip({
      id: "w-b",
      kind: "button",
      layout: { x: 0, y: 0, w: 140, h: 44 },
      label: "Trigger",
      action: HTTP_ACTION,
    });
    if (widget.kind !== "button") throw new Error("expected a button widget");
    expect(widget.action).toEqual(HTTP_ACTION);
  });

  it("encodes http optionals as null and decodes them back to undefined", () => {
    const wire = miniappToRecord({
      id: "ma-http",
      name: "Panel",
      widgets: [
        {
          id: "w-b",
          kind: "button",
          layout: { x: 0, y: 0, w: 140, h: 44 },
          label: "Trigger",
          action: HTTP_ACTION,
        },
      ],
      tags: [],
      favorite: false,
      createdAt: "2026-11-24T00:00:00.000Z",
      updatedAt: "2026-11-24T00:00:00.000Z",
      runCount: 0,
      panelSize: { w: 400, h: 320 },
    });
    const action = (wire.widgets?.[0] as { action?: MiniAppWidgetRecord["action"] })
      ?.action;
    expect(action).toMatchObject({
      kind: "http",
      url: "https://hooks.example.com/trigger",
      method: "GET",
      headers: null,
      body: null,
      intervalMs: null,
    });
  });

  it("decodes a malformed http method as GET instead of crashing", () => {
    const record = {
      ...miniappToRecord({
        id: "ma-http",
        name: "Panel",
        widgets: [
          {
            id: "w-s",
            kind: "status",
            layout: { x: 0, y: 0, w: 200, h: 60 },
            label: "API",
            source: HTTP_SOURCE,
            intervalMs: 5000,
            mapping: { mode: "raw" },
          },
        ],
        tags: [],
        favorite: false,
        createdAt: "2026-11-24T00:00:00.000Z",
        updatedAt: "2026-11-24T00:00:00.000Z",
        runCount: 0,
        panelSize: { w: 400, h: 320 },
      }),
    };
    const widgets = record.widgets as MiniAppWidgetRecord[];
    const sourceWire = (widgets[0] as { source?: { method?: string } }).source;
    if (sourceWire === undefined) throw new Error("expected a source");
    sourceWire.method = "PUT";
    const widget = recordToMiniApp(record).widgets[0];
    if (widget.kind !== "status") throw new Error("expected a status widget");
    expect(widget.source).toMatchObject({ kind: "http", method: "GET" });
  });
});

describe("miniappRepository — http probe IPC dispatch", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue({
      status: "succeeded",
      exitCode: 0,
      fields: { statusCode: 200, durationMs: 5 },
      returnValue: "ok",
      stdoutTail: null,
      truncated: false,
    });
  });

  it("dispatches an http source to run_miniapp_http_probe with a flattened probe", async () => {
    await runStatusProbe({
      kind: "http",
      url: "https://api.example.com/${host}",
      method: "POST",
      headers: { Authorization: "Bearer ${t}" },
      body: "payload",
    });
    expect(invokeMock).toHaveBeenCalledTimes(1);
    const [command, payload] = invokeMock.mock.calls[0] as [string, { input?: { probe?: Record<string, unknown> } }];
    expect(command).toBe("run_miniapp_http_probe");
    expect(payload.input?.probe).toEqual({
      url: "https://api.example.com/${host}",
      method: "POST",
      headers: { Authorization: "Bearer ${t}" },
      body: "payload",
      intervalMs: null,
    });
    // No variableValues key at all when absent (serde default map).
    expect(Object.keys(payload.input ?? {})).toEqual(["probe"]);
  });

  it("dispatches a commandRef source to run_miniapp_status_probe", async () => {
    await runStatusProbe(
      { kind: "commandRef", commandId: "cmd-1" },
      { host: "eu-west" },
    );
    const [command, payload] = invokeMock.mock.calls[0] as [
      string,
      { input?: { source?: Record<string, unknown>; variableValues?: Record<string, string> } },
    ];
    expect(command).toBe("run_miniapp_status_probe");
    expect(payload.input?.source).toEqual({ kind: "commandRef", commandId: "cmd-1" });
    expect(payload.input?.variableValues).toEqual({ host: "eu-west" });
  });

  it("dispatches a self source to the built-in shell-free metrics command", async () => {
    await runStatusProbe({ kind: "self" });
    expect(invokeMock).toHaveBeenCalledWith("run_miniapp_self_metrics");
  });

  it("runs an http widget action through the same kernel command", async () => {
    await runMiniAppHttpAction(
      { url: "https://hooks.example.com", method: "GET" },
      { token: "abc" },
    );
    const [command, payload] = invokeMock.mock.calls[0] as [
      string,
      { input?: { probe?: Record<string, unknown>; variableValues?: Record<string, string> } },
    ];
    expect(command).toBe("run_miniapp_http_probe");
    expect(payload.input?.probe).toMatchObject({ url: "https://hooks.example.com" });
    expect(payload.input?.variableValues).toEqual({ token: "abc" });
  });
});

describe("miniappRepository — button confirm wire round trip", () => {
  const BUTTON: MiniAppWidget = {
    id: "w-btn",
    kind: "button",
    layout: { x: 16, y: 16, w: 140, h: 44 },
    label: "Prune",
    action: { kind: "inline", name: "prune", script: "docker system prune -f" },
    confirm: "Prune ${target}?",
  };

  it("round-trips a confirm prompt verbatim", () => {
    const widget = roundTripWidget(BUTTON);
    if (widget.kind !== "button") throw new Error("expected a button widget");
    // `${name}` references are stored verbatim — resolution happens at
    // click time in the runner, not in the storage layer.
    expect(widget.confirm).toBe("Prune ${target}?");
  });

  it("encodes an absent confirm as null and decodes it back to undefined", () => {
    const widget = roundTripWidget({ ...BUTTON, confirm: undefined });
    if (widget.kind !== "button") throw new Error("expected a button widget");
    expect(widget.confirm).toBeUndefined();

    const wire = miniappToRecord({
      id: "ma-btn",
      name: "Panel",
      widgets: [{ ...BUTTON, confirm: undefined }],
      tags: [],
      favorite: false,
      createdAt: "2026-11-24T00:00:00.000Z",
      updatedAt: "2026-11-24T00:00:00.000Z",
      runCount: 0,
      panelSize: { w: 400, h: 320 },
    });
    const record = wire.widgets?.[0] as MiniAppWidgetRecord | undefined;
    expect(record?.confirm).toBeNull();
  });
});

describe("miniappRepository — W5 output widgets wire round trip", () => {
  it("round-trips a log-viewer widget verbatim", () => {
    const widget: MiniAppWidget = {
      id: "w-log",
      kind: "log-viewer",
      layout: { x: 16, y: 16, w: 240, h: 120 },
      label: "Journal",
      source: { kind: "inline", script: "journalctl -n 5 --no-pager" },
      intervalMs: 5000,
      maxLines: 200,
      autoScroll: true,
    };
    const decoded = roundTripWidget(widget);
    expect(decoded).toEqual({
      ...widget,
      source: { kind: "inline", script: "journalctl -n 5 --no-pager", shell: undefined, variables: undefined },
    });

    const wire = miniappToRecord({
      id: "ma-log",
      name: "Panel",
      widgets: [widget],
      tags: [],
      favorite: false,
      createdAt: "2026-11-24T00:00:00.000Z",
      updatedAt: "2026-11-24T00:00:00.000Z",
      runCount: 0,
      panelSize: { w: 400, h: 320 },
    });
    const record = wire.widgets?.[0] as MiniAppWidgetRecord | undefined;
    expect(record?.kind).toBe("log-viewer");
    expect(record?.intervalMs).toBe(5000);
    expect(record?.maxLines).toBe(200);
    expect(record?.autoScroll).toBe(true);
  });

  it("round-trips a link widget verbatim", () => {
    const widget: MiniAppWidget = {
      id: "w-link",
      kind: "link",
      layout: { x: 16, y: 16, w: 160, h: 40 },
      label: "Dashboard",
      url: "https://${host}/dashboard",
    };
    expect(roundTripWidget(widget)).toEqual(widget);
  });

  it("encodes an absent notify as null and decodes it back to undefined", () => {
    const base = {
      id: "st1",
      kind: "status" as const,
      layout: { x: 0, y: 0, w: 220, h: 60 },
      label: "Ping",
      source: { kind: "inline" as const, script: "echo up" },
      intervalMs: 5000,
      mapping: { mode: "raw" as const },
    };
    const decoded = roundTripWidget({ ...base, notify: undefined });
    if (decoded.kind !== "status") throw new Error("expected a status widget");
    expect(decoded.notify).toBeUndefined();

    const wire = miniappToRecord({
      id: "ma-st",
      name: "Panel",
      widgets: [{ ...base, notify: undefined }],
      tags: [],
      favorite: false,
      createdAt: "2026-11-24T00:00:00.000Z",
      updatedAt: "2026-11-24T00:00:00.000Z",
      runCount: 0,
      panelSize: { w: 400, h: 320 },
    });
    const record = wire.widgets?.[0] as MiniAppWidgetRecord | undefined;
    expect(record?.notify).toBeNull();
  });

  it("round-trips a notify config verbatim (camelCase rules, null-absent matchMode)", () => {
    const widget: MiniAppWidget = {
      ...({
        id: "st2",
        kind: "status",
        layout: { x: 0, y: 0, w: 220, h: 60 },
        label: "Ping",
        source: { kind: "inline", script: "echo up" },
        intervalMs: 5000,
        mapping: { mode: "raw" },
      } as Extract<MiniAppWidget, { kind: "status" }>),
      notify: {
        rules: [{ match: "down" }, { match: "exit", matchMode: "contains" }],
        title: "${appName} is down",
        body: "Host ${host}: ${reason}",
      },
    };
    const decoded = roundTripWidget(widget);
    if (decoded.kind !== "status") throw new Error("expected a status widget");
    expect(decoded.source).toEqual({
      kind: "inline",
      script: "echo up",
      shell: undefined,
      variables: undefined,
    });
    expect(decoded.notify).toEqual({
      rules: [
        { match: "down", matchMode: undefined },
        { match: "exit", matchMode: "contains" },
      ],
      title: "${appName} is down",
      body: "Host ${host}: ${reason}",
    });

    const wire = miniappToRecord({
      id: "ma-st2",
      name: "Panel",
      widgets: [widget],
      tags: [],
      favorite: false,
      createdAt: "2026-11-24T00:00:00.000Z",
      updatedAt: "2026-11-24T00:00:00.000Z",
      runCount: 0,
      panelSize: { w: 400, h: 320 },
    });
    const record = wire.widgets?.[0] as MiniAppWidgetRecord | undefined;
    expect(record?.notify?.rules[0]).toEqual({ match: "down", matchMode: null });
    expect(record?.notify?.rules[1]).toEqual({ match: "exit", matchMode: "contains" });
    expect(record?.notify?.title).toBe("${appName} is down");
  });
});
