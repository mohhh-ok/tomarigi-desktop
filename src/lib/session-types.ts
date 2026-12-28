// Types of the session scan (lib/sessions.ts and the modules it is split into)
import type { NativeFile } from "./native-fs";
import type { TailInfo } from "./transcript";
import type { JudgeErrorKind } from "./http-reply";
import type { AgentKind } from "./agents";

/**
 * The turn verdict on whether the last reply waits on the user, one per turn (sessionId + time of the last reply). It
 * comes with the speech bubble summary (docs/design/turn-verdicts.md "Turn verdicts"); pending while that request runs, error when
 * it failed or the answer didn't match the schema
 */
export interface AskJudgement {
  status: "pending" | "asking" | "not_asking" | "error";
  /** Kind of error (for the debug display). no-matching-json: a local model's answer that isn't JSON matching the schema */
  errorKind?: JudgeErrorKind | "no-matching-json";
}

// Transition events reconstructed from the transcript with timestamps (experimental).
// key is for deduplicating the same event (every poll re-parses the same trailing 64KB)
export interface SessionEvent {
  key: string;
  sessionId: string;
  project: string;
  // The end of project that tells it apart from another session with the same name, while the session's name is still
  // that (set for display by App.tsx from SessionView.projectSuffix; docs/design/display-names.md "Display names")
  projectSuffix?: string;
  // Prompt snippet. For started it is the event's own user message; for others, the latest message
  // (pickSnippet). It is a separate field rather than embedded in the project string so that EventFeed can
  // independently apply the same display style as SessionView.snippet (smaller, faded)
  snippet?: string;
  type: "started" | "done" | "waiting" | "closed";
  at: number;
  // true when a done that was suppressed while waiting on chicks (subagents) is cancelled once the
  // suppression lifts. Kept in the log and feed, but no chirp or readout (see deriveDoneEvent)
  muted?: boolean;
  // For a waiting: true when it is the Claude desktop app's wrap_up with an ask (or blocked), not a question tool. That
  // ask is also the session's report, which reaches a parent (SessionView.wrapUpAsk; parentCanAnswer in
  // lib/turn-verdict.ts)
  wrapUpAsk?: true;
  // true for the done of a session whose parent takes it over (SessionView.parentTakesOver), and for its waiting on a
  // wrap_up's ask (wrapUpAsk); not for its waiting on a question tool (a permission prompt makes no event):
  // it chirps and stays in the log and feed, but isn't read aloud, in or out of the Concierge tab (isReadAloudEvent in
  // lib/voice.ts)
  silent?: true;
  // Actual fire time (epoch ms) when a done released from suppression fires by timeout. at stays fixed
  // as the key basis (t = the parent's turn end), so the freshness guard uses this instead
  // (App.tsx: event.firedAt ?? event.at)
  firedAt?: number;
  // The assistant's final reply text for the done readout summary (lib/summarize.ts) (max 2000 chars,
  // from assistant_text.text in lib/transcript.ts). A temporary field used only for speech; events other
  // than done don't carry it. We don't want raw text that can be several KB in the persistent event log in
  // IndexedDB, so appendToEventLog strips it right before saving (it stays in the in-memory
  // sessionEventCache/events, so it can still be used for the readout at the moment App.tsx detects a new done)
  assistantText?: string;
  // done only: assistantText is the agent's own short note (TailEvent.textAsIs), read as it is without a summary
  replyAsIs?: true;
  // The turn verdict of the done turn (recordTurnVerdict): whether it waits on the user, whether a message the user
  // sent in that turn was abusive toward the AI, and whether its work goes on in the background (both absent when the
  // request failed). Shown in the debug log screen
  ask?: AskJudgement;
  abusive?: boolean;
  continuing?: boolean;
  // Whether the turn finished work of its own (finished_own_work); absent when the request failed or the answer lacked it
  finishedOwnWork?: boolean;
  // Whether this session's bird has the anger mark now. App sets it only for display; it is not written to the
  // persistent log
  angry?: boolean;
  // The same sentence as that turn's speech bubble, attached to the Recent activity row. App sets it only
  // for display; it is not written to the persistent log
  line?: string;
}

