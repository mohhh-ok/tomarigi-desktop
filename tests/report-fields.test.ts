import { expect, test } from "bun:test";
import { renderReport } from "../src/lib/report-markdown.ts";
import { answerField, sentResult, type ReportDraft } from "../src/lib/reports.ts";

test("questions are escaped labels with independent field and button numbers", () => {
  const html = renderReport(":input[<title> & a] :button[yes] :input[a\\]b]");
  expect(html).toContain("<span>&lt;title&gt; &amp; a</span>");
  expect(html).toContain("<span>a]b</span>");
  expect(html.match(/data-field="\d+"/g)).toEqual(['data-field="0"', 'data-field="1"']);
  expect(html).toContain('data-button="0"');
  expect(renderReport(":input[again]")).toContain('data-field="0"');
  for (const text of [":input[  ]", ":input[missing", "`:input[code]`", "[:input[link]](/)", "\\:input[escaped]"]) {
    expect(renderReport(text)).not.toContain("<textarea");
  }
});

test("repeated labels, editing, draft restoration, clearing and regular comments", () => {
  const first = { field: 0, id: "a", quote: "When?", comment: "Friday", order: 1, heading: "# Dates", startLine: 3, endLine: 3 };
  const second = { ...first, field: 1, id: "b", order: 50, startLine: 7, endLine: 7 };
  const plain = { id: "c", quote: "Time", comment: "Later", order: 20 };
  const button = { ...plain, id: "d", order: 30, button: { at: 0, words: "Yes" }, comment: "Yes" };
  let draft: ReportDraft = { comments: [plain, button], note: "" };
  draft = answerField(draft, first, 0);
  draft = answerField(draft, second, 0);
  draft = answerField(structuredClone(draft), { ...first, comment: "Monday" }, 0);
  expect(sentResult("", "", draft).comments).toEqual([
    { quote: "When?", comment: "Monday", heading: "# Dates", startLine: 3, endLine: 3 },
    { quote: "Time", comment: "Later" },
    { quote: "Time", comment: "Yes", button: "Yes" },
    { quote: "When?", comment: "Friday", heading: "# Dates", startLine: 7, endLine: 7 },
  ]);
  draft = answerField(draft, { ...first, comment: "  " }, 0);
  expect(draft.comments.map((c) => c.id)).toEqual(["c", "d", "b"]);
  expect(sentResult("", "", { ...draft, comments: [{ ...second, comment: "" }] }).comments).toEqual([]);
});
