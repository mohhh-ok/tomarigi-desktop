// Writes R19's text into the skill's folder, one file per language, for the lines the user pastes to point at
// (R27 in docs/design/reports.md, "The files in the skill's folder"). Run after changing src/lib/report-paste-text.ts;
// tests/report-paste-text.test.ts fails while the files differ from it
// Usage: bun scripts/write-paste-files.ts
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { PASTE_LANGUAGES, pasteFileName, pasteText } from "../src/lib/report-paste-text.ts";

const skill = join(import.meta.dir, "..", "skills", "tomarigi-report");
for (const lang of PASTE_LANGUAGES) {
  writeFileSync(join(skill, pasteFileName(lang)), pasteText(lang));
  console.log(`wrote skills/tomarigi-report/${pasteFileName(lang)}`);
}
