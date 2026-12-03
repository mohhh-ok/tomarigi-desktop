// Where a comment's text is marked in the report (docs/design/reports.md R6; src/lib/report-marks.ts)
import { describe, expect, test } from "bun:test";
import { piecesOf, quoteSpan } from "../src/lib/report-marks.ts";

describe("quoteSpan", () => {
  const text = "Results\n\ncold\n2.4 s\n40\nwarm\n0.3 s\n40\n";

  test.each([
    ["at its order", "2.4 s", text.indexOf("2.4"), { start: 14, end: 19 }],
    ["whitespace leading the selection skipped", "2.4 s", text.indexOf("2.4") - 1, { start: 14, end: 19 }],
    ["across table cells: a space in the quote takes the newlines between them", "cold 2.4 s 40", text.indexOf("cold"), { start: 9, end: 22 }],
    ["order off: found where it is", "warm", 0, { start: 23, end: 27 }],
    ["the same text twice: the one at its order", "40", text.lastIndexOf("40"), { start: 34, end: 36 }],
  ] as const)("%s", (_, quote, order, want) => {
    expect(quoteSpan(text, order, quote)).toEqual(want);
  });

  test("a quote not in the report, or empty, is not marked", () => {
    expect(quoteSpan(text, 0, "hot")).toBeUndefined();
    expect(quoteSpan(text, 0, "")).toBeUndefined();
  });
});

describe("piecesOf", () => {
  const nodes = [
    { start: 0, text: "cold" },
    { start: 4, text: "\n" },
    { start: 5, text: "2.4 s" },
  ];

  test("a span across nodes is cut at each node; a whitespace-only piece (between table cells) is left out", () => {
    expect(piecesOf(nodes, { start: 2, end: 8 })).toEqual([
      [0, 2, 4],
      [2, 0, 3],
    ]);
  });

  test("a span inside one node", () => {
    expect(piecesOf(nodes, { start: 5, end: 8 })).toEqual([[2, 0, 3]]);
  });
});
