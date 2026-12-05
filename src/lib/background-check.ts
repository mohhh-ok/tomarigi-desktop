// The ledgers of what can wake a Claude Code session, kept from the whole transcript and checked against the processes
// (docs/design/turn-verdicts.md "Turn verdicts"): a restart or a reload empties them, and the lines that started a
// command leave the tail window within seconds, so they are filled from the lines scan_peer_names picks out of the
// whole transcript; and a background command whose completion never comes ends once no process holds its output file
import { invoke } from "@tauri-apps/api/core";
import { addBackgroundTasks } from "./session-events";
import { addWakes } from "./session-wake";
import { backgroundTaskCache } from "./session-store";
import { readWakeLines } from "./transcript-wakes";
import type { TranscriptEntry } from "./transcript-entry";
import type { BackgroundTask } from "./session-types";

/** Adds what the lines (scan_peer_names' wake lines, read from the whole transcript) start and end to the session's
    ledgers, with the same rules as the tail window */
export function rememberWakeLines(viewId: string, lines: readonly TranscriptEntry[]): void {
  if (lines.length === 0) return;
  const read = readWakeLines(lines);
  addBackgroundTasks(viewId, read.backgroundStarts, read.notifications);
  addWakes(viewId, read.wakes);
}

/** A command is checked only once it has run this long: its notification is the usual end and comes at once */
export const CHECK_AFTER_MS = 60_000;
/** At most one check this often (Claude's own decision: it only catches a notification that never came) */
export const CHECK_EVERY_MS = 60_000;

/** The pending commands with an output file, started at least CHECK_AFTER_MS ago, in every session's ledger */
export function commandsToCheck(
  ledgers: ReadonlyMap<string, ReadonlyMap<string, BackgroundTask>>,
  now: number,
): BackgroundTask[] {
  const due: BackgroundTask[] = [];
  for (const tasks of ledgers.values()) {
    for (const task of tasks.values()) {
      if (task.endedAt === undefined && task.outputPath && now - task.startedAt >= CHECK_AFTER_MS) due.push(task);
    }
  }
  return due;
}

export type HeldFiles = (paths: string[]) => Promise<boolean[] | null>;

const heldFilesByApp: HeldFiles = (paths) => invoke<boolean[] | null>("held_files", { paths }).catch(() => null);

let lastCheckAt = Number.NEGATIVE_INFINITY;

/** For tests: the next call checks whatever the time */
export function resetBackgroundCheck(): void {
  lastCheckAt = Number.NEGATIVE_INFINITY;
}

/**
 * Ends the pending commands no process holds the output file of any more (the file gone counts too), at now: they
 * stopped without a notification the app read. A failed lookup ends nothing. At most once per CHECK_EVERY_MS
 */
export async function endStoppedBackgroundTasks(now: number, heldFiles: HeldFiles = heldFilesByApp): Promise<void> {
  if (now - lastCheckAt < CHECK_EVERY_MS) return;
  const due = commandsToCheck(backgroundTaskCache, now);
  if (due.length === 0) return;
  lastCheckAt = now;
  const held = await heldFiles(due.map((t) => t.outputPath as string));
  if (!held || held.length !== due.length) return;
  due.forEach((task, i) => {
    if (!held[i] && task.endedAt === undefined) task.endedAt = now;
  });
}
