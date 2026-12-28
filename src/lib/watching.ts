// Watching detection (docs/design/watching.md "Watching"). Keeps a grace period so a bird that handed work to another session and is waiting
// stays watching between the other session's turns. Doesn't depend on UI components or Tauri (can be checked by passing a time)
import type { BirdState } from "./sessions";
import type { ChickView, LiveSession, PeerLink, SessionEvent } from "./session-types";
import type { WatchLinks } from "./session-watch";
import { sessionsByWord } from "./launch-links";
import { parentCanAnswer } from "./turn-verdict";
import { writtenByApp } from "./transcript-peers";
import { sentToOf, turnAt, type TurnSends } from "./turn-sends";
import { latestTurnBy, pidOfSocket, turnStarterSession, type PeerRef, type TurnBy } from "./watching-turns";

/** For this long after the linked session last moved, it stays watching */
export const WATCH_GRACE_MS = 5 * 60_000;

/**
 * Whether the linked session is moving. status in sessions/<pid>.json is anything but idle (busy, shell, etc.), or the linked session's
 * machine state is working / waiting. status "shell" and the like also count as moving
 */
export function isPeerActive(status: string | undefined, lastState: BirdState | undefined): boolean {
  return (status !== undefined && status !== "idle") || lastState === "working" || lastState === "waiting";
}

/**
 * If watching, the number of linked sessions moving now (0 or more). undefined if not watching.
 * Watching when its own machine state is done / dozing and some linked session is moving now, or one moved within WATCH_GRACE_MS
 * of now. 0 means "within the grace period, with no linked session moving now".
 * ownTurnEndedAt: when its own turn ended (its last transcript line). With no linked session moving now, the grace period ends
 * early when it is after every linked session's last transcript write (lastWriteAt): the session took the other session's
 * result and finished its turn. Not compared with lastActiveAt, which is the poll time while the linked session counts as
 * working and so lags its last write by seconds. A linked session whose last write isn't known keeps the grace period
 * (docs/design/watching.md "Watching")
 */
export function watchingCount(
  ownState: BirdState,
  peers: readonly PeerMotion[],
  now: number,
  ownTurnEndedAt?: number,
): number | undefined {
  if (ownState !== "done" && ownState !== "dozing") return undefined;
  const moving = peers.filter((p) => p.active).length;
  if (moving > 0) return moving;
  const lastMoved = Math.max(...peers.map((p) => p.lastActiveAt ?? -Infinity));
  if (!(now - lastMoved <= WATCH_GRACE_MS)) return undefined;
  if (ownTurnEndedAt !== undefined && peers.every((p) => p.lastWriteAt !== undefined && ownTurnEndedAt > p.lastWriteAt)) {
    return undefined;
  }
  return 0;
}

/**
 * Whether the reply's turn (the last turn starting at or before replyAt in the ledger) ended after the watching began:
 * its start is known, every watched session started before it, it sent none of them a message, and none of them started
 * it. A send whose name doesn't resolve counts as one to a watched session, an unknown start as one during the turn, and
 * a message whose sender can't be told, or a turn whose starter wasn't read, as started by a watched session, so the turn
 * that handed the work, or one that only answers the child's report, never counts (docs/design/concierge.md "Concierge",
 * Order)
 */
export function turnAfterWatch(
  replyAt: number | undefined,
  ledger: readonly TurnSends[] | undefined,
  watched: readonly Pick<PeerLink, "sessionId" | "startedAt">[],
  world: Pick<LinkWorld, "sessionOf" | "senderIs">,
): boolean {
  if (replyAt === undefined || !ledger || watched.length === 0) return false;
  const turn = turnAt(ledger, replyAt);
  if (!turn || !Number.isFinite(turn.startAt) || !turn.starter) return false;
  if (watched.some((w) => w.startedAt === undefined || w.startedAt >= turn.startAt)) return false;
  const starter = turn.starter;
  if (starter.kind === "peer" && watched.some((w) => world.senderIs(starter, w.sessionId) !== "other")) return false;
  const sessionOf = world.sessionOf;
  const ids = new Set(watched.map((w) => w.sessionId));
  return sentToOf(turn).every((name) => {
    const id = sessionOf(name);
    return id !== undefined && !ids.has(id);
  });
}

