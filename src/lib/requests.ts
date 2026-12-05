// The Requests tab's list (docs/design/requests.md "Requests"): one row per thing the user asked an agent to do, made
// from the messages the user typed and the AI's answer for each finished turn, with where each one stands now. Pure
// functions over the kept list and the current views; doesn't depend on UI components or Tauri
import { z } from "zod";
import { conciergeStatusOf, isFinished, type ConciergeStatus } from "./concierge-status";
import type { RequestsAnswer, SentLink, SentRequest, SentRequestsAnswer } from "./requests-judge";
import { CLOSED_REQUESTS_SENT, OPEN_REQUESTS_SENT } from "./requests-judge";
import type { SessionView } from "./session-types";
import type { TypedMessage } from "./typed-messages";

/** The AI's reading of a row, or typed: a row from a typed message, before an answer or without a provider */
export type RequestAiState = "open" | "done" | "called_off" | "unknown" | "typed";

export interface RequestLink {
  viewId: string;
  name: string;
}

export interface RequestRow {
  id: string;
  viewId: string;
  /** The session's display name as last seen */
  session: string;
  text: string;
  ai: RequestAiState;
  /** When it was asked (the message's time) */
  at: number;
  /** The AI's line under the row: what the latest reply on it said (or, right after sending, why it was called off) */
  reason?: string;
  /** The reply time of the turn that last worked on it */
  workedAt?: number;
  /** The time of the message that last asked for it right after it was sent (summarized before its turn's answer) */
  askedAt?: number;
  /** The user marked it done */
  marked?: true;
  links: RequestLink[];
}

export interface RequestsKept {
  rows: RequestRow[];
  /** Ids the user removed, oldest first */
  removed: string[];
  /** Per session view id: the reply time of its last answered turn; typed messages after it are not answered yet */
  seenUntil: Record<string, number>;
  /** Per session view id: the newest message summarized right after it was sent; the turn end doesn't send it again */
  summarizedUntil: Record<string, number>;
  /** Turn keys answered, oldest first */
  answered: string[];
}

export const EMPTY_KEPT: RequestsKept = { rows: [], removed: [], seenUntil: {}, summarizedUntil: {}, answered: [] };

/** Kept by count (docs/design/requests.md "Kept") */
export const MAX_ROWS = 300;
export const MAX_REMOVED = 300;
export const MAX_ANSWERED = 200;
/** Characters of a typed row's text kept (the row shows one line, cut by CSS) */
export const TYPED_TEXT_CHARS = 200;