// Machine state (recomputed from the transcript alone on every poll). waiting means waiting for the user's
// answer to AskUserQuestion / ExitPlanMode / request_user_input
export type BirdState = "working" | "waiting" | "done" | "dozing";

/**
 * What a waiting session waits on, when known (replyWaitOf and waitingOnOf in lib/bird-state.ts; passed to the concierge
 * as waiting_on): a question (a question tool, an open question, a wrap_up's ask), a permission prompt, a call auto
 * mode blocked that Claude Code asks about once the turn is over (sent as a permission), or a Claude desktop app
 * proposal card the user hasn't started (docs/design/concierge.md "Concierge")
 */
export type WaitingOn = "question" | "permission" | "blocked_call" | "proposal";

export interface SessionView {
  id: string; // <rootId>/<slug>/<file name>
  project: string; // display name
  // The end of project that tells it apart from another session with the same name (the folder's label, the rest of a
  // session name, the number), kept visible when the name is cut (docs/design/display-names.md "Display names")
  projectSuffix?: string;
  // The project's name, when project isn't just that (told apart from another session, or with the folder's label).
  // For what is set per project, such as the icon set (docs/design/display-names.md "Display names")
  projectBase?: string;
  // Project identifier within the data source. For Claude Code, the slug under projects/; for Codex,
  // `codex:<cwd>`. Key for per-project icon set assignment (issue #14). It doesn't include rootId,
  // so the assignment is shared even when the same project path is seen from multiple roots
  slug: string;
  state: BirdState;
  sinceMs: number; // time since the last write
  // saidAt: its last write, the lines that only end a turn aside (lastSaidAt in lib/transcript.ts)
  // turnAt: the start of its latest turn, whoever started it (turnSendsCache in lib/session-store.ts)
  transcript?: { path: string; size: number; modified: number; saidAt: number; inputAt?: number; turnAt?: number };
  toolName?: string; // tool name while idle on a tool_use
  chicks?: ChickView[]; // subagents (exist only as children of a parent)
  // Snippet of the latest user message (pickSnippet). Always shows "what this session was asked to do"
  snippet?: string;
  // Last reply of a stopped (done / dozing) turn. Used as the turn verdict input and to identify the turn
  // (sessionId + at). at is the same value as the at of the same turn's done event
  reply?: { at: number; text: string };
  // The turn verdict for the reply's turn. Set by App (mock writes it directly)
  ask?: AskJudgement;
  // The turn verdict's continuing for the reply's turn: the session's work goes on in the background after the turn
  // (docs/design/turn-verdicts.md "Turn verdicts"). A fact for the concierge only; the bird's look doesn't change. Set by App
  continuing?: boolean;
  // The turn verdict said continuing, but TEXT_CONTINUING_EXPIRES_MS (lib/turn-verdict.ts) passed since the last write, or
  // nothing can wake the session (unwakeableForMs), so continuing is false. Asks the concierge once while dozing (the "expired" class of conciergeTriggerClasses in
  // lib/concierge.ts) and shows as continuing=expired in the app log; the concierge's payload only says continuing false.
  // Set by App. forMs is how long ago it expired: the concierge counts the expiry as a finished turn for DOZE_MS after it
  // (conciergeTriggerClasses in lib/concierge.ts)
  continuingExpired?: { forMs: number };
  // Claude Code only: nothing the app sees can start the session's next turn without the user (wakeSourceOf in
  // lib/session-wake.ts), and for this long (since its last write, or since the last thing that could wake it went).
  // Makes continuing from the reply's text false at once (sessionContinuing in lib/turn-verdict.ts). Absent while
  // something can wake it, and where the app can't tell (Codex, SDK sessions)
  unwakeableForMs?: number;
  // Claude Code only: something the app sees can start the session's next turn (wakeSourceOf). TEXT_CONTINUING_EXPIRES_MS
  // doesn't end continuing from the reply's text then (sessionContinuing). Absent when nothing can, and for Codex and SDK
  wakeable?: true;
  // Claude Code only: work the session itself started can still wake it (ownWakePending in lib/session-wake.ts). Makes it
  // continuing and its bird working (docs/design/turn-verdicts.md "Turn verdicts")
  wakePending?: true;
  // Claude Code only: wakePending alone raised a stopped bird to working, so reply is unset. The state and the spoken reply
  // from before the wake, with that reply's userMessages. Read only by useTurnJudgements (it asks about this reply) and
  // withTurnVerdict (an asking verdict puts the view back to this state and reply, so a question stays in sight)
  // (docs/design/turn-verdicts.md "Turn verdicts", the bird)
  heldByWake?: { state: "done" | "dozing"; reply: { at: number; text: string }; userMessages?: { at: number; text: string }[] };
  // The messages a person typed in the stopped turn, oldest first (turnUserMessages in lib/session-tail.ts). Input
  // for the abuse verdict (docs/design/anger-mark.md "Anger mark for abuse toward the AI"). Untrusted input; never shown
  userMessages?: { at: number; text: string }[];
  // While the session hasn't stopped (no reply): the time of the first message a person typed in the turn running now
  // (turnStartOf in lib/session-tail.ts). The Requests tab summarizes that turn's messages right after they are sent
  turnFrom?: number;
  // While the session hasn't stopped: the assistant text of the turn running now so far, with its newest line's time
  // (turnTextOf in lib/session-tail.ts). The Requests tab asks with it in the middle of a turn (docs/design/requests.md
  // "One session's requests told apart"). Untrusted input
  turnText?: { at: number; text: string };
  // The newest messages the user typed in the session, over turns, oldest first (typedCache in lib/session-store.ts).
  // The Requests tab's rows and its request's input (docs/design/requests.md). Untrusted input
  typedMessages?: { at: number; text: string }[];
  // Started by another session: the time of its first prompt, the brief it was given, which is left out of typedMessages
  // and whose kept rows are dropped (childBriefAt in lib/typed-messages.ts, docs/design/requests.md)
  childBriefAt?: number;
  // Per linked session id: the end of the first message this session sent it, when the app read it (lib/turn-sends.ts).
  // Sent with the Requests tab's request to tell which request a linked session serves
  linkFirstMessages?: Record<string, { text: string; at: number }>;
  // Whether the bird has the anger mark: the latest turn verdict said a message of that turn was abusive. It stays
  // until the next turn's verdict. Set by App (mock writes it directly)
  angry?: boolean;
  // While its own state is waiting: whether it waits on a question (a question tool) or a permission prompt, when that
  // is known (waitingOnOf in lib/bird-state.ts). Passed to the concierge (docs/design/concierge.md "Concierge")
  waitingOn?: WaitingOn;
  // While its own state is waiting: true when it waits on the Claude desktop app's wrap_up ask (pendingAskOf in
  // lib/transcript-desktop.ts), not a question tool or a permission prompt. That ask is also the session's report, so a parent
  // that takes it over can answer it (parentCanAnswer in lib/turn-verdict.ts; docs/design/watching.md "Watching")
  wrapUpAsk?: true;
  // The question text while stopped on a question tool (AskUserQuestion / request_user_input). Taken as-is
  // from the tool input (no AI). Shown in the speech bubble (perch/bubble.tsx)
  question?: string;
  // Speech bubble text summarizing the reply's turn with BYOK. Set by App (mock writes it directly)
  summary?: string;
  // Peers connected by inter-session messages (Watching in docs/design/watching.md). Claude Code only
  peers?: PeerLink[];
  // Watching: the number of peers currently active while this session's own machine state is done / dozing.
  // For a grace period after the peers stop (WATCH_GRACE_MS in lib/watching.ts) it is 0 and stays watching.
  // Absent when not watching
  watching?: number;
  // Watching, and the reply's turn ended after the watching began: it started after every watched session and sent
  // none of them a message (turnAfterWatch in lib/watching.ts; docs/design/concierge.md "Concierge", Order)
  turnAfterWatch?: true;
  // turnAfterWatch, and the reply's turn verdict says the work doesn't go on: a result to read although continuing
  // (from watching) stays true. Puts it in the Concierge tab's finished group. Set by withTurnVerdict
  resultWhileWatching?: true;
  // A parent takes this session's results and questions: it was started by another session, the user hasn't typed in
  // it since its first prompt, and it is linked to a parent (a session that started before it and either wasn't started
  // by another session or is linked to one older than itself; takenOverByParent in lib/watching.ts; docs/design/watching.md
  // "Watching"). Its done isn't read aloud, and the concierge doesn't ask the developer to check its result or to reply
  // to what its parent can answer: a question its reply asks when the turn sent it a message (askSentToParent), or its wrap_up's ask (parentCanAnswer in
  // lib/turn-verdict.ts). A permission prompt or a question tool is advised as usual, and a question tool's needs reply is read. Its bird gets the "?"
  parentTakesOver?: true;
  // With parentTakesOver: its latest turn sent a message to its parent (askSentToParent in lib/watching.ts), so the
  // question its reply asks reached the parent, which takes it over. Without it, a reply that asks waits on the user
  // like any other session's (parentCanAnswer in lib/turn-verdict.ts; docs/design/watching.md "Sessions started by another session")
  askSentToParent?: true;
  // With askSentToParent: the texts that turn sent the parent, oldest first (messagesToParent in lib/watching.ts), read
  // by a separate request to tell a question put to the parent from a report that it asks the user (withAsksParent in
  // lib/turn-verdict.ts). Absent when none were read (only the whole-file read saw the send)
  parentMessages?: string[];
  // Started by another session, from its own first prompt (isChildSession in lib/watching.ts): its state line's dot in the
  // Concierge tab is ◎ (docs/design/concierge.md "Concierge"). Unlike parentTakesOver, typing in it or its parent closing doesn't clear it
  child?: true;
  resultReported?: true;
  // The view id of the parent that started it, as the concierge's watch link names it (watchParentOf in lib/watching.ts;
  // docs/design/concierge.md "The watch link"). Absent when that parent isn't on screen. Perch's indent doesn't use it
  watchParent?: string;
  // Working folder and start time. Used for the watching indent on the Perch (the parent is the one started
  // first; the label is the path relative to the parent)
  cwd?: string;
  startedAt?: number;
}

