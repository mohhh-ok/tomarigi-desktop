// A new comment made by dropping one of the report's media on a part with no comment (docs/design/reports.md "A new
// comment where none is"): its quote, the line the box is placed by when the part is too tall, and the order marks are
// made in. The part's range and its lines need a DOM and are checked in tools/report-media-drag-check.mjs
import { describe, expect, test } from "bun:test";
import { anchorRect, lineAt, partQuote } from "../src/lib/report-part.ts";
import { markOrder } from "../src/lib/report-marks.ts";

const shown = (alt: string) => `[${alt}]`;

describe("the quote of a new comment on a part", () => {
  test("the part's text, whitespace made one space, as a selection's", () => {
    expect(partQuote("  Run it\n  twice\t", [], shown)).toBe("Run it twice");
    // A player's line: the tab's name is its text
    expect(partQuote("demo.mp4", [{ alt: "demo", name: "demo.mp4" }], shown)).toBe("demo.mp4");
  });

  test("an image alone in its line: its alt as the window shows it, else its file's name", () => {
    expect(partQuote("", [{ alt: "chart", name: "chart.png" }], shown)).toBe("[chart]");
    expect(partQuote(" \n", [{ alt: "  ", name: "1.png" }], shown)).toBe("1.png");
    expect(partQuote("", [{ alt: "a", name: "a.png" }, { alt: "", name: "b.png" }], shown)).toBe("[a] b.png");
    expect(partQuote("", [], shown)).toBe("");
  });
});

describe("where the box of a new comment is placed", () => {
  const area = { top: 0, bottom: 600, left: 0, right: 800 };
  const line = { top: 300, bottom: 320, left: 40, right: 400 };

  test("by the whole part when the box fits under or over it", () => {
    const part = { top: 100, bottom: 200, left: 40, right: 700 };
    expect(anchorRect(part, line, area, 120)).toBe(part);
  });

  test("by the line dropped on when the part is too tall for the box on either side", () => {
    const tall = { top: 20, bottom: 580, left: 40, right: 700 };
    expect(anchorRect(tall, line, area, 120)).toBe(line);
  });

  test("the line under the pointer, or a line's height at it where no line is (an image)", () => {
    const rects = [
      { top: 100, bottom: 120, left: 0, right: 300 },
      { top: 120, bottom: 140, left: 0, right: 200 },
    ];
    expect(lineAt(rects, 50, 130)).toBe(rects[1]);
    expect(lineAt(rects, 50, 400)).toEqual({ top: 390, bottom: 410, left: 50, right: 50 });
    expect(lineAt([], 10, 30, 16)).toEqual({ top: 22, bottom: 38, left: 10, right: 10 });
  });
});

describe("the order comments are marked in", () => {
  test("longer quotes first, so a few words commented on stay the inner mark under a whole part's comment", () => {
    const words = { id: "w", quote: "cold cache" };
    const part = { id: "p", quote: "The scan took 2.4 s with a cold cache." };
    expect(markOrder([words, part]).map((c) => c.id)).toEqual(["p", "w"]);
    expect(markOrder([part, words]).map((c) => c.id)).toEqual(["p", "w"]);
  });
});
