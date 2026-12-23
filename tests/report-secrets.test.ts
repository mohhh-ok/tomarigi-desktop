// Secret fields (docs/design/reports.md "Secret fields (#85)"). The two tables are read by the Rust tests too
import { expect, test } from "bun:test";
import type { Token } from "markdown-it";
import markers from "./fixtures/reports/secrets.json";
import values from "./fixtures/reports/secret-values.json";
import { secretTargetAt, type SecretTarget } from "../src/lib/report-buttons.ts";
import { renderReport } from "../src/lib/report-markdown.ts";
import { reportMarkdown } from "../src/lib/report-media.ts";
import { clashing, judgeSecret, pastedSecret } from "../src/lib/report-secrets.ts";
import { narrowToQuote } from "../src/lib/reports.ts";

// The fields the page shows: a marker in an image's alt text is parsed but not drawn
function fieldsOf(markdown: string) {
  const out: object[] = [];
  for (const block of reportMarkdown().parse(markdown, {}) as Token[]) {
    for (const token of block.children ?? []) {
      if (token.type !== "report_secret") continue;
      const { target } = token.meta as { target?: SecretTarget };
      out.push({ label: token.content, ...(target ?? { malformed: true }) });
    }
  }
  return out;
}

test.each(markers.map((row) => [row.name, row] as const))("marker: %s", (_, row) => {
  expect(fieldsOf(row.markdown)).toEqual(row.fields);
  expect((renderReport(row.markdown).match(/data-secret="\d+"/g) ?? []).length).toBe(row.fields.length);
});

test("the braces close within 2,000 characters", () => {
  const at = (n: number) => secretTargetAt(`{file="/${"a".repeat(n)}" key="K"}`, 0, Infinity).target;
  expect([!!at(1982), !!at(1983)]).toEqual([true, false]);
});

test("the label is escaped, and neither the file nor the key is in the report's HTML", () => {
  const html = renderReport(':secret[<b> & c]{file="/a/.env" key="KEY"}');
  expect(html).toContain("&lt;b&gt; &amp; c");
  expect(html).not.toContain(".env");
  expect(html).not.toContain("KEY");
});

test.each(values.map((row) => [row.value, row] as const))("value: %j", (value, row) => {
  const judged = judgeSecret(value);
  expect(judged).toEqual(row.refused ? { refused: row.refused as never } : { differs: row.differs as never });
  expect(clashing(value).length > 0 && value.includes("'") && !value.endsWith("\\")).toBe(row.refused === "noCommonForm");
});

test("pasting drops the line breaks at the end only", () => {
  expect(pastedSecret("abc\r\n\n")).toBe("abc");
  expect(pastedSecret(" a b ")).toBe(" a b ");
  expect(pastedSecret("a\nb")).toBeNull();
  expect(pastedSecret("\na")).toBeNull();
});

test("a comment on a label finds its line", () => {
  const lines = ["Put it in:", ':secret[The \\[live\\] key]{file="/a/.env" key="K"}', "then go on"];
  expect(narrowToQuote(lines, { start: 1, end: 3 }, "The [live] key")).toEqual({ start: 2, end: 2 });
});