/** A watching peer. viewId is set only when the peer is on screen (a SessionView from the same scan) */
export interface PeerLink {
  sessionId: string;
  viewId?: string;
  name: string;
  cwd?: string;
  // Start time (epoch ms). Decides the indent parent (the one started first) on the Perch
  startedAt?: number;
  // Active (isPeerActive in lib/watching.ts: the status in sessions/<pid>.json is not idle, or the on-screen
  // machine state is working / waiting)
  active: boolean;
  // Last time it was active (epoch ms). The newer of the last time this app saw it active and the peer's last
  // transcript write. Used for the watching grace period
  lastActiveAt?: number;
  // Its last transcript write (epoch ms; lastWrittenAt in lib/transcript.ts, as of the previous scan). The watching
  // grace period ends early once the watching session finished a turn after it (watchingCount in lib/watching.ts)
  lastWriteAt?: number;
}

export interface ChickView {
  id: string; // <parent id>/<file name>
  name: string; // resolved from meta.json in order name → description → file name (resolveChickMeta)
  state: BirdState;
  sinceMs: number;
  toolName?: string;
}

export interface ScanResult {
  views: SessionView[];
  brokenIds: string[]; // ids of roots that failed to scan
  events: SessionEvent[]; // newest first, at most 30 (experimental)
}

