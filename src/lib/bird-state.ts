// Machine state of a bird (BirdState) from its transcript tail
import type { TailEvent, TailInfo, TailKind } from "./transcript";
import { pendingAskOf, type TurnProposals } from "./transcript-desktop";
import type { BirdState, ChickView, WaitingOn } from "./session-types";
import type { BlockedCall } from "./blocked-calls";
import { extractQuestion } from "./session-snippet";
import { proposalQuestion } from "./proposals";
import { CHICK_ABANDONED_MS, CHICK_TOOL_ABANDONED_MS } from "./session-activity";
import { DOT_WAITING_TOOL } from "./chatgpt-dots";

const WRITING_MS = 6_000; // recent write = working
export const DOZE_MS = 5 * 60_000; // dozing once this long has passed since done
// Idle time before a chick's assistant_text tail is treated as done, as a fallback when the parent ledger
// (chickSignals) has no signal. The harmless pauses observed in real data ("wrote only text for a moment
// while working") were 36 seconds, and could exceed 60 seconds with long thinking, so we use 2 minutes, well
// above that (with a signal, done is set immediately without going through this value; see deriveState).
// A chick that never gets there (no notification, it died silently) is dozing once abandoned() holds
const CHICK_TEXT_DONE_MS = 2 * 60_000;

// Urgency order of BirdState (smaller = more urgent). Both the views sort (end of scanSessions) and
// escalateWithChicks (parent escalation) use the same order, so it is defined once here and shared
export const STATE_URGENCY: Record<BirdState, number> = { waiting: 0, working: 1, done: 2, dozing: 3 };

/**
 * Escalates the parent's display state to the most urgent of the parent's own state and its chicks' states.
 * A parent with a running chick is not put to sleep (it keeps its awake sprite), and
 * a parent whose chick just finished is woken up to done (actual problem: parent shown dozing next to a chick
 * done 10 seconds ago). Only dozing chicks are excluded — chicks themselves also fall from done → dozing when
 * left alone, so this gives a natural decay: "the parent wakes up only right after completion, and goes back
 * to sleep if left alone".
 */
export function escalateWithChicks(state: BirdState, chicks: ChickView[]): BirdState {
  let escalated = state;
  for (const chick of chicks) {
    if (chick.state === "dozing") continue;
    if (STATE_URGENCY[chick.state] < STATE_URGENCY[escalated]) escalated = chick.state;
  }
  return escalated;
}

// Tools with which an agent stops to ask the user: Claude Code (AskUserQuestion / ExitPlanMode), Codex
// (request_user_input), Qwen Code (ask_user_question / exit_plan_mode), Gemini CLI and Copilot CLI (ask_user /
// exit_plan_mode), OpenCode (question), and a ChatGPT dot that wrote `waiting` (DOT_WAITING_TOOL). docs/design/agents.md "Agents"
const WAITING_TOOLS = new Set([
  DOT_WAITING_TOOL,
  "AskUserQuestion",
  "ExitPlanMode",
  "request_user_input",
  "ask_user_question",
  "ask_user",
  "exit_plan_mode",
  "question",
]);

export function isWaitingTool(toolName: string | undefined): boolean {
  return toolName !== undefined && WAITING_TOOLS.has(toolName);
}

/**
 * A chick with no write for a while has stopped, whatever its tail looks like: when Claude Code reports a chick's end in a
 * way the app doesn't read, this bounds how long it can look running. A chick with a tool open waits longer, as long tool
 * runs are silent (docs/design/finished-chicks.md "Chicks that have finished")
 */
function abandoned(tail: TailInfo, sinceMs: number): boolean {
  return toolAbandoned(tail, sinceMs) || (!tail.toolOpen && sinceMs >= CHICK_ABANDONED_MS);
}

/** A chick (a subagent or an SDK session) that died in a tool: it has had a tool open for CHICK_TOOL_ABANDONED_MS */
function toolAbandoned(tail: TailInfo, sinceMs: number): boolean {
  return tail.toolOpen === true && sinceMs >= CHICK_TOOL_ABANDONED_MS;
}

/**
 * chickDoneSignalAt: a chick's done/dozing check treats the parent ledger (chickSignals taken from
 * queue-operation/tool_result in the parent transcript, resolved by resolveChickDoneSignalAt in the caller
 * scanChicks) as the source of truth, not the tail's appearance (kind). This is the fix for an actual problem:
 * at the moment a chick briefly writes only text without a tool_use in between, tail.kind looks like
 * "assistant_text" while the work is actually still continuing, and trusting that appearance as input for
 * releasing the parent's done suppression would release it wrongly. The parent itself avoids this ambiguity by
 * looking ahead at the next event in deriveSessionEvents, but a chick's tail has no such mechanism, so the
 * "definite signal observed by the parent" is used as the source instead. Only when there is no signal
 * (notification not yet arrived, harness notification bug, the chick died silently) is done estimated from
 * the tail's appearance via the CHICK_TEXT_DONE_MS fallback below.
 */
