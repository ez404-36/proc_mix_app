import { describe, expect, it } from "vitest";

import {
  GRID_SIZE,
  MIN_WIDGET_H_BY_KIND,
  WIDGET_KINDS,
} from "../components/MiniApps/MiniAppEditor/constants";
import type { Platform } from "../types/platform";
import type { MiniApp, MiniAppWidget } from "../types";
import {
  MINIAPP_POLLABLE_KINDS,
  validateMiniApp,
} from "../utils/validateMiniApp";
import { buildMiniAppSeedsForPlatform } from "./miniappSeeds";

const PLATFORMS: Platform[] = ["linux", "macos", "windows"];

/**
 * Materialize a seed into a fully-typed `MiniApp` draft (the store fills in
 * `id` / timestamps / `runCount` when persisting; validation needs the
 * complete shape). `panelSize` is optional on the seed input, so mirror the
 * store's default here.
 */
function asDraft(seed: ReturnType<typeof buildMiniAppSeedsForPlatform>[number]): MiniApp {
  return {
    ...seed,
    panelSize: seed.panelSize ?? { w: 400, h: 320 },
    id: "seed-draft",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    runCount: 0,
  };
}

describe("buildMiniAppSeedsForPlatform", () => {
  it("ships at least one seed on EVERY platform", () => {
    for (const platform of PLATFORMS) {
      expect(buildMiniAppSeedsForPlatform(platform).length).toBeGreaterThan(0);
    }
  });

  it("ships the cross-platform System Info panel everywhere, unrestricted", () => {
    for (const platform of PLATFORMS) {
      const seeds = buildMiniAppSeedsForPlatform(platform);
      const systemInfo = seeds.find(
        (s) => s.nameKey === "miniapps.seeds.systemInfo.name",
      );
      expect(systemInfo).toBeDefined();
      // No `os` restriction — it must never be filtered out by platform.
      expect(systemInfo?.os).toBeUndefined();
      expect(systemInfo?.descriptionKey).toBe(
        "miniapps.seeds.systemInfo.description",
      );
    }
  });

  it("gives every System Info widget a platform-appropriate script", () => {
    for (const platform of PLATFORMS) {
      const systemInfo = buildMiniAppSeedsForPlatform(platform).find(
        (s) => s.nameKey === "miniapps.seeds.systemInfo.name",
      );
      for (const widget of systemInfo?.widgets ?? []) {
        if (widget.kind === "status") {
          expect(widget.source.kind).toBe("inline");
          if (widget.source.kind === "inline") {
            expect(widget.source.script.length).toBeGreaterThan(0);
          }
        }
        // The W2 numeric widgets poll through the same StatusSource shape.
        if (widget.kind === "gauge" || widget.kind === "sparkline") {
          expect(widget.source.kind).toBe("inline");
          if (widget.source.kind === "inline") {
            expect(widget.source.script.length).toBeGreaterThan(0);
          }
        }
        if (widget.kind === "button") {
          expect(widget.action.kind).toBe("inline");
          if (widget.action.kind === "inline") {
            expect(widget.action.script.length).toBeGreaterThan(0);
          }
        }
      }
    }
  });

  it("ships the Linux-only openvpn3 panel only on Linux", () => {
    const isOpenvpn = (nameKey: string | undefined): boolean =>
      nameKey === "miniapps.seeds.openvpn3.name";
    expect(
      buildMiniAppSeedsForPlatform("linux").some((s) => isOpenvpn(s.nameKey)),
    ).toBe(true);
    expect(
      buildMiniAppSeedsForPlatform("macos").some((s) => isOpenvpn(s.nameKey)),
    ).toBe(false);
    expect(
      buildMiniAppSeedsForPlatform("windows").some((s) => isOpenvpn(s.nameKey)),
    ).toBe(false);
  });

  it("keeps the focused System Info widget set", () => {
    // The panel is a focused monitoring dashboard, not a widget-kind
    // showcase: report generation was removed at the user's request, which
    // removed the button/artifact/checklist UI block. Select returned for
    // per-feed process-count controls; link had already been removed earlier.
    const expected = new Set([
      "status",
      "text",
      "slider",
      "gauge",
      "sparkline",
      "table",
      "log-viewer",
      "toggle",
      "select",
    ]);
    const excluded = WIDGET_KINDS.filter((kind) => !expected.has(kind));
    for (const platform of PLATFORMS) {
      const systemInfo = buildMiniAppSeedsForPlatform(platform).find(
        (s) => s.nameKey === "miniapps.seeds.systemInfo.name",
      );
      const kinds = new Set(systemInfo?.widgets.map((w) => w.kind) ?? []);
      for (const kind of expected) {
        expect(kinds, `kind "${kind}" missing on ${platform}`).toContain(kind);
      }
      for (const kind of excluded) {
        expect(kinds.has(kind), `kind "${kind}" unexpectedly present`).toBe(
          false,
        );
      }
    }
  });

  it("produces seeds that pass structural validation", () => {
    for (const platform of PLATFORMS) {
      for (const seed of buildMiniAppSeedsForPlatform(platform)) {
        const issues = validateMiniApp(asDraft(seed));
        const summary = issues
          .map((issue) => `${issue.field}: ${issue.messageKey}`)
          .join("; ");
        expect(summary, `${seed.name} on ${platform}`).toBe("");
      }
    }
  });

  it("never gives an artifact a self-referencing value (the R2 regression)", () => {
    for (const platform of PLATFORMS) {
      for (const seed of buildMiniAppSeedsForPlatform(platform)) {
        for (const widget of seed.widgets) {
          if (widget.kind !== "artifact") continue;
          // `value: "${configPath}"` on an artifact NAMED `configPath` is a
          // self-reference that renders the literal template into the script.
          expect(widget.value).not.toContain(`\${${widget.name}}`);
        }
      }
    }
  });

  it("gives every artifact a valid, referenceable name", () => {
    for (const platform of PLATFORMS) {
      for (const seed of buildMiniAppSeedsForPlatform(platform)) {
        for (const widget of seed.widgets) {
          if (widget.kind !== "artifact") continue;
          expect(widget.name).toMatch(/^[A-Za-z_][A-Za-z0-9_]*$/);
        }
      }
    }
  });

  it("declares an i18n key pair on every seed", () => {
    for (const platform of PLATFORMS) {
      for (const seed of buildMiniAppSeedsForPlatform(platform)) {
        expect(seed.nameKey).toBeDefined();
        expect(seed.descriptionKey).toBeDefined();
        // The literal fallbacks stay populated for the pre-i18n-load paint.
        expect(seed.name.length).toBeGreaterThan(0);
        expect(seed.description?.length ?? 0).toBeGreaterThan(0);
      }
    }
  });

  it("mints fresh widget ids on every call", () => {
    const a = buildMiniAppSeedsForPlatform("linux");
    const b = buildMiniAppSeedsForPlatform("linux");
    const idsA = a.flatMap((s) => s.widgets.map((w) => w.id));
    const idsB = b.flatMap((s) => s.widgets.map((w) => w.id));
    expect(idsA).toHaveLength(new Set(idsA).size);
    expect(idsA.some((id) => idsB.includes(id))).toBe(false);
  });
});

