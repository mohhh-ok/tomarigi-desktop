// Watching links between sessions (docs/design/watching.md "Watching")
import { invoke } from "@tauri-apps/api/core";
import type { BlockedCalls } from "./blocked-calls";
import { isChildSession, isPeerActive, peerLookup, sessionStartOf, startedBySession, type BeforeFirstPrompt, type FirstPrompt, type PeerMotion } from "./watching";
import { rememberLatestTurn, type LatestTurn, type TurnRead } from "./watching-turns";
import type { FoundEntry, LiveSession, PeerLink, SessionView } from "./session-types";
import {
  beforeFirstPromptCache,
  cardReadSince,
  desktopHostByViewId,
  firstPromptCache,
  latestTurns,
  lastPeerStates,
  launchCallCache,
  loggedLaunchLinks,
  peerLastActiveAt,
  peerNameCache,
  peerScanOffset,
  promptLinkCache,
  scanState,
  startedCardCache,
  toolMarkCache,
  turnSendsCache,
  blockedCallCache,
} from "./session-store";
import { launchedNames, launchLinks, promptRecipients, type LaunchSession } from "./launch-links";
import { rememberTurnSends, turnSendsOfScan, type TurnSendsScan } from "./turn-sends";
import { pendingProposalsOf } from "./transcript-desktop";
import { cardKey } from "./proposals";
import { rememberWakeLines } from "./background-check";
import type { TranscriptEntry } from "./transcript-entry";
import { sessionIdOfViewId } from "./session-liveness";

export interface WatchLinks {
  liveBySessionId: Map<string, LiveSession>;
  viewIdBySessionId: Map<string, string>;
  peerLinksOf: (ownSessionId: string) => PeerLink[];
  /** Whether the session (view id) was started by another session (startedBySession in lib/watching.ts) */
  startedBySessionOf: (viewId: string) => boolean;
  /** Whether the session (view id) is a child, for its ◎ in the Concierge tab (isChildSession in lib/watching.ts) */
  childOf: (viewId: string) => boolean;
  latestTurnOf: (viewId: string) => LatestTurn | undefined;
  /** The time of the first trace between two linked sessions (sessionIds), in either one's transcript (watchParentOf in
   * lib/watching.ts); undefined when it isn't known */
  firstLinkedAt: (a: string, b: string) => number | undefined;
  /** The proposal cards the user started (cardKey in lib/proposals.ts), from the desktop app's records */
  startedCards: ReadonlySet<string>;
}