// Internal scan result of scanChicks. ChickView is a public display-only type, so instead of polluting it,
// this separate type lets us add fields used only inside the scan (currently only view, but kept as the place
// for scan-side-only processing such as liveIds pruning or sorting by sinceMs).
// Previously it also held tail (TailInfo), but it was removed once tail had no remaining uses after deleting
// the deriveStaleEvent call for chicks (dead code that only ever returned null, since isChick was always true
// and the state was fixed to working)
export interface ChickScan {
  view: ChickView;
  // The parent's transcript has recorded this chick's completion (and it hasn't resumed since). Such chicks are
  // not listed under the parent (docs/design/removing-ended-birds.md "Removing birds of ended sessions") but are still passed to the
  // done suppression and the parent's state escalation, which need to see that they just finished
  completed: boolean;
}

// A background task (run_in_background) in the parent's ledger (backgroundTaskCache in lib/session-store.ts)
// endedAt: its completion notification, or when the app saw no process holding its output file (outputPath) open
export type BackgroundTask = { startedAt: number; endedAt?: number; outputPath?: string };

// Something the session set up to wake itself (ScheduleWakeup, CronCreate, Monitor) in its ledger (wakeCache in
// lib/session-store.ts): when it was set up, when it fires or expires (absent: no end of its own), and when it was cancelled.
// ownTurnEndAt (a ScheduleWakeup only): the end of the turn that set it; a later turn end retires it (addWakes in lib/session-wake.ts)
export type Wake = { at: number; until?: number; endedAt?: number; ownTurnEndAt?: number };

