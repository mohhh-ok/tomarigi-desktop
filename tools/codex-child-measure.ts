// Counts, over the real Codex rollouts of the given sessions folders, the conversations CodexChildren (src/lib/codex-children.ts)
// takes as started by another one (docs/design/watching.md "Codex conversations in separate terminals"), and lists the
// ones it doesn't take whose first instruction looks like a brief from another conversation (it names the id of an
// older conversation on this machine), with the text around that id. The children are found by the app's own scan; the
// listing of the rest is only for reading by eye, so it doesn't decide anything. Rollouts whose thread_source isn't
// "user" are left out, as the app leaves them out (src/lib/agents.ts). --details writes the text around the ids: keep
// that file under /tmp, not in the repo
// Usage: bun tools/codex-child-measure.ts <sessions dir>... [--since <ISO time>] [--details <file>]
import { readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CodexChildren } from "../src/lib/codex-children.ts";
import { codexThreadIdOf } from "../src/lib/codex-rollout.ts";
import { fileAt } from "./native-file-at.ts";

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const detailsPath = opt("--details");
const since = opt("--since") ? Date.parse(opt("--since")!) : 0;
const dirs = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
if (dirs.length === 0) {
  console.error("usage: bun tools/codex-child-measure.ts <sessions dir>... [--since <ISO time>] [--details <file>]");
  process.exit(2);
}

function rolloutsIn(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return rolloutsIn(path);
    return /^rollout-.*\.jsonl$/.test(name) ? [path] : [];
  });
}

const UUID_ANY = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const all = new Map<string, string>();
for (const dir of dirs) for (const path of rolloutsIn(dir)) {
  const id = codexThreadIdOf(path);
  if (id) all.set(id, path);
}
const headOf = async (path: string, bytes: number) => fileAt(path).slice(0, bytes).text();
const user = new Map<string, string>();
const started = new Map<string, number>();
for (const [id, path] of all) {
  const meta = JSON.parse((await headOf(path, 64 * 1024)).split("\n", 1)[0] || "{}");
  const source = meta?.payload?.thread_source;
  const at = Date.parse(meta?.payload?.timestamp ?? meta?.timestamp ?? "");
  if (Number.isFinite(at)) started.set(id, at);
  if (source !== undefined && source !== "user") continue;
  if (Number.isFinite(at) && at < since) continue;
  user.set(id, path);
}

const children = await new CodexChildren().scan(
  new Map([...user].map(([id, path]) => [id, fileAt(path)])),
  async (id) => (all.has(id) ? fileAt(all.get(id)!) : undefined),
);

// The first instruction isn't parsed here (the app's reader decides that); the first user message lines are searched
// for another conversation's id, to show the rest by eye
const details: string[] = [];
let briefLike = 0;
for (const [id, path] of user) {
  if (children.has(id)) continue;
  const head = await headOf(path, 4 * 1024 * 1024);
  const own = started.get(id);
  const texts: string[] = [];
  for (const line of head.split("\n")) {
    if (!line.includes('"role":"user"')) continue;
    try {
      const entry = JSON.parse(line);
      const text = (entry.payload?.content ?? []).map((b: { text?: string }) => b.text ?? "").join("\n");
      if (text.startsWith("<") || text.startsWith("# AGENTS.md")) continue;
      texts.push(text);
      break;
    } catch {
      // a line cut at the end of the head
    }
  }
  const text = texts[0] ?? "";
  const named = [...new Set(text.match(UUID_ANY) ?? [])].map((m) => m.toLowerCase())
    .filter((m) => m !== id && all.has(m) && (own === undefined || (started.get(m) ?? Infinity) < own));
  if (named.length === 0) continue;
  briefLike++;
  details.push(`== ${path}`);
  for (const m of named) {
    for (const hit of text.matchAll(new RegExp(m, "gi"))) {
      details.push(`  ${text.slice(Math.max(0, hit.index - 40), hit.index + m.length + 40).replaceAll("\n", " ")}`);
    }
  }
}

console.log(`user rollouts: ${user.size}`);
console.log(`children (CodexChildren.scan): ${children.size}`);
console.log(`not children, first instruction names an older conversation: ${briefLike}`);
if (detailsPath) {
  writeFileSync(detailsPath, details.join("\n") + "\n");
  console.log(`details: ${detailsPath}`);
}
