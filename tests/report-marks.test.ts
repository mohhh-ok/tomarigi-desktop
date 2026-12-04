// Where a comment's text is marked in the report (docs/design/reports.md R6; src/lib/report-marks.ts)
import { describe, expect, test } from "bun:test";
import { mediaIndexOf, mediaRefsOf, piecesOf, quoteSpan, savedMediaRefs } from "../src/lib/report-marks.ts";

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

describe("media a comment on a line of media alone is marked on", () => {
  test("a media fetched from the network later, before the commented one, doesn't move its mark", () => {
    const before = ["1.png", "2.png"];
    const refs = mediaRefsOf(before, [1]);
    const after = ["1.png", "3.png", "2.png"];
    expect(refs.map((r) => mediaIndexOf(after, r))).toEqual([2]);
  });

  test("the same file twice in the report: the one commented on, not the first", () => {
    const files = ["1.png", "2.png", "1.png"];
    const refs = mediaRefsOf(files, [2]);
    expect(refs).toEqual([{ file: "1.png", nth: 1 }]);
    expect(mediaIndexOf(["0.png", ...files], refs[0])).toEqual(3);
  });

  test("a media no longer in the report is not found", () => {
    expect(mediaIndexOf(["1.png"], { file: "2.png", nth: 0 })).toEqual(-1);
    expect(mediaIndexOf(["1.png"], { file: "1.png", nth: 1 })).toEqual(-1);
  });

  test("a draft saved with places (numbers) marks nothing", () => {
    expect(savedMediaRefs([0, 2])).toEqual([]);
    expect(savedMediaRefs(undefined)).toEqual([]);
    expect(savedMediaRefs([{ file: "1.png", nth: 0 }, 3])).toEqual([{ file: "1.png", nth: 0 }]);
  });
});

describe("a comment on a plain URL's text (R13)", () => {
  // The article's text nodes for 「見る: https://example.com/aを開く」, the URL being the text inside its <a>
  const nodes = [
    { start: 0, text: "見る: " },
    { start: 4, text: "https://example.com/a" },
    { start: 25, text: "を開く" },
  ];
  const text = nodes.map((n) => n.text).join("");

  test("the URL alone is found and covers the link's text", () => {
    const span = quoteSpan(text, 4, "https://example.com/a");
    expect(span).toEqual({ start: 4, end: 25 });
    expect(piecesOf(nodes, span!)).toEqual([[1, 0, 21]]);
  });
  test("a quote across the link and the words around it is marked in each piece", () => {
    const span = quoteSpan(text, 0, "見る: https://example.com/aを開く");
    expect(piecesOf(nodes, span!)).toEqual([
      [0, 0, 4],
      [1, 0, 21],
      [2, 0, 3],
    ]);
  });
});
