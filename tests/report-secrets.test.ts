// Secret fields (docs/design/reports.md "Secret fields (#85)"). The two tables are read by the Rust tests too
import { expect, test } from "bun:test";
import markers from "./fixtures/reports/secrets.json";
import values from "./fixtures/reports/secret-values.json";
import { secretTargetAt } from "../src/lib/report-buttons.ts";
import { renderReport } from "../src/lib/report-markdown.ts";
import { clashing, judgeSecret, looksOf, misreaders, pastedSecret, refusalOf, secretsIn, whyOf, type SecretLook } from "../src/lib/report-secrets.ts";
import { narrowToQuote } from "../src/lib/reports.ts";

test.each(markers.map((row) => [row.name, row] as const))("marker: %s", (_, row) => {
  const fields = secretsIn(row.markdown).map(({ label, target }) => ({ label, ...(target ?? { malformed: true }) }));
  expect(fields).toEqual(row.fields as typeof fields);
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

test("a field the app read differently can't be used", () => {
  const [field] = secretsIn(':secret[A]{file="/a/.env" key="K"}');
  const look: SecretLook = { label: "A", file: "/a/.env", key: "K", saved: false, path: "/a/.env", act: "add", outside: false, shMisreads: false };
  expect(looksOf([field], [look])).toEqual([look]);
  for (const other of [{ ...look, key: "J" }, { ...look, file: "/b/.env" }, { ...look, label: "B" }]) {
    expect(looksOf([field], [other])[0]).toEqual({ label: "A", file: "/a/.env", key: "K", saved: false, why: "malformed", outside: false, shMisreads: false });
  }
  expect(looksOf([field, field], [look])[1].why).toBe("malformed");
});

test("a line that can't be read is named with what is wrong on it", () => {
  const why = { why: "notKeyValue", line: 12, key: "K" } as const;
  expect(whyOf({ ...why, cause: "sharesLine" }).map((s) => s.args?.[0])).toEqual(["12", "K", undefined]);
  expect(whyOf({ why: "relativePath", key: "K" }).at(-1)?.key).toBe("reportSecretTellAi");
});

test("a refusal names the characters, never the value", () => {
  expect(refusalOf("noCommonForm", `it's "made-up"`)).toEqual({ key: "reportSecretNoCommonForm", args: ['"'] });
  expect(refusalOf("cantWrite", "made-up")).toBeNull();
});

test("the readers that read it differently are named together", () => {
  expect(misreaders({ shMisreads: true }, "a $b")).toEqual(["sh (source)", "Bun"]);
  expect(misreaders({ shMisreads: false }, "plain")).toEqual([]);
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
