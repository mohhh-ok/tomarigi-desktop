import { describe, expect, test } from "bun:test";
import { pasteText } from "../src/lib/report-paste-text";

describe("pasteText (R19)", () => {
  test("Japanese for ja, English for every other language", () => {
    for (const lang of ["ja", "ja-JP", "JA"]) expect(pasteText(lang)).toContain("返事を tomarigi-report スキルで報告として送る");
    for (const lang of ["en", "en-US", "fr", "zh-CN", ""]) expect(pasteText(lang)).toContain("Send replies as reports with the tomarigi-report skill");
  });

  test("ja names the skill, has the four cases, what stays, and wins over the file's other lines", () => {
    const text = pasteText("ja");
    for (const part of [
      "tomarigi-report スキル",
      "画面に収まらない長さ",
      "2 つ以上",
      "画像・動画・音声",
      "報告で送るよう頼んだ",
      "1 行だけ会話に書く",
      "会話に書くのは",
      "この節に従う",
      "送れなかった",
    ])
      expect(text).toContain(part);
  });

  test("en names the skill, has the four cases, what stays, and wins over the file's other lines", () => {
    const text = pasteText("en");
    for (const part of [
      "tomarigi-report skill",
      "longer than fits on a screen",
      "two or more items",
      "images, video or audio",
      "asked to get as a report",
      "write one line in the conversation",
      "Keep in the conversation",
      "follows this section",
      "can't be sent",
    ])
      expect(text).toContain(part);
  });
});
