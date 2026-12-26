// Scans the watched folders for sessions (birds), their chicks, and their transition events. The steps live in
// the session-*.ts modules; the state kept across scans is in lib/session-store.ts
import type { RootEntry } from "./settings-store";
import {
  askSentToParent,
  messagesToParent,
  peerHoldChicks,
  sessionStartOf,
  silentForParent,
  takenOverByParent,
  takenOverWorld,
  turnAfterWatch,
  watchedWithChains,
  watchingCount,
  watchParentOf,
} from "./watching";
import { basename } from "./paths";
import { lastSaidAt, lastWrittenAt, projectLabels } from "./transcript";
import { pendingProposalsOf } from "./transcript-desktop";
import { unstartedProposals } from "./proposals";
import type {
  ChickScan,
  FoundEntry,
  LiveFoundEntry,
  LiveSession,
  ScanResult,
  SessionView,
} from "./session-types";
import {
  firstPromptCache,
  knownTranscriptIds,
  lastPeerStates,
  pruneCaches,
  scanState,
  snippetCache,
  turnMessageCache,
  turnSendsCache,
  blockedCallCache,
  typedCache,
} from "./session-store";
import { watchedDeciders } from "./watched-deciders";
import { firstMessagesTo, latestTurnStart, rememberTurnSends, sendsLookupAt, turnMessagesAt, turnSentToAt } from "./turn-sends";
import { sessionIdOfViewId, settleLiveness } from "./session-liveness";
import { feedTurnMessages, feedTyped, turnStartOf, turnTextOf, turnUserMessages } from "./session-tail";
import { REQUESTS_ENABLED } from "./requests-enabled";
import { childBriefAt, typedFromEvents, withoutChildBrief } from "./typed-messages";
import { assignSdkChicks, chickListsOf, isSdkSession } from "./session-chicks";
import { AGENTS, type AgentKind, type ScanListing } from "./agents";
import { loadAgentProcesses, type AgentProcessScan } from "./agent-processes";
import { birdStateOf, STATE_URGENCY } from "./bird-state";
import { blockedCallAsked } from "./blocked-calls";
import { pickSnippet } from "./session-snippet";
import { deriveSessionEvents, updateBackgroundTasks } from "./session-events";
import { ownWakePending, rootsWithFreshUnlinkedChild, unwakeableForMsOf, updateWakes, wakeSourceOf } from "./session-wake";
import { spokenReplyOf } from "./turn-verdict";
import { cacheEvent, recentEvents, saveEventLogIfDirty } from "./session-event-log";
import { rememberPeerStates, resolveWatchLinks, type WatchLinks } from "./session-watch";
import { endStoppedBackgroundTasks } from "./background-check";
import { displayNamesOf, type DisplayName } from "./display-names";

export type { AskJudgement, BirdState, ChickView, PeerLink, ScanResult, SessionEvent, SessionView } from "./session-types";
export { codexDirOf, configDirOf, predecessorsOf } from "./session-liveness";
export { codexThreadIdOf } from "./codex-rollout";
export { jumpPidOf, paneSourceOf } from "./session-liveness";
export { loadPersistedEvents, recordTurnVerdict } from "./session-event-log";

