// What each of a session's turns sent to other sessions, kept across scans (docs/design/watching.md "Sessions started by another
// session"). The question a reply asks reaches the parent only when the reply's own turn sent it a message, so the sends
// are looked up by the turn the reply belongs to, not the latest turn: the parent's answer can start a new turn right
// after the reply. A long turn's prompt falls out of the tail window, so the ledger is fed by the whole-file read
// (scan_peer_names in src-tauri) as well as by the tail window. Doesn't depend on UI components or Tauri

import type { TurnStarter } from "./watching-turns";

/** One turn in the ledger. startAt is the time of the prompt that started it; -Infinity for a turn whose start wasn't
 * read (the sends read before any start the ledger knows) */
export interface TurnSends {
  startAt: number;
  sentTo: Set<string>;
  /** Who started it (turn_starter in src-tauri, turnStarterOf); absent for the first prompt's turn and where no read gave it.
   * A turn started by a watched session's message isn't a result read while watching (turnAfterWatch in lib/watching.ts) */
  starter?: TurnStarter;
  /** The texts sent, oldest first; only from the tail window (scan_peer_names doesn't read bodies), so a send read
   * only by the whole-file read has a name in sentTo and no text here */
  messages: SentMessage[];
  /** Names a send to which failed (its tool result an error or success false), and names a send to which went through.
   * A name only in unsentTo wasn't sent: sentToOf leaves it out. Kept as two sets, not taken out of sentTo, since the
   * reads overlap and one read before the result came still has the send */
  unsentTo?: Set<string>;
  deliveredTo?: Set<string>;
}

/** The sessions a turn sent a message to: every name it sent to, except one whose every send whose result was read
 * failed. A send whose result isn't read yet counts (the safe side) (docs/design/concierge.md "Concierge", Order, (b)) */
export function sentToOf(turn: Pick<TurnSends, "sentTo" | "unsentTo" | "deliveredTo">): string[] {
  return [...turn.sentTo].filter((name) => !isUnsent(turn, name));
}

function isUnsent(turn: Pick<TurnSends, "unsentTo" | "deliveredTo">, name: string): boolean {
  return turn.unsentTo?.has(name) === true && turn.deliveredTo?.has(name) !== true;
}

/** One message a turn sent: to as sentTo names it, the end of its text (SENT_MESSAGE_CHARS), and when it was sent */
export interface SentMessage {
  to: string;
  text: string;
  at: number;
}

/** What one read of a transcript says of its turns' sends, in the names the messages give (peerNames) */
export interface TurnSendsRead {
  /** Each prompt that starts a turn in the part read, in order, with the sessions messaged after it in that part */
  turns: {
    startAt: number;
    sentTo: string[];
    messages?: SentMessage[];
    starter?: TurnStarter;
    /** Names whose send in this part failed / went through, by its tool result read in this part */
    unsentTo?: string[];
    deliveredTo?: string[];
  }[];
  /** The sessions messaged in the part read before its first turn start: they belong to the turn that ran then */
  sentBefore: string[];
  sentBeforeMessages?: SentMessage[];
  unsentBefore?: string[];
  deliveredBefore?: string[];
}

function addOutcomes(turn: TurnSends, unsent: readonly string[] | undefined, delivered: readonly string[] | undefined): void {
  for (const name of unsent ?? []) (turn.unsentTo ??= new Set()).add(name);
  for (const name of delivered ?? []) (turn.deliveredTo ??= new Set()).add(name);
}

// The end of a message is kept: a report to the parent tends to end with what it waits on. Only the last few of a turn
// are kept, so the ledger stays small (8 turns × 4 × 1000 characters a session, in memory only; Claude's own decision)
export const SENT_MESSAGE_CHARS = 1000;
export const SENT_MESSAGES_KEPT = 4;

