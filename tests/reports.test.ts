// Reports (docs/design/reports.md "Detailed design"): the concierge's lines, and where a comment's text is in the Markdown
import { describe, expect, test } from "bun:test";
import {
  confirmsByEnter,
  noteKey,
  copyAllText,
  narrowToQuote,
  reportLines,
  reportOwner,
  sentResult,
  showsSelectHint,
  keepsComment,
  type ReportDraft,
  type ReportEntry,
} from "../src/lib/reports.ts";
import type { SessionView } from "../src/lib/session-types.ts";
import { sessionsForReports } from "../src/lib/sessions-for-reports.ts";
import { renderReport } from "../src/lib/report-markdown.ts";
import { boxPlace, copyPlace, seenLine } from "../src/lib/report-box.ts";

const view = (id: string, project: string, patch: Partial<SessionView> = {}): SessionView => ({
  id,
  project,
  slug: "s",
  state: "working",
  sinceMs: 0,
  ...patch,
});

const sessionsOf = (views: SessionView[]) => sessionsForReports(views, []);

describe("whose report it is", () => {
  const claudeId = "11111111-2222-3333-4444-555555555555";
  const parent = view(`root/-w-app/${claudeId}.jsonl`, "app", {
    chicks: [{ id: `root/-w-app/${claudeId}.jsonl/agent-abc.jsonl`, name: "measure scan", state: "working", sinceMs: 0 }],
  });
  const codexThread = "01a23a6c-a596-7b30-920b-26e3a0807b58";
  const codex = view(`root/codex/2026/12/03/rollout-2026-12-03T14-42-08-${codexThread}.jsonl`, "tool", {
    slug: "codex:/w/tool",
  });
  const base = { ...report("x", 1), cwd: "/w/somewhere" };
  test("the bird of its session", () => {
    expect(reportOwner({ ...base, sessionId: claudeId }, sessionsOf([codex, parent]))).toEqual({ name: "app", viewId: parent.id });
  });
  test("a chick found in the session's subagents", () => {
    expect(reportOwner({ ...base, sessionId: claudeId, chickFile: "agent-abc.jsonl" }, sessionsOf([parent]))).toEqual({
      name: "measure scan",
      viewId: `${parent.id}/agent-abc.jsonl`,
    });
  });
  test("a chick not on screen: the parent", () => {
    expect(reportOwner({ ...base, sessionId: claudeId, chickFile: "agent-zzz.jsonl" }, sessionsOf([parent])).name).toBe("app");
  });
  test("Codex, by the thread id in the rollout's name", () => {
    expect(reportOwner({ ...base, agent: "codex", sessionId: codexThread }, sessionsOf([parent, codex])).name).toBe("tool");
  });
  test("a Claude Code id doesn't match a Codex bird", () => {
    expect(reportOwner({ ...base, agent: "claude", sessionId: codexThread }, sessionsOf([codex])).name).toBe("somewhere");
  });
  test("no bird: the folder it was sent from", () => {
    expect(reportOwner({ ...base, sessionId: "nobody" }, sessionsOf([parent]))).toEqual({ name: "somewhere" });
  });
});

describe("what the agent gets", () => {
  const draft: ReportDraft = {
    comments: [
      { id: "2", quote: "2.4 s", comment: "Too slow?", heading: "## Results", startLine: 10, endLine: 10, order: 20 },
      { id: "1", quote: "cold 2.4 s warm", comment: "Across cells", heading: "## Results", order: 10 },
    ],
    note: "Looks good",
  };
  test("comments in report order, lines only when known", () => {
    expect(sentResult("Speed", "r.md", draft)).toEqual({
      status: "sent",
      title: "Speed",
      file: "r.md",
      comments: [
        { quote: "cold 2.4 s warm", comment: "Across cells", heading: "## Results" },
        { quote: "2.4 s", comment: "Too slow?", heading: "## Results", startLine: 10, endLine: 10 },
      ],
      note: "Looks good",
    });
  });
  test("copy all: quotes, comments and the note as Markdown", () => {
    expect(copyAllText("Speed", draft)).toBe(
      "# Speed\n\n> cold 2.4 s warm\n\nAcross cells\n\n> 2.4 s (L10)\n\nToo slow?\n\nLooks good",
    );
  });
});

