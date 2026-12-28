// Module-level state of the session scan (lib/sessions.ts). Every cache and ledger kept across scans lives here,
// so the session-*.ts modules share the same instances. Values that are reassigned on a scan are properties of
// scanState / eventLogState, since a module can't reassign a binding it imported
import type { BeforeFirstPrompt, FirstPrompt } from "./watching";
import type { LaunchLink } from "./launch-links";
import { sessionIdOfViewId } from "./session-liveness";
import type { LatestTurn } from "./watching-turns";
import type { BlockedCalls } from "./blocked-calls";
import type { TurnSends } from "./turn-sends";
import type { TailInfo } from "./transcript";
import type { TypedMessage } from "./typed-messages";
import type { BackgroundTask, BirdState, ChickMeta, FoundEntry, SessionEvent, Wake } from "./session-types";

interface CacheEntry {
  size: number;
  lastModified: number;
  tail: TailInfo;
}

export const tailCache = new Map<string, CacheEntry>();

// key: parent session id. Chick completion signals from the whole parent transcript (scanChickSignals), read
// only for parents that have subagents. end is how far the file has been read; later reads cover only what was
// appended. The tail window alone loses records of chicks that finished long ago in a long-lived parent
export const chickSignalLedger = new Map<string, { end: number; signals: Map<string, number> }>();
// key: chickId. Pruned when no longer displayed (meta.json is re-read if it reappears)
export const chickMetaCache = new Map<string, ChickMeta>();
// key: session id. In sessions with huge tool output, the trailing 64KB window can fill up with tool results
// alone and contain no user message at all (this happened in practice).
// Remember the last seen snippet and keep showing it after it scrolls out of the window
export const snippetCache = new Map<string, string>();
// key: session id. The messages a person typed in the current turn, oldest first (anger mark input; feedTurnMessages
// in lib/session-tail.ts), read in transcript order. For the same reason as snippetCache, and because a message can even
// be appended and pushed out of the window between two polls (a large tool result right after it), keep the ones seen
// so the turn verdict still gets every message of its turn. afterText: the last line that counts was an assistant
// text line, so a person's message or command line next ends the turn. lastAt / lastKeys: where reading stopped (the window is re-read on
// every poll). startedAt: the line that began the current turn (a person's message or command line), when read. texts: the assistant
// text lines since then, the newest kept (the Requests tab's request in the middle of a turn)
export const turnMessageCache = new Map<
  string,
  {
    messages: { at: number; text: string }[];
    afterText: boolean;
    lastAt: number;
    lastKeys: Set<string>;
    startedAt?: number;
    inputAt?: number;
    texts?: { at: number; text: string }[];
  }
>();
// key: parent session id. Ledger of background tasks (run_in_background) (key: task-id).
// Start lines (TailInfo.backgroundTaskStarts) scroll out of the tail window within tens of seconds (measured:
// already outside the window at the turn end 50 seconds after start), so remember them while visible. A reload or a
// restart empties it, so it is also filled from the whole transcript (rememberWakeLines in lib/background-check.ts).
// Completion is filled from the parent tail's chickSignals (task-id → time from <task-notification>), the whole
// transcript's notifications, and the check that the command still runs (endStoppedBackgroundTasks).
// Used for the suppression check in deriveDoneEvent
export const backgroundTaskCache = new Map<string, Map<string, BackgroundTask>>();
// key: session id. Ledger of what the session set up to wake itself (TailInfo.wakes; key as there), kept for the same
// reason as backgroundTaskCache. Used for sessionContinuing in lib/turn-verdict.ts (pendingWakeOf in lib/session-wake.ts)
export const wakeCache = new Map<string, Map<string, Wake>>();
// key: session (view id). Since when nothing can wake the session, for the write it has made last (writtenAt): lostAt is
// that write when nothing could wake it from the first scan that saw it, or the first scan that found the last wake gone.
// Absent lostAt: something could wake it at that write. Gives SessionView.unwakeableForMs
export const unwakeableCache = new Map<string, { writtenAt: number; lostAt?: number }>();

