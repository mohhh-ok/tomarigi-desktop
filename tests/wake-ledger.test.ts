// What can wake a Claude Code session is kept from the whole transcript and checked against the processes
// (docs/design/turn-verdicts.md "Turn verdicts", the requirement under the background command): a restart or a reload
// empties the ledgers, a start line leaves the last 64KB, and a command may run longer than 30 minutes. Lines shaped like
// the records Claude Code writes; ids, paths and texts made up
import { beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readTail, TAIL_BYTES } from "../src/lib/transcript.ts";
import { updateBackgroundTasks } from "../src/lib/session-events.ts";
import { backgroundTaskCache, wakeCache } from "../src/lib/session-store.ts";
import { updateWakes, wakeSourceOf } from "../src/lib/session-wake.ts";
import { sessionContinuing, TEXT_CONTINUING_EXPIRES_MS, withTurnVerdict } from "../src/lib/turn-verdict.ts";
import {
  CHECK_AFTER_MS,
  CHECK_EVERY_MS,
  commandsToCheck,
  endStoppedBackgroundTasks,
  rememberWakeLines,
  resetBackgroundCheck,
} from "../src/lib/background-check.ts";
import type { TranscriptEntry } from "../src/lib/transcript-entry.ts";
import type { SessionView } from "../src/lib/session-types.ts";
import { fileOf } from "./helpers/native-file.ts";

const OWN = "5e5e5e5e-0000-4000-8000-0000000000aa";
const MIN = 60_000;
const FIXTURES = join(import.meta.dir, "fixtures");
// The fixture's lines, and what scan_peer_names picks out of them (its Rust test checks it gives exactly these)
const fixtureLines: object[] = readFileSync(join(FIXTURES, "wake-lines.jsonl"), "utf8")
  .split("\n")
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l));
const scannedLines: TranscriptEntry[] = JSON.parse(readFileSync(join(FIXTURES, "wake-lines.expected.json"), "utf8"));
const at = (iso: string) => Date.parse(iso);

beforeEach(() => {
  backgroundTaskCache.clear();
  wakeCache.clear();
  resetBackgroundCheck();
});

describe("the whole-transcript read gives the same ledgers as the tail window", () => {
  test("the fixture through readTail and through scan_peer_names' wake lines", async () => {
    const tail = await readTail(fileOf(fixtureLines), { ownSessionId: OWN });
    const fromTail = { tasks: updateBackgroundTasks("tail", tail), wakes: updateWakes("tail", tail) };
    rememberWakeLines("scan", scannedLines);
    expect(backgroundTaskCache.get("scan")).toEqual(fromTail.tasks);
    expect(wakeCache.get("scan")).toEqual(fromTail.wakes);
  });

  test("what the fixture starts and ends", () => {
    rememberWakeLines("scan", scannedLines);
    const tasks = backgroundTaskCache.get("scan");
    expect(tasks?.get("bgrender1")).toEqual({
      startedAt: at("2026-03-01T10:00:06.000Z"),
      outputPath: "/tmp/claude-test/project/session/tasks/bgrender1.output",
    });
    expect(tasks?.get("bgold1")).toEqual({ startedAt: at("2026-03-01T10:00:07.000Z"), endedAt: at("2026-03-01T10:01:00.000Z") });
    // A subagent's command and a copied line of another session's are not this session's
    expect(tasks?.has("bgchick1")).toBe(false);
    expect(tasks?.has("bgforeign1")).toBe(false);
    const wakes = wakeCache.get("scan");
    // A monitor's event (no status) doesn't end it
    expect(wakes?.get("monitor:mon1")).toEqual({ at: at("2026-03-01T10:01:10.000Z"), until: at("2026-03-01T10:01:10.000Z") + 900_000 });
    // Its own turn ended at 10:03:20; the turn that ended at 10:06:00.100 retires it (another session's copied turn end doesn't)
    expect(wakes?.get("wakeup")).toEqual({
      at: at("2026-03-01T10:03:00.000Z"),
      until: 1772360400000,
      ownTurnEndAt: at("2026-03-01T10:03:20.000Z"),
      endedAt: at("2026-03-01T10:06:00.100Z"),
    });
    expect(wakes?.get("cron:cron7")).toEqual({ at: at("2026-03-01T10:03:10.000Z") });
  });
});

