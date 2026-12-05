import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { isJapaneseLanguage } from "../src/lib/language";

describe("isJapaneseLanguage", () => {
  test("ja tags in any case are Japanese", () => {
    for (const lang of ["ja", "ja-JP", "JA"]) expect(isJapaneseLanguage(lang)).toBe(true);
  });

  test("other languages are not", () => {
    for (const lang of ["en", "fr", "en-US", ""]) expect(isJapaneseLanguage(lang)).toBe(false);
  });

  // tools/settings-window-shot.mjs imports report-paste-text.ts with plain node, which resolves only explicit .ts paths
  test("report-paste-text.ts imports under node", () => {
    const file = join(import.meta.dir, "..", "src", "lib", "report-paste-text.ts");
    const run = spawnSync(
      "node",
      ["--input-type=module", "-e", `const m = await import(${JSON.stringify(file)}); console.log(m.pasteText("ja").length > 0);`],
      { encoding: "utf8" },
    );
    expect(run.stderr).toBe("");
    expect(run.stdout.trim()).toBe("true");
  });
});
