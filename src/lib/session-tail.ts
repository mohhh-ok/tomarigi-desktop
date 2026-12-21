// Tail reads that reuse the cache (tailCache in lib/session-store.ts) while size and mtime are unchanged
import type { NativeFile } from "./native-fs";
import { readCodexTail, type CodexTailInfo } from "./codex-transcript";
import {
  readEventsInRange,
  readTail,
  readTypedInRange,
  TAIL_BYTES,
  type TailEvent,
  type TailInfo,
  type TranscriptReadOptions,
} from "./transcript";
import { tailCache, turnMessageCache, typedCache } from "./session-store";
import { mergeTyped, type TypedMessage } from "./typed-messages";
import { isPersonMessage } from "./session-snippet";
import { REQUESTS_ENABLED } from "./requests-enabled";
import { isFillerReply } from "./turn-verdict";

// Upper limit of the bytes appended between two polls that are scanned outside the tail window for user messages
const MAX_GAP_BYTES = 2 * 1024 * 1024;

/**
 * Tail read that reuses the cache when size and mtime are unchanged. Shared logic used by both
 * scanSessions (parents) and scanChicks (chicks) (the same pattern used to be duplicated in two places and
 * was merged). The parent side must call this before scanChicks — the chick completion check (the isChick
 * branch of deriveState) needs chickSignals from the parent tail
 * (see the comment in scanSessions for details).
 */
export async function readTailCached(
  id: string,
  file: NativeFile,
  opts?: TranscriptReadOptions & { includeSidechain?: boolean },
): Promise<TailInfo> {
  const cached = tailCache.get(id);
  if (cached && cached.size === file.size && cached.lastModified === file.lastModified) {
    return cached.tail;
  }
  const tail = carryOver(cached, await readTail(file, { ...opts, typed: REQUESTS_ENABLED }), file);
  // Bytes appended since the last read that are already outside the tail window may hold user messages
  // (anger mark input). Scan only that gap. Main transcripts only (chicks have no user messages)
  if (cached && !opts?.includeSidechain && file.size - cached.size > TAIL_BYTES) {
    // Read on to the end of the file (overlapping the window) so a line cut at the window's start isn't lost
    const end = file.size - TAIL_BYTES;
    const start = Math.max(cached.size, end - MAX_GAP_BYTES);
    const events = await readEventsInRange(file, start, file.size, opts);
    feedTurnMessages(id, events);
    if (REQUESTS_ENABLED) feedTyped(id, await readTypedInRange(file, start, file.size, opts));
  }
  // Typed messages are read only for the Requests tab (docs/design/requests.md "Local dev only")
  if (REQUESTS_ENABLED && !opts?.includeSidechain) {
    // A session first seen: its earlier typed messages, read back once (docs/design/requests.md "When it is asked")
    if (!typedCache.has(id) && file.size > 0) {
      feedTyped(id, await readTypedInRange(file, Math.max(0, file.size - TYPED_BACK_READ_BYTES), file.size, opts));
    }
    feedTyped(id, tail.typed ?? []);
  }
  tailCache.set(id, { size: file.size, lastModified: file.lastModified, tail });
  return tail;
}

/** How far back a session first seen is read for the messages the user typed before (docs/design/requests.md) */
export const TYPED_BACK_READ_BYTES = 1024 * 1024;

/** Adds typed messages to the session's ledger (typedCache), keeping the newest */
export function feedTyped(id: string, messages: readonly TypedMessage[]): void {
  typedCache.set(id, mergeTyped(typedCache.get(id) ?? [], messages));
}

/** Most messages of one turn kept per session (the latest ones) */
const MAX_KEPT_USER_MESSAGES = 20;
/** Most messages sent with one turn verdict (the latest ones of the turn), each already cut at 500 characters by the
 * transcript readers (Claude's own decision: a turn with more messages than this is rare, and it bounds the request) */
export const MAX_TURN_USER_MESSAGES = 10;

/**
 * Reads transcript events in order and keeps the messages a person typed in the current turn (docs/design/turn-verdicts.md "Turn
 * verdicts", "Anger mark for abuse toward the AI"). A turn ends at an assistant text line after which the first line
 * that counts is a person's message or a command line the person started (a slash command or skill such as /push, a
 * ! command); user lines that aren't a person's (tool_result, a non-human origin, machine text) and interruptions are
 * skipped (isMeta lines never reach here). A tool_use line, and a text line followed by a tool_use, don't end a turn,
 * so a message sent while the agent works joins the same turn. The turn's messages are the person's messages after the
 * last turn end; a turn begun with a command line has none of the previous turn's (Claude's own decision). Decided
 * from the transcript order alone, so a text line seen as done in the middle of a turn and the real end of the turn
 * get the same messages. Events already read (the window is re-read on every poll) are skipped
 */
