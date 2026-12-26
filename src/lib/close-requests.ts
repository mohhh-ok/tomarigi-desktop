// Close requests (docs/design/close-requests.md): the pure parts. What the page does next with a request, from its
// deciding session's bird, and the concierge's lines
import { cutAt, graphemes } from "./clamp-text";
import { t } from "./i18n";
import { basename } from "./paths";
import { viewOfSession, type ReportAgent } from "./session-of-view";
import type { SessionView } from "./session-types";

export type CloseRequestState = "checking" | "closable" | "not-yet" | "no-answer";

/** As kept by the app (close_requests.rs) */
export interface CloseRequest {
  v: 1;
  agent: ReportAgent;
  // The report's session
  sessionId: string;
  // The session that answers: the report's, or a Codex child's parent
  decider: string;
  reportId: string;
  cwd?: string;
  requestedAt: number;
  state: CloseRequestState;
  reason?: string;
  answeredAt?: number;
  sentAt?: number;
  // When the page first saw the session not working after its answer
  idleAt?: number;
}

// A session that wrote after the press and then went quiet this long without answering gave no answer. Covers a Claude
// Code turn that ended just before the notification started the next one, and a parent woken a moment after its chick
export const NO_ANSWER_QUIET_MS = 10_000;
// A session that hasn't written at all this long after the press was never reached (a Codex child's parent whose turn
// had ended, say): no answer rather than checking for ever. Claude Code wakes about a second after the press
export const NO_WAKE_MS = 5 * 60_000;
// The reason shown on the line; the full reason is in the conversation
export const REASON_MAX = 80;

/**
 * When the session last started on something, whoever or whatever started it; 0 when nothing was read. After its word
 * that it can be closed, the word no longer holds (C7, F5). turnAt has the turns inputAt doesn't: another session's
 * message is a meta line
 */
export function startedAgainAt(view: Pick<SessionView, "transcript" | "turnFrom" | "typedMessages">): number {
  return Math.max(view.transcript?.inputAt ?? 0, view.transcript?.turnAt ?? 0, view.turnFrom ?? 0, view.typedMessages?.at(-1)?.at ?? 0);
}

export type CloseRequestStep =
  | { kind: "none" }
  | { kind: "set-decider"; decider: string }
  | { kind: "no-answer" }
  | { kind: "idle" }
  | { kind: "remove" }
  // The deciding session has no bird on this poll (the hook removes the request after two in a row)
  | { kind: "missing" };

/**
 * What to do with a request on this poll. parentOf gives a Codex child's parent thread. A write after the press is read
 * from the bird's last write (saidAt), not from a poll seeing it working: a turn can start and end between two
 * polls (docs/design/close-requests.md "Checked before designing")
 */
export function closeRequestStep(
  r: CloseRequest,
  views: SessionView[],
  now: number,
  parentOf: (threadId: string) => string | undefined,
): CloseRequestStep {
  if (r.agent === "codex" && r.decider === r.sessionId) {
    const parent = parentOf(r.sessionId);
    if (parent && parent !== r.sessionId) return { kind: "set-decider", decider: parent };
  }
  const view = viewOfSession(r.agent, r.decider, views);
  if (!view) return { kind: "missing" };
  const working = view.state === "working";
  const lastWrite = view.transcript?.saidAt ?? now - view.sinceMs;
  if (r.state === "checking") {
    if (working) return { kind: "none" };
    const wrote = lastWrite > r.requestedAt;
    if (wrote && now - lastWrite >= NO_ANSWER_QUIET_MS) return { kind: "no-answer" };
    if (!wrote && now - r.requestedAt >= NO_WAKE_MS) return { kind: "no-answer" };
    return { kind: "none" };
  }
  const answer = r.sentAt ?? r.answeredAt;
  if (answer !== undefined && startedAgainAt(view) > answer) return { kind: "remove" };
  if (r.idleAt === undefined) return working ? { kind: "none" } : { kind: "idle" };
  return lastWrite > r.idleAt ? { kind: "remove" } : { kind: "none" };
}

// The deciding session's bird missing from this many polls in a row: the session was closed (C7)
export const MISSING_POLLS = 2;

/** Per request and decider: whether this run has seen the decider's bird, and the polls in a row it has been missing */
export type MissingTrack = Map<string, { seen: boolean; polls: number }>;

/**
 * Whether to remove the request for its decider's bird having gone. Counted once per poll (newPoll), not per render,
 * and only for a request whose bird this run has seen or whose decider's transcript is in a watched folder (watched):
 * one never placed (a session that isn't watched) stays until the next press or the prune when the page loads
 * ("The steps the page takes")
 */
