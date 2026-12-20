// Buttons the agent puts in a report (docs/design/reports.md "Buttons the agent puts in a report (R25)"): where the
// syntax makes a button and where it stays text as written
import { describe, expect, test } from "bun:test";
import { renderReport } from "../src/lib/report-markdown.ts";

/** The words of each button in the laid-out HTML, in order */
function buttons(html: string): string[] {
  return [...html.matchAll(/<button type="button" class="report-button"[^>]*>(.*?)<\/button>/g)].map((m) => m[1]);
}

const at = (html: string) => [...html.matchAll(/data-button="(\d+)"/g)].map((m) => Number(m[1]));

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
  ];
  for (const { name, markdown, words, has = [], hasNot = [] } of rows)
    test(name, () => {
      const html = renderReport(markdown);
      expect(buttons(html)).toEqual(words);
      for (const s of has) expect(html).toContain(s);
      for (const s of hasNot) expect(html).not.toContain(s);
    });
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