const report = (id: string, sentAt: number): ReportEntry => ({
  id,
  agent: "claude",
  sessionId: `s-${id}`,
  cwd: `/w/${id}`,
  source: `${id}.md`,
  title: id,
  sentAt,
  withdrawn: false,
});

describe("the concierge's report lines", () => {
  test("none: no lines and nothing more", () => {
    expect(reportLines([], 3)).toEqual({ shown: [], more: 0 });
  });
  test("newest first", () => {
    const { shown } = reportLines([report("a", 1), report("b", 3), report("c", 2)], 3);
    expect(shown.map((r) => r.id)).toEqual(["b", "c", "a"]);
  });
  test("the Garden: 5 reports are 3 lines and 2 more", () => {
    const five = [1, 2, 3, 4, 5].map((n) => report(`r${n}`, n));
    const { shown, more } = reportLines(five, 3);
    expect(shown.map((r) => r.id)).toEqual(["r5", "r4", "r3"]);
    expect(more).toBe(2);
  });
  test("the Concierge tab: every line", () => {
    const five = [1, 2, 3, 4, 5].map((n) => report(`r${n}`, n));
    expect(reportLines(five, Infinity)).toEqual({ shown: five.slice().reverse(), more: 0 });
  });
  test("a withdrawn report has no line", () => {
    const { shown } = reportLines([report("a", 1), { ...report("b", 2), withdrawn: true }], 3);
    expect(shown.map((r) => r.id)).toEqual(["a"]);
  });
});

const md = [
  "# Speed of the scan", // 1
  "", // 2
  "The scan takes **2.4 s** on 40 sessions,", // 3
  "most of it in reading tails.", // 4
  "", // 5
  "## Results", // 6
  "", // 7
  "| Case | Time |", // 8
  "| --- | --- |", // 9
  "| cold | 2.4 s |", // 10
  "| warm | 0.3 s |", // 11
  "", // 12
  "- read the tail once", // 13
  "- keep the [cache](https://example.com) warm", // 14
  "", // 15
  "```", // 16
  "scan()", // 17
  "```", // 18
].join("\n");

describe("Enter finishes a comment", () => {
  const key = (key: string, shiftKey = false, nativeEvent: { isComposing?: boolean; keyCode?: number } = { keyCode: 13 }) => ({
    key,
    shiftKey,
    nativeEvent,
  });
  test("Enter finishes it", () => expect(confirmsByEnter(key("Enter"))).toBe(true));
  test("Shift+Enter is a new line", () => expect(confirmsByEnter(key("Enter", true))).toBe(false));
  test("Enter confirming the IME's conversion doesn't (Chromium: isComposing)", () =>
    expect(confirmsByEnter(key("Enter", false, { isComposing: true, keyCode: 229 }))).toBe(false));
  test("nor in WebKit (isComposing false, keyCode 229)", () =>
    expect(confirmsByEnter(key("Enter", false, { isComposing: false, keyCode: 229 }))).toBe(false));
  test("other keys don't", () => expect(confirmsByEnter(key("a"))).toBe(false));
});

describe("Enter in the note sends to the AI", () => {
  const key = (key: string, shiftKey = false, nativeEvent: { isComposing?: boolean; keyCode?: number } = { keyCode: 13 }) => ({
    key,
    shiftKey,
    nativeEvent,
  });
  const cases: [string, ReturnType<typeof key>, boolean, "send" | "nothing" | "type"][] = [
    ["Enter, can send", key("Enter"), true, "send"],
    ["Enter, can't send (nothing written, or copying)", key("Enter"), false, "nothing"],
    ["Shift+Enter is a new line", key("Enter", true), true, "type"],
    ["Enter confirming the IME (Chromium)", key("Enter", false, { isComposing: true, keyCode: 229 }), true, "type"],
    ["Enter confirming the IME (WebKit)", key("Enter", false, { isComposing: false, keyCode: 229 }), true, "type"],
    ["another key", key("a"), true, "type"],
  ];
  for (const [name, e, canSend, does] of cases) test(name, () => expect(noteKey(e, canSend)).toBe(does));
});