// Watching links (docs/design/watching.md "Watching"). Match the names (or desktop app ids) of peers exchanged with against
// the running sessions to get sessionIds, and link both ways (a trace on either side counts as linked)
export async function resolveWatchLinks(withTail: FoundEntry[], liveSessions: LiveSession[]): Promise<WatchLinks> {
  const peerOf = peerLookup(liveSessions);
  const liveBySessionId = new Map<string, LiveSession>();
  for (const live of liveSessions) liveBySessionId.set(live.sessionId, live);
  const viewIdBySessionId = new Map<string, string>();
  const links = new Map<string, Set<string>>();
  const firstLinkAt = new Map<string, number>();
  const link = (a: string, b: string) => {
    if (a === b) return;
    if (!links.has(a)) links.set(a, new Set());
    links.get(a)?.add(b);
  };
  const claudeEntries = withTail.filter((f) => f.agent === "claude");
  await Promise.all(
    claudeEntries.map(async (f) => {
      const start = peerScanOffset.get(f.id) ?? 0;
      try {
        const scan = await invoke<
          TurnRead & {
            names: [string, string][];
            firstPrompt?: FirstPrompt | null;
            end: number;
            wakeLines?: TranscriptEntry[];
            blockedCalls?: BlockedCalls;
            beforeFirstPrompt?: BeforeFirstPrompt | null;
          } & TurnSendsScan &
            LaunchScan
        >("scan_peer_names", {
          path: f.file.path,
          start,
          pendingLaunchIds: start === 0 ? [] : pendingLaunchIdsOf(f.id),
          blockedCalls: blockedCallCache.get(f.id),
          beforeFirstPrompt: beforeFirstPromptCache.get(f.id),
        });
        if (scan.blockedCalls) blockedCallCache.set(f.id, scan.blockedCalls);
        rememberLaunchTraces(f.id, scan);
        if (scan.firstPrompt) firstPromptCache.set(f.id, scan.firstPrompt);
        if (scan.beforeFirstPrompt) beforeFirstPromptCache.set(f.id, scan.beforeFirstPrompt);
        else beforeFirstPromptCache.delete(f.id);
        rememberLatestTurn(latestTurns, f.id, scan);
        rememberTurnSends(turnSendsCache, f.id, turnSendsOfScan(scan), { replace: scan.start === 0 });
        rememberWakeLines(f.id, scan.wakeLines ?? []);
        peerScanOffset.set(f.id, scan.end);
        for (const [name, timestamp] of scan.names) {
          const at = Date.parse(timestamp);
          if (Number.isFinite(at)) rememberPeerName(f.id, name, at);
        }
      } catch {
        // If it can't be read, decide only from the traces within the tail window (tail.peerNames)
      }
    }),
  );
  for (const f of claudeEntries) {
    const ownSessionId = sessionIdOfViewId(f.id);
    viewIdBySessionId.set(ownSessionId, f.id);
    for (const [name, at] of f.tail.peerNames) rememberPeerName(f.id, name, at);
    for (const [name, { first }] of peerNameCache.get(f.id) ?? []) {
      const peer = peerOf(name);
      if (!peer) continue;
      link(ownSessionId, peer.sessionId);
      link(peer.sessionId, ownSessionId);
      const key = pairKey(ownSessionId, peer.sessionId);
      firstLinkAt.set(key, Math.min(firstLinkAt.get(key) ?? Infinity, first));
    }
  }
  // Sessions started in a terminal by another, linked from their start (docs/design/watching.md "Watching")
  const launchSessions = liveSessions.map((live) => launchSessionOf(live, viewIdBySessionId.get(live.sessionId)));
  const launched = launchLinks(launchSessions);
  const launchedChildren = new Set(launched.map((l) => l.child));
  for (const l of launched) if (l.by === "prompt") promptLinkCache.set(l.child, l);
  // A pair once linked by prompt stays linked while both run (its marks may have been pushed out since)
  const kept = [...promptLinkCache.values()].filter(
    (l) => !launchedChildren.has(l.child) && liveBySessionId.has(l.parent) && liveBySessionId.has(l.child),
  );
  for (const l of [...launched, ...kept]) {
    link(l.parent, l.child);
    link(l.child, l.parent);
    const key = pairKey(l.parent, l.child);
    firstLinkAt.set(key, Math.min(firstLinkAt.get(key) ?? Infinity, l.at));
    const logged = `${l.parent} ${l.child}`;
    if (!loggedLaunchLinks.has(logged)) {
      loggedLaunchLinks.add(logged);
      const nameOf = (id: string) => liveBySessionId.get(id)?.name ?? id.slice(0, 8);
      void invoke("log", { line: `[watch] started ${nameOf(l.parent)} -> ${nameOf(l.child)} by ${l.by}` }).catch(() => {});
    }
  }
  const peerLinksOf = (ownSessionId: string): PeerLink[] =>
    [...(links.get(ownSessionId) ?? [])].map((sessionId) => {
      const live = liveBySessionId.get(sessionId);
      return {
        sessionId,
        viewId: viewIdBySessionId.get(sessionId),
        name: live?.name ?? sessionId.slice(0, 8),
        cwd: live?.cwd,
        startedAt: live && sessionStartOf(live),
        ...peerMotion(sessionId, live?.status),
      };
    });
  const watchSignature = [...links.entries()]
    .map(([a, bs]) => `${liveBySessionId.get(a)?.name ?? a.slice(0, 8)} <-> ${[...bs].map((b) => liveBySessionId.get(b)?.name ?? b.slice(0, 8)).sort().join(", ")}`)
    .sort()
    .join("\n");
  if (watchSignature !== scanState.lastWatchSignature) {
    scanState.lastWatchSignature = watchSignature;
    // Log only the name mapping (message bodies are neither read nor logged)
    void invoke("log", { line: `[watch] links\n${watchSignature || "(none)"}` }).catch(() => {});
  }
  const startedBySessionOf = (viewId: string) =>
    startedBySession(firstPromptCache.get(viewId), latestTurns.get(viewId)?.starter?.kind === "typed");
  const childOf = (viewId: string) => isChildSession(firstPromptCache.get(viewId));
  await readStartedCards(claudeEntries, liveBySessionId);
  const latestTurnOf = (viewId: string) => latestTurns.get(viewId);
  const firstLinkedAt = (a: string, b: string) => firstLinkAt.get(pairKey(a, b));
  return {
    liveBySessionId,
    viewIdBySessionId,
    peerLinksOf,
    startedBySessionOf,
    childOf,
    latestTurnOf,
    firstLinkedAt,
    startedCards: startedCardCache,
  };
}

