// Measures, over real Claude Code transcripts, how sessions started in a terminal by another are linked to their parent
// from their start (docs/design/watching.md "Watching", a session started in a terminal by another): how many children
// each way finds, and how many of those links join two sessions that never exchanged a message. The traces are read by
// the app's own scan_peer_names (src-tauri/src/liveness.rs, through its ignored test print_peer_scans), the links by
// launchLinks. What the app takes from sessions/<pid>.json is rebuilt from the transcripts: a session runs from its
// first to its last timestamp, a child starts at its SessionStart hook line, and a session's names are its agent-name
// lines and the name ListAgents told it ("This session is <name> ["). Prints counts; the details of the links to
// sessions never messaged and of the children whose named session wasn't at work go to --details (names and lines of
// the transcripts, so keep that file out of the repo)
// Usage: bun tools/launch-link-measure.ts <config dir>... [--details <file>]
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { atWorkAt, launchedNames, launchLinks, promptNamed, promptRecipients, type LaunchSession } from "../src/lib/launch-links.ts";
import { isChildSession, type FirstPrompt } from "../src/lib/watching.ts";

const args = process.argv.slice(2);
const detailsArg = args.indexOf("--details");
const detailsPath = detailsArg >= 0 ? args[detailsArg + 1] : undefined;
const configs = args.filter((a, i) => !a.startsWith("--") && i !== detailsArg + 1);
if (configs.length === 0) {
  console.error("usage: bun tools/launch-link-measure.ts <config dir>... [--details <file>]");
  process.exit(2);
}
const paths = configs.flatMap((c) => {
  const projects = join(c, "projects");
  return readdirSync(projects).flatMap((d) => {
    try {
      return readdirSync(join(projects, d))
        .filter((n) => n.endsWith(".jsonl"))
        .map((n) => join(projects, d, n));
    } catch {
      return [];
    }
  });
});

interface Scan {
  names: [string, string][];
  firstPrompt?: FirstPrompt | null;
  launchCalls: { id: string; command: string; at: string }[];
  launchResults: { id: string; failed: boolean }[];
  toolMarks: string[];
}
const out = execFileSync("cargo", ["test", "--lib", "print_peer_scans", "--", "--ignored", "--nocapture"], {
  cwd: join(import.meta.dir, "../src-tauri"),
  env: { ...process.env, TOMARIGI_PEER_SCAN_FILES: paths.join("\n") },
  encoding: "utf8",
  stdio: ["ignore", "pipe", "ignore"],
  maxBuffer: 2 * 1024 * 1024 * 1024,
});
const scans = new Map<string, Scan>();
for (const line of out.split("\n")) {
  const [tag, path, json] = line.split("\t");
  if (tag === "PEER_SCAN" && path && json) scans.set(path, JSON.parse(json));
}