export async function scanSessions(roots: RootEntry[]): Promise<ScanResult> {
  const now = Date.now();
  const found: LiveFoundEntry[] = [];
  const brokenIds: string[] = [];
  // ids of sessions whose tail was read but which were excluded from display (sdk-cli, Codex internal rollouts).
  // They aren't in found, but pruning them from tailCache would re-read them every 3 seconds, so keep them
  const skippedIds = new Set<string>();
  const nextContinuedFrom = new Map<string, string>();

  // Processes alive now. Read before walking the folders: which sessions are candidates for birds is decided from
  // them, not from how recently a transcript was written (see the NEVER_SEEN_GRACE_MS comment)
  const liveSessions: LiveSession[] = [];
  let processScan: Promise<{ byKind: Map<AgentKind, AgentProcessScan["processes"]>; reliable: boolean }> | undefined;
  const listing: ScanListing = {
    now,
    found,
    skippedIds,
    nextContinuedFrom,
    liveSessions,
    async processes(kind) {
      processScan ??= loadAgentProcesses(
        new Map(
          AGENTS.flatMap((a) =>
            a.matchesProcess && roots.some((r) => r.kind === a.kind) ? [[a.kind, a.matchesProcess] as const] : [],
          ),
        ),
      );
      const { byKind, reliable } = await processScan;
      return { processes: byKind.get(kind) ?? [], reliable };
    },
  };
  const adapters = AGENTS.map((agent) => ({ agent, roots: roots.filter((r) => r.kind === agent.kind) })).filter(
    (a) => a.roots.length > 0,
  );
  const prepared = new Map(
    await Promise.all(adapters.map(async ({ agent, roots }) => [agent.kind, await agent.prepare?.(roots, listing)] as const)),
  );

  for (const root of roots) {
    const agent = AGENTS.find((a) => a.kind === root.kind);
    if (!agent) continue;
    try {
      await agent.list(root, listing, prepared.get(agent.kind));
    } catch (e) {
      console.warn("[tomarigi] failed to scan root", root.id, e);
      brokenIds.push(root.id);
    }
  }

  scanState.continuedFrom = nextContinuedFrom;
  // A failed lookup removes nothing: no decider counts as watched on this scan
  scanState.watchedDeciders = await watchedDeciders(roots, scanState.askedDeciders, knownTranscriptIds, skippedIds).catch(
    () => new Set<string>(),
  );
  settleLiveness(found, skippedIds, now);
  for (const { agent, roots } of adapters) agent.finish?.(roots, prepared.get(agent.kind));
  scanState.jumpPids = new Map(found.flatMap((f) => (f.pid === undefined ? [] : [[f.id, f.pid] as const])));
  const { displayEntries, sdkChicksByParentId } = assignSdkChicks(found, now);
  const withTail = baseNames(roots, found, displayEntries);
  const watch = await resolveWatchLinks(withTail, liveSessions);
  // The ledgers were just filled from the whole transcripts (resolveWatchLinks); a command no process runs any more ends
  await endStoppedBackgroundTasks(now);
  const names = displayNamesOf(
    withTail.map((f) => {
      const live = f.isSdk ? undefined : watch.liveBySessionId.get(sessionIdOfViewId(f.id));
      return {
        id: f.id,
        base: f.base,
        rootId: f.rootId,
        rootLabel: f.rootLabel,
        // Only a name the user gave (Claude Code's /rename or --name). The one Claude Code makes up itself is the
        // project's name with a random suffix (e.g. 「app-l-cc」), which says nothing about the session
        // (Claude's own decision, docs/design/display-names.md "Display names")
        sessionName: live?.nameSource === "user" ? live.name : undefined,
        startedAt: live && sessionStartOf(live),
      };
    }),
  );
  const views = buildViews(withTail, names, sdkChicksByParentId, watch, now);
  rememberPeerStates(views, watch, now);

  views.sort((a, b) => STATE_URGENCY[a.state] - STATE_URGENCY[b.state] || a.sinceMs - b.sinceMs);

  pruneCaches(found, skippedIds);
  const events = recentEvents(now);
  saveEventLogIfDirty();

  return { views, brokenIds, events };
}

function startOfSession(watch: Pick<WatchLinks, "liveBySessionId">, sessionId: string): number | undefined {
  const live = watch.liveBySessionId.get(sessionId);
  return live && sessionStartOf(live);
}

