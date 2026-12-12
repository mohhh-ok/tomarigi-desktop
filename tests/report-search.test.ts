// Searching the report's text: folding, matching, the map back to the text nodes, moving through the matches
// (docs/design/reports.md "Keyboard shortcuts (R20)", Searching)
import { describe, expect, test } from "bun:test";
import { findAll, foldQuery, matchFrom, matchSpan, searchIndex, stepMatch, type SearchPiece } from "../src/lib/report-search.ts";

const one = (text: string): SearchPiece[] => [{ text, block: 0 }];
const count = (pieces: SearchPiece[], q: string) => findAll(searchIndex(pieces), q).length;
/** The text each match covers, read back from the pieces */
const found = (pieces: SearchPiece[], q: string) => {
  const index = searchIndex(pieces);
  return findAll(index, q).map((m) => {
    const s = matchSpan(index, m);
    if (s.startPiece === s.endPiece) return pieces[s.startPiece].text.slice(s.startOffset, s.endOffset);
    return (
      pieces[s.startPiece].text.slice(s.startOffset) +
      pieces.slice(s.startPiece + 1, s.endPiece).map((p) => p.text).join("") +
      pieces[s.endPiece].text.slice(0, s.endOffset)
    );
  });
};

describe("what counts as the same", () => {
  test.each([
    ["ＡＢＣ１２３ を見る", "abc123", ["ＡＢＣ１２３"]],
    ["The Report", "report", ["Report"]],
    ["REPORT", "Report", ["REPORT"]],
    ["abc", "ＡＢＣ", ["abc"]],
    ["ｶﾀｶﾅ と カタカナ", "カタカナ", ["ｶﾀｶﾅ", "カタカナ"]],
    ["ｶﾞｲﾄﾞ と ガイド", "ガイド", ["ｶﾞｲﾄﾞ", "ガイド"]],
    ["ガイド", "ｶﾞｲﾄﾞ", ["ガイド"]],
    ["ﾊﾟﾝ", "パン", ["ﾊﾟﾝ"]],
    ["全角　スペース", "全角 スペース", ["全角　スペース"]],
  ])("%s with %s", (text, q, want) => {
    expect(found(one(text), q)).toEqual(want);
  });

  test("hiragana and katakana are apart", () => {
    expect(count(one("カタカナ"), "かたかな")).toBe(0);
    expect(count(one("かたかな"), "カタカナ")).toBe(0);
  });

  test("other compatibility forms stay as they are", () => {
    expect(count(one("①"), "1")).toBe(0);
    expect(count(one("㌔"), "キロ")).toBe(0);
  });
});

describe("matching", () => {
  test("across a bold word's two nodes in one block", () => {
    expect(found([{ text: "a bo", block: 1 }, { text: "ld", block: 1 }, { text: " word", block: 1 }], "bold w")).toEqual(["bold w"]);
  });

  test("never across two blocks (paragraphs, table cells)", () => {
    expect(count([{ text: "end", block: 1 }, { text: "start", block: 2 }], "endstart")).toBe(0);
    expect(count([{ text: "end ", block: 1 }, { text: " start", block: 2 }], "end start")).toBe(0);
  });

  test("a run of whitespace counts as one space", () => {
    expect(found(one("a  b"), "a b")).toEqual(["a  b"]);
    expect(found(one("a\nb"), "a b")).toEqual(["a\nb"]);
    expect(found(one("a b"), "a   b")).toEqual(["a b"]);
    expect(found([{ text: "a ", block: 1 }, { text: " b", block: 1 }], "a b")).toEqual(["a  b"]);
  });

  test("not overlapping, from the start", () => {
    expect(count(one("aaa"), "aa")).toBe(1);
    expect(count(one("aaaa"), "aa")).toBe(2);
  });

  test("an empty or spaces-only query matches nothing", () => {
    expect(count(one("a b"), "")).toBe(0);
    expect(count(one("a b"), "   ")).toBe(0);
    expect(foldQuery("　")).toBe("");
  });

  test("a character outside the BMP keeps its two code units", () => {
    expect(found(one("x😀y😀"), "😀y")).toEqual(["😀y"]);
  });
});

describe("the map back", () => {
  test("a match ending at a piece's end ends in that piece", () => {
    const index = searchIndex([{ text: "ab", block: 1 }, { text: "cd", block: 1 }]);
    const [m] = findAll(index, "ab");
    expect(matchSpan(index, m)).toEqual({ startPiece: 0, startOffset: 0, endPiece: 0, endOffset: 2 });
    const [n] = findAll(index, "cd");
    expect(matchSpan(index, n)).toEqual({ startPiece: 1, startOffset: 0, endPiece: 1, endOffset: 2 });
  });
});

describe("moving through the matches", () => {
  test("wraps round at the ends", () => {
    expect(stepMatch(0, 1, 3)).toBe(1);
    expect(stepMatch(2, 1, 3)).toBe(0);
    expect(stepMatch(0, -1, 3)).toBe(2);
    expect(stepMatch(-1, 1, 3)).toBe(0);
    expect(stepMatch(-1, -1, 3)).toBe(2);
    expect(stepMatch(0, 1, 0)).toBe(-1);
  });

  test("the first at or after a place, else the first", () => {
    const ms = [{ start: 2, end: 3 }, { start: 8, end: 9 }];
    expect(matchFrom(ms, 0)).toBe(0);
    expect(matchFrom(ms, 3)).toBe(1);
    expect(matchFrom(ms, 9)).toBe(0);
    expect(matchFrom([], 0)).toBe(-1);
  });
});
