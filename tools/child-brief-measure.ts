// Counts, over real Claude Code transcripts, the sessions another session started whose first prompt the Requests tab
// would have listed as a typed message, and whether it still does (docs/design/requests.md "What a typed message is").
// The first prompt is read by the app's own read_first_prompt (src-tauri/src/liveness.rs, through its ignored test
// print_first_prompts); the typed messages by readTypedInRange over the whole file, then withoutChildBrief. Prints
// counts only, no text
// Usage: bun tools/child-brief-measure.ts <project folder of transcripts> [--since <ISO time>]
import { execFileSync } from "node:child_process";
import { closeSync, openSync, readSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import type { NativeFile } from "../src/lib/native-fs.ts";
import { readTypedInRange } from "../src/lib/transcript.ts";
import { childBriefAt, withoutChildBrief } from "../src/lib/typed-messages.ts";
import type { FirstPrompt } from "../src/lib/watching.ts";

function fileAt(path: string): NativeFile {
  const size = statSync(path).size;
  const read = (start: number, end: number) => {
    const fd = openSync(path, "r");
    try {
      const buf = Buffer.alloc(Math.max(0, end - start));
      readSync(fd, buf, 0, buf.length, start);
      return buf.toString("utf8");
    } finally {
      closeSync(fd);
    }
  };
  return {
    path,
    name: basename(path),
    size,
    lastModified: statSync(path).mtimeMs,
    slice: (start = 0, end = size) => ({ text: async () => read(start, Math.min(end, size)) }),
    text: async () => read(0, size),
  } as unknown as NativeFile;
}

const [dir, ...rest] = process.argv.slice(2);
if (!dir) {
  console.error("usage: bun tools/child-brief-measure.ts <project folder> [--since <ISO time>]");
  process.exit(2);
}
const sinceArg = rest.indexOf("--since");
const since = sinceArg >= 0 ? Date.parse(rest[sinceArg + 1]) : 0;
const paths = readdirSync(dir)
  .filter((n) => n.endsWith(".jsonl"))
  .map((n) => join(dir, n))
  .filter((p) => statSync(p).mtimeMs >= since);

const out = execFileSync("cargo", ["test", "--lib", "print_first_prompts", "--", "--ignored", "--nocapture"], {
  cwd: join(import.meta.dir, "../src-tauri"),
  env: { ...process.env, TOMARIGI_FIRST_PROMPT_FILES: paths.join("\n") },
  encoding: "utf8",
  stdio: ["ignore", "pipe", "ignore"],
  maxBuffer: 64 * 1024 * 1024,
});
const firstOf = new Map<string, FirstPrompt | null>();
for (const line of out.split("\n")) {
  const [tag, path, json] = line.split("\t");
  if (tag === "FIRST_PROMPT" && path && json) firstOf.set(path, JSON.parse(json));
}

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