export function feedTurnMessages(id: string, events: TailEvent[]): void {
  let state = turnMessageCache.get(id);
  if (!state) {
    state = { messages: [], afterText: false, lastAt: Number.NEGATIVE_INFINITY, lastKeys: new Set() };
    turnMessageCache.set(id, state);
  }
  for (const e of events) {
    if (e.at < state.lastAt) continue;
    const key = `${e.kind}:${e.toolName ?? ""}:${e.text ?? ""}`;
    if (e.at === state.lastAt) {
      if (state.lastKeys.has(key)) continue;
      state.lastKeys.add(key);
    } else {
      state.lastAt = e.at;
      state.lastKeys = new Set([key]);
    }
    if (e.kind === "user") state.inputAt = e.at;
    if (e.kind === "assistant_text") {
      state.afterText = true;
      // A filler ("No response requested.") neither moves the requests' progress check nor goes into its text
      // (docs/design/turn-verdicts.md "Turn verdicts", Input)
      if (e.text && !isFillerReply(e.text)) state.texts = [...(state.texts ?? []), { at: e.at, text: e.text }].slice(-MAX_KEPT_TURN_TEXTS);
    } else if (e.kind === "tool_use") {
      state.afterText = false;
    } else if (e.kind === "user" && !e.machine) {
      // A person's message or a command line they started; only the former is kept as a message
      if (state.afterText || state.startedAt === undefined) {
        if (state.afterText) state.messages = [];
        state.startedAt = e.at;
        state.texts = [];
      }
      if (isPersonMessage(e)) state.messages = [...state.messages, { at: e.at, text: e.text }].slice(-MAX_KEPT_USER_MESSAGES);
      state.afterText = false;
    }
  }
}

/** The messages a person typed in the turn that ended with the reply at replyAt: the latest MAX_TURN_USER_MESSAGES,
 * oldest first. undefined when there are none */
export function turnUserMessages(id: string, replyAt: number): { at: number; text: string }[] | undefined {
  const messages = (turnMessageCache.get(id)?.messages ?? [])
    .filter((m) => m.at <= replyAt)
    .slice(-MAX_TURN_USER_MESSAGES);
  return messages.length > 0 ? messages : undefined;
}

/** When the current turn began (feedTurnMessages' reading: a person's message or command line), or undefined when none was read */
export function turnStartOf(id: string): number | undefined {
  return turnMessageCache.get(id)?.startedAt;
}

/** Most assistant text lines of the current turn kept per session (the newest; the request sends its last characters) */
const MAX_KEPT_TURN_TEXTS = 20;

/** The assistant text of the current turn so far, its lines joined, with the newest line's time; undefined when none */
export function turnTextOf(id: string): { at: number; text: string } | undefined {
  const state = turnMessageCache.get(id);
  const texts = state?.startedAt === undefined ? undefined : state.texts;
  if (!texts || texts.length === 0) return undefined;
  return { at: texts[texts.length - 1].at, text: texts.map((t) => t.text).join("\n\n") };
}

/** Tail read of the other agents' adapters (lib/agents.ts), cached the same way */
export async function readTailCachedWith(
  id: string,
  file: NativeFile,
  read: (file: NativeFile) => Promise<TailInfo>,
): Promise<TailInfo> {
  const cached = tailCache.get(id);
  if (cached && cached.size === file.size && cached.lastModified === file.lastModified) return cached.tail;
  const tail = carryOver(cached, await read(file), file);
  tailCache.set(id, { size: file.size, lastModified: file.lastModified, tail });
  return tail;
}

/**
 * The previous read of the same file when the new window holds no line that says what happened: the last line is longer
 * than the window can grow to (MAX_TAIL_BYTES), and reading past it on every poll costs more than the window. The file
 * only grows, so the previous read still stands; one that shrank was rewritten and isn't carried over. Its time moves on
 * to the file's write: the long line being written shows the agent at work (docs/design/bird-states.md)
 */
export function carryOver<T extends TailInfo>(
  previous: { size: number; tail: TailInfo } | undefined,
  next: T,
  file: { size: number; lastModified: number },
): T {
  if (!previous || file.size < previous.size || next.kind !== "unknown" || next.events.length > 0) return next;
  return { ...(previous.tail as T), lastEventAt: Math.max(previous.tail.lastEventAt ?? file.lastModified, file.lastModified) };
}

export async function readCodexTailCached(id: string, file: NativeFile): Promise<CodexTailInfo> {
  const cached = tailCache.get(id);
  if (cached && cached.size === file.size && cached.lastModified === file.lastModified) {
    return cached.tail as CodexTailInfo;
  }
  const tail = carryOver(cached, await readCodexTail(file), file);
  tailCache.set(id, { size: file.size, lastModified: file.lastModified, tail });
  return tail;
}
