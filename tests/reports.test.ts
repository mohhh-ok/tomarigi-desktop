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
  type ReportDraft,
  type ReportEntry,
} from "../src/lib/reports.ts";
import type { SessionView } from "../src/lib/session-types.ts";
import { renderReport } from "../src/lib/report-markdown.ts";

const view = (id: string, project: string, patch: Partial<SessionView> = {}): SessionView => ({
  id,
  project,
  slug: "s",
  state: "working",
  sinceMs: 0,
  ...patch,
});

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
    expect(reportOwner({ ...base, sessionId: claudeId }, [codex, parent])).toEqual({ name: "app", viewId: parent.id });
  });
  test("a chick found in the session's subagents", () => {
    expect(reportOwner({ ...base, sessionId: claudeId, chickFile: "agent-abc.jsonl" }, [parent])).toEqual({
      name: "measure scan",
      viewId: `${parent.id}/agent-abc.jsonl`,
    });
  });
  test("a chick not on screen: the parent", () => {
    expect(reportOwner({ ...base, sessionId: claudeId, chickFile: "agent-zzz.jsonl" }, [parent]).name).toBe("app");
  });
  test("Codex, by the thread id in the rollout's name", () => {
    expect(reportOwner({ ...base, agent: "codex", sessionId: codexThread }, [parent, codex]).name).toBe("tool");
  });
  test("a Claude Code id doesn't match a Codex bird", () => {
    expect(reportOwner({ ...base, agent: "claude", sessionId: codexThread }, [codex]).name).toBe("somewhere");
  });
  test("no bird: the folder it was sent from", () => {
    expect(reportOwner({ ...base, sessionId: "nobody" }, [parent])).toEqual({ name: "somewhere" });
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

// R6: the line on how to comment shows while no comment is confirmed
describe("showsSelectHint", () => {
  const cases: [string, { id: string }[], string | null, boolean][] = [
    ["a report opened with no comments", [], null, true],
    ["the first comment being written", [{ id: "a" }], "a", true],
    ["the first comment confirmed", [{ id: "a" }], null, false],
    ["a draft brought back with a comment", [{ id: "a" }], null, false],
    ["a second comment being written after a confirmed one", [{ id: "a" }, { id: "b" }], "b", false],
    ["the last comment deleted", [], null, true],
  ];
  for (const [name, comments, fresh, want] of cases) {
    test(name, () => {
      expect(showsSelectHint(comments, fresh)).toBe(want);
    });
  }
});
