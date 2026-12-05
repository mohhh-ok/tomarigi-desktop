// Whether a session's background command or chick still counts as running. Both deriveDoneEvent (holding done back) and
// wakeSourceOf (whether anything can wake the session) ask this, so they share one answer
import type { BackgroundTask, ChickView } from "./session-types";

/** A chick with no write for this long and no tool open has stopped (abandoned): it shows dozing (deriveState) */
export const CHICK_ABANDONED_MS = 10 * 60_000;
/** The same for a chick with a tool still open. Above the longest silent tool run seen in local chick transcripts (66.8
    minutes), so a long Bash or browser run isn't cut, while a chick that died in a tool stops holding its parent
    (docs/design/finished-chicks.md "Chicks that have finished") */
export const CHICK_TOOL_ABANDONED_MS = 2 * 60 * 60_000;
/** A background command not seen to end: no completion notification yet, and no check found it stopped
    (endStoppedBackgroundTasks in lib/background-check.ts). The ledger is read from the whole transcript, so a
    notification isn't missed; a command whose notification never comes ends by that check instead
    (docs/design/turn-verdicts.md "Turn verdicts") */
export function isBackgroundTaskRunning(task: BackgroundTask): boolean {
  return task.endedAt === undefined;
}

/** A chick that is running. Abandonment is already in its state (deriveState), so every reader (holding done back, what
    can wake the session, the parent's displayed state, the concierge's chicks_working) gets the same answer */
export function isChickRunning(chick: Pick<ChickView, "state">): boolean {
  return chick.state !== "done" && chick.state !== "dozing";
}