describe("System Info layout audit", () => {
  for (const platform of PLATFORMS) {
    it(`platform ${platform}: bounds, overlaps, grid positions, wiring`, () => {
      const seed = buildMiniAppSeedsForPlatform(platform).find(
        (s) => s.nameKey === "miniapps.seeds.systemInfo.name",
      )!;
      const panel = seed.panelSize!;
      const ws = seed.widgets;
      for (const w of ws) {
        expect(w.layout.h, `${w.label} min height`).toBeGreaterThanOrEqual(
          MIN_WIDGET_H_BY_KIND[w.kind],
        );
        // GRID_SIZE governs POSITIONS (the editor snaps x/y on drag); its
        // own makeWidget defaults ship 140/180/220 widths, so sizes are not
        // grid-constrained.
        expect(w.layout.x % GRID_SIZE, `${w.label} grid x`).toBe(0);
        expect(w.layout.y % GRID_SIZE, `${w.label} grid y`).toBe(0);
        expect(w.layout.x, `${w.label} left edge`).toBeGreaterThanOrEqual(0);
        expect(w.layout.y, `${w.label} top edge`).toBeGreaterThanOrEqual(0);
        expect(w.layout.x + w.layout.w, `${w.label} right edge`).toBeLessThanOrEqual(
          panel.w,
        );
        expect(w.layout.y + w.layout.h, `${w.label} bottom edge`).toBeLessThanOrEqual(
          panel.h,
        );
      }
      for (let i = 0; i < ws.length; i++) {
        for (let j = i + 1; j < ws.length; j++) {
          const a = ws[i]!.layout;
          const b = ws[j]!.layout;
          const overlap =
            a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
          expect(overlap, `${ws[i].label} vs ${ws[j].label}`).toBe(false);
        }
      }
      // Toggle pause targets: exist, pollable, not the toggle itself.
      for (const w of ws) {
        if (w.kind !== "toggle") continue;
        for (const target of w.pausesPollingOf ?? []) {
          const t = ws.find((x) => x.id === target);
          expect(t, "pause target exists").toBeDefined();
          expect(
            (MINIAPP_POLLABLE_KINDS as readonly string[]).includes(t!.kind),
          ).toBe(true);
        }
      }
      // Numeric threshold variables resolve to a panel value widget.
      for (const w of ws) {
        if (w.kind !== "gauge" && w.kind !== "sparkline") continue;
        for (const t of w.mapping.numericThresholds ?? []) {
          const v = (t.fromVariable ?? "").trim();
          if (v === "") continue;
          expect(
            ws.some(
              (x) =>
                (x.kind === "artifact" ||
                  x.kind === "slider" ||
                  x.kind === "select" ||
                  x.kind === "checklist") &&
                (x as { name: string }).name === v,
            ),
            `fromVariable ${v} resolves`,
          ).toBe(true);
        }
      }
    });
  }
});

