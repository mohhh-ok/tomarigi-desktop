// Close requests (docs/design/close-requests.md): the pure parts. What the page does next with a request, from its
// deciding session's bird, and the concierge's lines
import { t } from "./i18n";
import { basename } from "./paths";
import { codexThreadIdOf } from "./codex-rollout";
import { sessionIdOfViewId } from "./session-liveness";
import type { SessionView } from "./session-types";

export type CloseRequestState = "checking" | "closable" | "not-yet" | "no-answer";

/** As kept by the app (close_requests.rs) */
export interface CloseRequest {
  v: 1;
  agent: "claude" | "codex";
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

function isCodexView(view: SessionView): boolean {
  return view.slug.startsWith("codex:");
}

/** The bird of a session, not a chick */
export function viewOfSession(agent: CloseRequest["agent"], sessionId: string, views: SessionView[]): SessionView | undefined {
  return views.find((v) =>
    agent === "codex"
      ? isCodexView(v) && codexThreadIdOf(basename(v.id)) === sessionId
      : !isCodexView(v) && sessionIdOfViewId(v.id) === sessionId,
  );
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
 * from the bird's last write (now - sinceMs), not from a poll seeing it working: a turn can start and end between two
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
  const lastWrite = now - view.sinceMs;
  if (r.state === "checking") {
    if (working) return { kind: "none" };
    const wrote = lastWrite > r.requestedAt;
    if (wrote && now - lastWrite >= NO_ANSWER_QUIET_MS) return { kind: "no-answer" };
    if (!wrote && now - r.requestedAt >= NO_WAKE_MS) return { kind: "no-answer" };
    return { kind: "none" };
  }
  if (r.idleAt === undefined) return working ? { kind: "none" } : { kind: "idle" };
  return working && lastWrite > r.idleAt ? { kind: "remove" } : { kind: "none" };
}

// The deciding session's bird missing from this many polls in a row: the session was closed (C7)
export const MISSING_POLLS = 2;

/** Per request and decider: whether this run has seen the decider's bird, and the polls in a row it has been missing */
export type MissingTrack = Map<string, { seen: boolean; polls: number }>;

/**
 * Whether to remove the request for its decider's bird having gone. Counted once per poll (newPoll), not per render,
 * and only for a request whose bird this run has seen: one never placed (a session that isn't watched, a Codex child
 * before its parent is known) stays until the next press or the prune at start ("The steps the page takes")
 */
export function missingRemoves(
  track: MissingTrack,
  r: Pick<CloseRequest, "agent" | "sessionId" | "decider">,
  step: CloseRequestStep["kind"],
  newPoll: boolean,
): boolean {
  const key = `${r.agent}-${r.sessionId}-${r.decider}`;
  const t = track.get(key) ?? { seen: false, polls: 0 };
  track.set(key, t);
  if (step !== "missing") {
    t.seen = true;
    t.polls = 0;
    return false;
  }
  if (!t.seen || !newPoll) return false;
  t.polls += 1;
  return t.polls >= MISSING_POLLS;
}

/** Whitespace runs made one space, a closing full stop dropped (the line puts its own after the reason), cut to
 * REASON_MAX characters as the user sees them, with 「…」 */
export function cutReason(reason: string, max = REASON_MAX): string {
  const text = reason
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.。．।]+$/u, "");
  const parts = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].map((s) => s.segment);
  return parts.length <= max ? text : `${parts.slice(0, max).join("")}…`;
}

export interface CloseRequestLine {
  key: string;
  state: CloseRequestState;
  name: string;
  // The bird to jump to; absent when the session has no bird
  viewId?: string;
  reason?: string;
  // When the line last changed (the press, or the answer)
  changedAt: number;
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

/** A line's words, with name standing for the session's name (a mark the caller draws the name into, or the name) */
export function closeRequestText(line: Pick<CloseRequestLine, "state" | "reason">, name: string): string {
  switch (line.state) {
    case "checking":
      return t("closeRequestChecking", name);
    case "closable":
      return t("closeRequestClosable", name);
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