/** Base names of the entries shown as birds (the project's name, before sessions with the same one are told apart) */
function baseNames(
  roots: RootEntry[],
  found: FoundEntry[],
  displayEntries: FoundEntry[],
): (FoundEntry & { base: string; isSdk: boolean })[] {
  // Compute the display name table per root (fallback for sessions without a cwd. Stripping the common prefix
  // of slugs only makes sense within a root). Computing from found (all entries including SDK) gives the same
  // result as displayEntries (an SDK session's slug is always shared with some displayed session), but we
  // simply use every scanned entry
  const labelsByRoot = new Map<string, Map<string, string>>();
  for (const root of roots) {
    const slugs = [...new Set(found.filter((f) => f.rootId === root.id).map((f) => f.slug))];
    labelsByRoot.set(root.id, projectLabels(slugs));
  }

  // The base name prefers cwd when available (it matches across roots, so the duplicate detection below can
  // detect the same project). The tail was already read in the loop above.
  // isSdk is used for the state branch (switching between deriveState/deriveSdkChickState in the loop below).
  // The deriveSdkChickState fix for "stuck in working when ending on a structured output tool" also needs to
  // apply to orphanSdkEntries (the adult-display fallback for SDK sessions with no parent candidate), so the
  // isSdkSession result is carried along here
  const withTail: (FoundEntry & { base: string; isSdk: boolean })[] = [];
  for (const f of displayEntries) {
    const base =
      f.tail.name ?? (f.tail.cwd ? basename(f.tail.cwd) : (labelsByRoot.get(f.rootId)?.get(f.slug) ?? f.slug));
    withTail.push({ ...f, base, isSdk: isSdkSession(f) });
  }
  return withTail;
}