/** How a linked session moves, as watchingCount reads it */
export type PeerMotion = Pick<PeerLink, "active" | "lastActiveAt" | "lastWriteAt">;

/**
 * A watched linked session's motion with the sessions it watches in turn, however deep (docs/design/watching.md "Watching
 * reaches down a chain of sessions"): active when it or any session down its chain moves now. One in its own grace period
 * isn't active, so the grace periods don't stack per level; the session above counts its own grace period from the latest
 * move on the chain (lastActiveAt), and ends it early against the latest write there (lastWriteAt, unknown when any is).
 * watchedLinksOf gives the links a session watches (peersWatchedBy), so WATCHES holds at every level. visited holds the
 * watching session and every session entered, so a loop of links ends
 */
export function chainedMotion<P extends PeerMotion & Pick<PeerLink, "sessionId">>(
  peer: P,
  watchedLinksOf: (sessionId: string) => readonly P[],
  visited: Set<string>,
): PeerMotion {
  visited.add(peer.sessionId);
  let { active, lastActiveAt, lastWriteAt } = peer;
  let writeKnown = lastWriteAt !== undefined;
  for (const next of watchedLinksOf(peer.sessionId)) {
    if (visited.has(next.sessionId)) continue;
    const m = chainedMotion(next, watchedLinksOf, visited);
    active ||= m.active;
    if (m.lastActiveAt !== undefined) lastActiveAt = Math.max(lastActiveAt ?? -Infinity, m.lastActiveAt);
    if (m.lastWriteAt === undefined) writeKnown = false;
    else if (lastWriteAt !== undefined) lastWriteAt = Math.max(lastWriteAt, m.lastWriteAt);
  }
  return { active, lastActiveAt, lastWriteAt: writeKnown ? lastWriteAt : undefined };
}

/**
 * The linked sessions it watches (peersWatchedBy), each with its motion read down its own chain (chainedMotion): what
 * watchingCount and peerHoldChicks take. Each watched session gets its own visited set, so one's chain doesn't hide
 * another's
 */
export function watchedWithChains<P extends PeerMotion & Pick<PeerLink, "sessionId">>(
  sessionId: string,
  peerLinksOf: (sessionId: string) => readonly P[],
  world: LinkWorld,
): P[] {
  const watchedLinksOf = (id: string) => peersWatchedBy(id, peerLinksOf(id), world);
  return watchedLinksOf(sessionId).map((p) => ({ ...p, ...chainedMotion(p, watchedLinksOf, new Set([sessionId])) }));
}

/** The transcript's first prompt as scan_peer_names (src-tauri) reads it */
export interface FirstPrompt {
  /** turnOrigin of the first prompt ("human", "sdk", "host_synthetic", ...), when written */
  turnOrigin?: string | null;
  /** An agent-name line came before it (the session was given a name when it was launched) */
  namedAtLaunch: boolean;
  /** Timestamp of the SessionStart hook's line before it, when there is one */
  sessionStartAt?: string | null;
  /** Timestamp of the first prompt */
  at: string;
  /** The lines of its text that name where to send messages (promptRecipients in lib/launch-links.ts); absent when none */
  sendLines?: string[];
}

/** What scan_peer_names leaves for its next read while the first prompt hasn't come, passed back as it came */
export interface BeforeFirstPrompt {
  namedAtLaunch: boolean;
  sessionStartAt?: string | null;
}

