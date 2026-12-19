// Whether anything can start a Claude Code session's next turn without the user (docs/design/turn-verdicts.md "Turn verdicts"). After
// a turn ends, a session goes on only when something wakes it: a background command's or a chick's notification, a
// message from another session, or a wakeup it scheduled. continuing from the reply's text holds only while one of
// these is there
import type { TailInfo } from "./transcript";
import type { BackgroundTask, ChickView, Wake } from "./session-types";
import { unwakeableCache, wakeCache } from "./session-store";
import { isBackgroundTaskRunning, isChickRunning } from "./session-activity";
import { SCHEDULED_WAKEUP_KEY } from "./transcript-wakes";

/**
 * How long after its start a session another session started from a terminal, still linked to no one, counts as one that
 * may report to a parent: such a child is linked only from its first message, so until then the app can't tell whose it
 * is (docs/design/watching.md "Watching"). The same 30 minutes as TEXT_CONTINUING_EXPIRES_MS (Claude's own decision)
 */
export const FRESH_UNLINKED_CHILD_MS = 30 * 60_000;

/** Adds the wakes seen in the tail to wakeCache and returns that session's ledger */
export function updateWakes(sessionId: string, tail: TailInfo): Map<string, Wake> {
  return addWakes(sessionId, tail.wakes);
}

/** Adds wake starts and ends to the session's ledger in wakeCache and returns it. Both the tail window and the
    whole-transcript read (scan_peer_names' wake lines) feed it */
export function addWakes(sessionId: string, read: TailInfo["wakes"]): Map<string, Wake> {
  let wakes = wakeCache.get(sessionId);
  if (!wakes) {
    wakes = new Map();
    wakeCache.set(sessionId, wakes);
  }
  for (const [key, start] of read?.starts ?? []) {
    const known = wakes.get(key);
    // A later ScheduleWakeup replaces the pending one (the same key), and its end starts over
    if (!known || start.at > known.at) wakes.set(key, { ...start });
  }
  for (const [key, endedAt] of read?.ends ?? []) {
    const known = wakes.get(key);
    if (known && endedAt >= known.at) known.endedAt = endedAt;
  }
  const wakeup = wakes.get(SCHEDULED_WAKEUP_KEY);
  if (wakeup) for (const t of read?.turnEnds ?? []) retireOnLaterTurnEnd(wakeup, t);
  return wakes;
}

/**
 * A ScheduleWakeup counts only until a turn other than the one that set it has ended: the earliest turn end after its
 * start is its own turn's, and a later one ends it. The tail window and the whole-transcript read can bring the turn ends
 * in any order (docs/design/turn-verdicts.md "Turn verdicts", the requirement under the wakeup)
 */
function retireOnLaterTurnEnd(wakeup: Wake, turnEndAt: number): void {
  if (turnEndAt <= wakeup.at || turnEndAt === wakeup.ownTurnEndAt) return;
  if (wakeup.ownTurnEndAt === undefined) {
    wakeup.ownTurnEndAt = turnEndAt;
    return;
  }
  const later = Math.max(turnEndAt, wakeup.ownTurnEndAt);
  wakeup.ownTurnEndAt = Math.min(turnEndAt, wakeup.ownTurnEndAt);
  wakeup.endedAt = wakeup.endedAt === undefined ? later : Math.min(wakeup.endedAt, later);
}

/** Whether a wake in the ledger can still fire: not cancelled, and its time hasn't passed */
export function pendingWakeOf(wakes: ReadonlyMap<string, Wake>, now: number): boolean {
  for (const w of wakes.values()) {
    if (w.endedAt !== undefined) continue;
    if (w.until === undefined || now < w.until) return true;
  }
  return false;
}

/** A session another session started, as freshUnlinkedChild sees it */
export interface ChildCandidate {
  rootId: string;
  sessionId: string;
  startedBySession: boolean;
  linked: boolean;
  startedAt?: number;
}

/**
 * The config roots where a session another session started is still linked to no one and started within
 * FRESH_UNLINKED_CHILD_MS: a parent there may be waiting on it although the app sees no link yet. Messages go only between
 * sessions of the same config dir, so it holds for that root only
 */
export function rootsWithFreshUnlinkedChild(candidates: ChildCandidate[], now: number): Set<string> {
  const roots = new Set<string>();
  for (const c of candidates) {
    if (!c.startedBySession || c.linked || c.startedAt === undefined) continue;
    if (now - c.startedAt <= FRESH_UNLINKED_CHILD_MS) roots.add(c.rootId);
  }
  return roots;
}

/**
 * Whether anything the app sees can start the session's next turn without the user: a running background command, a
 * running chick (not abandoned), a pending wakeup / cron / monitor, or, in its config root, a child started by another session that is
 * linked to no one yet. Watching is handled by sessionContinuing itself
 */
export function wakeSourceOf(input: Parameters<typeof ownWakePending>[0] & { freshUnlinkedChild: boolean }): boolean {
  return ownWakePending(input) || input.freshUnlinkedChild;
}

/**
 * Whether work the session itself started can still wake it: a running background command, a running chick, a pending
 * wakeup / cron / monitor. While it can, the session is continuing and its bird shows working, whatever its reply says
 * (SessionView.wakePending; docs/design/turn-verdicts.md "Turn verdicts")
 */
export function ownWakePending(input: {
  backgroundTasks: ReadonlyMap<string, BackgroundTask>;
  wakes: ReadonlyMap<string, Wake>;
  chicks: Pick<ChickView, "state">[];
  now: number;
}): boolean {
  const { backgroundTasks, wakes, chicks, now } = input;
  return [...backgroundTasks.values()].some(isBackgroundTaskRunning) || chicks.some(isChickRunning) || pendingWakeOf(wakes, now);
}

/**
 * How long nothing has been able to wake the session (SessionView.unwakeableForMs), remembered per write in
 * unwakeableCache: from its last write when nothing could wake it at the first scan after that write, otherwise from the
 * scan that first found nothing left. undefined while something can wake it
 */
export function unwakeableForMsOf(viewId: string, wakeable: boolean, writtenAt: number, now: number): number | undefined {
  const known = unwakeableCache.get(viewId);
  const sameWrite = known?.writtenAt === writtenAt;
  if (wakeable) {
    unwakeableCache.set(viewId, { writtenAt });
    return undefined;
  }
  const lostAt = sameWrite ? (known?.lostAt ?? now) : writtenAt;
  unwakeableCache.set(viewId, { writtenAt, lostAt });
  return Math.max(0, now - lostAt);
}