describe("laying out a report", () => {
  const html = renderReport(
    ["# T", "", "<script>alert(1)</script> <img src=x>", "", "![chart](https://example.com/c.png)", "", "| a |", "| - |", "| b |"].join("\n"),
  );
  test("raw HTML is text, never markup", () => {
    expect(html).not.toContain("<script");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<img");
  });
  test("an image is its alt text: nothing is loaded", () => {
    expect(html).not.toContain("example.com/c.png");
    expect(html).toContain('class="report-image-alt"');
  });
  test("blocks and table rows carry their source lines", () => {
    expect(html).toContain('<h1 data-lines="1 1">');
    expect(html).toContain('<tr data-lines="9 9">');
  });
});

describe("where a comment's text is", () => {
  const cases: [string, { start: number; end: number }, string, { start: number; end: number }][] = [
    ["a heading", { start: 6, end: 6 }, "Results", { start: 6, end: 6 }],
    ["a table cell", { start: 10, end: 10 }, "2.4 s", { start: 10, end: 10 }],
    ["a list item with a link", { start: 14, end: 14 }, "keep the cache warm", { start: 14, end: 14 }],
    ["bold text in a paragraph over lines", { start: 3, end: 4 }, "2.4 s", { start: 3, end: 3 }],
    ["a paragraph's second line", { start: 3, end: 4 }, "reading tails", { start: 4, end: 4 }],
    ["across a paragraph's lines", { start: 3, end: 4 }, "40 sessions, most of it", { start: 3, end: 4 }],
    ["code", { start: 16, end: 18 }, "scan()", { start: 17, end: 17 }],
    ["text not found keeps the block", { start: 13, end: 14 }, "nothing like this", { start: 13, end: 14 }],
  ];
  for (const [name, block, quote, want] of cases) {
    test(name, () => {
      expect(narrowToQuote(md.split("\n"), block, quote)).toEqual(want);
    });
  }
});

// R6: the line on how to comment shows while the list has no comment, and leaves once the box by a selection opens
describe("showsSelectHint", () => {
  const cases: [string, { id: string }[], boolean, boolean][] = [
    ["a report opened with no comments", [], false, true],
    ["the box opened on the first selection", [], true, false],
    ["the box with something written (in the draft)", [{ id: "a" }], true, false],
    ["a draft brought back with a comment", [{ id: "a" }], false, false],
    ["the box closed with nothing kept", [], false, true],
    ["the last comment deleted", [], false, true],
  ];
  for (const [name, comments, boxOpen, want] of cases) {
    test(name, () => {
      expect(showsSelectHint(comments, boxOpen)).toBe(want);
    });
  }
});

// R6: a comment whose writing ends stays only with something in it, an attachment still copying included
describe("keepsComment", () => {
  const att = { id: "a.png", name: "a.png", bytes: 1 };
  const cases: [string, { comment: string; attachments?: (typeof att)[] }, number, boolean][] = [
    ["nothing written", { comment: "" }, 0, false],
    ["only spaces and new lines", { comment: "  \n " }, 0, false],
    ["text", { comment: "why?" }, 0, true],
    ["an attachment only", { comment: "", attachments: [att] }, 0, true],
    ["an attachment still copying only", { comment: "" }, 1, true],
  ];
  for (const [name, c, copying, want] of cases) {
    test(name, () => {
      expect(keepsComment(c, copying)).toBe(want);
    });
  }
});