export function deriveState(
  tail: TailInfo,
  sinceMs: number,
  isChick: boolean,
  chickDoneSignalAt?: number,
): BirdState {
  // A session closed by /clear, interrupt, or shutdown. Checked before elapsed time so that a write right
  // after it doesn't make it look "working". The local fact that the chick's own transcript was closed is
  // stronger information than the parent ledger's (possibly stale) signal, so it takes priority
  if (tail.kind === "closed") return "dozing";
  // An agent whose log records no wait: needs reply once it has been quiet this long (docs/design/chatgpt-dots.md)
  if (!isChick && tail.waitsWhenQuietMs !== undefined && sinceMs >= tail.waitsWhenQuietMs) return "waiting";
  // Stopped on a question tool for the user, or a Claude desktop app turn that ended asking the user (its wrap_up's ask,
  // with only the closing text after it): waiting regardless of recent writes, before any time check or turn verdict.
  // A proposal card needs the app's records too, so replyWaitOf adds it (docs/design/waiting-question-mark.md "The "?" for sessions waiting
  // on you")
  if (!isChick && ((tail.kind === "tool_use" && isWaitingTool(tail.toolName)) || tailWaitOf(tail.events, []))) return "waiting";
  // Chick-only priority check: if the parent ledger has a definite signal, return done/dozing regardless of
  // the tail's appearance (kind) (see the comment above). Checked before the sinceMs < WRITING_MS early return —
  // with a signal, the guess "there was a recent write, so it is working" no longer holds
  // A chick that handed its report back to its caller has finished, by its own transcript (docs/design/finished-chicks.md "Chicks that
  // have finished")
  if (isChick && (chickDoneSignalAt !== undefined || tail.handedBack)) {
    return sinceMs >= DOZE_MS ? "dozing" : "done";
  }
  if (isChick) {
    if (abandoned(tail, sinceMs)) return "dozing";
    // Fallback when the parent ledger has no signal (see the comment above). The tail's appearance alone can't tell
    // "really finished" from "briefly wrote only text without a tool_use in between", so it is done/dozing only when
    // there has been no write for longer than CHICK_TEXT_DONE_MS, and until then it stays working and suppression
    // continues (this is the fix for the bug itself). user / tool_result wait for the assistant's next output, as for a
    // parent, until abandoned() holds
    return chickTailState(tail, sinceMs, ["assistant_text"]);
  }
  // A turn Claude Code marked as over is done at once: a recent write is no sign of work then (docs/design/bird-states.md "Bird
  // states")
  const ended = tail.turnEnded === true && tail.kind === "assistant_text";
  if (sinceMs < WRITING_MS && !ended) return "working";
  switch (tail.kind) {
    case "tool_use":
      // While a tool runs it is working regardless of how long it is idle (guessing a pending permission prompt was removed)
      return "working";
    case "assistant_text":
      return sinceMs >= DOZE_MS ? "dozing" : "done";
    case "user":
    case "tool_result":
      // Waiting for the assistant's next output. Judging "stuck" by how long it waits produced only false
      // positives, so it was removed (formerly stalled). Always working
      return "working";
    default:
      // Of the TailKind variants, closed already returned early at the top of this function, and
      // tool_use/assistant_text/user/tool_result are handled by the cases above, so only "unknown" gets here
      // (the case where readTail's window, even widened to MAX_TAIL_BYTES, found no line with a timestamp and
      // there was no previous read of the file to carry over: carryOver in lib/session-tail.ts).
      // unknown has no basis for "finished" (it just couldn't be read), so it doesn't go through done —
      // that would be a source of false done events and chirps, so it stays working while writes are recent,
      // and returns only dozing once past DOZE_MS.
      // Note: for unknown, the caller's sinceMs comes from the mtime fallback (no lastEventAt). The mtime
      // dependency removed in 10f0aa5 remains only in this branch, but it is accepted because reaching it is
      // limited to the first read of a file whose last line is longer than the 2MB window.
      return unknownState(sinceMs);
  }
}

function unknownState(sinceMs: number): BirdState {
  return sinceMs >= DOZE_MS ? "dozing" : "working";
}

/**
 * A chick's state from its tail once closed, a completion signal and abandonment are ruled out, shared by deriveState
 * and deriveSdkChickState: working while it writes or a tool runs; a tail of one of doneKinds is done once no write
 * came for CHICK_TEXT_DONE_MS (dozing from DOZE_MS); unknown as for a parent; any other tail is working
 */