/** Builds the SessionView of each bird, and caches the transition events derived from its tail */
function buildViews(
  withTail: (FoundEntry & { base: string; isSdk: boolean })[],
  names: Map<string, DisplayName>,
  sdkChicksByParentId: Map<string, ChickScan[]>,
  watch: WatchLinks,
  now: number,
): SessionView[] {
  const views: SessionView[] = [];
  // Which sessions a parent takes over (docs/design/watching.md "Watching", "Sessions started by another session")
  const linkWorld = takenOverWorld(watch);
  // Where a child started by another session isn't linked to anyone yet (docs/design/turn-verdicts.md "Turn verdicts")
  const freshChildRoots = rootsWithFreshUnlinkedChild(
    withTail
      .filter((f) => f.agent === "claude" && !f.isSdk)
      .map((f) => {
        const sessionId = sessionIdOfViewId(f.id);
        return {
          rootId: f.rootId,
          sessionId,
          startedBySession: watch.childOf(f.id),
          linked: watch.peerLinksOf(sessionId).length > 0,
          startedAt: startOfSession(watch, sessionId),
        };
      }),
    now,
  );

  for (const { file, id, chicks, tail, base, slug, isSdk, agent, rootId } of withTail) {
    // The time basis for the state check is tail.lastEventAt (the last time of a line with a timestamp).
    // Later appends without a timestamp (last-prompt etc., a touch on a dead transcript hours later) only
    // advance file.lastModified, so using mtime as the basis makes ended sessions reappear (see the comment on
    // TailInfo.lastEventAt). Falls back to mtime only in the rare case where the tail window has no line with a timestamp
    const writtenAt = lastWrittenAt(tail, file.lastModified);
    const sinceMs = now - writtenAt;
    const project = names.get(id)?.name ?? base;
    const projectSuffix = names.get(id)?.suffix;
    const { subagentChickViews, chickViews, completedChickIds, shownChickViews } = chickListsOf(
      chicks,
      sdkChicksByParentId.get(id) ?? [],
    );
    // While Claude Code shows choices (AskUserQuestion) or a permission prompt, it doesn't write that tool_use
    // to the transcript yet (it writes it after the answer). Instead the status in <config>/sessions/<pid>.json
    // becomes "waiting", so treat that as needs reply
    const live = isSdk ? undefined : watch.liveBySessionId.get(sessionIdOfViewId(id));
    const peers = watch.peerLinksOf(sessionIdOfViewId(id));
    const cards = isSdk ? [] : unstartedProposals(pendingProposalsOf(tail.events), id, watch.startedCards);
    const backgroundTasks = updateBackgroundTasks(id, tail);
    const wakes = updateWakes(id, tail);
    // Only Claude Code's own sessions: a Codex session's wakes aren't read, and an SDK session is run by its caller.
    // Not SDK chicks: they are processes running alongside, not work the session started (see subagentChickViews)
    const ownWake =
      agent === "claude" && !isSdk
        ? { backgroundTasks, wakes, chicks: subagentChickViews.filter((c) => !completedChickIds.has(c.id)), now }
        : undefined;
    const wakePending = ownWake !== undefined && ownWakePending(ownWake);
    const blockedCall = blockedCallAsked(blockedCallCache.get(id), startOfSession(watch, sessionIdOfViewId(id)));
    const { wait, displayState, heldState } = birdStateOf({ tail, sinceMs, isSdk, live, cards, blockedCall, chickViews, wakePending });
    const waitingOn = wait?.waitingOn;
    const wrapUpAsk = wait?.source === "wrap_up_ask";
    const snippet = pickSnippet(tail) ?? snippetCache.get(id);
    if (snippet) snippetCache.set(id, snippet);
    // Its own turn ended at its last write (the basis of sinceMs), so the grace period ends once it finished a turn after the
    // linked sessions last wrote (docs/design/watching.md "Watching")
    // Each watched session counts as moving while a session down its own chain moves (docs/design/watching.md "Watching
    // reaches down a chain of sessions")
    const watched = watchedWithChains(sessionIdOfViewId(id), watch.peerLinksOf, linkWorld);
    const watching = watchingCount(displayState, watched, now, writtenAt);
    const takenOver = takenOverByParent(sessionIdOfViewId(id), linkWorld);
    const watchParentSession = watchParentOf(sessionIdOfViewId(id), linkWorld);
    const watchParent = watchParentSession && watch.viewIdBySessionId.get(watchParentSession);
    // A filler reply ("No response requested.") doesn't stand for the turn: the last reply that said something does
    // (docs/design/turn-verdicts.md "Turn verdicts", Input)
    const spoken =
      displayState === "done" || displayState === "dozing" || heldState ? spokenReplyOf(tail.events) : undefined;
    const spokenReply = spoken?.text ? { at: spoken.at, text: spoken.text } : undefined;
    // The sends of the turn its reply belongs to: a prompt after the reply starts a new turn that hasn't replied yet
    // (docs/design/watching.md "Sessions started by another session"), and a filler's turn isn't the reply's
    if (tail.turnSends) rememberTurnSends(turnSendsCache, id, tail.turnSends);
    const sendsAt = sendsLookupAt(spokenReply, tail.events);
    const replyTurnSentTo = turnSentToAt(turnSendsCache.get(id), sendsAt);
    const sentToParent = takenOver && askSentToParent(sessionIdOfViewId(id), replyTurnSentTo, linkWorld);
    const parentMessages = sentToParent
      ? messagesToParent(sessionIdOfViewId(id), turnMessagesAt(turnSendsCache.get(id), sendsAt), linkWorld)
      : [];
    // While its own wake raised it to working, the reply is held for the turn verdict: an asking verdict brings it back
    // (withTurnVerdict; docs/design/turn-verdicts.md "Turn verdicts", the bird)
    const reply = heldState ? undefined : spokenReply;
    // The agent's own short note is the bubble as it is, so no summary or turn verdict is asked for it (requestJudgements)
    const noteAsIs = reply && spoken?.textAsIs ? reply.text : undefined;
    // The question tool's question, the desktop app's wrap_up's ask, or the titles of the cards not started
    const question = displayState === "waiting" ? wait?.question : undefined;
    feedTurnMessages(id, tail.events);
    // The messages of the stopped turn go with its turn verdict (docs/design/turn-verdicts.md "Turn verdicts")
    const userMessages = reply ? turnUserMessages(id, reply.at) : undefined;
    const heldByWake =
      heldState && spokenReply
        ? { state: heldState, reply: spokenReply, userMessages: turnUserMessages(id, spokenReply.at) }
        : undefined;
    const turnFrom = REQUESTS_ENABLED && !reply ? turnStartOf(id) : undefined;
    const turnText = REQUESTS_ENABLED && !reply ? turnTextOf(id) : undefined;
    // Claude Code's are fed by its tail reads (readTailCached); the other agents' come from their user events
    if (REQUESTS_ENABLED && agent !== "claude") feedTyped(id, typedFromEvents(tail.events));
    // Only Claude Code's sessions have a first prompt read (firstPromptCache)
    const firstPrompt = firstPromptCache.get(id);
    const briefAt = REQUESTS_ENABLED ? childBriefAt(firstPrompt) : undefined;
    const typedMessages = REQUESTS_ENABLED ? withoutChildBrief(typedCache.get(id) ?? [], firstPrompt) : [];
    const linkFirstMessages = REQUESTS_ENABLED ? firstMessagesTo(peers, turnSendsCache.get(id), linkWorld.sessionOf) : undefined;
    const wakeable = ownWake ? wakeSourceOf({ ...ownWake, freshUnlinkedChild: freshChildRoots.has(rootId) }) : undefined;
    const unwakeableForMs = wakeable === undefined ? undefined : unwakeableForMsOf(id, wakeable, writtenAt, now);
    views.push({
      id,
      project,
      ...(projectSuffix && { projectSuffix }),
      ...(project !== base && { projectBase: base }),
      slug,
      state: displayState,
      sinceMs,
      ...((agent === "claude" || agent === "codex") && {
        transcript: {
          path: file.path, size: file.size, modified: file.lastModified, saidAt: lastSaidAt(tail, file.lastModified),
          inputAt: turnMessageCache.get(id)?.inputAt,
          turnAt: latestTurnStart(turnSendsCache.get(id)),
        },
      }),
      toolName: tail.kind === "tool_use" ? tail.toolName : undefined,
      chicks: shownChickViews.length > 0 ? shownChickViews : undefined,
      snippet,
      reply,
      ...(noteAsIs && { summary: noteAsIs }),
      question,
      ...(waitingOn && { waitingOn }),
      ...(wrapUpAsk && { wrapUpAsk: true as const }),
      userMessages,
      ...(turnFrom !== undefined && { turnFrom }),
      ...(turnText && { turnText }),
      ...(typedMessages.length > 0 && { typedMessages }),
      ...(briefAt !== undefined && { childBriefAt: briefAt }),
      ...(linkFirstMessages && { linkFirstMessages }),
      peers: peers.length > 0 ? peers : undefined,
      watching,
      ...(watching !== undefined &&
        turnAfterWatch(reply?.at, turnSendsCache.get(id), watched, linkWorld) && { turnAfterWatch: true as const }),
      ...(takenOver && { parentTakesOver: true as const }),
      ...(sentToParent && { askSentToParent: true as const }),
      ...(parentMessages.length > 0 && { parentMessages }),
      ...((tail.codexChild || watch.childOf(id)) && { child: true as const }),
      ...(reply && tail.codexChild?.reportedAt === reply.at && { resultReported: true as const }),
      ...(watchParent && { watchParent }),
      cwd: tail.cwd,
      startedAt: startOfSession(watch, sessionIdOfViewId(id)),
      ...(unwakeableForMs !== undefined && { unwakeableForMs }),
      ...(wakeable === true && { wakeable: true as const }),
      ...(wakePending && { wakePending: true as const }),
      ...(heldByWake && { heldByWake }),
    });
    // Only done also looks at the chicks' (subagents') status: while a chick is running it is still too early
    // as a "come back" signal. SDK chicks are not included here (see the comment above)
    const peerChicks = peerHoldChicks(watched, (sessionId) => lastPeerStates.get(sessionId), now);
    for (const event of deriveSessionEvents(
      tail,
      id,
      project,
      [...subagentChickViews, ...peerChicks],
      backgroundTasks,
      snippet,
      now,
    )) {
      // The parent takes its result and its wrap_up's ask, so those aren't read aloud on their own (a question tool is;
      // a permission prompt makes no event)
      // (silentForParent in lib/watching.ts; docs/design/watching.md "Watching")
      cacheEvent(silentForParent(event, takenOver));
    }
  }
  return views;
}