describe("buildMiniAppSeedsForPlatform — ru localization", () => {
  const ru = (platform: Platform = "linux") =>
    buildMiniAppSeedsForPlatform(platform, "ru").find(
      (s) => s.nameKey === "miniapps.seeds.systemInfo.name",
    )!;

  it("renders user-facing labels in Russian", () => {
    const ws = ru().widgets;
    const labels = ws.map((w) =>
      w.kind === "text" ? w.content : (w as { label: string }).label,
    );
    expect(labels).toContain("Время работы");
    expect(labels).toContain("Загрузка CPU");
    expect(labels).toContain("Занято памяти");
    expect(labels).toContain("Тренд загрузки CPU");
    expect(labels).toContain("Загрузка RAM");
    expect(labels).toContain("Тренд занятой памяти");
    expect(labels).toContain("Порог оповещения");
    expect(labels).toContain("Диски");
    expect(labels).toContain("Топ-процесс по CPU");
    expect(labels).toContain("Топ-процесс по памяти");
    expect(labels).toContain("Запись лога");
    expect(labels).not.toContain("Детальность отчёта");
    expect(labels).not.toContain("Разделы отчёта");
    expect(labels).not.toContain("Файл отчёта");
    expect(labels).not.toContain("Отчёт о системе");
    // Dynamic hint text keeps the ${threshold} reference.
    const text = ws.find((w): w is Extract<MiniAppWidget, { kind: "text" }> => w.kind === "text")!;
    expect(text.content).toBe("Уведомление при загрузке ≥ ${threshold}%");
    // Table column titles are Russian; column NAMES stay semantic keys.
    const table = ws.find((w): w is Extract<MiniAppWidget, { kind: "table" }> => w.kind === "table")!;
    expect(table.columns.map((c) => c.title)).toEqual([
      "Точка",
      "Размер",
      "Занято",
      "Использование",
    ]);
    expect(table.columns.map((c) => c.name)).toEqual([
      "mount",
      "size",
      "used",
      "pct",
    ]);
  });

  it("keeps SEMANTIC tokens language-neutral (values, matches, onValue, names)", () => {
    const ws = ru().widgets;
    const selects = ws.filter(
      (w): w is Extract<MiniAppWidget, { kind: "select" }> => w.kind === "select",
    );
    expect(selects.map((w) => w.name)).toEqual([
      "topRamCount",
      "topCpuCount",
    ]);
    expect(selects.map((w) => w.defaultValue)).toEqual(["3", "3"]);
    expect(selects[0]?.options.map((o) => o.value)).toEqual(["3", "5", "10"]);
    expect(ws.some((w) => w.kind === "checklist")).toBe(false);
    const statuses = ws.filter(
      (w): w is Extract<MiniAppWidget, { kind: "status" }> =>
        w.kind === "status" && w.notify !== undefined,
    );
    expect(statuses).toHaveLength(2);
    const status = statuses.find((w) => w.label === "Загрузка CPU")!;
    // Mapped rules still MATCH the scripts' raw English echoes...
    expect(status.mapping.rules?.map((r) => r.match)).toEqual(["Normal", "High"]);
    // ...only the DISPLAY labels are Russian.
    expect(status.mapping.rules?.map((r) => r.label)).toEqual(["Норма", "Высокая"]);
    expect(status.notify?.rules).toEqual([{ match: "High" }]);
    const memoryStatus = statuses.find((w) => w.label === "Загрузка RAM")!;
    expect(memoryStatus.mapping.rules?.map((r) => r.match)).toEqual([
      "Normal",
      "High",
    ]);
    expect(memoryStatus.mapping.rules?.map((r) => r.label)).toEqual([
      "Норма",
      "Высокая",
    ]);
    expect(memoryStatus.notify?.body).toContain("${threshold}");
    const toggle = ws.find((w): w is Extract<MiniAppWidget, { kind: "toggle" }> => w.kind === "toggle")!;
    expect(toggle.status?.onValue).toBe("Recording");
    // CPU, memory, and connectivity logs are all pause targets now.
    expect(toggle.pausesPollingOf).toHaveLength(3);
    const slider = ws.find((w): w is Extract<MiniAppWidget, { kind: "slider" }> => w.kind === "slider")!;
    expect(slider.name).toBe("threshold");
    expect(ws.some((w) => w.kind === "artifact")).toBe(false);
  });

  it("wires process logs to their top-count variables", () => {
    const seed = buildMiniAppSeedsForPlatform("linux", "ru").find(
      (s) => s.nameKey === "miniapps.seeds.systemInfo.name",
    )!;
    const cpuLog = seed.widgets.find(
      (w) => w.kind === "log-viewer" && w.label === "Топ-процесс по CPU",
    )!;
    const memoryLog = seed.widgets.find(
      (w) => w.kind === "log-viewer" && w.label === "Топ-процесс по памяти",
    )!;

    const cpuScript =
      cpuLog.kind === "log-viewer" && cpuLog.source.kind === "inline"
        ? cpuLog.source.script
        : "";
    const memoryScript =
      memoryLog.kind === "log-viewer" && memoryLog.source.kind === "inline"
        ? memoryLog.source.script
        : "";
    expect(cpuScript).toContain("${topCpuCount}");
    expect(memoryScript).toContain("${topRamCount}");
  });

  it("defaults to English when no language is passed", () => {
    const ws = buildMiniAppSeedsForPlatform("linux").find(
      (s) => s.nameKey === "miniapps.seeds.systemInfo.name",
    )!.widgets;
    expect(ws.some((w) => (w as { label: string }).label === "Uptime")).toBe(true);
    expect(
      ws.some((w) => (w as { label: string }).label === "Время работы"),
    ).toBe(false);
  });

  it("gives RAM full-width stacked output and keeps Disks focused", () => {
    const seed = ru();
    const tabs = seed.tabs ?? [];
    const ramTab = tabs.find((tab) => tab.label === "RAM");
    expect(ramTab).toBeDefined();
    if (ramTab === undefined) return;
    const ramLayouts = seed.tabLayouts?.[ramTab.id] ?? {};
    const trend = seed.widgets.find(
      (w) => w.label === "Тренд занятой памяти",
    )!;
    const log = seed.widgets.find((w) => w.label === "Топ-процесс по памяти")!;
    const count = seed.widgets.find(
      (w) => w.kind === "select" && w.label === "Топ процессов RAM",
    )!;
    const trendLayout = ramLayouts[trend.id]!;
    const logLayout = ramLayouts[log.id]!;
    const countLayout = ramLayouts[count.id]!;
    expect(trendLayout.x).toBe(16);
    expect(trendLayout.w).toBe(368);
    expect(logLayout.x).toBe(16);
    expect(logLayout.w).toBe(368);
    expect(countLayout.y).toBe(trendLayout.y + trendLayout.h);
    expect(logLayout.y).toBe(countLayout.y + countLayout.h + 8);
    expect(seed.tabPanelSizes?.[ramTab.id]).toEqual({ w: 400, h: 344 });

    const diskTab = tabs.find((tab) => tab.label === "Диски");
    expect(diskTab).toBeDefined();
    if (diskTab === undefined) return;
    const diskIds = Object.entries(seed.widgetTabs ?? {})
      .filter(([, tabId]) => tabId === diskTab.id)
      .map(([widgetId]) => widgetId);
    const diskWidgets = seed.widgets.filter((w) => diskIds.includes(w.id));
    expect(diskWidgets.map((w) => w.kind)).toEqual(["table"]);
    expect(tabs.map((tab) => tab.label)).toEqual([
      "CPU",
      "RAM",
      "Сеть",
      "Диски",
    ]);
  });
});