/** A first prompt at most this long after the SessionStart hook's line was given at launch (`claude "<prompt>"`), not
 * typed: in the transcripts on this machine, prompts given at launch came within 0.1 seconds, typed ones mostly after
 * several (docs/design/watching.md "Watching", "Sessions started by another session") */
export const PROMPT_AT_LAUNCH_MS = 2_000;

/**
 * Whether the session was started by another session, not by the user, and the user hasn't talked to it since
 * (docs/design/watching.md "Watching", "Sessions started by another session").
 * - The Claude desktop app writes the first prompt of a session started by start_session with a turnOrigin other than
 *   "human" ("sdk", "host_synthetic"); one the user started is "human"
 * - A session started in a terminal writes "human" either way. It counts as started by another session when it was
 *   given a name and a prompt at launch (`claude --name <name> "<prompt>"`): an agent-name line before the first prompt,
 *   and the first prompt within PROMPT_AT_LAUNCH_MS of the SessionStart hook's line
 * latestTurnTyped: its latest turn after the first prompt was started by a prompt the user typed (the starter of its
 * LatestTurn), so the user talks to it and no parent takes it over until a later turn is started by its parent or the app
 */
export function startedBySession(first: FirstPrompt | undefined, latestTurnTyped = false): boolean {
  if (!first || latestTurnTyped) return false;
  if (writtenByApp(first.turnOrigin)) return true;
  if (!first.namedAtLaunch || !first.sessionStartAt) return false;
  const gap = Date.parse(first.at) - Date.parse(first.sessionStartAt);
  return Number.isFinite(gap) && gap >= 0 && gap <= PROMPT_AT_LAUNCH_MS;
}

/**
 * Whether the session is a child, for the ◎ on its state line in the Concierge tab (docs/design/concierge.md "Concierge", a child's
 * dot): started by another session, read from its own first prompt only (startedBySession without the typed flag). So it
 * stays a child after the user types in it and after its parent closes, unlike takenOverByParent
 */
export function isChildSession(first: FirstPrompt | undefined): boolean {
  return startedBySession(first, false);
}

/** A linked session as isParentOf sees it */
export interface ParentCandidate {
  startedAt?: number;
  /** It was started by another session itself (startedBySession) */
  startedBySession: boolean;
  /** It is linked now to a session that started before it */
  linkedToOlder: boolean;
}

/** Whether a started before b. When a start time is unknown, it counts (any link counts, as before) */
export function startedBefore(a: number | undefined, b: number | undefined): boolean {
  return a === undefined || b === undefined || a < b;
}

/**
 * Whether a linked session counts as a parent (docs/design/watching.md "Sessions started by another session"): it started
 * before this one and either was not started by another session, or was and is linked now to one older than itself. So
 * the successor of a rebirth (started later, with a name and a prompt) isn't the child of the child its predecessor
 * started: that child has lost its own parent. Known error: a grandchild whose grandparent closed or was reborn is read
 * aloud, since its parent lost its own
 */
export function isParentOf(p: ParentCandidate, ownStartedAt: number | undefined): boolean {
  return startedBefore(p.startedAt, ownStartedAt) && (!p.startedBySession || p.linkedToOlder);
}

/** The linked sessions as takenOverByParent reads them, by sessionId */
export interface LinkWorld {
  startedAt: (sessionId: string) => number | undefined;
  /** Whether it was started by another session (startedBySession); false when it isn't known */
  startedBySession: (sessionId: string) => boolean;
  /** The sessions it is linked to now */
  peers: (sessionId: string) => readonly string[];
  /** False when it isn't known */
  isChild: (sessionId: string) => boolean;
  latestTurnBy: (peer: string, own: string) => TurnBy | undefined;
  /** The running session a trace (a name or a desktop app id, as a message names it) names; undefined when none does */
  sessionOf: (trace: string) => string | undefined;
  /** The time of the first trace between two linked sessions, in either one's transcript; undefined when it isn't known */
  firstLinkedAt: (a: string, b: string) => number | undefined;
  /** Whether a message's sender is the session sessionId (turnStarterSession) */
  senderIs: (ref: PeerRef, sessionId: string) => "self" | "other" | "unknown";
}

