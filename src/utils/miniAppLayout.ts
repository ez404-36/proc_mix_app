import type { MiniAppWidget } from "../types";

/** Widget-kind catalogue and the shared grid/layout floors for the mini-app
 * editor and the seed templates. Lives in utils — NOT the editor component
 * dir — so stores (and their tests) can consume it without breaking the
 * stores-not-from-components dependency rule. */

export const WIDGET_KINDS: readonly MiniAppWidget["kind"][] = [
  "button",
  "toggle",
  "status",
  "artifact",
  "text",
  "slider",
  "select",
  "checklist",
  "gauge",
  "sparkline",
  "table",
  "log-viewer",
  "link",
];

export const GRID_SIZE = 8;
export const MIN_WIDGET_H = 40;
export const MIN_WIDGET_W = 48;
export const MIN_WIDGET_H_BY_KIND: Record<MiniAppWidget["kind"], number> = {
  button: 56,
  toggle: 56,
  status: MIN_WIDGET_H,
  artifact: MIN_WIDGET_H,
  text: MIN_WIDGET_H,
  slider: 48,
  select: 48,
  checklist: 56,
  gauge: 64,
  sparkline: 64,
  // Label + column headers + ~2 compact rows; the table body scrolls.
  table: 96,
  // Label + the scrollable log body (which owns the remaining height); the
  // same reasoning as the table floor.
  "log-viewer": 96,
  link: MIN_WIDGET_H,
};