export function missingRemoves(
  track: MissingTrack,
  r: Pick<CloseRequest, "agent" | "sessionId" | "decider">,
  step: CloseRequestStep["kind"],
  newPoll: boolean,
  watched: boolean,
): boolean {
  const key = `${r.agent}-${r.sessionId}-${r.decider}`;
  const t = track.get(key) ?? { seen: false, polls: 0 };
  track.set(key, t);
  if (step !== "missing") {
    t.seen = true;
    t.polls = 0;
    return false;
  }
  if (!(t.seen || watched) || !newPoll) return false;
  t.polls += 1;
  return t.polls >= MISSING_POLLS;
}

/** Whitespace runs made one space, a closing full stop dropped (the line puts its own after the reason), cut to
 * REASON_MAX characters as the user sees them, with 「…」 (a space before the cut dropped, as the concierge's lines) */
export function cutReason(reason: string, max = REASON_MAX): string {
  const text = reason
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.。．।]+$/u, "");
  const parts = graphemes(text);
  return parts.length <= max ? text : cutAt(parts, max);
}

export interface CloseRequestLine {
  closePane?: () => Promise<void>;
  closeFailed?: boolean;
  key: string;
  state: CloseRequestState;
  name: string;
  // The bird to jump to; absent when the session has no bird
  viewId?: string;
  reason?: string;
  // When the line last changed (the press, or the answer)
  changedAt: number;
}

export function paneCandidate(r: CloseRequest, views: SessionView[]) {
  if (r.state !== "closable" || !r.idleAt) return;
  const matches = views.filter((view) => viewOfSession(r.agent, r.decider, [view]));
  const [view] = matches;
  if (matches.length !== 1 || !view?.transcript || (view.state !== "done" && view.state !== "dozing")) return;
  if (view.transcript.saidAt > r.idleAt || (view.transcript.inputAt ?? 0) > (r.sentAt ?? r.answeredAt ?? 0)) return;
  return { id: view.id, transcript: view.transcript };
}

// The lines' order: what the user can act on now first, so a closable session isn't left under the Garden's 「ほか N 件」
const STATE_ORDER: Record<CloseRequestState, number> = { closable: 0, "not-yet": 1, "no-answer": 2, checking: 3 };

/** One line per request, closable first, then not yet, no answer and checking, the newest first within each, named
 * by the deciding session's bird (or the folder it was sent from) */
export function closeRequestLines(requests: CloseRequest[], views: SessionView[]): CloseRequestLine[] {
  return [...requests]
    .sort(
      (a, b) =>
        STATE_ORDER[a.state] - STATE_ORDER[b.state] ||
        (b.answeredAt ?? b.requestedAt) - (a.answeredAt ?? a.requestedAt),
    )
    .map((r) => {
      const view = viewOfSession(r.agent, r.decider, views);
      return {
        key: `${r.agent}-${r.sessionId}`,
        state: r.state,
        name: view?.project ?? (r.cwd ? basename(r.cwd) : r.decider.slice(0, 8)),
        ...(view && { viewId: view.id }),
        ...(r.state === "not-yet" && r.reason !== undefined && { reason: cutReason(r.reason) }),
        changedAt: r.answeredAt ?? r.requestedAt,
      };
    });
}

/** A line's words, with name standing for the session's name (a mark the caller draws the name into, or the name). linked:
    the line is a link to the pane, so closable says a click goes there; otherwise it only says to close it from its pane */
export function closeRequestText(line: Pick<CloseRequestLine, "state" | "reason" | "closePane">, name: string, linked: boolean): string {
  switch (line.state) {
    case "checking":
      return t("closeRequestChecking", name);
    case "closable":
      if (line.closePane) return t("closeRequestReady", name);
      return t(linked ? "closeRequestClosableLink" : "closeRequestClosable", name);
    case "not-yet":
      return t("closeRequestNotYet", [name, line.reason ?? ""]);
    case "no-answer":
      return t("closeRequestNoAnswer", name);
  }
}

/** The concierge's lines that share the Garden's limit: close requests first, then reports */
export function sharedLimit(closeCount: number, reportCount: number, max: number): { close: number; reports: number; more: number } {
  const close = Math.min(closeCount, max);
  const reports = Math.min(reportCount, Math.max(0, max - close));
  return { close, reports, more: closeCount + reportCount - close - reports };
}