/**
 * The links of one scan as takenOverByParent reads them (resolveWatchLinks in lib/session-watch.ts). A linked session
 * not on screen (no view id) isn't known to be started by another session, so it counts as a parent
 */
export function takenOverWorld(
  watch: Pick<
    WatchLinks,
    "liveBySessionId" | "viewIdBySessionId" | "peerLinksOf" | "startedBySessionOf" | "childOf" | "latestTurnOf" | "firstLinkedAt"
  >,
): LinkWorld {
  const viewIdOf = (sessionId: string) => watch.viewIdBySessionId.get(sessionId);
  const lookup = peerLookup([...watch.liveBySessionId.values()]);
  return {
    latestTurnBy: (peer, own) => {
      const viewId = viewIdOf(peer);
      if (viewId === undefined) return undefined;
      return latestTurnBy(watch.latestTurnOf(viewId), { sessionId: own, pid: watch.liveBySessionId.get(own)?.pid }, lookup);
    },
    startedAt: (sessionId) => {
      const live = watch.liveBySessionId.get(sessionId);
      return live && sessionStartOf(live);
    },
    sessionOf: (trace) => lookup(trace)?.sessionId,
    firstLinkedAt: watch.firstLinkedAt,
    senderIs: (ref, sessionId) =>
      turnStarterSession(ref, { sessionId, pid: watch.liveBySessionId.get(sessionId)?.pid }, lookup),
    startedBySession: (sessionId) => {
      const viewId = watch.viewIdBySessionId.get(sessionId);
      return viewId !== undefined && watch.startedBySessionOf(viewId);
    },
    peers: (sessionId) => watch.peerLinksOf(sessionId).map((p) => p.sessionId),
    isChild: (sessionId) => {
      const viewId = viewIdOf(sessionId);
      return viewId !== undefined && watch.childOf(viewId);
    },
  };
}

/** Whether a parent takes this session's results and questions (docs/design/watching.md "Watching", "Sessions started by
 * another session"): started by another session and with a parent (parentsOf, the one parent the messages to it are
 * counted for too) */
export function takenOverByParent(sessionId: string, world: LinkWorld): boolean {
  return world.startedBySession(sessionId) && parentsOf(sessionId, world).size > 0;
}

/**
 * Whether a message the turn of the session's reply sent (turnSentToAt in lib/turn-sends.ts) went to a linked session that counts as
 * its parent (isParentOf): then the question its reply asks reached the parent, which takes it over (parentCanAnswer
 * in lib/turn-verdict.ts; docs/design/watching.md "Sessions started by another session"). A message to another session (its own
 * child, a sibling) doesn't count
 */
export function askSentToParent(sessionId: string, sentTo: readonly string[] | undefined, world: LinkWorld): boolean {
  if (!sentTo || sentTo.length === 0) return false;
  return sentTo.some(namesParentOf(sessionId, world));
}

/**
 * The texts of the messages the reply's turn sent to its parent (the one askSentToParent looks at), oldest first. A
 * separate request reads them to tell a question put to the parent from a report that the session asks the user
 * (docs/design/watching.md "Sessions started by another session")
 */
export function messagesToParent(
  sessionId: string,
  messages: readonly { to: string; text: string }[],
  world: LinkWorld,
): string[] {
  if (messages.length === 0) return [];
  const toParent = namesParentOf(sessionId, world);
  return messages.filter((m) => toParent(m.to)).map((m) => m.text);
}

/** Whether a trace a send names (a name or a desktop app id) is the session's parent (parentsOf) */
function namesParentOf(sessionId: string, world: LinkWorld): (trace: string) => boolean {
  const parents = parentsOf(sessionId, world);
  return (trace) => {
    const peer = world.sessionOf(trace);
    return peer !== undefined && parents.has(peer);
  };
}

