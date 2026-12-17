// The "?" and the anger mark on a bird, from the machine state and the turn verdict that comes with the speech bubble
// summary (docs/design/waiting-question-mark.md "The "?" for sessions waiting on you", "Anger mark for abuse toward the AI", "Turn verdicts").
// The request itself is summarizeTurn in lib/summarize.ts
import type { AskJudgement, BirdState, SessionView } from "./session-types";

/**
 * Where a session's need for an answer comes from: the machine state waiting (a question tool, a permission prompt),
 * or the turn verdict of a stopped (done / dozing) turn asking. undefined when it needs none (docs/design/concierge.md
 * "Concierge")
 */
export function replyWaitSource(state: BirdState, ask: AskJudgement | undefined): "machine" | "verdict" | undefined {
  if (state === "waiting") return "machine";
  return (state === "done" || state === "dozing") && ask?.status === "asking" ? "verdict" : undefined;
}

/** Whether to show the "?". When the machine state is waiting, or the turn verdict of a stopped (done / dozing) turn is asking */
export function needsAnswer(state: BirdState, ask: AskJudgement | undefined): boolean {
  return replyWaitSource(state, ask) !== undefined;
}

/**
 * Whether a parent that takes the session over can answer its wait (docs/design/watching.md "Watching", "Sessions started by
 * another session"): a reply that asks, when the turn sent the parent a message (askSentToParent: the question reached
 * it), or the desktop app's wrap_up ask (wrapUpAsk), which reaches the parent as the session's report. A reply that asks
 * without a message to the parent asks whoever reads its pane, and a question tool or a permission prompt (machine) is
 * answered only in its pane: only the user can answer those
 */
export function parentCanAnswer(
  source: "machine" | "verdict",
  wrapUpAsk: boolean | undefined,
  askSentToParent: boolean | undefined,
): boolean {
  return source === "verdict" ? askSentToParent === true : wrapUpAsk === true;
}

/**
 * Whether the session waits on the developer's reply, as the concierge and its tab count it: it needs an answer
 * (replyWaitSource), and no parent that takes it over (SessionView.parentTakesOver) can answer it (parentCanAnswer).
 * Its bird gets the "?" either way (hasQuestion)
 */
export function waitsOnDeveloper(
  s: Pick<SessionView, "state" | "ask" | "parentTakesOver" | "wrapUpAsk" | "askSentToParent">,
): boolean {
  const source = replyWaitSource(s.state, s.ask);
  return source !== undefined && !(s.parentTakesOver && parentCanAnswer(source, s.wrapUpAsk, s.askSentToParent));
}

/**
 * Whether to put a "?" on the bird. Only birds actually asking (needsAnswer). Watching birds don't get one even if the other session is asking
 * (docs/design/watching.md "Watching")
 */
export function hasQuestion(s: SessionView): boolean {
  return needsAnswer(s.state, s.ask);
}

/**
 * A reply that says nothing to the user: empty, or Claude Code's "No response requested.", which the model writes when
 * Claude Code lets it end a turn with an empty reply while its background work runs. Such a turn gets no verdict
 * (docs/design/turn-verdicts.md "Turn verdicts", Input)
 */
export function isFillerReply(text: string | undefined): boolean {
  const trimmed = (text ?? "").trim();
  return trimmed === "" || /^no response requested\.?$/i.test(trimmed);
}

/**
 * The newest reply that said something to the user, walking back past filler replies, notifications and tool calls.
 * A person's message or a closed session stops the walk: a reply from before it doesn't stand for the turn after it
 */
export function spokenReplyOf<
  E extends { kind: string; text?: string; machine?: unknown; textUnknown?: unknown; textAsIs?: unknown },
>(events: readonly E[]): E | undefined {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    // A ChatGPT dot's turn end stands for its turn: an older reply doesn't, whether the app can't read its text or the
    // dot's own note is empty
    if (e.kind === "assistant_text" && (e.textUnknown || (e.textAsIs && isFillerReply(e.text)))) return undefined;
    if (e.kind === "assistant_text" && !isFillerReply(e.text)) return e;
    if (e.kind === "closed" || (e.kind === "user" && !e.machine)) return undefined;
  }
  return undefined;
}

/**
 * How long continuing from the reply's text holds after the session last wrote to its transcript. Past it the session
 * counts as finished, so the concierge can suggest checking its result (docs/design/turn-verdicts.md "Turn verdicts"; the user: 「30min」)
 */
export const TEXT_CONTINUING_EXPIRES_MS = 30 * 60_000;