function addMessages(turn: TurnSends, messages: readonly SentMessage[] | undefined): void {
  for (const m of messages ?? []) {
    // Compared as kept: the ledger holds only the end of a long text, so the whole text would never match it
    const text = m.text.slice(-SENT_MESSAGE_CHARS);
    if (turn.messages.some((k) => k.to === m.to && k.at === m.at && k.text === text)) continue;
    const i = turn.messages.findIndex((k) => k.at > m.at);
    turn.messages.splice(i === -1 ? turn.messages.length : i, 0, { ...m, text });
  }
  if (turn.messages.length > SENT_MESSAGES_KEPT) turn.messages.splice(0, turn.messages.length - SENT_MESSAGES_KEPT);
}

// A reply is the session's last event, and a prompt or two may come after it before the session writes again. Only the
// last few turns matter, so the ledger stays small however long the session runs (Claude's own decision)
export const TURN_SENDS_KEPT = 8;

/**
 * Adds one read to a session's ledger. replace: the read covers the whole file (from the top), so it stands for all the
 * turns. Reads overlap (the tail window is read again every scan), so a turn already in the ledger only gains names
 */
export function rememberTurnSends(
  ledgers: Map<string, TurnSends[]>,
  viewId: string,
  read: TurnSendsRead,
  opts?: { replace?: boolean },
): void {
  const previous = ledgers.get(viewId) ?? [];
  // A whole-file read has no texts (scan_peer_names), so the texts the tail window gave are carried over to its turns
  const ledger: TurnSends[] = opts?.replace ? [] : previous;
  if (opts?.replace) {
    for (const turn of read.turns) {
      const old = previous.find((t) => t.startAt === turn.startAt);
      if (old && (old.messages.length > 0 || old.starter || old.unsentTo || old.deliveredTo)) {
        const kept: TurnSends = { startAt: turn.startAt, sentTo: new Set(), messages: [...old.messages], ...(old.starter && { starter: old.starter }) };
        addOutcomes(kept, old.unsentTo && [...old.unsentTo], old.deliveredTo && [...old.deliveredTo]);
        ledger.push(kept);
      }
    }
  }
  if (read.sentBefore.length > 0) {
    const firstStart = read.turns[0]?.startAt ?? Infinity;
    let before = ledger.findLast((t) => t.startAt < firstStart);
    if (!before) {
      before = { startAt: -Infinity, sentTo: new Set(), messages: [] };
      ledger.unshift(before);
    }
    for (const name of read.sentBefore) before.sentTo.add(name);
    addMessages(before, read.sentBeforeMessages);
  }
  if (read.unsentBefore?.length || read.deliveredBefore?.length) {
    const firstStart = read.turns[0]?.startAt ?? Infinity;
    const before = ledger.findLast((t) => t.startAt < firstStart);
    if (before) addOutcomes(before, read.unsentBefore, read.deliveredBefore);
  }
  for (const turn of read.turns) {
    let known = ledger.find((t) => t.startAt === turn.startAt);
    if (!known) {
      known = { startAt: turn.startAt, sentTo: new Set(), messages: [] };
      const i = ledger.findIndex((t) => t.startAt > turn.startAt);
      ledger.splice(i === -1 ? ledger.length : i, 0, known);
    }
    for (const name of turn.sentTo) known.sentTo.add(name);
    if (turn.starter && !known.starter) known.starter = turn.starter;
    addMessages(known, turn.messages);
    addOutcomes(known, turn.unsentTo, turn.deliveredTo);
  }
  if (ledger.length > TURN_SENDS_KEPT) ledger.splice(0, ledger.length - TURN_SENDS_KEPT);
  if (ledger.length === 0) ledgers.delete(viewId);
  else ledgers.set(viewId, ledger);
}

/** When a session's sends are looked up: at the reply that stands for its stopped turn, so a filler's turn after it
 * isn't read in its place; at its newest event when there is none (a running turn) (docs/design/turn-verdicts.md
 * "Turn verdicts", Input) */
export function sendsLookupAt(
  spokenReply: { at: number } | undefined,
  events: readonly { at?: number }[],
): number | undefined {
  return spokenReply?.at ?? events.at(-1)?.at;
}