function chickTailState(tail: TailInfo, sinceMs: number, doneKinds: readonly TailKind[]): BirdState {
  if (sinceMs < WRITING_MS) return "working";
  if (doneKinds.includes(tail.kind)) {
    return sinceMs >= CHICK_TEXT_DONE_MS ? (sinceMs >= DOZE_MS ? "dozing" : "done") : "working";
  }
  return tail.kind === "unknown" ? unknownState(sinceMs) : "working";
}

/**
 * Dedicated state check for showing sessions started via the SDK (Claude Agent SDK) as "chicks".
 * deriveState(isChick=true) is not reused as-is, because of a difference in premises confirmed in real data:
 *
 * deriveState's isChick fallback (CHICK_TEXT_DONE_MS) only switches to the time basis when
 * tail.kind === "assistant_text", and returns working when tail.kind is "user"/"tool_result" until abandoned()
 * (CHICK_ABANDONED_MS, or CHICK_TOOL_ABANDONED_MS while a tool is open).
 * This relies on the premise that "a real subagent started by the Task tool always ends with assistant_text
 * right before stopping, since Task's return value is the assistant's text".
 *
 * That premise doesn't hold for SDK sessions. The Claude Agent SDK has a pattern of ending the conversation
 * with a structured output tool, in which case the last classifiable line of the transcript stays stuck at
 * tool_result (confirmed in real data, 2026-08-08: the last classified line within the tail window of an SDK
 * session's transcript is tool_result).
 *
 * In addition, SDK chicks structurally have no completion signal from the parent ledger (chickSignals)
 * (chickDoneSignalAt is always undefined; it is a mechanism via queue-operation/tool_result on the parent
 * transcript side, so it doesn't appear in the SDK session's own tail). Using deriveState as-is with no signal
 * override would keep an SDK chick ending on tool_result working for CHICK_ABANDONED_MS (10 minutes) after
 * it has finished, keeping the parent looking working via escalateWithChicks for that long.
 *
 * So every idle state other than a running tool_use (kind==="tool_use") is brought under the
 * CHICK_TEXT_DONE_MS fallback (assistant_text/user/tool_result treated alike). tool_use, closed, and unknown
 * (default) are handled the same as in deriveState.
 *
 * Also used for the state check of orphans (orphanSdkEntries, SDK sessions with no parent candidate that fell
 * back to adult display) (the withTail loop in scanSessions, isSdk branch). Orphans look like "adult birds" but
 * are actually SDK sessions, and the problem of getting stuck in working when ending on tool_result isn't
 * solved by deriveState, so this is used for adult display too.
 */
export function deriveSdkChickState(tail: TailInfo, sinceMs: number): BirdState {
  if (tail.kind === "closed") return "dozing";
  if (toolAbandoned(tail, sinceMs)) return "dozing";
  return chickTailState(tail, sinceMs, ["assistant_text", "user", "tool_result"]);
}

/**
 * A bird's own state and the state it is shown with:
 * - tailState: from its tail. deriveState is the only source for the "appearance (bird)"; SDK orphans (SDK sessions
 *   with no parent candidate that fell back to adult display, isSdk) use deriveSdkChickState, as deriveState still gets
 *   stuck in working when they end on a structured output tool (tool_result; see the deriveSdkChickState comment)
 * - wait: where its wait on the user comes from, if it waits: Claude Code's own status (live), a question tool, proposal
 *   cards not started (cards), or a wrap_up's ask (replyWaitOf; docs/design/waiting-question-mark.md "The "?" for sessions waiting on you").
 *   Not for an SDK session
 * - state: waiting when it waits, else tailState
 * - displayState: state escalated to a chick's urgency while the chick is running (escalateWithChicks), and working
 *   instead of done or dozing while work the session itself started can still wake it (wakePending: a background
 *   command, a Monitor, a ScheduleWakeup, a CronCreate; docs/design/turn-verdicts.md "Turn verdicts")
 * - heldState: the done or dozing that wakePending alone raised to working, so a reply that asks can bring it back
 */
export function birdStateOf(input: {
  tail: TailInfo;
  sinceMs: number;
  isSdk: boolean;
  live: { status?: string; waitingFor?: string } | undefined;
  cards: TurnProposals["proposals"];
  blockedCall?: Pick<BlockedCall, "label">;
  chickViews: ChickView[];
  wakePending?: boolean;
}): {
  tailState: BirdState;
  wait: ReplyWait | undefined;
  state: BirdState;
  displayState: BirdState;
  heldState: "done" | "dozing" | undefined;
} {
  const { tail, sinceMs, isSdk, live, cards, blockedCall, chickViews, wakePending = false } = input;
  const tailState = isSdk ? deriveSdkChickState(tail, sinceMs) : deriveState(tail, sinceMs, false);
  const wait = isSdk ? undefined : replyWaitOf(tail.events, tailState, live, cards, blockedCall);
  const state: BirdState = wait ? "waiting" : tailState;
  const escalated = escalateWithChicks(state, chickViews);
  const heldState = wakePending && (escalated === "done" || escalated === "dozing") ? escalated : undefined;
  const displayState = heldState ? "working" : escalated;
  return { tailState, wait, state, displayState, heldState };
}