/**
 * Its parent, whether or not it is a child: of the linked sessions that count as its parent (isParentOf), only one
 * (theParentAmong), for the takeover, the messages sent to the parent and the starter it doesn't watch alike
 * (docs/design/watching.md "Sessions started by another session"). Empty when none counts
 */
function parentsOf(sessionId: string, world: LinkWorld): Set<string> {
  const parent = theParentAmong(sessionId, parentCandidatesOf(sessionId, world), world);
  return new Set(parent === undefined ? [] : [parent]);
}

function parentCandidatesOf(sessionId: string, world: LinkWorld): string[] {
  const own = world.startedAt(sessionId);
  return world.peers(sessionId).filter((p) => p !== sessionId && isParentOf(candidateOf(p, sessionId, world), own));
}

/**
 * The one it was linked to first (the earliest trace between them in either transcript). One with no known first link
 * comes after; with none known, the one started last, closest to the child's own start; then by id, so the answer
 * doesn't change from scan to scan
 */
function theParentAmong(sessionId: string, candidates: readonly string[], world: LinkWorld): string | undefined {
  const firstAt = (p: string) => world.firstLinkedAt(sessionId, p) ?? Infinity;
  const startedAt = (p: string) => world.startedAt(p) ?? -Infinity;
  return [...candidates].sort(
    (a, b) => firstAt(a) - firstAt(b) || startedAt(b) - startedAt(a) || (a < b ? -1 : a > b ? 1 : 0),
  )[0];
}

/**
 * The parent the concierge's watch link names (docs/design/concierge.md "The watch link"): its parent (parentsOf), only
 * for a session its parent takes over (takenOverByParent's gate). Undefined for a session linked only to siblings or to
 * sessions that didn't start it
 */
export function watchParentOf(sessionId: string, world: LinkWorld): string | undefined {
  if (!world.startedBySession(sessionId)) return undefined;
  return [...parentsOf(sessionId, world)][0];
}

function candidateOf(peer: string, sessionId: string, world: LinkWorld): ParentCandidate {
  return {
    startedAt: world.startedAt(peer),
    startedBySession: world.startedBySession(peer),
    linkedToOlder: world.peers(peer).some((q) => q !== sessionId && startedBefore(world.startedAt(q), world.startedAt(peer))),
  };
}

/**
 * The linked sessions that started this one, which it doesn't watch (docs/design/watching.md "Watching"): for a child
 * (isChildSession, so also after the user typed in it, unlike takenOverByParent), its one parent (parentsOf). Empty for a
 * session no other session started
 */
export function startersOf(sessionId: string, world: LinkWorld): Set<string> {
  if (!world.isChild(sessionId)) return new Set();
  return parentsOf(sessionId, world);
}

export type LinkRelation = "starter" | "child" | "unrelated";

export type WatchTurnBy = TurnBy | "firstOnly";

/**
 * Whether a session watches a linked session, by how the linked one stands to it and who started the linked one's
 * latest turn (docs/design/watching.md "Watching"). A parent watches its own child whatever started the child's turn (it may be
 * woken by its own child's report). Between unrelated sessions, "unknown" and "firstOnly" are on the safe side
 */
export const WATCHES: Readonly<Record<LinkRelation, Readonly<Record<WatchTurnBy, boolean>>>> = {
  starter: { self: false, typed: false, other: false, unknown: false, firstOnly: false },
  child: { self: true, typed: true, other: true, unknown: true, firstOnly: true },
  unrelated: { self: true, typed: false, other: false, unknown: true, firstOnly: true },
};

/**
 * The linked sessions it watches (docs/design/watching.md "Watching"), by WATCHES. Feeds watchingCount (and so continuing) and
 * the done hold (peerHoldChicks); the links themselves (peers) stay
 */
