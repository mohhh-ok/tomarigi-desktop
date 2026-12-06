// Counts, over real Claude Code transcripts, the sessions another session started whose first prompt the Requests tab
// would have listed as a typed message, and whether it still does (docs/design/requests.md "What a typed message is").
// The first prompt is read by the app's own read_first_prompt (src-tauri/src/liveness.rs, through its ignored test
// print_first_prompts); the typed messages by readTypedInRange over the whole file, then withoutChildBrief. Prints
// counts only, no text
// Usage: bun tools/child-brief-measure.ts <project folder of transcripts> [--since <ISO time>]
import { statSync } from "node:fs";
import { basename } from "node:path";
import { fileAt } from "./native-file-at.ts";
import { readTypedInRange } from "../src/lib/transcript.ts";
import { childBriefAt, withoutChildBrief } from "../src/lib/typed-messages.ts";
import type { FirstPrompt } from "../src/lib/watching.ts";
import { jsonlFilesIn, runIgnoredScan } from "./ignored-test-scan.ts";

const [dir, ...rest] = process.argv.slice(2);
if (!dir) {
  console.error("usage: bun tools/child-brief-measure.ts <project folder> [--since <ISO time>]");
  process.exit(2);
}
const sinceArg = rest.indexOf("--since");
const since = sinceArg >= 0 ? Date.parse(rest[sinceArg + 1]) : 0;
const paths = jsonlFilesIn(dir).filter((p) => statSync(p).mtimeMs >= since);

const firstOf = runIgnoredScan<FirstPrompt | null>({
  test: "print_first_prompts",
  env: "TOMARIGI_FIRST_PROMPT_FILES",
  tag: "FIRST_PROMPT",
  paths,
  maxBuffer: 64 * 1024 * 1024,
});

let sessions = 0;
let children = 0;
let briefTypedBefore = 0;
let briefTypedAfter = 0;
let laterTyped = 0;
let ownFirstKept = 0;
for (const path of paths) {
  sessions++;
  const first = firstOf.get(path) ?? null;
  const file = fileAt(path);
  const typed = await readTypedInRange(file, 0, file.size, { ownSessionId: basename(path, ".jsonl") });
  const briefAt = childBriefAt(first);
  const firstAt = first ? Date.parse(first.at) : undefined;
  const kept = withoutChildBrief(typed, first);
  if (briefAt === undefined) {
    if (firstAt !== undefined && kept.some((m) => m.at === firstAt)) ownFirstKept++;
    continue;
  }
  children++;
  if (typed.some((m) => m.at === briefAt)) briefTypedBefore++;
  if (kept.some((m) => m.at === briefAt)) briefTypedAfter++;
  laterTyped += kept.length;
}
console.log(`transcripts: ${sessions} (first prompt read: ${[...firstOf.values()].filter(Boolean).length})`);
console.log(`children (isChildSession): ${children}`);
console.log(`  first prompt read as typed, before: ${briefTypedBefore}, after withoutChildBrief: ${briefTypedAfter}`);
console.log(`  the user's later typed messages in them, still rows: ${laterTyped}`);
console.log(`other sessions whose first prompt stays a typed message: ${ownFirstKept}`);
