import { asBlocks, isTurnEndLine, parseTimestamp, taskNotificationOf, type TranscriptEntry } from "./transcript-entry";
// What a session set up to wake itself later, from its transcript lines (TailInfo.wakes)

const finiteNumber = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const nonEmptyString = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

/** The ledger key of the ScheduleWakeup: one is pending at a time, and a new one replaces it */
export const SCHEDULED_WAKEUP_KEY = "wakeup";

/**
 * Picks up what the session set up to wake itself and what cancelled or ended it (see TailInfo.wakes). Each result is
 * told by its own fields, as Claude Code writes them in toolUseResult; the cancelling calls by their tool_use input.
 * turnEnds gets the time of each turn end
 */
export function collectWakes(
  entry: TranscriptEntry,
  at: number,
  starts: Map<string, { at: number; until?: number }>,
  ends: Map<string, number>,
  turnEnds?: number[],
): void {
  if (isTurnEndLine(entry)) {
    turnEnds?.push(at);
    return;
  }
  if (entry.type === "queue-operation" || (entry.type === "user" && typeof entry.message?.content === "string")) {
    const n = taskNotificationOfLine(entry);
    if (n?.hasStatus) ends.set(`monitor:${n.taskId}`, at);
    return;
  }
  if (entry.type === "assistant") {
    for (const b of asBlocks(entry.message?.content)) {
      if (b.type !== "tool_use") continue;
      const input = (typeof b.input === "object" && b.input !== null ? b.input : {}) as Record<string, unknown>;
      if (b.name === "CronDelete") {
        const id = nonEmptyString(input.id);
        if (id) ends.set(`cron:${id}`, at);
      } else if (b.name === "TaskStop") {
        const id = nonEmptyString(input.task_id) ?? nonEmptyString(input.shell_id);
        if (id) ends.set(`monitor:${id}`, at);
      }
    }
    return;
  }
  const r = entry.type === "user" ? entry.toolUseResult : undefined;
  if (!r || typeof r !== "object") return;
  const scheduledFor = finiteNumber(r.scheduledFor);
  if (scheduledFor !== undefined) {
    if (r.stopped === true || scheduledFor <= 0) ends.set(SCHEDULED_WAKEUP_KEY, at);
    else starts.set(SCHEDULED_WAKEUP_KEY, { at, until: scheduledFor });
    return;
  }
  const cronId = nonEmptyString(r.id);
  const nextFireAt = finiteNumber(r.nextFireAt);
  if (cronId && nextFireAt !== undefined) {
    starts.set(`cron:${cronId}`, r.recurring === true ? { at } : { at, until: nextFireAt });
    return;
  }
  const monitorId = nonEmptyString(r.taskId);
  const timeoutMs = finiteNumber(r.timeoutMs);
  if (monitorId && timeoutMs !== undefined) {
    starts.set(`monitor:${monitorId}`, r.persistent === true ? { at } : { at, until: at + timeoutMs });
  }
}

/**
 * The background command a user line's tool result started (run_in_background): its task id, and the file its output
 * goes to when the result names it (Claude Code keeps that file open while the command runs). The caller leaves out a
 * subagent's line, as for the other reads
 */
export function backgroundStartOf(entry: TranscriptEntry): { taskId: string; outputPath?: string } | undefined {
  if (entry.type !== "user") return undefined;
  const taskId = nonEmptyString(entry.toolUseResult?.backgroundTaskId);
  if (!taskId) return undefined;
  const outputPath = nonEmptyString(entry.toolUseResult?.backgroundOutputPath);
  return outputPath ? { taskId, outputPath } : { taskId };
}

/** The <task-notification> on a queue-operation line or a user line's text: a background command or a chick stopped,
    or a monitor sent an event (hasStatus false) or ended (true) */
export function taskNotificationOfLine(entry: TranscriptEntry): ReturnType<typeof taskNotificationOf> {
  if (entry.type === "queue-operation") return taskNotificationOf(entry.content);
  if (entry.type === "user" && typeof entry.message?.content === "string") return taskNotificationOf(entry.message.content);
  return undefined;
}

/** What can wake the session, read from lines (the whole transcript's, as scan_peer_names cut them down): background
    command starts, the task notifications, and the wakes collectWakes reads */
export interface WakeRead {
  backgroundStarts: Map<string, { at: number; outputPath?: string }>;
  notifications: Map<string, number>;
  wakes: { starts: Map<string, { at: number; until?: number }>; ends: Map<string, number>; turnEnds: number[] };
}

/** Reads the lines with the same rules as the tail window (readTail): backgroundStartOf, taskNotificationOfLine, collectWakes */
export function readWakeLines(entries: readonly TranscriptEntry[]): WakeRead {
  const read: WakeRead = {
    backgroundStarts: new Map(),
    notifications: new Map(),
    wakes: { starts: new Map(), ends: new Map(), turnEnds: [] },
  };
  for (const entry of entries) {
    const at = parseTimestamp(entry.timestamp);
    if (at === null) continue;
    const start = backgroundStartOf(entry);
    if (start) read.backgroundStarts.set(start.taskId, { at, ...(start.outputPath && { outputPath: start.outputPath }) });
    const n = taskNotificationOfLine(entry);
    if (n) read.notifications.set(n.taskId, Math.max(read.notifications.get(n.taskId) ?? 0, at));
    collectWakes(entry, at, read.wakes.starts, read.wakes.ends, read.wakes.turnEnds);
  }
  return read;
}