/** A typed row's text: the first line with text, an image mark dropped, whitespace collapsed */
export function typedRowText(text: string): string {
  const line =
    text
      .split("\n")
      .map((l) => l.replace(/\[Image #\d+\]/g, "").replace(/\s+/g, " ").trim())
      .find((l) => l.length > 0) ?? "";
  return line.slice(0, TYPED_TEXT_CHARS);
}

const typedId = (viewId: string, at: number) => `t:${viewId}:${at}`;

/**
 * The session's messages at or before this time were handed to an answer (the turn end's or the one right after
 * sending): none of them is a typed row again or sent again. Holds because sentAsk sends the unanswered messages oldest
 * first, so summarizedUntil never passes one that wasn't sent
 */
export function answeredUntil(kept: RequestsKept, viewId: string): number {
  return Math.max(kept.seenUntil[viewId] ?? Number.NEGATIVE_INFINITY, kept.summarizedUntil[viewId] ?? Number.NEGATIVE_INFINITY);
}

/** Adds a typed row for each message after answeredUntil that has none yet (a removed one isn't brought back) */
export function addTypedRows(kept: RequestsKept, viewId: string, session: string, messages: readonly TypedMessage[]): RequestsKept {
  const since = answeredUntil(kept, viewId);
  const have = new Set(kept.rows.map((r) => r.id));
  const removed = new Set(kept.removed);
  const added: RequestRow[] = [];
  for (const m of messages) {
    if (m.at <= since) continue;
    const id = typedId(viewId, m.at);
    const text = typedRowText(m.text);
    if (!text || have.has(id) || removed.has(id)) continue;
    have.add(id);
    added.push({ id, viewId, session, text, ai: "typed", at: m.at, links: [] });
  }
  return added.length === 0 ? kept : cutKept({ ...kept, rows: [...kept.rows, ...added] });
}

// An added row's time is the first message's plus less than the number of rows its answer added (addedAt), and answers
// add far fewer than this many; a person's next message comes later than this after the one before
const ADDED_AT_SPREAD_MS = 1_000;

/**
 * The kept list without the session's rows made from its first prompt when another session started it (briefAt, the
 * prompt's time): its typed row, and the rows an answer added from messages that started with it, at the turn end
 * (`r:`) or right after it was sent (`s:`) (docs/design/requests.md "Kept")
 */
export function dropChildBriefRows(kept: RequestsKept, viewId: string, briefAt: number): RequestsKept {
  const fromBrief = (r: RequestRow) =>
    r.id.startsWith("t:") ? r.at === briefAt : r.at >= briefAt && r.at < briefAt + ADDED_AT_SPREAD_MS;
  const rows = kept.rows.filter((r) => !(r.viewId === viewId && fromBrief(r)));
  return rows.length === kept.rows.length ? kept : { ...kept, rows };
}

/** The transcript of each Claude Code session the kept rows name, from its view id (`<root id>/<project folder>/<file>`)
 * and the watched folder's path, for reading its first prompt (dropChildBriefRows) */
export function keptTranscripts(
  kept: RequestsKept,
  roots: readonly { id: string; kind: string; path: string }[],
): { viewId: string; path: string }[] {
  const out = new Map<string, string>();
  for (const { viewId } of kept.rows) {
    if (out.has(viewId)) continue;
    const [rootId, folder, file, ...rest] = viewId.split("/");
    const root = roots.find((r) => r.id === rootId);
    if (root?.kind !== "claude" || !folder || !file?.endsWith(".jsonl") || rest.length > 0) continue;
    out.set(viewId, `${root.path.replace(/\/+$/, "")}/${folder}/${file}`);
  }
  return [...out].map(([viewId, path]) => ({ viewId, path }));
}

/**
 * The time of the i-th of n requests read from messages starting at `from`. The list shows newest first, so the first
 * one asked gets the latest time and the rows read in the order the user asked them
 */
function addedAt(from: number, i: number, n: number): number {
  return from + (n - 1 - i);
}

/** When a row was last asked for: a follow-up that went into it, else the message that made it */
export const lastAskedAt = (r: RequestRow): number => Math.max(r.at, r.askedAt ?? r.at);

const closedByAi = (r: RequestRow) => (r.ai === "done" || r.ai === "called_off" ? r.ai : undefined);

const isClosed = (r: RequestRow) => r.marked === true || closedByAi(r) !== undefined;

/**
 * The session's requests sent for matching, up to a time: the newest OPEN_REQUESTS_SENT open ones and the newest
 * CLOSED_REQUESTS_SENT closed ones (so a follow-up on finished work goes into its row; docs/design/requests.md "One row
 * for one piece of work"), oldest first, with short ids (r1…) and how they map back to rows
 */
function requestsOf(
  kept: RequestsKept,
  viewId: string,
  until: number,
): { requests: SentRequest[]; requestIds: Map<string, string> } {
  const own = kept.rows.filter((r) => r.viewId === viewId && r.ai !== "typed" && r.at <= until);
  const byAsked = (a: RequestRow, b: RequestRow) => lastAskedAt(a) - lastAskedAt(b) || a.at - b.at;
  const open = own.filter((r) => !isClosed(r)).sort(byAsked).slice(-OPEN_REQUESTS_SENT);
  const closed = own.filter(isClosed).sort(byAsked).slice(-CLOSED_REQUESTS_SENT);
  const requestIds = new Map<string, string>();
  const requests = [...open, ...closed].sort(byAsked).map((r, i) => {
    const short = `r${i + 1}`;
    requestIds.set(short, r.id);
    const state: SentRequest["state"] = closedByAi(r) ?? (r.marked ? "done" : "open");
    return { id: short, text: r.text, state, closed_by_user: r.marked === true, reply: r.reason ?? "" };
  });
  return { requests, requestIds };
}

/**
 * A row after an update from either answer, or undefined when it is left as it is: a removed row, or a row the user
 * marked done that the update only asks for again (no new text). A new text on a marked row, or state open on a row the
 * AI read as done or called off, opens it again: a follow-up on finished work is that work again
 */
function updatedRow(
  row: RequestRow,
  u: { state: RequestAiState; text?: string; line?: string },
  removed: ReadonlySet<string>,
): RequestRow | undefined {
  if (removed.has(row.id)) return undefined;
  if (row.marked && !u.text) return undefined;
  const reopened = (row.marked && !!u.text) || (closedByAi(row) !== undefined && u.state === "open");
  const { marked: _marked, reason: _reason, ...rest } = row;
  const base: RequestRow = reopened ? rest : row;
  return {
    ...base,
    ai: u.state,
    ...(u.text && { text: u.text }),
    ...(u.line ? { reason: u.line } : {}),
  };
}

/** What is sent right after messages are sent (docs/design/requests.md "Right after a message is sent") */
export interface SentAsk {
  messages: TypedMessage[];
  /** The messages the user typed just before them, oldest first (the payload keeps the newest) */
  earlier: TypedMessage[];
  requests: SentRequest[];
  /** r1… → row id */
  requestIds: Map<string, string>;
  /** The messages are from before the running turn (turns the app didn't see end): their rows are unknown */
  backlog: boolean;
}

/**
 * The messages of a working or waiting session not handed to an answer yet (after answeredUntil), oldest first: the
 * ones before the running turn (turnFrom) on their own first (backlog), then the running turn's, so summarizedUntil
 * never passes a message that wasn't sent. undefined when the session has stopped (a reply: the turn end asks) or there
 * is nothing new
 */
export function sentAsk(
  kept: RequestsKept,
  viewId: string,
  typed: readonly TypedMessage[],
  turn: { reply?: { at: number }; turnFrom?: number },
): SentAsk | undefined {
  if (turn.reply || turn.turnFrom === undefined) return undefined;
  const turnFrom = turn.turnFrom;
  const since = answeredUntil(kept, viewId);
  const pending = typed.filter((m) => m.at > since && typedRowText(m.text)).sort((a, b) => a.at - b.at);
  if (pending.length === 0) return undefined;
  const before = pending.filter((m) => m.at < turnFrom);
  const backlog = before.length > 0;
  const messages = backlog ? before : pending;
  const { requests, requestIds } = requestsOf(kept, viewId, Number.POSITIVE_INFINITY);
  const earlier = typed.filter((m) => m.at < messages[0].at && typedRowText(m.text)).sort((a, b) => a.at - b.at);
  return { messages, earlier, requests, requestIds, backlog };
}

/**
 * The kept list after the answer right after messages were sent: their typed rows replaced by the added requests
 * (open, askedAt the newest message), the updates applied (updatedRow: a done one a follow-up went into opens again) and
 * summarizedUntil moved to the newest message. Unchanged (stale) when the turn end already answered those messages
 */
export function applySentAnswer(
  kept: RequestsKept,
  input: { viewId: string; session: string; ask: SentAsk; answer: SentRequestsAnswer },
): RequestsKept {
  const { viewId, session, ask, answer } = input;
  const newest = ask.messages[ask.messages.length - 1]?.at;
  if (newest === undefined || isSentStale(kept, viewId, ask)) return kept;
  const typedIds = new Set(ask.messages.map((m) => typedId(viewId, m.at)));
  const removed = new Set(kept.removed);
  const first = ask.messages[0].at;
  const added: RequestRow[] = answer.added.map((a, i) => ({
    id: `s:${viewId}:${newest}:${i}`,
    viewId,
    session,
    text: a.text,
    // From turns the app didn't see end: whether they are done isn't known until a turn end reads them
    ...(ask.backlog ? { ai: "unknown" as const } : { ai: "open" as const, askedAt: newest }),
    at: addedAt(first, i, answer.added.length),
    links: [],
  }));
  const byId = new Map<string, RequestRow>();
  for (const u of answer.updates) {
    const rowId = ask.requestIds.get(u.id);
    const row = rowId ? kept.rows.find((r) => r.id === rowId) : undefined;
    const next = row && updatedRow(row, { ...u, line: u.state === "called_off" ? u.reason : undefined }, removed);
    if (next) byId.set(next.id, { ...next, askedAt: newest });
  }
  const rows = kept.rows.filter((r) => !(r.ai === "typed" && typedIds.has(r.id))).map((r) => byId.get(r.id) ?? r);
  return cutKept({
    ...kept,
    rows: [...rows, ...added],
    summarizedUntil: { ...kept.summarizedUntil, [viewId]: Math.max(newest, kept.summarizedUntil[viewId] ?? newest) },
  });
}

/** The turn end, or an earlier answer, already covered the messages sent */
export function isSentStale(kept: RequestsKept, viewId: string, ask: SentAsk): boolean {
  const newest = ask.messages[ask.messages.length - 1]?.at ?? Number.NEGATIVE_INFINITY;
  return (kept.seenUntil[viewId] ?? Number.NEGATIVE_INFINITY) >= newest || (kept.summarizedUntil[viewId] ?? Number.NEGATIVE_INFINITY) >= newest;
}

/** Waits before sending the same messages again after the 1st and 2nd failure; none after that */
export const SENT_RETRY_DELAYS_MS = [30_000, 120_000] as const;

/** When the same messages may be sent again after `failures` failures, the last at failedAt; undefined: not again */
export function sentRetryAt(failures: number, failedAt: number): number | undefined {
  const delay = SENT_RETRY_DELAYS_MS[failures - 1];
  return delay === undefined ? undefined : failedAt + delay;
}

/** What is sent with a turn's request, and how its short ids map back to rows and sessions */
export interface TurnAsk {
  backlog: boolean;
  messages: TypedMessage[];
  requests: SentRequest[];
  links: SentLink[];
  /** r1… → row id */
  requestIds: Map<string, string>;
  /** s1… → linked session */
  linkIds: Map<string, RequestLink>;
}

/** A session linked to this one, with when the link began (the app first saw it, or the linked session started) and
    the first message this session sent it, when read */
export interface LinkCandidate extends RequestLink {
  since: number;
  firstMessage?: string;
}

/**
 * The view's linked sessions on screen as candidates: the link began at the first message this session sent it, else
 * when the linked session started, else when the app first saw the link (firstSeen, by linked session id). A session
 * started by another links to its starter too; that one isn't work handed out, so a link started before this session
 * is left out
 */
export function linkCandidatesOf(view: SessionView, firstSeen: ReadonlyMap<string, number>): LinkCandidate[] {
  return (view.peers ?? []).flatMap((p) => {
    if (!p.viewId) return [];
    if (view.startedAt !== undefined && p.startedAt !== undefined && p.startedAt < view.startedAt) return [];
    const first = view.linkFirstMessages?.[p.sessionId];
    const since = first?.at ?? p.startedAt ?? firstSeen.get(p.sessionId);
    if (since === undefined) return [];
    return [{ viewId: p.viewId, name: p.name, since, ...(first && { firstMessage: first.text }) }];
  });
}

/**
 * What to send for a session's finished turn: the typed messages after seenUntil up to the reply (the newest
 * REQUEST_MESSAGES_SENT are kept by the payload), the session's newest open requests (the user's closed ones too, so a
 * repeat is matched to them), and the links begun after seenUntil. backlog when a message is older than this turn's
 * first message (the turn's messages are turnMessages), or the turn had none: the stretch spans earlier turns.
 * undefined when there is nothing to ask: no messages and no open request
 */
export function turnAsk(
  kept: RequestsKept,
  viewId: string,
  replyAt: number,
  typed: readonly TypedMessage[],
  turnMessages: readonly TypedMessage[],
  links: readonly LinkCandidate[],
): TurnAsk | undefined {
  const since = kept.seenUntil[viewId] ?? Number.NEGATIVE_INFINITY;
  const unsent = answeredUntil(kept, viewId);
  const messages = typed.filter((m) => m.at > unsent && m.at <= replyAt).sort((a, b) => a.at - b.at);
  const { requests, requestIds } = requestsOf(kept, viewId, replyAt);
  // Closed ones alone are no reason to ask: they are sent only to match a message to
  if (messages.length === 0 && !requests.some((r) => r.state === "open")) return undefined;
  const firstOfTurn = turnMessages.length > 0 ? Math.min(...turnMessages.map((m) => m.at)) : undefined;
  const backlog = messages.length > 0 && (firstOfTurn === undefined || messages[0].at < firstOfTurn);
  const linkIds = new Map<string, RequestLink>();
  const sentLinks: SentLink[] = links
    .filter((l) => l.since > since && l.since <= replyAt)
    .map((l, i) => {
      const short = `s${i + 1}`;
      linkIds.set(short, { viewId: l.viewId, name: l.name });
      return { id: short, first_message: l.firstMessage ?? "" };
    });
  return { backlog, messages, requests, links: sentLinks, requestIds, linkIds };
}

/**
 * The kept list after a turn's answer: the stretch's typed rows replaced by the added requests, the updates applied
 * (updatedRow: a done one a follow-up went into opens again), the links put under their requests (a link the answer leaves out goes
 * under the turn's newest added or worked-on request), seenUntil moved to the reply and the turn marked answered
 */
export function applyAnswer(
  kept: RequestsKept,
  input: { viewId: string; session: string; replyAt: number; turnKey: string; ask: TurnAsk; answer: RequestsAnswer },
): RequestsKept {
  const { viewId, session, replyAt, ask, answer } = input;
  const from = ask.messages[0]?.at ?? replyAt;
  const removed = new Set(kept.removed);
  // Every typed row up to the reply goes, also one whose message wasn't sent this time: seenUntil passes it, so it would
  // never be sent again and would stay as typed
  let rows = kept.rows.filter((r) => !(r.viewId === viewId && r.ai === "typed" && r.at <= replyAt));
  const touched: RequestRow[] = [];
  const added: RequestRow[] = answer.added.map((a, i) => ({
    id: `r:${viewId}:${replyAt}:${i}`,
    viewId,
    session,
    text: a.text,
    ai: a.state,
    ...(a.reply && { reason: a.reply }),
    at: addedAt(from, i, answer.added.length),
    workedAt: replyAt,
    links: [],
  }));
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const u of answer.updates) {
    const rowId = ask.requestIds.get(u.id);
    const row = rowId ? byId.get(rowId) : undefined;
    // The line is the latest reply on the request: a turn that didn't work on it or close it leaves the line as it was
    const line = u.workedOn || u.state !== "open" ? u.reply : undefined;
    const updated = row && updatedRow(row, { ...u, line }, removed);
    if (!updated) continue;
    // A follow-up that went into the row brings it up with the message, as right after sending
    const asked = u.text ? ask.messages.at(-1)?.at : undefined;
    const next: RequestRow = {
      ...updated,
      ...(asked !== undefined && { askedAt: Math.max(asked, updated.askedAt ?? asked) }),
      ...(u.workedOn && { workedAt: replyAt }),
    };
    byId.set(next.id, next);
    if (u.workedOn) touched.push(next);
  }
  // A row asked for during this turn (summarized right after it was sent) was worked on by it, as an added one is,
  // even when the answer names only the ones it finished
  for (const r of rows) {
    if (r.viewId !== viewId || !isAskedInTurn(r, kept.seenUntil, replyAt)) continue;
    const cur = byId.get(r.id) ?? r;
    if (cur.workedAt === replyAt) continue;
    const next = { ...cur, workedAt: replyAt };
    byId.set(r.id, next);
    touched.push(next);
  }
  rows = rows.map((r) => byId.get(r.id) ?? r);
  const all = [...rows, ...added];
  const target = (ref: string): RequestRow | undefined => {
    const m = /^n(\d+)$/.exec(ref);
    if (m) return added[Number(m[1])];
    const rowId = ask.requestIds.get(ref);
    return rowId ? all.find((r) => r.id === rowId) : undefined;
  };
  // The last one asked: added ones come after the ones touched, and in the order asked (not by at, see addedAt)
  const newest = added.at(-1) ?? [...touched].sort((a, b) => b.at - a.at)[0];
  const linksTo = new Map<string, RequestLink[]>();
  for (const [short, link] of ask.linkIds) {
    const named = answer.links.find((l) => l.link === short);
    const row = (named && target(named.request)) ?? newest;
    if (!row) continue;
    const list = linksTo.get(row.id) ?? [...row.links];
    if (!list.some((l) => l.viewId === link.viewId)) list.push(link);
    linksTo.set(row.id, list);
  }
  return cutKept({
    ...kept,
    rows: all.map((r) => (linksTo.has(r.id) ? { ...r, links: linksTo.get(r.id)! } : r)),
    removed: kept.removed,
    seenUntil: { ...kept.seenUntil, [viewId]: Math.max(replyAt, kept.seenUntil[viewId] ?? replyAt) },
    answered: kept.answered.includes(input.turnKey) ? kept.answered : [...kept.answered, input.turnKey].slice(-MAX_ANSWERED),
  });
}

/** What is sent in the middle of a turn (docs/design/requests.md "One session's requests told apart" (c)) */
export interface ProgressAsk {
  /** The newest assistant text line's time of the text sent */
  textAt: number;
  text: string;
  requests: SentRequest[];
  /** r1… → row id */
  requestIds: Map<string, string>;
}

/** Per session: an event since the last request in the middle of a turn, one out, and the text time it last sent */
export interface ProgressState {
  pending: boolean;
  out: boolean;
  askedTextAt?: number;
}

/** The session's request in the middle of its turn: only while it works, its turn's text grew since the last one, and it
    has an open request; undefined otherwise */
export function progressAsk(
  kept: RequestsKept,
  viewId: string,
  view: { reply?: unknown; turnText?: { at: number; text: string } },
  askedTextAt: number | undefined,
): ProgressAsk | undefined {
  const turnText = view.turnText;
  if (view.reply || !turnText) return undefined;
  if (askedTextAt !== undefined && turnText.at <= askedTextAt) return undefined;
  if ((kept.seenUntil[viewId] ?? Number.NEGATIVE_INFINITY) >= turnText.at) return undefined;
  const { requests, requestIds } = requestsOf(kept, viewId, Number.POSITIVE_INFINITY);
  if (!requests.some((r) => r.state === "open")) return undefined;
  return { textAt: turnText.at, text: turnText.text, requests, requestIds };
}

/**
 * Takes the session's request in the middle of its turn when an event is pending, none is out and the session's other
 * requests aren't out (busy), marking it out; the event stays pending while the text hasn't grown
 */
export function takeProgressAsk(
  states: Map<string, ProgressState>,
  kept: RequestsKept,
  view: { id: string; reply?: unknown; turnText?: { at: number; text: string } },
  busy: boolean,
): ProgressAsk | undefined {
  const state = states.get(view.id);
  if (!state?.pending || state.out || busy) return undefined;
  const ask = progressAsk(kept, view.id, view, state.askedTextAt);
  if (!ask) return undefined;
  states.set(view.id, { pending: false, out: true, askedTextAt: ask.textAt });
  return ask;
}

/** Marks an event for the session: it is asked on a later poll when its turn's text grows */
export function markProgressEvent(states: Map<string, ProgressState>, viewId: string): void {
  const state = states.get(viewId);
  states.set(viewId, { pending: true, out: state?.out ?? false, ...(state?.askedTextAt !== undefined && { askedTextAt: state.askedTextAt }) });
}

/** The session's request in the middle of its turn came back (or failed: not sent again) */
export function finishProgressAsk(states: Map<string, ProgressState>, viewId: string): void {
  const state = states.get(viewId);
  if (state) states.set(viewId, { ...state, out: false });
}

/**
 * The kept list after the answer in the middle of a turn: only open rows the answer reads as done or called off change,
 * with its reply line; seenUntil, links, added requests and the other updates are left to the turn end. Unchanged when
 * the turn end already answered past the text sent
 */
export function applyProgress(kept: RequestsKept, input: { viewId: string; ask: ProgressAsk; answer: RequestsAnswer }): RequestsKept {
  const { viewId, ask, answer } = input;
  if ((kept.seenUntil[viewId] ?? Number.NEGATIVE_INFINITY) >= ask.textAt) return kept;
  const removed = new Set(kept.removed);
  const closing = new Map<string, RequestsAnswer["updates"][number]>();
  for (const u of answer.updates) {
    const rowId = ask.requestIds.get(u.id);
    if (rowId && (u.state === "done" || u.state === "called_off")) closing.set(rowId, u);
  }
  let changed = false;
  const rows = kept.rows.map((r) => {
    const u = closing.get(r.id);
    if (!u || removed.has(r.id) || isClosed(r) || r.ai === "typed") return r;
    changed = true;
    return { ...r, ai: u.state, ...(u.reply && { reason: u.reply }) };
  });
  return changed ? { ...kept, rows } : kept;
}

/**
 * The sessions whose running turn moved to another request with the answer right after sending: before it the turn
 * already had a summarized row, and the answer gave it a row it didn't have
 */
export function movedToAnother(before: RequestsKept, after: RequestsKept, viewId: string): boolean {
  const asked = (k: RequestsKept) =>
    new Set(k.rows.filter((r) => r.viewId === viewId && r.ai !== "typed" && isAskedInTurn(r, k.seenUntil)).map((r) => r.id));
  const had = asked(before);
  if (had.size === 0) return false;
  return [...asked(after)].some((id) => !had.has(id));
}

/**
 * The working sessions one of whose open requests has a handed-to session that finished its turn or ended since the last
 * poll (prev: the link states then, by `<session>><linked session>`); returns them and the link states now
 */
export function linkFinishes(
  kept: RequestsKept,
  views: ReadonlyMap<string, SessionView>,
  prev: ReadonlyMap<string, ConciergeStatus | "ended">,
): { sessions: Set<string>; now: Map<string, ConciergeStatus | "ended"> } {
  const now = new Map<string, ConciergeStatus | "ended">();
  const sessions = new Set<string>();
  for (const r of kept.rows) {
    if (isClosed(r) || r.ai === "typed" || r.ai === "unknown") continue;
    const own = views.get(r.viewId);
    for (const l of r.links) {
      const key = `${r.viewId}>${l.viewId}`;
      const linked = views.get(l.viewId);
      const status = linked ? conciergeStatusOf(linked) : "ended";
      now.set(key, status);
      const was = prev.get(key);
      const finished = (was === "working" || was === "reply") && (isFinished(status) || status === "ended");
      if (finished && own && !own.reply) sessions.add(r.viewId);
    }
  }
  return { sessions, now };
}

export function markDone(kept: RequestsKept, id: string): RequestsKept {
  return { ...kept, rows: kept.rows.map((r) => (r.id === id ? { ...r, marked: true as const } : r)) };
}

export function removeRow(kept: RequestsKept, id: string): RequestsKept {
  return {
    ...kept,
    rows: kept.rows.filter((r) => r.id !== id),
    removed: kept.removed.includes(id) ? kept.removed : [...kept.removed, id].slice(-MAX_REMOVED),
  };
}

/** Updates the session names shown, from the views on screen */
export function withSessionNames(kept: RequestsKept, names: ReadonlyMap<string, string>): RequestsKept {
  let changed = false;
  const rows = kept.rows.map((r) => {
    const name = names.get(r.viewId);
    const links = r.links.map((l) => {
      const n = names.get(l.viewId);
      return n && n !== l.name ? ((changed = true), { ...l, name: n }) : l;
    });
    if ((name && name !== r.session) || links.some((l, i) => l !== r.links[i])) {
      changed = true;
      return { ...r, ...(name && { session: name }), links };
    }
    return r;
  });
  return changed ? { ...kept, rows } : kept;
}

/** At most MAX_ROWS rows: the oldest done ones go first, then the oldest others */
export function cutKept(kept: RequestsKept): RequestsKept {
  if (kept.rows.length <= MAX_ROWS) return kept;
  const over = kept.rows.length - MAX_ROWS;
  const byAge = [...kept.rows].sort((a, b) => a.at - b.at);
  const drop = new Set([...byAge.filter(isClosed), ...byAge.filter((r) => !isClosed(r))].slice(0, over).map((r) => r.id));
  return { ...kept, rows: kept.rows.filter((r) => !drop.has(r.id)) };
}

/** Where a row stands now */
export type RequestStatus = "reply" | "stuck" | "going" | "unknown" | "done";

export interface ShownLink extends RequestLink {
  status: ConciergeStatus | "ended";
}

export interface ShownRequest {
  row: RequestRow;
  status: RequestStatus;
  /** The line under the row: the AI's (the latest reply on it), or the app's for an ended session or the user's mark */
  reason?: { kind: "ai"; text: string } | { kind: "ended" } | { kind: "marked" };
  /** The session has ended, so the row jumps nowhere */
  ended: boolean;
  /** Without a provider: a row that shows no state (only a session's latest one shows its session's state, while it
      needs a reply or works) */
  stateless?: true;
  /** With stateless: not the session's latest message, said as an earlier message */
  earlier?: true;
  /** Without a provider: the state shown is its session's, not the request's (status only orders the rows) */
  sessionState?: ConciergeStatus | "ended";
  links: ShownLink[];
}

/**
 * Whether a row was asked for in its session's running turn: a typed row, or one summarized right after its message was
 * sent (askedAt), after the session's last answered turn (seenUntil). until: the reply that ends the turn, when the turn
 * being answered is the one asked about
 */
function isAskedInTurn(row: RequestRow, seenUntil: Readonly<Record<string, number>>, until = Number.POSITIVE_INFINITY): boolean {
  const asked = row.ai === "typed" ? row.at : row.askedAt;
  return asked !== undefined && asked > (seenUntil[row.viewId] ?? Number.NEGATIVE_INFINITY) && asked <= until;
}

/** Whether the session's latest answered turn worked on the row: applyAnswer gives such rows workedAt = the reply, and
 * moves seenUntil to it */
function workedInLastTurn(row: RequestRow, seenUntil: Readonly<Record<string, number>>): boolean {
  return row.workedAt !== undefined && row.workedAt === seenUntil[row.viewId];
}

/** The sessions whose running turn was started by a message the user typed: they are on what it asked */
export function sessionsAskedInTurn(kept: RequestsKept): Set<string> {
  return new Set(kept.rows.filter((r) => isAskedInTurn(r, kept.seenUntil)).map((r) => r.viewId));
}

/**
 * A row's state now (docs/design/requests.md "The rows and their states", "One session's requests told apart"): done
 * for the AI's done or called off or the user's mark, unknown for the AI's unknown, otherwise from the sessions doing it
 * now: its own session when this row was asked in the running turn, or was worked on in the latest answered turn and
 * no row of the session was asked in the running turn (askedInTurn), and its handed-to sessions; needs your reply when
 * any waits on the user, else going on when any works, else stuck. A session that ended makes it stuck
 */
export function requestState(
  row: RequestRow,
  views: ReadonlyMap<string, SessionView>,
  ended: ReadonlySet<string>,
  seenUntil: Readonly<Record<string, number>>,
  askedInTurn: ReadonlySet<string> = new Set(),
): ShownRequest {
  const isEnded = ended.has(row.viewId);
  const links: ShownLink[] = row.links.map((l) => {
    const view = views.get(l.viewId);
    return { ...l, status: view ? conciergeStatusOf(view) : "ended" };
  });
  const shown = (status: RequestStatus, reason?: ShownRequest["reason"]): ShownRequest => ({
    row,
    status,
    ...(reason && { reason }),
    ended: isEnded,
    links,
  });
  const ai = row.reason ? ({ kind: "ai", text: row.reason } as const) : undefined;
  if (row.marked) return shown("done", { kind: "marked" });
  if (closedByAi(row)) return shown("done", ai);
  if (row.ai === "unknown") return shown("unknown");
  const own = views.get(row.viewId);
  const ownCounts = !!own && (isAskedInTurn(row, seenUntil) || (workedInLastTurn(row, seenUntil) && !askedInTurn.has(row.viewId)));
  const statuses = [...(ownCounts && own ? [conciergeStatusOf(own)] : []), ...links.map((l) => l.status)];
  if (statuses.includes("reply")) return shown("reply", ai);
  if (statuses.includes("working")) return shown("going", ai);
  if (isEnded) return shown("stuck", ai ?? { kind: "ended" });
  return shown("stuck", ai);
}

const ORDER: Record<RequestStatus, number> = { reply: 0, stuck: 1, going: 2, unknown: 3, done: 4 };

/** needs your reply, stuck, going on, unknown, done; newest first within each */
export function orderRequests(rows: readonly ShownRequest[]): ShownRequest[] {
  return [...rows].sort((a, b) => ORDER[a.status] - ORDER[b.status] || lastAskedAt(b.row) - lastAskedAt(a.row) || b.row.at - a.row.at);
}

/**
 * Without a provider (docs/design/requests.md): the typed rows. The latest of each session shows its session's state
 * (sessionState) only while the session needs a reply or works, the two that ask something of the user or show work
 * going on, first; every other row shows no state, newest first. Nothing tells whether a request itself is done, and a
 * session that replied or ended read as a finished request whatever it was called
 */
export function typedOnlyRows(
  kept: RequestsKept,
  views: ReadonlyMap<string, SessionView>,
  ended: ReadonlySet<string>,
): ShownRequest[] {
  const latest = new Map<string, RequestRow>();
  for (const r of kept.rows) {
    const cur = latest.get(r.viewId);
    if (!cur || r.at > cur.at) latest.set(r.viewId, r);
  }
  const withState: ShownRequest[] = [];
  const without: ShownRequest[] = [];
  for (const row of kept.rows) {
    const isEnded = ended.has(row.viewId);
    const view = latest.get(row.viewId) === row && !isEnded ? views.get(row.viewId) : undefined;
    const s = view ? conciergeStatusOf(view) : undefined;
    if (s === "reply" || s === "working") {
      withState.push({ row, status: s === "reply" ? "reply" : "going", sessionState: s, ended: false, links: [] });
    } else {
      const earlier = latest.get(row.viewId) !== row;
      without.push({ row, status: "going", ended: isEnded, stateless: true, ...(earlier && { earlier: true as const }), links: [] });
    }
  }
  return [...orderRequests(withState), ...without.sort((a, b) => b.row.at - a.row.at)];
}

/** The list shown: rows ordered, removed ones gone (they are already out of kept.rows) */
export function shownRequests(
  kept: RequestsKept,
  views: ReadonlyMap<string, SessionView>,
  ended: ReadonlySet<string>,
): ShownRequest[] {
  const askedInTurn = sessionsAskedInTurn(kept);
  return orderRequests(kept.rows.map((r) => requestState(r, views, ended, kept.seenUntil, askedInTurn)));
}

const linkSchema = z.object({ viewId: z.string(), name: z.string() });
const rowSchema = z.object({
  id: z.string(),
  viewId: z.string(),
  session: z.string(),
  text: z.string(),
  ai: z.enum(["open", "done", "called_off", "unknown", "typed"]),
  reason: z.string().optional(),
  at: z.number(),
  workedAt: z.number().optional(),
  askedAt: z.number().optional(),
  marked: z.literal(true).optional(),
  links: z.array(linkSchema),
});

/** The kept list as saved; a broken or older value is dropped entry by entry */
export function parseKeptRequests(saved: unknown): RequestsKept {
  if (!saved || typeof saved !== "object") return EMPTY_KEPT;
  const o = saved as Record<string, unknown>;
  const rows = Array.isArray(o.rows)
    ? o.rows.flatMap((r) => {
        const parsed = rowSchema.safeParse(r);
        return parsed.success ? [parsed.data as RequestRow] : [];
      })
    : [];
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : []);
  const times = (v: unknown): Record<string, number> => {
    const out: Record<string, number> = {};
    if (v && typeof v === "object") {
      for (const [k, t] of Object.entries(v)) if (typeof t === "number" && Number.isFinite(t)) out[k] = t;
    }
    return out;
  };
  const parsed: RequestsKept = {
    rows,
    removed: strings(o.removed).slice(-MAX_REMOVED),
    seenUntil: times(o.seenUntil),
    summarizedUntil: times(o.summarizedUntil),
    answered: strings(o.answered).slice(-MAX_ANSWERED),
  };
  // A typed row at or before answeredUntil is never sent again; such rows were kept by versions that made them again
  // after the answer right after sending
  return cutKept({ ...parsed, rows: rows.filter((r) => r.ai !== "typed" || r.at > answeredUntil(parsed, r.viewId)) });
}