// Watching (docs/design/watching.md "Watching"): per session (view id), the names of peers it exchanged inter-session
// messages with, and the earliest and the latest time for each. Kept across scans so that traces that left the tail
// window remain. first tells which of a child's parents it was linked to first (watchParentOf in lib/watching.ts;
// docs/design/concierge.md "The watch link")
export const peerNameCache = new Map<string, Map<string, { first: number; last: number }>>();
// How far into the transcript the exchange traces have been read (end of scan_peer_names in Rust). To pick up
// traces outside the tail window too, the first read covers the whole file and later reads only the new part
export const peerScanOffset = new Map<string, number>();
// The first prompt of each session's transcript (view id), read once from the top of the file (FirstPrompt in
// lib/watching.ts). Tells a session started by another session (docs/design/watching.md "Watching")
export const firstPromptCache = new Map<string, FirstPrompt>();
// key: session (view id). What came before its first prompt, while that hasn't come, as scan_peer_names left it at peerScanOffset
export const beforeFirstPromptCache = new Map<string, BeforeFirstPrompt>();
// Per session (view id), its Bash calls that may start a named session, by tool_use id: the names (launchedNames in
// lib/launch-links.ts), when, and whether the result failed (absent until read); and the times of its tool calls and
// results, from the oldest start a session not yet known as no child could have (docs/design/watching.md "Watching", a
// session started in a terminal by another)
export const launchCallCache = new Map<string, Map<string, { names: string[]; at: number; failed?: boolean }>>();
export const toolMarkCache = new Map<string, number[]>();
// The launch links logged already ("parent child"), so each is logged once
export const loggedLaunchLinks = new Set<string>();
// key: the child's session id. The pairs linked by prompt (launchLinks), kept while both sessions run and dropped once neither is on screen any more (pruneCaches): the
// link is read from tool marks that only the newest TOOL_MARKS_KEPT per session keep, so a parent that kept working
// after the start would otherwise drop its link to a child that hasn't sent it anything yet
export const promptLinkCache = new Map<string, LaunchLink>();
export const latestTurns = new Map<string, LatestTurn>();
// key: session (view id). What its last few turns sent to other sessions (lib/turn-sends.ts), from the whole-file read
// and the tail window. Kept across scans: a long turn's prompt and its early messages fall out of the tail window
export const turnSendsCache = new Map<string, TurnSends[]>();
// key: session (view id). The calls auto mode blocked, as scan_peer_names left them at peerScanOffset
export const blockedCallCache = new Map<string, BlockedCalls>();
// Machine state and last write time of each session (sessionId) in the previous scan. Used to decide whether
// a peer is active, and for the watching done suppression (peers are passed in the same way as chicks)
export const lastPeerStates = new Map<string, { state: BirdState; lastWriteAt: number }>();
// Last time a peer was active (sessionId → epoch ms). Used for the watching grace period (lib/watching.ts)
export const peerLastActiveAt = new Map<string, number>();

// Liveness (lib/session-liveness.ts; see the NEVER_SEEN_GRACE_MS comment there).
// Number of consecutive reads where it was not seen (view id). Cleared when seen
export const missCounts = new Map<string, number>();
// Sessions seen alive (view id). Pruned together with the bird (a removed session is no longer a candidate, so
// it can't come back through the grace period)
export const seenAliveIds = new Set<string>();
// Sessions removed within the last NEVER_SEEN_GRACE_MS (view id → removal time). A transcript written just before
// its process ended is still inside the grace, and would otherwise come back as a never-seen candidate
export const recentlyEndedAt = new Map<string, number>();
// Claude Code transcripts listed so far (view id), and the roots listed completely at least once. A transcript not
// known on a later listing is new, and gets the grace from transcriptAppearedAt (pruned once the grace is over)
export const knownTranscriptIds = new Set<string>();
export const listedRootIds = new Set<string>();
export const transcriptAppearedAt = new Map<string, number>();

export const sessionEventCache = new Map<string, SessionEvent>(); // key: SessionEvent.key. Deduplicates the same event

// key: a Claude desktop app session's `local_…` id. Whether its record says it is a side chat (lib/side-chats.ts). A
// record's spawnedFrom never changes, so an answer is kept for good: one boolean per desktop session seen
export const sideChatByHostId = new Map<string, boolean>();

// key: `<rootId>:<threadId>`. Where each live thread's rollout was found (the path never changes)
export const codexRolloutPathCache = new Map<string, string>();

export const scanState = {
  // Log only when the result of resolving link names changes
  lastWatchSignature: "",
  // Birds shown after the previous read (view id). They stay candidates even when this read can't see their process,
  // so that they go through the miss count instead of vanishing on a single unreliable read
  trackedIds: new Set<string>(),
  // sessionId a conversation was handed over to (TailInfo.continuedIn) → sessionId it came from. Rebuilt on every
  // scan. The new session can run in a Claude Code background process whose tty isn't a terminal pane, while the
  // pane that shows it is still the old process, so jumping falls back along this (lib/terminal-focus.ts)
  continuedFrom: new Map<string, string>(),
  // view id → pid of the session's process on the last scan (the target of a jump; lib/agents.ts)
  jumpPids: new Map<string, number>(),
  // Close requests' deciding sessions (deciderKey), set by the page on every poll, and those of them whose transcript
  // is in a watched folder, found on the next scan (lib/watched-deciders.ts)
  askedDeciders: new Set<string>(),
  watchedDeciders: new Set<string>(),
};