const pairKey = (a: string, b: string) => (a < b ? `${a} ${b}` : `${b} ${a}`);

function rememberPeerName(viewId: string, name: string, at: number): void {
  let names = peerNameCache.get(viewId);
  if (!names) {
    names = new Map();
    peerNameCache.set(viewId, names);
  }
  const seen = names.get(name);
  names.set(name, seen ? { first: Math.min(seen.first, at), last: Math.max(seen.last, at) } : { first: at, last: at });
}

/** What scan_peer_names gives for sessions started in a terminal by another (docs/design/watching.md "Watching") */
interface LaunchScan {
  start?: number;
  launchCalls?: { id: string; command: string; at: string }[];
  launchResults?: { id: string; failed: boolean }[];
  toolMarks?: string[];
}

/** The launch calls of a session whose result hasn't been read yet, for the next read to pick it up */
function pendingLaunchIdsOf(viewId: string): string[] {
  return [...(launchCallCache.get(viewId) ?? [])].filter(([, c]) => c.failed === undefined).map(([id]) => id);
}

/** Keeps a read's launch calls (those that start a named session), their results, and its tool marks. A read from the
 * top replaces what earlier reads left */
function rememberLaunchTraces(viewId: string, scan: LaunchScan): void {
  if (scan.start === 0) {
    launchCallCache.delete(viewId);
    toolMarkCache.delete(viewId);
  }
  let calls = launchCallCache.get(viewId);
  for (const call of scan.launchCalls ?? []) {
    const names = launchedNames(call.command);
    const at = Date.parse(call.at);
    if (names.length === 0 || !Number.isFinite(at)) continue;
    if (!calls) {
      calls = new Map();
      launchCallCache.set(viewId, calls);
    }
    calls.set(call.id, { names, at });
  }
  for (const result of scan.launchResults ?? []) {
    const call = calls?.get(result.id);
    if (call) call.failed = result.failed;
  }
  const marks = (scan.toolMarks ?? []).map(Date.parse).filter(Number.isFinite);
  if (marks.length > 0) toolMarkCache.set(viewId, [...(toolMarkCache.get(viewId) ?? []), ...marks].slice(-TOOL_MARKS_KEPT));
}

/**
 * Tool marks kept per session, the newest. Kept by count, not by the running sessions' starts: a child waiting at the
 * folder trust dialog isn't a running session yet, and the marks from its start are needed when it gets past it
 */
export const TOOL_MARKS_KEPT = 2_000;

/** A running session as launchLinks reads it; one off screen (no view id) has no transcript traces */
function launchSessionOf(live: LiveSession, viewId: string | undefined): LaunchSession {
  const first = viewId === undefined ? undefined : firstPromptCache.get(viewId);
  return {
    sessionId: live.sessionId,
    name: live.name,
    hostSessionId: live.hostSessionId,
    startedAt: sessionStartOf(live),
    isChild: isChildSession(first),
    launches: viewId === undefined ? [] : [...(launchCallCache.get(viewId)?.values() ?? [])],
    recipients: promptRecipients(first?.sendLines ?? []),
    toolMarks: viewId === undefined ? [] : (toolMarkCache.get(viewId) ?? []),
  };
}

/**
 * How a linked session moves, as watchingCount (lib/watching.ts) reads it: whether it moves now, the last time it moved,
 * and its last transcript write, from what the previous scan remembered (rememberPeerStates). status is its status in
 * sessions/<pid>.json
 */
export function peerMotion(sessionId: string, status: string | undefined): PeerMotion {
  const last = lastPeerStates.get(sessionId);
  return {
    active: isPeerActive(status, last?.state),
    lastActiveAt: peerLastActiveAt.get(sessionId),
    lastWriteAt: last?.lastWriteAt,
  };
}