// R6: the box goes under the selection if it fits, else above, never over it; inside the area by 8 px
describe("boxPlace", () => {
  const area = { top: 0, bottom: 700, left: 0, right: 900 };
  const sel = (top: number, bottom: number, left = 100) => ({ top, bottom, left, right: left + 50 });
  // The Copy button by the selection's last line, which the box keeps 12 px clear of
  const copy = (top: number, bottom: number) => ({ top, bottom, left: 160, right: 230 });
  type Case = [string, ReturnType<typeof sel>, typeof area, number, ReturnType<typeof copy> | undefined, Partial<ReturnType<typeof boxPlace>>];
  const cases: Case[] = [
    ["room below", sel(100, 120), area, 150, undefined, { top: 126, left: 100, width: 340, side: "below", scroll: false }],
    ["no room below, room above", sel(600, 620), area, 150, undefined, { top: 444, side: "above", scroll: false }],
    ["room on neither side", sel(100, 650), area, 150, undefined, { top: 656, side: "below", scroll: true }],
    ["at the right edge: moved left to stay 8 px inside", sel(100, 120, 800), area, 150, undefined, { left: 552 }],
    ["left of the area: kept 8 px inside", sel(100, 120, -20), area, 150, undefined, { left: 8 }],
    ["a narrow area: the width shrinks", sel(100, 120, 10), { ...area, right: 300 }, 150, undefined, { left: 8, width: 284 }],
    ["fits below with 8 px to spare", sel(100, 120), area, 566, undefined, { side: "below", scroll: false }],
    ["the band at the bottom (narrow) takes the room below", sel(400, 420), { ...area, bottom: 500 }, 150, undefined, { side: "above", top: 244 }],
    ["below, 12 px under Copy when it reaches lower than the gap", sel(100, 120), area, 150, copy(104, 128), { top: 140, side: "below", scroll: false }],
    ["below, Copy within the gap moves nothing", sel(100, 120), area, 150, copy(102, 112), { top: 126 }],
    ["Copy's room counts below: it fits without Copy, not with it, so scrolled", sel(100, 530), area, 150, copy(518, 542), { top: 554, side: "below", scroll: true }],
    ["above, 12 px over Copy when it reaches higher than the gap", sel(600, 620), area, 150, copy(590, 614), { top: 428, side: "above" }],
    ["above with Copy, judged with it: 8 px from the area's top would be broken, so below and scrolled", sel(170, 690), area, 150, copy(166, 190), { side: "below", scroll: true }],
  ];
  for (const [name, s, a, h, avoid, want] of cases) {
    test(name, () => {
      expect(boxPlace(s, a, h, avoid)).toMatchObject(want);
    });
  }
});

// R6: Copy sits 6 px right of the selection's last line, centred on it, or left of that line when the right has no room
// (judged at 120 px at least, so the longer label after a press doesn't change sides)
describe("copyPlace", () => {
  const area = { top: 0, bottom: 700, left: 0, right: 900 };
  const last = (left: number, right: number) => ({ top: 100, bottom: 120, left, right });
  test("room on the right", () => expect(copyPlace(last(100, 300), area, 70, 24)).toEqual({ side: "right", top: 98, bottom: 122, left: 306, right: 376 }));
  test("no room on the right: left of the line", () => expect(copyPlace(last(140, 800), area, 70, 24)).toMatchObject({ top: 98, left: 64, right: 134 }));
  test("a narrow button still needs 120 px on the right", () => expect(copyPlace(last(100, 770), area, 70, 24)).toMatchObject({ left: 776 }));
  test("one px less and it goes left", () => expect(copyPlace(last(140, 771), area, 70, 24)).toMatchObject({ left: 64 }));
  test("kept where it opened, with a longer label and after a scroll", () => {
    const line = last(140, 800);
    const opened = copyPlace(line, area, 70, 24);
    expect(copyPlace(line, area, 138, 24, opened)).toEqual({ side: "left", top: 98, bottom: 122, left: 4, right: 142 });
    const scrolled = { ...line, top: 900, bottom: 920 };
    expect(copyPlace(scrolled, area, 70, 24, { ...opened, top: 898 })).toMatchObject({ side: "left", top: 898, left: 64 });
  });
  test("the last line below what is seen: at the bottom", () => expect(copyPlace({ top: 900, bottom: 920, left: 100, right: 300 }, area, 70, 24)).toMatchObject({ top: 672, bottom: 696, left: 306 }));
  test("no room on either side: under the line's end", () => expect(copyPlace(last(40, 860), area, 70, 24)).toMatchObject({ top: 126, left: 790 }));
  test("no room under it either: over its end", () => expect(copyPlace({ top: 660, bottom: 680, left: 40, right: 860 }, area, 70, 24)).toMatchObject({ top: 630, left: 790 }));
  test("a line past both sides: still inside", () => expect(copyPlace(last(-2000, 1200), area, 70, 24)).toMatchObject({ top: 126, left: 826 }));
});

describe("seenLine", () => {
  const block = { top: 90, bottom: 130, left: 30, right: 750 };
  const line = (left: number, right: number) => ({ top: 100, bottom: 120, left, right });
  test("longer than its block", () => expect(seenLine(line(40, 2900), block)).toEqual(line(40, 750)));
  test("scrolled out of it whole", () => expect(seenLine(line(-2000, -1950), block)).toEqual(line(750, 750)));
  test("seen whole", () => expect(seenLine(line(40, 200), block)).toEqual(line(40, 200)));
});
