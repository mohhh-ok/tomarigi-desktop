import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PASTE_LANGUAGES, pasteFileName, pasteText } from "../src/lib/report-paste-text";

describe("pasteText (R19)", () => {
  test("Japanese for ja, English for every other language", () => {
    for (const lang of ["ja", "ja-JP", "JA"]) expect(pasteText(lang)).toContain("返事を tomarigi-report スキルで報告として送る");
    for (const lang of ["en", "en-US", "fr", "zh-CN", ""]) expect(pasteText(lang)).toContain("Send replies as reports with the tomarigi-report skill");
  });

  test("ja names the skill, has the three cases, what stays, and wins over the file's other lines", () => {
    const text = pasteText("ja");
    for (const part of [
      "tomarigi-report スキル",
      "画面に収まらない長さ",
      "画像・動画・音声",
      "報告で送るよう頼んだ",
      "1 行だけ会話に書く",
      "画面に収まる返事は、質問・頼みごと・選択肢がいくつあっても会話に書く",
      "上の 3 つ",
      "この節に従う",
      "送れなかった",
    ])
      expect(text).toContain(part);
  });

  test("en names the skill, has the three cases, what stays, and wins over the file's other lines", () => {
    const text = pasteText("en");
    for (const part of [
      "tomarigi-report skill",
      "longer than fits on a screen",
      "images, video or audio",
      "asked to get as a report",
      "write one line in the conversation",
      "Keep in the conversation any reply that fits on a screen, however many questions, requests or choices it has",
      "the three kinds above",
      "follows this section",
      "can't be sent",
    ])
      expect(text).toContain(part);
  });

  test("the files in the skill's folder are the text, so the line the user pasted reads this text (R27)", () => {
    for (const lang of PASTE_LANGUAGES) {
      const file = join(import.meta.dir, "..", "skills", "tomarigi-report", pasteFileName(lang));
      expect(readFileSync(file, "utf8"), `${pasteFileName(lang)}: run bun scripts/write-paste-files.ts`).toBe(pasteText(lang));
    }
  });

  test("the dropped \"two or more items\" case is gone", () => {
    expect(pasteText("ja")).not.toContain("2 つ以上ある返事");
    expect(pasteText("en")).not.toContain("two or more items");
  });
});