/** Remembers each session's state for the next scan's peer checks (lastPeerStates, peerLastActiveAt) */
export function rememberPeerStates(views: SessionView[], watch: WatchLinks, now: number): void {
  const { liveBySessionId, viewIdBySessionId } = watch;
  for (const view of views) {
    lastPeerStates.set(sessionIdOfViewId(view.id), { state: view.state, lastWriteAt: now - view.sinceMs });
  }
  // The last time each peer was active, used for the watching grace period. Now if it is active now, otherwise
  // the last transcript write (so that even right after the app restarts, we know the peer was active a moment ago)
  for (const [sessionId, last] of lastPeerStates) {
    const active = isPeerActive(liveBySessionId.get(sessionId)?.status, last.state);
    const seen = active ? now : last.lastWriteAt;
    peerLastActiveAt.set(sessionId, Math.max(peerLastActiveAt.get(sessionId) ?? 0, seen));
  }
  for (const sessionId of peerLastActiveAt.keys()) if (!lastPeerStates.has(sessionId)) peerLastActiveAt.delete(sessionId);
  for (const key of lastPeerStates.keys()) {
    if (!viewIdBySessionId.has(key) && !liveBySessionId.has(key)) lastPeerStates.delete(key);
  }
}

/** Records written this long before a read's start are read again by the next one, so one written as it read isn't missed */
const CARD_READ_OVERLAP_MS = 2_000;

/**
 * Reads, from the desktop app's records, which of the cards that sessions' last turns left the user started
 * (desktop_started_cards in src-tauri; docs/design/waiting-question-mark.md "The "?" for sessions waiting on you"), and remembers them in
 * startedCardCache: a started card stays started. Asks only when some card isn't known to be started yet. Each card
 * remembers from when it was last read (cardReadSince), so the first read goes back to the card and later ones read only
 * records written since. A session whose sessions/<pid>.json has no `hostSessionId` (its process ended, say) is looked
 * up in the records by its transcript id, once. When the records can't be read, no card counts as started (the wait
 * then ends with the session's next turn) and the next poll asks again from the same time
 */
async function readStartedCards(entries: FoundEntry[], liveBySessionId: Map<string, LiveSession>): Promise<void> {
  const parents: { cli: string; host: string | null; viewId: string }[] = [];
  const asked: string[] = [];
  let since = Infinity;
  for (const f of entries) {
    const cli = sessionIdOfViewId(f.id);
    const host = liveBySessionId.get(cli)?.hostSessionId ?? desktopHostByViewId.get(f.id);
    // null: looked up before, and no record names it
    if (host === null) continue;
    let asks = false;
    for (const p of pendingProposalsOf(f.tail.events)?.proposals ?? []) {
      const key = cardKey(f.id, p.taskId);
      if (startedCardCache.has(key)) continue;
      asked.push(key);
      asks = true;
      since = Math.min(since, cardReadSince.get(key) ?? p.at);
    }
    if (asks) parents.push({ cli, host: host ?? null, viewId: f.id });
  }
  if (parents.length === 0) return;
  let scan: { hosts: [string, string][]; spawned: { cli: string; taskId: string }[]; readAtMs: number; reliable: boolean };
  try {
    scan = await invoke("desktop_started_cards", {
      parents: parents.map(({ cli, host }) => ({ cli, host })),
      sinceMs: Math.max(0, Math.floor(since)),
    });
  } catch {
    return; // Not read this time: asked again on the next poll
  }
  if (!scan.reliable) return;
  const viewIdOf = new Map(parents.map((p) => [p.cli, p.viewId]));
  for (const p of parents) {
    if (p.host !== null) continue;
    desktopHostByViewId.set(p.viewId, scan.hosts.find(([cli]) => cli === p.cli)?.[1] ?? null);
  }
  for (const s of scan.spawned) {
    const viewId = viewIdOf.get(s.cli);
    if (viewId) startedCardCache.add(cardKey(viewId, s.taskId));
  }
  for (const key of asked) {
    if (startedCardCache.has(key)) cardReadSince.delete(key);
    else cardReadSince.set(key, scan.readAtMs - CARD_READ_OVERLAP_MS);
  }
}
