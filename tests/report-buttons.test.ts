// Buttons the agent puts in a report (docs/design/reports.md "Buttons the agent puts in a report (R25)"): where the
// syntax makes a button and where it stays text as written
import { describe, expect, test } from "bun:test";
import asks from "./fixtures/reports/asks.json";
import { renderReport } from "../src/lib/report-markdown.ts";
import { pressedButtons, pressOf } from "../src/lib/report-buttons.ts";
import { narrowToQuote, sentResult } from "../src/lib/reports.ts";

/** The words of each button in the laid-out HTML, in order */
function buttons(html: string): string[] {
  return [...html.matchAll(/<button type="button" class="report-button"[^>]*>(.*?)<\/button>/g)].map((m) => m[1]);
}

const at = (html: string) => [...html.matchAll(/data-button="(\d+)"/g)].map((m) => Number(m[1]));

test.each(asks.map((row) => [row.name, row] as const))("a control for the user, as the command reads it: %s", (_, row) => {
  expect(/data-(button|field|secret)="/.test(renderReport(row.markdown))).toBe(row.asks);
});

describe("the syntax", () => {
  const rows: { name: string; markdown: string; words: string[]; has?: string[]; hasNot?: string[] }[] = [
    { name: "two side by side after text", markdown: "進めますか？ :button[進めて] :button[待って]", words: ["進めて", "待って"], has: [">進めますか？ <button"] },
    { name: "in a list item", markdown: "- 案 A :button[A にする]", words: ["A にする"], has: ["<li", "案 A <button"] },
    { name: "in a table cell", markdown: "| 案 | 答え |\n|---|---|\n| A | :button[承認] |", words: ["承認"], has: ["<td><button"] },
    { name: "in a quote's paragraph", markdown: "> 確認 :button[OK]", words: ["OK"], has: ["<blockquote", "確認 <button"] },
    { name: "in a heading", markdown: "## 方針 :button[賛成]", words: ["賛成"], has: ["<h2", "方針 <button"] },
    { name: "inline code is text", markdown: "`:button[x]`", words: [], has: ["<code>:button[x]</code>"] },
    { name: "a code block is text", markdown: "```\n:button[x]\n```", words: [], has: [":button[x]\n</code>"] },
    { name: "an escaped colon is text", markdown: "\\:button[x]", words: [], has: [">:button[x]</p>"] },
    { name: "empty words are text", markdown: ":button[]", words: [], has: [">:button[]</p>"] },
    { name: "only whitespace is text", markdown: ":button[  ]", words: [], has: [">:button[  ]</p>"] },
    { name: "no closing bracket is text", markdown: ":button[x", words: [], has: [">:button[x</p>"] },
    { name: "an escaped bracket in the words", markdown: ":button[a \\] b]", words: ["a ] b"] },
    { name: "brackets inside are counted", markdown: ":button[[a](b)]", words: ["[a](b)"], hasNot: ["<a "] },
    { name: "inside a link's text it is text", markdown: "[see :button[x]](https://a.b)", words: [], has: ['<a href="https://a.b">see :button[x]</a>'] },
    { name: "inside bold", markdown: "**:button[x]**", words: ["x"], has: ["<strong><button"] },
    { name: "text right after it", markdown: ":button[x]y", words: ["x"], has: ["</button>y"] },
    { name: "Japanese right before and after it", markdown: "前:button[x]後", words: ["x"], has: ["前<button", "</button>後"] },
    { name: "a line break inside is one space", markdown: "pick :button[a\nb] now", words: ["a b"] },
    { name: "the words are not Markdown", markdown: ":button[**はい**]", words: ["**はい**"], hasNot: ["<strong>"] },
    { name: "the words are escaped as HTML", markdown: ":button[<b>&</b>]", words: ["&lt;b&gt;&amp;&lt;/b&gt;"] },
    { name: "an escaped pipe in a cell", markdown: "| a |\n|---|\n| :button[a\\|b] |", words: ["a|b"] },
    { name: "a pipe in a cell cuts the row", markdown: "| a | b |\n|---|---|\n| :button[a|b] |", words: [], has: ["<td>:button[a</td>"] },
    { name: "a double colon leaves the first as text", markdown: "::button[x]", words: ["x"], has: [">:<button"] },
    { name: "another name is text", markdown: ":Button[x] :buttons[y]", words: [], has: [">:Button[x] :buttons[y]</p>"] },
    { name: "long words are one button", markdown: `:button[${"あ".repeat(300)}]`, words: ["あ".repeat(300)] },
    { name: "words of 1000 characters are a button", markdown: `:button[${"a".repeat(999)}]`, words: ["a".repeat(999)] },
    { name: "words past 1000 characters are text", markdown: `:button[${"a".repeat(1000)}]`, words: [] },
  ];
  for (const { name, markdown, words, has = [], hasNot = [] } of rows)
    test(name, () => {
      const html = renderReport(markdown);
      expect(buttons(html)).toEqual(words);
      for (const s of has) expect(html).toContain(s);
      for (const s of hasNot) expect(html).not.toContain(s);
    });
});

/** The kind of each button in the laid-out HTML, in order */
const kinds = (html: string) => [...html.matchAll(/data-kind="([^"]*)"/g)].map((m) => m[1]);

describe("the kind (three looks)", () => {
  const rows: { name: string; markdown: string; kinds: string[]; words?: string[]; has?: string[]; hasNot?: string[] }[] = [
    { name: "go, no and other", markdown: ":button[a]{.go} :button[b]{.no} :button[c]{.other}", kinds: ["go", "no", "other"], hasNot: ["{"] },
    { name: "none is other", markdown: ":button[x]", kinds: ["other"] },
    { name: "empty braces are other and don't show", markdown: ":button[x]{}", kinds: ["other"], hasNot: ["{}"] },
    { name: "a kind it doesn't know is other", markdown: ":button[x]{.yes}", kinds: ["other"], words: ["x"], hasNot: [".yes"] },
    { name: "no dot is other", markdown: ":button[x]{go}", kinds: ["other"], hasNot: ["{go}"] },
    { name: "other attributes are dropped", markdown: ":button[x]{#a key=v}", kinds: ["other"], hasNot: ["key=v"] },
    { name: "read without case", markdown: ":button[x]{.Go} :button[y]{.NO}", kinds: ["go", "no"] },
    { name: "the first class that is a kind", markdown: ":button[x]{.yes .no} :button[y]{.go .no}", kinds: ["no", "go"] },
    { name: "a space before the brace leaves it text", markdown: ":button[x] {.go}", kinds: ["other"], has: ["</button> {.go}"] },
    { name: "an unclosed brace stays text", markdown: ":button[x]{.go", kinds: ["other"], words: ["x"], has: ["</button>{.go"] },
    { name: "a brace closed too far stays text", markdown: `:button[x]{.go ${"a".repeat(100)}}`, kinds: ["other"], has: ["</button>{.go"] },
    { name: "in a table cell", markdown: "| a |\n|---|\n| :button[x]{.go} |", kinds: ["go"], has: ["</button></td>"] },
    { name: "a line break inside the braces", markdown: "pick :button[x]{.go\n} now", kinds: ["go"], has: ["</button> now"] },
    { name: "text right after the braces", markdown: "前:button[x]{.no}後", kinds: ["no"], has: ["</button>後"] },
  ];
  for (const { name, markdown, kinds: k, words, has = [], hasNot = [] } of rows)
    test(name, () => {
      const html = renderReport(markdown);
      expect(kinds(html)).toEqual(k);
      if (words) expect(buttons(html)).toEqual(words);
      for (const s of has) expect(html).toContain(s);
      for (const s of hasNot) expect(html).not.toContain(s);
    });
});

test("many buttons with braces never closed lay out in linear time", () => {
  const started = performance.now();
  const html = renderReport(":button[x]{".repeat(50_000));
  expect(performance.now() - started).toBeLessThan(2_000);
  expect(kinds(html.slice(0, 200))[0]).toBe("other");
});

test("many unclosed buttons lay out in linear time", () => {
  const started = performance.now();
  renderReport(":button[".repeat(50_000));
  expect(performance.now() - started).toBeLessThan(2_000);
});

describe("a button's place", () => {
  test("counted from 0 in report order, the same on a second layout", () => {
    const markdown = "## a :button[1]\n\n- :button[2]\n\n| x |\n|---|\n| :button[3] |\n\n:button[4] :button[5]";
    expect(at(renderReport(markdown))).toEqual([0, 1, 2, 3, 4]);
    expect(at(renderReport(markdown))).toEqual([0, 1, 2, 3, 4]);
  });
  test("a button not pressed says so", () => {
    expect(renderReport(":button[x]")).toContain('aria-pressed="false"');
  });
});

describe("pressing", () => {
  const made = { id: "c1", comment: "進めて", button: { at: 2, words: "進めて" } };
  test("no comment from it: add", () => expect(pressOf([], 2)).toEqual({ do: "add" }));
  test("as the button made it: remove", () => expect(pressOf([made], 2)).toEqual({ do: "remove", id: "c1" }));
  test("its text edited: show", () => expect(pressOf([{ ...made, comment: "進めて。ただし" }], 2)).toEqual({ do: "show", id: "c1" }));
  test("given a file: show", () => expect(pressOf([{ ...made, attachments: [{}] }], 2)).toEqual({ do: "show", id: "c1" }));
  test("edited back to the words: remove", () => expect(pressOf([{ ...made, comment: "進めて" }], 2)).toEqual({ do: "remove", id: "c1" }));
  test("another button's comment: add", () => expect(pressOf([made], 3)).toEqual({ do: "add" }));
  test("pressed are those with a comment", () =>
    expect([...pressedButtons([made, { id: "c2", comment: "x" }, { id: "c3", comment: "y", button: { at: 0, words: "y" } }])]).toEqual([2, 0]));
});

describe("what the agent gets", () => {
  const comment = { id: "c1", quote: "進めますか？ 進めて 待って", comment: "進めて", order: 0, startLine: 3, endLine: 3 };
  test("a comment made by a button has its words", () => {
    const sent = sentResult("t", "f.md", { comments: [{ ...comment, button: { at: 0, words: "進めて" } }], note: "" });
    expect(sent.comments[0]).toEqual({ quote: comment.quote, comment: "進めて", startLine: 3, endLine: 3, button: "進めて" });
  });
  test("one written by the user has none", () => {
    expect(sentResult("t", "f.md", { comments: [comment], note: "" }).comments[0]).not.toHaveProperty("button");
  });
  test("the lines are narrowed through a button's syntax", () => {
    const lines = ["段落の一行目", "進めますか？ :button[進めて] :button[待\\]って]", "次の行"];
    expect(narrowToQuote(lines, { start: 1, end: 3 }, "進めますか？ 進めて 待]って")).toEqual({ start: 2, end: 2 });
  });
  test("the lines are narrowed through a button's kind", () => {
    const lines = ["段落の一行目", "進めますか？ :button[進めて]{.go} :button[待って]{.no}", "次の行"];
    expect(narrowToQuote(lines, { start: 1, end: 3 }, "進めますか？ 進めて 待って")).toEqual({ start: 2, end: 2 });
  });
});
