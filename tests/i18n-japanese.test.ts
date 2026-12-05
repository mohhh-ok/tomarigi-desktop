import { describe, expect, test } from "bun:test";
import { isJapaneseLanguage } from "../src/lib/i18n";

describe("isJapaneseLanguage", () => {
  test("ja tags in any case are Japanese", () => {
    for (const lang of ["ja", "ja-JP", "JA"]) expect(isJapaneseLanguage(lang)).toBe(true);
  });

  test("other languages are not", () => {
    for (const lang of ["en", "fr", "en-US", ""]) expect(isJapaneseLanguage(lang)).toBe(false);
  });
});