export function peersWatchedBy<P extends Pick<PeerLink, "sessionId">>(sessionId: string, peers: readonly P[], world: LinkWorld): P[] {
  const starters = startersOf(sessionId, world);
  const relationOf = (peer: string): LinkRelation =>
    starters.has(peer) ? "starter" : startersOf(peer, world).has(sessionId) ? "child" : "unrelated";
  return peers.filter((p) => WATCHES[relationOf(p.sessionId)][world.latestTurnBy(p.sessionId, sessionId) ?? "firstOnly"]);
}

/**
 * The watched linked sessions as chicks for the done hold (deriveDoneEvent in lib/session-events.ts): a moving one as a
 * running chick, a stopped one with its last write as of the previous scan (lastStateOf), one not seen yet left out
 */
export function peerHoldChicks(
  peers: readonly Pick<PeerLink, "sessionId" | "name" | "active">[],
  lastStateOf: (sessionId: string) => { state: BirdState; lastWriteAt: number } | undefined,
  now: number,
): ChickView[] {
  return peers.flatMap((p) => {
    const lastState = lastStateOf(p.sessionId);
    if (p.active) return [{ id: `peer:${p.sessionId}`, name: p.name, state: "working" as const, sinceMs: 0 }];
    if (!lastState) return [];
    return [{ id: `peer:${p.sessionId}`, name: p.name, state: lastState.state, sinceMs: now - lastState.lastWriteAt }];
  });
}

/**
 * A session event as it is kept: for a session whose parent takes it over, its done (including one whose reply asks
 * its parent) and a needs reply its parent can answer (a wrap_up's ask; parentCanAnswer in lib/turn-verdict.ts) are
 * silent, so they chirp and stay in the log and feed but aren't read aloud. A needs reply on a question tool is read
 * aloud, since only the user can answer it. A permission prompt makes no event (deriveSessionEvents makes a needs reply
 * only from what the transcript has), so nothing is read for it; the concierge still counts it (docs/design/watching.md
 * "Watching")
 */
export function silentForParent<E extends Pick<SessionEvent, "type" | "silent" | "wrapUpAsk">>(event: E, takenOver: boolean): E {
  const silent = event.type === "done" || (event.type === "waiting" && parentCanAnswer("machine", event.wrapUpAsk, undefined));
  return takenOver && silent ? { ...event, silent: true } : event;
}

/**
 * When a session started, for every comparison watching makes between sessions' starts. The process's start when it is
 * known: `startedAt` in sessions/<pid>.json is written only once the session is past the folder trust dialog, so the
 * two differ for a session started in a new folder, and comparing one session's `startedAt` with another's process
 * start (or with a turn's start) orders them wrongly (docs/design/watching.md "Watching")
 */
export function sessionStartOf(live: Pick<LiveSession, "startedAt" | "procStartedAt">): number | undefined {
  return live.procStartedAt ?? live.startedAt;
}

/**
 * Looks up the running session a peer trace names (docs/design/watching.md "Watching", "How links are found"). A trace is a
 * name (matched against `name` in sessions/<pid>.json), a Claude desktop app id `local_…` (matched against
 * `hostSessionId`), or a messaging socket address `uds:…/<pid>.sock` (matched against `pid`; a SendMessage reply copies
 * the sender's `from` into `to`). A socket whose pid no running session has names none. Returns a lookup over the given
 * running sessions
 */
export function peerLookup(liveSessions: readonly LiveSession[]): (trace: string) => LiveSession | undefined {
  const byWord = sessionsByWord(liveSessions);
  const byPid = new Map<number, LiveSession>();
  for (const live of liveSessions) byPid.set(live.pid, live);
  return (trace) => {
    if (trace.startsWith("uds:")) {
      const pid = pidOfSocket(trace);
      return pid === undefined ? undefined : byPid.get(pid);
    }
    const { byName, byHostId } = byWord(trace);
    return byHostId.at(-1) ?? byName.at(-1);
  };
}