/**
 * Where a session's wait on the user comes from (docs/design/waiting-question-mark.md "The "?" for sessions waiting on you"):
 * - claude: Claude Code's own waiting status in sessions/<pid>.json (a permission prompt, an open question)
 * - blocked_call: a call auto mode blocked, which Claude Code asks about once the turn is over (its status stays idle)
 * - question_tool: the transcript ends on a question tool (AskUserQuestion etc.)
 * - proposal: a Claude desktop app turn that ended leaving proposal cards the user hasn't started
 * - wrap_up_ask: a Claude desktop app turn that ended on its wrap_up's ask
 * A parent that takes the session over can answer only wrap_up_ask (parentCanAnswer in lib/turn-verdict.ts): the ask is
 * the session's report. Only the user can start a card, so a card comes before an ask in the same turn
 */
export type ReplyWaitSource = "claude" | "blocked_call" | "question_tool" | "proposal" | "wrap_up_ask";

/**
 * The wait a transcript's events end on, from the transcript alone (no Claude Code status): the last event is a
 * question tool, else the turn's cards not started (given by the caller: unstartedProposals in lib/proposals.ts), else
 * a pending wrap_up's ask (pendingAskOf). Read by deriveState, replyWaitOf, and deriveSessionEvents at each event
 */
export function tailWaitOf(
  events: readonly TailEvent[],
  cards: TurnProposals["proposals"],
): { source: Exclude<ReplyWaitSource, "claude" | "blocked_call">; question?: string } | undefined {
  const last = events[events.length - 1];
  if (last?.kind === "tool_use" && isWaitingTool(last.toolName)) {
    return { source: "question_tool", question: extractQuestion(last.text) };
  }
  const ask = pendingAskOf(events);
  if (cards.length > 0) return { source: "proposal", question: proposalQuestion(cards) };
  return ask ? { source: "wrap_up_ask", question: ask.question } : undefined;
}

/** A session's wait on the user: where it comes from, what it waits on, and the bubble's question */
export interface ReplyWait {
  source: ReplyWaitSource;
  waitingOn?: WaitingOn;
  question?: string;
}

/**
 * A session's wait on the user, the one place its state waiting, waitingOn, wrapUpAsk and question come from
 * (lib/sessions.ts). tailState: deriveState's; live: its sessions/<pid>.json; cards: the turn's cards not started. Cards
 * count only once the turn is over (done or dozing, or stopped on its wrap_up's ask). Claude Code's own waiting status
 * comes first: it is what the user sees in the pane now. Then a blocked call, counted like the cards only once the turn is
 * over: only the user can answer it, while a parent may answer a wrap_up's ask
 */
export function replyWaitOf(
  events: readonly TailEvent[],
  tailState: BirdState,
  live: { status?: string; waitingFor?: string } | undefined,
  cards: TurnProposals["proposals"],
  blockedCall?: Pick<BlockedCall, "label">,
): ReplyWait | undefined {
  const turnOver = tailState === "done" || tailState === "dozing" || (tailState === "waiting" && pendingAskOf(events) !== undefined);
  const tailWait = tailWaitOf(events, turnOver ? cards : []);
  if (live?.status === "waiting") {
    return {
      source: "claude",
      waitingOn: waitingOnOf(tailState === "waiting", live.waitingFor),
      question: tailWait?.source === "proposal" ? undefined : tailWait?.question,
    };
  }
  if (blockedCall && turnOver) return { source: "blocked_call", waitingOn: "blocked_call", question: blockedCall.label };
  if (!tailWait) return undefined;
  const waitingOn: WaitingOn = tailWait.source === "proposal" ? "proposal" : "question";
  return { ...tailWait, waitingOn };
}

/** What a waiting session waits on (docs/design/concierge.md "Concierge"). onQuestionTool: the transcript ends on a question tool
 * (AskUserQuestion etc.). Otherwise Claude Code's waitingFor in sessions/<pid>.json tells: it writes a question tool's
 * tool_use only after it is answered, and puts "input needed" there while the question (or an MCP input) is open and
 * "permission prompt" (or a sandbox / worker request) while a permission prompt is (read from Claude Code 2.1.309) */
export function waitingOnOf(onQuestionTool: boolean, waitingFor: string | undefined): WaitingOn | undefined {
  if (onQuestionTool) return "question";
  if (waitingFor === "input needed") return "question";
  if (waitingFor === "permission prompt" || waitingFor === "sandbox request" || waitingFor === "worker request") {
    return "permission";
  }
  return undefined;
}
