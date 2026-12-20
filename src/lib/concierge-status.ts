// The Concierge tab's bubble (docs/design/concierge.md "Concierge"): a line per session built by the app from facts it already has,
// rebuilt on every poll so it never goes out of date and costs no request, and the suggestions that come with the
// advice (askConcierge with suggestions), dimmed with their session's state now once it changed
import type { ConciergeSuggestion } from "./concierge";
import type { SessionView } from "./session-types";
import { waitsOnDeveloper } from "./turn-verdict";

// At most this many lines are shown; the rest is counted, and the ones cut are working ones first (Claude's own
// decision: the bubble stays readable in a 260px window)
export const MAX_STATUS_LINES = 6;

/** Where a session stands, from the app's facts: needs a reply, partly done (stopped with a result of its own while it
    still watches another, resultWhileWatching), finished (done or dozing, and not continuing in the background), or
    working */
export type ConciergeStatus = "reply" | "result" | "done" | "working";

export function conciergeStatusOf(view: SessionView): ConciergeStatus {
  if (waitsOnDeveloper(view)) return "reply";
  const stopped = view.state === "done" || view.state === "dozing";
  if (!stopped) return "working";
  if (!view.continuing) return "done";
  return view.resultWhileWatching ? "result" : "working";
}

/** Whether the status is a finished one, partly or whole: what reads a link's or a request's state treats them alike */
export const isFinished = (status: ConciergeStatus | "ended"): status is "result" | "done" =>
  status === "result" || status === "done";

/** A line of the bubble: the session, its name, its text (absent when the app has none for it), its state, and for a
    finished one the time since it finished (the bird's sinceMs, shown after the done word as the bird's status line
    shows it; the others have none, as asked) */
export interface StatusLine {
  sessionId: string;
  name: string;
  text?: string;
  status: ConciergeStatus;
  sinceMs?: number;
  /** A child session (SessionView.child): its dot is ◎ (docs/design/concierge.md "Concierge") */
  child?: true;
  /** A working line of a watching session (SessionView.watching, the grace period too): it says the bird's watching word.
      A result line says it in parentheses after its time */
  watching?: true;
}

/**
 * Every session's line, in order: needs a reply (the longest waiting first), then finished, then partly done (each the
 * most recently finished first), then working (in the order given). The text is the speech bubble's text (bubbleOf: the question for one that
 * waits on a question tool, the turn's summary line for a stopped one) for one that needs a reply or finished, and the
 * current tool for one working; a finished turn that goes on in the background (continuing) has no tool, so it shows its
 * line (Claude's own decision). At most MAX_STATUS_LINES; more is how many were cut
 */
export function conciergeStatusLines(
  views: SessionView[],
  bubbleOf: (view: SessionView) => string | undefined,
): { lines: StatusLine[]; more: number } {
  const GROUP: Record<ConciergeStatus, number> = { reply: 0, done: 1, result: 2, working: 3 };
  const place = (v: SessionView, status: ConciergeStatus): [number, number] => [
    GROUP[status],
    status === "reply" ? -v.sinceMs : status === "working" ? 0 : v.sinceMs,
  ];
  const all = views.map((v) => {
    const status = conciergeStatusOf(v);
    const raw = status === "working" ? (v.toolName ?? bubbleOf(v)) : bubbleOf(v);
    const text = raw?.replace(/\s+/g, " ").trim();
    // Only a finished one gets the time since it finished (the user: 「完了からの経過時間も表示して欲しいコンシェルジュ」); one that
    // is continuing is working, so it has none (Claude's own decision)
    const line: StatusLine = {
      sessionId: v.id,
      name: v.project,
      ...(text && { text }),
      status,
      ...(isFinished(status) && { sinceMs: v.sinceMs }),
      ...(v.child && { child: true as const }),
      ...(((status === "working" && v.watching !== undefined) || status === "result") && {
        watching: true as const,
      }),
    };
    return { line, at: place(v, status) };
  });
  // Array.prototype.sort is stable, so working ones keep the order given
  all.sort((a, b) => a.at[0] - b.at[0] || a.at[1] - b.at[1]);
  return {
    lines: all.slice(0, MAX_STATUS_LINES).map((e) => e.line),
    more: Math.max(0, all.length - MAX_STATUS_LINES),
  };
}

/** Suggestions as kept until the next answer: each with its session's display name and state when it came */
export interface ShownSuggestion extends ConciergeSuggestion {
  name: string;
  status: ConciergeStatus;
}

/** Each session's state when an answer with suggestions came, to tell later whether they are still up to date */
export function statusesAt(views: SessionView[]): Map<string, ConciergeStatus> {
  return new Map(views.map((v) => [v.id, conciergeStatusOf(v)]));
}

/**
 * Whether the suggestions at hand need asking again when the Concierge tab is opened: none came yet (answeredAt
 * undefined), or a session changed state, came, or left since they came. Only the state counts, so a new tool line or
 * time passing doesn't (docs/design/concierge.md "Concierge")
 */
export function suggestionsOutdated(answeredAt: ReadonlyMap<string, ConciergeStatus> | undefined, views: SessionView[]) {
  if (!answeredAt) return true;
  if (answeredAt.size !== views.length) return true;
  return views.some((v) => answeredAt.get(v.id) !== conciergeStatusOf(v));
}

/** The suggestions of an answer with their sessions' states then. One whose session isn't on screen is left out */
export function suggestionsAt(suggestions: ConciergeSuggestion[], views: SessionView[]): ShownSuggestion[] {
  return suggestions.flatMap((s) => {
    const view = views.find((v) => v.id === s.sessionId);
    if (s.kind === "check_result" && view?.resultReported) return [];
    return view ? [{ ...s, name: view.project, status: conciergeStatusOf(view) }] : [];
  });
}

/** What a suggestion's session is now: null while it is as it was when the suggestion came, its state now when that
    changed, or gone when it left the screen. No new request is made for it */
export function suggestionNow(s: ShownSuggestion, views: SessionView[]): ConciergeStatus | "gone" | null {
  const view = views.find((v) => v.id === s.sessionId);
  if (!view) return "gone";
  const now = conciergeStatusOf(view);
  return now === s.status ? null : now;
}