export interface LiveSession {
  pid: number;
  sessionId: string;
  name?: string;
  /** Who gave the name: "user" (/rename, --name) or "derived" (made up by Claude Code from the project's name) */
  nameSource?: string;
  cwd?: string;
  status?: string;
  /** What a waiting session waits on: "input needed" (a question tool or an MCP input), "permission prompt",
   * "sandbox request", "worker request", "dialog open", ... (Claude Code's own values) */
  waitingFor?: string;
  startedAt?: number;
  /** When the process started, read with the liveness check; absent when it couldn't be read or came after startedAt
   * (a reused pid). startedAt is when the session got past the folder trust dialog (docs/design/watching.md "Watching") */
  procStartedAt?: number;
  /** The Claude desktop app's local_… id of the session (watching links; docs/design/watching.md "Watching") */
  hostSessionId?: string;
}

// One scan result inside scanSessions. The same shape is used for found, withTail, and SDK chick distribution
export interface FoundEntry {
  agent: AgentKind;
  rootId: string;
  rootLabel: string;
  slug: string; // project directory name (under ~/.claude*/projects/). Also part of the grouping key when
  // narrowing SDK chicks' parent candidates to "the same project directory"
  file: NativeFile;
  id: string;
  tail: TailInfo;
  chicks: ChickScan[]; // subagent chicks found by scanChicks (SDK chicks are not included here)
}

// A FoundEntry with whether its process is alive on this read, decided by its agent's adapter (lib/agents.ts):
// true / false, or undefined when this read can't tell (ps / lsof or the agent's files failed; nothing is removed).
// pid is the process found for it, used for jumping (several sessions in one cwd: only the one written last has it)
export type LiveFoundEntry = FoundEntry & { live: boolean | undefined; pid?: number };

export interface ChickMeta {
  name: string; // resolved from meta.json in order name → description → file name
  toolUseId?: string; // tool_use id at start (Task/Agent call). Used to match the sync completion signal
  // How deep the chick was started: 1 = by the parent session itself, 2 = by a chick, and so on (meta.json's spawnDepth,
  // read from Claude Code 2.1.317). undefined in older versions. A chick of depth 2 or more has its completion record in
  // the transcript of the chick that started it, not in the parent's (see scanChicks)
  spawnDepth?: number;
}
