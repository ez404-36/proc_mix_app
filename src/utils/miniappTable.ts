// Table-widget row parser.
//
// A `table` widget polls the same headless status probe as the status /
// gauge widgets (`run_miniapp_status_probe`), but instead of a single
// scalar it expects MULTI-LINE output: every line becomes one table row,
// and each configured column picks its cell out of the line by index.
//
// The parser is deliberately pure and React-free (unit-testable surface,
// same convention as `applyStatusMapping`); the renderer
// (`MiniAppWidget.tsx`) owns the display concerns.

/** Hard cap on rendered rows. The status probe itself already bounds its
 *  stdout tail, but a wide probe output can still carry thousands of lines —
 *  the renderer must never mount an unbounded list (no virtualization: the
 *  cap keeps the DOM small instead). Mirrors the probe's own line budget
 *  scale; see `miniappTable.test.ts`. */
export const TABLE_MAX_ROWS = 200;

/** Shape of one parsed row: cell values keyed by column `name`. The keys
 *  become the `row.<name>` variable values of the widget's row actions. */
export type TableRowValues = Record<string, string>;

/** The slice of `MiniAppTableColumn` the parser needs. */
export interface TableColumnSource {
  name: string;
  index: number;
}

/**
 * Turn a probe's raw output into table rows.
 *
 * - The output is split into lines (CR/LF-tolerant); blank lines are
 *   skipped — a trailing newline must not produce an empty row.
 * - Every line is split into cells: by `delimiter` when it is a non-empty
 *   string (verbatim `String.split` — repeated separators produce empty
 *   cells, which is what a delimited format means), otherwise by
 *   whitespace runs on the TRIMMED line (so leading/trailing alignment
 *   padding cannot create phantom first/last cells).
 * - A line where any configured `index` has no cell is SKIPPED, not
 *   rendered with holes — a partial row (a header line, a summary footer,
 *   a wrapped entry) would read as corrupted data rather than as an
 *   informative short line.
 * - The result is capped at {@link TABLE_MAX_ROWS} rows, first-come.
 *
 * A non-string raw value (no probe output yet, or a JSON object from a
 * future source variant) yields no rows — the renderer shows an empty
 * table instead of guessing at a stringification.
 */
export function parseTableRows(
  raw: unknown,
  columns: ReadonlyArray<TableColumnSource>,
  delimiter?: string,
): TableRowValues[] {
  if (typeof raw !== "string" || columns.length === 0) return [];
  const splitOnWhitespace = delimiter === undefined || delimiter === "";
  const rows: TableRowValues[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (rows.length >= TABLE_MAX_ROWS) break;
    if (line.trim() === "") continue;
    const cells = splitOnWhitespace
      ? line.trim().split(/\s+/)
      : line.split(delimiter);
    const values: TableRowValues = {};
    let complete = true;
    for (const column of columns) {
      const cell = cells[column.index];
      if (cell === undefined) {
        complete = false;
        break;
      }
      values[column.name] = cell;
    }
    if (!complete) continue;
    rows.push(values);
  }
  return rows;
}