describe("the case: a command started before the last 64KB, the ledgers emptied by a reload", () => {
  // The background command started, then more than 64KB was written in the same turn, then the reply
  const filler = (i: number) => ({
    type: "user",
    sessionId: OWN,
    isSidechain: false,
    timestamp: new Date(at("2026-03-01T10:00:10.000Z") + i).toISOString(),
    message: { content: [{ type: "tool_result", tool_use_id: `f${i}`, content: "x".repeat(2000) }] },
  });
  const lines = [
    ...fixtureLines.slice(0, 3),
    ...Array.from({ length: Math.ceil((TAIL_BYTES * 1.5) / 2000) }, (_, i) => filler(i)),
    {
      type: "assistant",
      sessionId: OWN,
      isSidechain: false,
      timestamp: "2026-03-01T10:06:00.000Z",
      message: { content: [{ type: "text", text: "Wrote the summary; waiting for the 14 reports." }] },
    },
  ];
  const NOW = at("2026-03-01T10:06:00.000Z") + 33 * MIN;
  const stopped = { chicks: [], freshUnlinkedChild: false, now: NOW };

  test("the tail window alone no longer sees the start: nothing can wake it", async () => {
    const tail = await readTail(fileOf(lines), { ownSessionId: OWN });
    expect(tail.backgroundTaskStarts.has("bgrender1")).toBe(false);
    expect(wakeSourceOf({ backgroundTasks: updateBackgroundTasks(OWN, tail), wakes: updateWakes(OWN, tail), ...stopped })).toBe(false);
  });

  test("the first poll's whole read brings it back, and it holds past 30 minutes without a write", async () => {
    const tail = await readTail(fileOf(lines), { ownSessionId: OWN });
    rememberWakeLines(OWN, scannedLines.slice(0, 1));
    const wakeable = wakeSourceOf({ backgroundTasks: updateBackgroundTasks(OWN, tail), wakes: updateWakes(OWN, tail), ...stopped });
    expect(wakeable).toBe(true);
    const sinceMs = 33 * MIN;
    expect(sinceMs).toBeGreaterThan(TEXT_CONTINUING_EXPIRES_MS);
    expect(sessionContinuing(true, undefined, sinceMs, undefined, wakeable)).toEqual({ continuing: true, expired: false });
    const view = { id: OWN, sinceMs, state: "dozing", reply: { at: 0, text: "x" }, wakeable: true } as unknown as SessionView;
    expect(withTurnVerdict(view, { continuing: true }).continuing).toBe(true);
    // Codex and SDK sessions (no wakeable) keep the 30 minutes as their only end
    expect(sessionContinuing(true, undefined, sinceMs, undefined)).toMatchObject({ continuing: false, expired: true });
  });
});

describe("a command whose notification never comes ends once no process holds its output file", () => {
  const T = at("2026-03-01T10:00:00.000Z");
  const start = (path?: string, ms = 0) =>
    rememberWakeLines(OWN, [
      { type: "user", timestamp: new Date(T + ms).toISOString(), toolUseResult: { backgroundTaskId: "bg1", ...(path && { backgroundOutputPath: path }) } },
    ]);

  test("not held: ended at the check's time, and nothing can wake the session", async () => {
    start("/tmp/claude-test/bg1.output");
    const now = T + CHECK_AFTER_MS;
    let asked: string[] = [];
    await endStoppedBackgroundTasks(now, async (paths) => ((asked = paths), [false]));
    expect(asked).toEqual(["/tmp/claude-test/bg1.output"]);
    const tasks = backgroundTaskCache.get(OWN);
    expect(tasks?.get("bg1")?.endedAt).toBe(now);
    expect(wakeSourceOf({ backgroundTasks: tasks ?? new Map(), wakes: new Map(), chicks: [], freshUnlinkedChild: false, now })).toBe(false);
  });

  test("held, or the lookup failed: still pending", async () => {
    start("/tmp/claude-test/bg1.output");
    await endStoppedBackgroundTasks(T + CHECK_AFTER_MS, async () => [true]);
    expect(backgroundTaskCache.get(OWN)?.get("bg1")?.endedAt).toBeUndefined();
    resetBackgroundCheck();
    await endStoppedBackgroundTasks(T + 2 * CHECK_AFTER_MS, async () => null);
    expect(backgroundTaskCache.get(OWN)?.get("bg1")?.endedAt).toBeUndefined();
  });

  test("checked only after a minute, at most once a minute, and only with an output file", async () => {
    start("/tmp/claude-test/bg1.output");
    expect(commandsToCheck(backgroundTaskCache, T + CHECK_AFTER_MS - 1)).toEqual([]);
    let calls = 0;
    const held = async () => (calls++, [true]);
    await endStoppedBackgroundTasks(T + CHECK_AFTER_MS, held);
    await endStoppedBackgroundTasks(T + CHECK_AFTER_MS + CHECK_EVERY_MS - 1, held);
    expect(calls).toBe(1);
    await endStoppedBackgroundTasks(T + CHECK_AFTER_MS + CHECK_EVERY_MS, held);
    expect(calls).toBe(2);
    backgroundTaskCache.clear();
    start(undefined);
    expect(commandsToCheck(backgroundTaskCache, T + 60 * MIN)).toEqual([]);
  });

  test("a notification read later still ends it at its own time", async () => {
    start("/tmp/claude-test/bg1.output");
    rememberWakeLines(OWN, [
      { type: "queue-operation", timestamp: new Date(T + 5 * MIN).toISOString(), content: "<task-notification>\n<task-id>bg1</task-id>\n<status></status>\n</task-notification>" },
    ]);
    expect(backgroundTaskCache.get(OWN)?.get("bg1")?.endedAt).toBe(T + 5 * MIN);
  });
});