/** What sessions/<pid>.json would have said, rebuilt from the transcript */
interface Rebuilt {
  path: string;
  id: string;
  names: Set<string>;
  begin: number;
  end: number;
}
const SELF_NAME = /This session is (\S+) \[/;
function rebuild(path: string): Rebuilt | undefined {
  const id = basename(path, ".jsonl");
  const names = new Set<string>();
  let begin = Infinity;
  let end = -Infinity;
  for (const text of readFileSync(path, "utf8").split("\n")) {
    if (!text) continue;
    let e: { type?: string; agentName?: string; timestamp?: string; sessionId?: string };
    try {
      e = JSON.parse(text);
    } catch {
      continue;
    }
    if (e.sessionId !== undefined && e.sessionId !== id) continue;
    if (e.type === "agent-name" && e.agentName) names.add(e.agentName);
    if (text.includes("This session is ")) {
      const m = text.match(SELF_NAME);
      if (m) names.add(m[1]);
    }
    const t = e.timestamp ? Date.parse(e.timestamp) : NaN;
    if (Number.isFinite(t)) {
      begin = Math.min(begin, t);
      end = Math.max(end, t);
    }
  }
  return Number.isFinite(begin) ? { path, id, names, begin, end } : undefined;
}
// A transcript copied into both config folders counts once
const seenIds = new Set<string>();
const sessions = paths.flatMap((p) => {
  const r = rebuild(p);
  if (!r || !scans.has(p) || seenIds.has(r.id)) return [];
  seenIds.add(r.id);
  return [r];
});

const startOf = (s: Rebuilt) => {
  const first = scans.get(s.path)?.firstPrompt;
  const hook = first?.sessionStartAt ? Date.parse(first.sessionStartAt) : NaN;
  return isChildSession(first ?? undefined) && Number.isFinite(hook) ? hook : s.begin;
};
/** The running sessions at t, as launchLinks reads them; a session with several names counts under each */
function worldAt(t: number): LaunchSession[] {
  return sessions
    .filter((s) => startOf(s) <= t + 60_000 && s.end >= t)
    .flatMap((s) => {
      const scan = scans.get(s.path) as Scan;
      const failed = new Map(scan.launchResults.map((r) => [r.id, r.failed]));
      const base: Omit<LaunchSession, "name"> = {
        sessionId: s.id,
        startedAt: startOf(s),
        isChild: isChildSession(scan.firstPrompt ?? undefined),
        launches: scan.launchCalls
          .map((c) => ({ names: launchedNames(c.command), at: Date.parse(c.at), failed: failed.get(c.id) }))
          .filter((c) => c.names.length > 0),
        recipients: promptRecipients(scan.firstPrompt?.sendLines ?? []),
        toolMarks: scan.toolMarks.map(Date.parse),
      };
      return s.names.size === 0 ? [base] : [...s.names].map((name) => ({ ...base, name }));
    });
}

const byId = new Map(sessions.map((s) => [s.id, s]));
/** Whether two sessions exchanged a message: either one's traces name the other */
function exchanged(a: Rebuilt, b: Rebuilt): boolean {
  const traced = (from: Rebuilt, to: Rebuilt) => (scans.get(from.path)?.names ?? []).some(([n]) => to.names.has(n));
  return traced(a, b) || traced(b, a);
}

const counts = { terminalChildren: 0, children: 0, byCommand: 0, byPrompt: 0, unlinked: 0, never: 0, promptNone: 0, promptAmbiguous: 0, notAtWork: 0, notAtWorkExchanged: 0 };
const details: string[] = [];
const iso = (t: number) => new Date(t).toISOString();
for (const child of sessions) {
  const scan = scans.get(child.path) as Scan;
  if (!isChildSession(scan.firstPrompt ?? undefined)) continue;
  counts.children++;
  const first = scan.firstPrompt;
  if (first?.namedAtLaunch && (first.turnOrigin ?? "human") === "human") counts.terminalChildren++;
  const t = startOf(child);
  const world = worldAt(t);
  const link = launchLinks(world).find((l) => l.child === child.id);
  if (link) {
    counts[link.by === "command" ? "byCommand" : "byPrompt"]++;
    const parent = byId.get(link.parent) as Rebuilt;
    if (!exchanged(child, parent)) {
      counts.never++;
      details.push(
        `NEVER child=${child.id} [${[...child.names]}] start=${iso(t)} last=${iso(child.end)} parent=${parent.id} [${[...parent.names]}] by=${link.by}\n  ${(scan.firstPrompt?.sendLines ?? []).join("\n  ")}`,
      );
    }
    continue;
  }
  counts.unlinked++;
  const me = world.find((s) => s.sessionId === child.id);
  const named = me ? promptNamed(me, world) : "none";
  if (named === "none") counts.promptNone++;
  else if (named === "ambiguous") counts.promptAmbiguous++;
  else if (!atWorkAt(named.session, t)) {
    counts.notAtWork++;
    const parent = byId.get(named.session.sessionId) as Rebuilt;
    const marks = named.session.toolMarks;
    const before = Math.max(...marks.filter((m) => m <= t));
    const after = Math.min(...marks.filter((m) => m > t));
    const ex = exchanged(child, parent);
    if (ex) counts.notAtWorkExchanged++;
    details.push(
      `NOT_AT_WORK child=${child.id} start=${iso(t)} parent=${parent.id} [${[...parent.names]}] lastMarkBefore=${Number.isFinite(before) ? `${Math.round((t - before) / 1000)}s` : "none"} nextMarkAfter=${Number.isFinite(after) ? `${Math.round((after - t) / 1000)}s` : "none"} exchanged=${ex}`,
    );
  }
}
console.log(`transcripts: ${paths.length} (read: ${sessions.length})`);
console.log(`children (isChildSession): ${counts.children}, of which started in a terminal (a name and a prompt at launch): ${counts.terminalChildren}`);
console.log(`  linked by command: ${counts.byCommand}, by prompt: ${counts.byPrompt}`);
console.log(`    of those, with a session they never exchanged a message with: ${counts.never}`);
console.log(`  not linked: ${counts.unlinked} (prompt names none: ${counts.promptNone}, two or more: ${counts.promptAmbiguous}, named one not at work: ${counts.notAtWork}, of which exchanged later: ${counts.notAtWorkExchanged})`);
if (detailsPath) {
  writeFileSync(detailsPath, details.join("\n") + "\n");
  console.log(`details: ${detailsPath}`);
}