/** The turn that was running at `at`: the last turn that started at or before it; undefined when the ledger has none */
export function turnAt(ledger: readonly TurnSends[] | undefined, at: number | undefined): TurnSends | undefined {
  if (!ledger || at === undefined) return undefined;
  return ledger.findLast((t) => t.startAt <= at);
}

/** When the latest turn started, whoever started it; undefined when no start was read */
export function latestTurnStart(ledger: readonly TurnSends[] | undefined): number | undefined {
  const at = ledger?.at(-1)?.startAt;
  return at !== undefined && Number.isFinite(at) ? at : undefined;
}

/** The sessions messaged in the turn that was running at `at` (turnAt); undefined when the ledger has none */
export function turnSentToAt(ledger: readonly TurnSends[] | undefined, at: number | undefined): string[] | undefined {
  const turn = turnAt(ledger, at);
  return turn ? sentToOf(turn) : undefined;
}

/** The texts sent in the turn that was running at `at` (turnAt); empty when none were read.
 * A text to a name that wasn't sent (sentToOf) is left out */
export function turnMessagesAt(ledger: readonly TurnSends[] | undefined, at: number | undefined): SentMessage[] {
  const turn = turnAt(ledger, at);
  return turn ? turn.messages.filter((m) => !isUnsent(turn, m.to)) : [];
}

/**
 * Per linked session id: the first message the ledger read being sent to it, for the Requests tab's request
 * (docs/design/requests.md "When it is asked"). sessionOf names the session a send's `to` means, by the rule every other
 * send is read with (LinkWorld.sessionOf, peerLookup). undefined when none was read
 */
export function firstMessagesTo(
  peers: readonly { sessionId: string }[],
  ledger: readonly TurnSends[] | undefined,
  sessionOf: (trace: string) => string | undefined,
): Record<string, { text: string; at: number }> | undefined {
  if (!ledger || peers.length === 0) return undefined;
  const linked = new Set(peers.map((p) => p.sessionId));
  const sent = ledger.flatMap((t) => t.messages.filter((m) => !isUnsent(t, m.to))).sort((a, b) => a.at - b.at);
  const out: Record<string, { text: string; at: number }> = {};
  for (const m of sent) {
    const sessionId = sessionOf(m.to);
    if (sessionId === undefined || !linked.has(sessionId) || out[sessionId]) continue;
    out[sessionId] = { text: m.text, at: m.at };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** What scan_peer_names in src-tauri returns of the turns' sends: the times as the transcript writes them */
export interface TurnSendsScan {
  turnSends?:
    | {
        startAt: string;
        sentTo: string[];
        starter?: TurnStarter | null;
        unsentTo?: string[] | null;
        deliveredTo?: string[] | null;
      }[]
    | null;
  sentBeforeTurn?: string[] | null;
  unsentBeforeTurn?: string[] | null;
  deliveredBeforeTurn?: string[] | null;
}

/** A scan's sends as a read of the ledger; a turn whose time doesn't parse is left out, its sends with it */
export function turnSendsOfScan(scan: TurnSendsScan): TurnSendsRead {
  const turns = (scan.turnSends ?? []).flatMap((t) => {
    const startAt = Date.parse(t.startAt);
    return Number.isFinite(startAt)
      ? [
          {
            startAt,
            sentTo: t.sentTo,
            ...(t.starter && { starter: t.starter }),
            ...(t.unsentTo?.length && { unsentTo: t.unsentTo }),
            ...(t.deliveredTo?.length && { deliveredTo: t.deliveredTo }),
          },
        ]
      : [];
  });
  return {
    turns,
    sentBefore: scan.sentBeforeTurn ?? [],
    ...(scan.unsentBeforeTurn?.length && { unsentBefore: scan.unsentBeforeTurn }),
    ...(scan.deliveredBeforeTurn?.length && { deliveredBefore: scan.deliveredBeforeTurn }),
  };
}
