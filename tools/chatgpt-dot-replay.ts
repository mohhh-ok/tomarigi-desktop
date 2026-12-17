// Reads the ChatGPT app's real log files of one launch and the dot's status file through the app's own DotLaunch /
// dotTail / deriveState / deriveSessionEvents (src/lib/chatgpt-dots.ts), and prints each dot room's state and events
// as of a time. Lines after that time are left out, so a past moment can be replayed from today's files
// Usage: bun tools/chatgpt-dot-replay.ts <day folder of the log> <pid of the launch> [--at <ISO time>] [--from <ISO time>]
//   --from: the time Tomarigi started (events before it are state only); defaults to the launch's first line
import { readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DotLaunch, dotTail, parseDotStatusLine, pidOfLogFile, DOT_NAME, DOT_STATUS_PATH, logLineTime, type DotLine } from "../src/lib/chatgpt-dots.ts";
import { deriveState } from "../src/lib/bird-state.ts";
import { deriveSessionEvents } from "../src/lib/session-events.ts";

const [dir, pidText, ...rest] = process.argv.slice(2);
if (!dir || !pidText) {
  console.error("Usage: bun tools/chatgpt-dot-replay.ts <day folder> <pid> [--at <ISO time>] [--from <ISO time>]");
  process.exit(1);
}
const option = (name: string) => {
  const i = rest.indexOf(name);
  return i >= 0 ? Date.parse(rest[i + 1]) : undefined;
};
const at = option("--at") ?? Date.now();
const pid = Number(pidText);

const lineTime = (line: string) => logLineTime(line) ?? Number.NaN;
const chunks = readdirSync(dir)
  .filter((name) => pidOfLogFile(name) === pid)
  .map((name) => {
    const kept = readFileSync(join(dir, name), "utf8")
      .split("\n")
      .filter((line) => lineTime(line) <= at);
    return { path: name, text: `${kept.join("\n")}\n`, start: 0 };
  });
if (chunks.length === 0) {
  console.error(`No log file of pid ${pid} in ${dir}`);
  process.exit(1);
}
const firstAt = Math.min(...chunks.flatMap((c) => c.text.split("\n").map(lineTime).filter((t) => !Number.isNaN(t))));
const from = option("--from") ?? firstAt;

let status: DotLine[] = [];
try {
  status = readFileSync(join(homedir(), DOT_STATUS_PATH.replace(/^~\//, "")), "utf8")
    .split("\n")
    .flatMap((raw) => parseDotStatusLine(raw, at) ?? [])
    .filter((line) => line.at <= at);
} catch {
  // No status file: the log rules only
}

// The app takes the launch's start from ps and drops status lines from before it; the log's first line stands for it
const launch = Object.assign(new DotLaunch(), { startedAt: firstAt });
launch.feed(chunks, at, status);
// The app applies lines 2 seconds late, at its next poll; fed once, lines in the last 2 seconds before --at are left out
if (launch.rooms.size === 0) console.error(`No dot room in the log of pid ${pid} up to ${new Date(at).toISOString()}`);
for (const [roomId, room] of launch.rooms) {
  const tail = dotTail(room, from);
  const state = deriveState(tail, at - (tail.lastEventAt ?? at), false);
  const events = deriveSessionEvents(tail, roomId, DOT_NAME, [], new Map(), undefined, at);
  const local = (t: number) => new Date(t).toLocaleTimeString("ja-JP", { hour12: false });
  console.log(`room ${roomId} as of ${local(at)}: ${state} (phase ${room.phase}, turn ${room.turn})`);
  for (const e of events.slice(-8)) console.log(`  ${local(e.at)} ${e.type}${e.assistantText ? ` ${e.assistantText}` : ""}`);
}
