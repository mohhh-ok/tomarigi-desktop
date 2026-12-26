// public/_locales/*/messages.json and src/lib/en-messages.json are generated from scripts/locales/*.mjs (scripts/gen-locales.mjs). A key written only
// into the generated files is dropped by the next gen:locales and tsc then fails, so the committed files must be exactly
// what the generator writes
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
// @ts-expect-error: a plain .mjs script without types
import { buildMessagesJson, EN_IMPORT_FILE, messagesJsonText, TRANSLATIONS } from "../scripts/gen-locales.mjs";

const DIR = join(import.meta.dir, "..", "public", "_locales");
const generated = Object.keys(TRANSLATIONS as Record<string, unknown>).sort();

describe("public/_locales matches scripts/gen-locales.mjs", () => {
  test("the same locales", () => {
    expect(readdirSync(DIR).sort()).toEqual(generated);
  });

  test.each(generated)("%s/messages.json is what gen:locales writes", (locale) => {
    const committed = readFileSync(join(DIR, locale, "messages.json"), "utf8");
    expect(committed).toBe(messagesJsonText(buildMessagesJson(locale)));
  });

  test("src/lib/en-messages.json is what gen:locales writes", () => {
    expect(readFileSync(EN_IMPORT_FILE, "utf8")).toBe(messagesJsonText(buildMessagesJson("en")));
  });
});