/**
 * Whether the session's work goes on after its turn (a fact for the concierge). A watching session (a linked session
 * moves, or moved within the grace period) is continuing whatever its reply says; otherwise it is the turn verdict's
 * continuing, absent when there is none. continuing from the verdict (the reply's text) expires
 * TEXT_CONTINUING_EXPIRES_MS after the last write (sinceMs), and at once when nothing the app sees can wake the session
 * (unwakeableForMs given: a Claude Code session doesn't go on by itself after its turn; wakeSourceOf in
 * lib/session-wake.ts). Then continuing is false, expired is true (so the app log can tell it from a verdict of no), and
 * expiredForMs is how long ago the earlier of the two came (docs/design/turn-verdicts.md "Turn verdicts"). The 30 minutes
 * don't apply while something can wake a Claude Code session (wakeable): a command it waits on may run longer. Rebuilt on
 * every poll, so it expires as time passes, without a new write
 */
export function sessionContinuing(
  verdict: boolean | undefined,
  watching: number | undefined,
  sinceMs: number,
  unwakeableForMs?: number,
  wakeable = false,
  wakePending = false,
): { continuing: boolean | undefined; expired: false } | { continuing: false; expired: true; expiredForMs: number } {
  if (watching !== undefined || wakePending) return { continuing: true, expired: false };
  if (verdict === true && !wakeable && (sinceMs >= TEXT_CONTINUING_EXPIRES_MS || unwakeableForMs !== undefined)) {
    const expiredForMs = Math.max(sinceMs - TEXT_CONTINUING_EXPIRES_MS, unwakeableForMs ?? -Infinity);
    return { continuing: false, expired: true, expiredForMs };
  }
  return { continuing: verdict, expired: false };
}

/**
 * The session with its turn verdict attached: the "?" (ask), the speech bubble line, and continuing (sessionContinuing,
 * with continuingExpired when it expired). Only the verdict of the reply's turn is given (turn); what the source set
 * directly (mock) isn't overwritten, and continuing it wrote doesn't expire. Rebuilt on every poll
 */
export function withTurnVerdict(
  view: SessionView,
  turn: { ask?: AskJudgement; line?: string; continuing?: boolean; finishedOwnWork?: boolean } | undefined,
): SessionView {
  // A reply held while its own wake raised the bird to working stands again only when it asks: a pending wake never
  // hides a question (docs/design/turn-verdicts.md "Turn verdicts", the bird)
  const { heldByWake, ...rest } = view;
  const s: SessionView =
    heldByWake && turn?.ask?.status === "asking"
      ? { ...rest, state: heldByWake.state, reply: heldByWake.reply, userMessages: heldByWake.userMessages }
      : rest;
  const derived: ReturnType<typeof sessionContinuing> =
    s.continuing !== undefined
      ? { continuing: s.continuing, expired: false }
      : sessionContinuing(turn?.continuing, s.watching, s.sinceMs, s.unwakeableForMs, s.wakeable === true, s.wakePending === true);
  const { continuing } = derived;
  const expired = derived.expired ? { continuingExpired: { forMs: derived.expiredForMs } } : {};
  if (!s.reply) return continuing === undefined ? s : { ...s, continuing, ...expired };
  // Watching keeps continuing true, but a turn that ended after the watching began and whose verdict says it finished
  // work of its own has a result to read (docs/design/concierge.md "Concierge", Order)
  const result = s.turnAfterWatch && turn?.finishedOwnWork === true ? { resultWhileWatching: true as const } : {};
  return {
    ...s,
    ask: s.ask ?? turn?.ask,
    summary: s.summary ?? turn?.line,
    continuing,
    ...expired,
    ...result,
  };
}

/** The third request's state for a turn (judgeAsksParent in lib/summarize.ts) */
export type AsksParentAnswer = { status: "pending" } | { status: "error" } | { status: "answered"; asksParent: boolean };

/**
 * Whether a session needs the third request now: its parent takes it over, the reply's turn sent the parent a
 * message whose text was read, and the turn verdict is asking (docs/design/watching.md "Sessions started by another session")
 */
export function needsAsksParent(s: Pick<SessionView, "parentTakesOver" | "askSentToParent" | "parentMessages" | "ask" | "reply">): boolean {
  return (
    s.parentTakesOver === true &&
    s.askSentToParent === true &&
    (s.parentMessages?.length ?? 0) > 0 &&
    s.ask?.status === "asking" &&
    s.reply !== undefined
  );
}

/**
 * The session with askSentToParent as the third request's answer leaves it: a message that doesn't put the question
 * to the parent (asks_parent false) leaves the question to the user, and so does a failed request, so a question the
 * user must answer isn't hidden. While the answer is pending, or when no text was read, it stays the parent's as
 * before (Claude's own decisions, taken by the parent session; docs/design/watching.md "Sessions started by another session")
 */
export function withAsksParent(s: SessionView, answer: AsksParentAnswer | undefined): SessionView {
  if (!needsAsksParent(s) || !answer || answer.status === "pending") return s;
  if (answer.status === "answered" && answer.asksParent) return s;
  const { askSentToParent: _dropped, ...rest } = s;
  return rest;
}

/** Whether to put the anger mark on the bird */
export function isAngry(s: SessionView): boolean {
  return s.angry === true;
}
