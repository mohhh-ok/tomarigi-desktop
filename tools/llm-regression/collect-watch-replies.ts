// Collects candidate replies for measuring finished_own_work (docs/design/concierge.md "Concierge", Order, "Narrowing that
// cost"): the last reply of each turn of a session that had already messaged another session before that turn, with who
// started the turn (turnStarterOf, as the app reads it) and the sessions it messaged. The replies are real transcripts,
// so the output stays outside the repo; they are labeled by hand and given to run.ts with --turn-cases.
//
// usage: bun tools/llm-regression/collect-watch-replies.ts [--days 30] [--out <json>] <projects dir>...
// (e.g. ~/.claude/projects ~/.claude2/projects). Subagent transcripts are skipped.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { asBlocks, messageText, type TranscriptEntry } from "../../src/lib/transcript-entry.ts";
import { sendsOf, turnStarterOf } from "../../src/lib/transcript-peers.ts";
import type { TurnStarter } from "../../src/lib/watching-turns.ts";

const { values, positionals } = parseArgs({
  options: { days: { type: "string", default: "30" }, out: { type: "string", default: "/tmp/tomarigi-desktop/watch-replies.json" } },
  allowPositionals: true,
});
const since = Date.now() - Number(values.days) * 86_400_000;

export interface Candidate {
  file: string;
  startAt: string;
  starter: TurnStarter;
  /** Sessions messaged before this turn started */
  messagedBefore: string[];
  /** Sessions messaged in this turn */
  sentTo: string[];
  user: string[];
  reply: string;
}

function collect(file: string, out: Candidate[]): void {
  const messaged = new Set<string>();
  let turn: (Omit<Candidate, "reply"> & { reply: string }) | undefined;
  const flush = () => {
    if (turn && turn.reply && turn.messagedBefore.length > 0 && Date.parse(turn.startAt) >= since) out.push(turn);
  };
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line) continue;
    let entry: TranscriptEntry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.isSidechain) continue;
    const starter = turnStarterOf(entry);
    if (starter && typeof entry.timestamp === "string") {
      flush();
      turn = { file, startAt: entry.timestamp, starter, messagedBefore: [...messaged], sentTo: [], user: [], reply: "" };
      if (starter.kind === "typed") turn.user.push(messageText(entry.message?.content).slice(0, 500));
      continue;
    }
    if (entry.type !== "assistant") continue;
    for (const s of sendsOf(entry)) {
      messaged.add(s.to);
      turn?.sentTo.push(s.to);
    }
    const text = asBlocks(entry.message?.content)
      .flatMap((b) => (b.type === "text" && typeof b.text === "string" ? [b.text] : []))
      .join("\n");
    if (turn && text.trim()) turn.reply = text;
  }
  flush();
}

function* transcripts(dir: string): Generator<string> {
  for (const project of readdirSync(dir)) {
    const p = join(dir, project);
    if (!statSync(p).isDirectory()) continue;
    for (const f of readdirSync(p)) {
      if (!f.endsWith(".jsonl")) continue;
      const file = join(p, f);
      if (statSync(file).mtimeMs >= since) yield file;
    }
  }
}

const found: Candidate[] = [];
for (const dir of positionals) for (const file of transcripts(dir)) collect(file, found);
writeFileSync(values.out, JSON.stringify(found, null, 1));
console.log(`${found.length} replies -> ${values.out}`);