// Persistent event log for debugging (the debug log screen). Unlike sessionEventCache it is not cleared by the
// 30-minute TTL; only the last MAX_EVENT_LOG entries are kept. knownLogKeys is an all-time marker of "has this
// ever been written to the log", and acts as a barrier against double appends to the log even when the same
// event is re-derived from the tail after sessionEventCache pruned it by the 30-minute TTL (which looks like
// a "new insert" from cacheEvent's point of view).
export const eventLogState = {
  entries: [] as SessionEvent[], // in append order (last is newest). The persisted data itself
  dirty: false, // whether this scan appended anything new to the persistent log. Saved once at the end of scanSessions
  // Right after startup, restoring the persistent log (async) hasn't finished. A "new insert" that arrives
  // before restoring can't be told apart from restored keys and would be appended twice, so it is held in
  // pending until restoring completes, then merged all at once.
  // "failed" is not turned into a "restore failed, so it's fine to continue empty" state —
  // this log is the only copy and can't be re-derived, so calling saveEventLog in the pre-restore state and
  // overwriting it with nothing (or only this scan's events) would erase the existing history.
  // On failure it stays fixed at "failed" and never passes the save gate (=== "done") at the end of scanSessions.
  hydration: "none" as "none" | "loading" | "done" | "failed",
};
export const knownLogKeys = new Set<string>();
export const pendingLogEvents: SessionEvent[] = [];

/**
 * Prunes caches for entries no longer shown (process ended). Even if sessions pile up day after day with the app
 * left open, the caches only hold what is displayed. skippedIds were read but not shown (their tail stays cached)
 */
export function pruneCaches(found: FoundEntry[], skippedIds: Set<string>): void {
  const liveIds = new Set<string>();
  for (const f of found) {
    liveIds.add(f.id);
    for (const c of f.chicks) liveIds.add(c.view.id);
  }
  for (const key of tailCache.keys()) {
    if (!liveIds.has(key) && !skippedIds.has(key)) tailCache.delete(key);
  }
  for (const key of chickMetaCache.keys()) if (!liveIds.has(key)) chickMetaCache.delete(key);
  for (const key of snippetCache.keys()) if (!liveIds.has(key)) snippetCache.delete(key);
  for (const key of turnMessageCache.keys()) if (!liveIds.has(key)) turnMessageCache.delete(key);
  for (const key of backgroundTaskCache.keys()) if (!liveIds.has(key)) backgroundTaskCache.delete(key);
  for (const key of wakeCache.keys()) if (!liveIds.has(key)) wakeCache.delete(key);
  for (const key of unwakeableCache.keys()) if (!liveIds.has(key)) unwakeableCache.delete(key);
  for (const key of chickSignalLedger.keys()) if (!liveIds.has(key)) chickSignalLedger.delete(key);
  for (const key of peerNameCache.keys()) if (!liveIds.has(key)) peerNameCache.delete(key);
  for (const key of peerScanOffset.keys()) if (!liveIds.has(key)) peerScanOffset.delete(key);
  for (const key of firstPromptCache.keys()) if (!liveIds.has(key)) firstPromptCache.delete(key);
  for (const key of beforeFirstPromptCache.keys()) if (!liveIds.has(key)) beforeFirstPromptCache.delete(key);
  for (const key of launchCallCache.keys()) if (!liveIds.has(key)) launchCallCache.delete(key);
  for (const key of toolMarkCache.keys()) if (!liveIds.has(key)) toolMarkCache.delete(key);
  const liveSessionIds = new Set([...liveIds].map(sessionIdOfViewId));
  for (const [child, link] of promptLinkCache) {
    if (!liveSessionIds.has(link.parent) && !liveSessionIds.has(child)) promptLinkCache.delete(child);
  }
  for (const logged of loggedLaunchLinks) {
    if (!logged.split(" ").some((id) => liveSessionIds.has(id))) loggedLaunchLinks.delete(logged);
  }
  for (const key of latestTurns.keys()) if (!liveIds.has(key)) latestTurns.delete(key);
  for (const key of turnSendsCache.keys()) if (!liveIds.has(key)) turnSendsCache.delete(key);
  for (const key of blockedCallCache.keys()) if (!liveIds.has(key)) blockedCallCache.delete(key);
  for (const key of desktopHostByViewId.keys()) if (!liveIds.has(key)) desktopHostByViewId.delete(key);
  for (const key of typedCache.keys()) if (!liveIds.has(key)) typedCache.delete(key);
  // Card keys start with the view id (cardKey in lib/proposals.ts)
  for (const key of startedCardCache) if (!liveIds.has(key.split("\n")[0])) startedCardCache.delete(key);
  for (const key of cardReadSince.keys()) if (!liveIds.has(key.split("\n")[0])) cardReadSince.delete(key);
}

// The Claude desktop app proposal cards the user started (cardKey in lib/proposals.ts: view id and task id), read from
// the app's records (readStartedCards in lib/session-watch.ts). A started card stays started while its session is shown
export const startedCardCache = new Set<string>();
// For each card not known as started (cardKey): from when the app's records were last read for it (epoch ms), so the
// next read asks only for records written since
export const cardReadSince = new Map<string, number>();
// The desktop app's `local_<id>` of a session (view id) looked up in the app's records, when its sessions/<pid>.json
// gives none (null: no record names it)
export const desktopHostByViewId = new Map<string, string | null>();
// key: session id. The newest messages the user typed in the session, oldest first (the Requests tab's input,
// docs/design/requests.md "When it is asked"): read back from the end once when the session is first seen, then fed by
// every read, so a message stays after it leaves the tail window
export const typedCache = new Map<string, TypedMessage[]>();
