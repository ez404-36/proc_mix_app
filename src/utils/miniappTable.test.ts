import { describe, expect, it } from "vitest";

import { parseTableRows, TABLE_MAX_ROWS } from "./miniappTable";

const COLUMNS = [
  { name: "pid", index: 0 },
  { name: "name", index: 1 },
];

describe("parseTableRows", () => {
  it("parses whitespace-delimited lines into column-keyed rows", () => {
    const rows = parseTableRows("123 firefox\n456 chrome", COLUMNS);
    expect(rows).toEqual([
      { pid: "123", name: "firefox" },
      { pid: "456", name: "chrome" },
    ]);
  });

  it("splits on a configured delimiter verbatim", () => {
    const rows = parseTableRows(
      "123 | firefox\n456 | chrome",
      COLUMNS,
      " | ",
    );
    expect(rows).toEqual([
      { pid: "123", name: "firefox" },
      { pid: "456", name: "chrome" },
    ]);
  });

  it("treats an empty delimiter as whitespace mode", () => {
    const rows = parseTableRows("a  b   c", [{ name: "x", index: 2 }], "");
    expect(rows).toEqual([{ x: "c" }]);
  });

  it("skips lines whose cells do not cover every column index", () => {
    const rows = parseTableRows(
      "header-only\n123 firefox\n\nshort",
      COLUMNS,
    );
    expect(rows).toEqual([{ pid: "123", name: "firefox" }]);
  });

  it("skips blank lines and tolerates CRLF output", () => {
    const rows = parseTableRows("\r\n1 a\r\n\r\n2 b\r\n", COLUMNS);
    expect(rows).toEqual([
      { pid: "1", name: "a" },
      { pid: "2", name: "b" },
    ]);
  });

  it("caps the row list at TABLE_MAX_ROWS", () => {
    const output = Array.from(
      { length: TABLE_MAX_ROWS + 50 },
      (_, i) => `${i} name-${i}`,
    ).join("\n");
    const rows = parseTableRows(output, COLUMNS);
    expect(rows).toHaveLength(TABLE_MAX_ROWS);
  });

  it("yields no rows for a non-string probe value or no columns", () => {
    expect(parseTableRows(undefined, COLUMNS)).toEqual([]);
    expect(parseTableRows({ pid: 1 }, COLUMNS)).toEqual([]);
    expect(parseTableRows("1 a", [])).toEqual([]);
  });
});
