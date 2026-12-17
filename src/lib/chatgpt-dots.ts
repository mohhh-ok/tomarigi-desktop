// ChatGPT dots read from the ChatGPT desktop app's log (docs/design/chatgpt-dots.md "Detailed design"). Pure: the adapter in
// lib/agents.ts reads the files and hands the lines here
import type { TailEvent, TailInfo } from "./transcript";
import { tailFromEvents } from "./agent-tail";

export const DOT_NAME = "ChatGPT dot";
/** The ChatGPT desktop app's main process (its helpers are com.openai.codex.helper) */
export const CHATGPT_APP_BUNDLE_ID = "com.openai.codex";
export const DOT_QUIET_WAIT_MS = 10 * 60_000;
const MAX_ROOM_EVENTS = 50;

/** Lines from before this Tomarigi started make no event (docs/design/chatgpt-dots.md "Requirements") */
export const DOTS_READ_FROM = Date.now();

export interface DotLine {
  at: number;
  roomId: string;
  kind: "send" | "dot";
  messageId?: string;
}

const ROOM_ID = /^[0-9a-f]{32}$/;
const LINE_TIME = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)\s/;

export function parseDotLine(line: string): DotLine | undefined {
  const time = LINE_TIME.exec(line);
  if (!time) return undefined;
  const at = Date.parse(time[1]);
  if (Number.isNaN(at)) return undefined;
  const fields = new Map<string, string>();
  for (const token of line.split(" ")) {
    const eq = token.indexOf("=");
    if (eq > 0) fields.set(token.slice(0, eq), token.slice(eq + 1));
  }
  if (fields.get("event") !== "orbit.messaging.stage" || fields.get("roomKind") !== "dot") return undefined;
  const roomId = fields.get("roomId");
  if (!roomId || !ROOM_ID.test(roomId)) return undefined;
  const stage = fields.get("stage");
  const outcome = fields.get("outcome");
  if (stage === "client.send" && outcome === "started") return { at, roomId, kind: "send" };
  if (stage === "client.pubsub_received" && outcome === "unmatched") {
    const messageId = fields.get("messageId");
    return { at, roomId, kind: "dot", ...(messageId && messageId !== "undefined" && { messageId }) };
  }
  return undefined;
}

/**
 * One dot's conversation in one launch of the app. phase: idle (no send since the dot's last message, also before any
 * send), sent (the user sent, the dot hasn't answered), answered (the dot answered the send once)
 */
export interface DotRoom {
  phase: "idle" | "sent" | "answered";
  events: TailEvent[];
  seenMessageIds: Set<string>;
}

export function newDotRoom(): DotRoom {
  return { phase: "idle", events: [], seenMessageIds: new Set() };
}

/** Applies one line, in time order (the rules of docs/design/chatgpt-dots.md "Requirements") */
export function applyDotLine(room: DotRoom, line: DotLine): void {
  if (line.kind === "send") {
    push(room, { at: line.at, kind: "user" });
    room.phase = "sent";
    return;
  }
  if (line.messageId !== undefined) {
    if (room.seenMessageIds.has(line.messageId)) return;
    room.seenMessageIds.add(line.messageId);
  }
  if (room.phase === "sent") {
    // The dot's first answer to a send: read as "I'll start", the bird keeps working
    push(room, { at: line.at, kind: "tool_result" });
    room.phase = "answered";
    return;
  }
  push(room, { at: line.at, kind: "assistant_text", textUnknown: true });
  room.phase = "idle";
}

function push(room: DotRoom, event: TailEvent): void {
  room.events.push(event);
  if (room.events.length > MAX_ROOM_EVENTS) room.events.splice(0, room.events.length - MAX_ROOM_EVENTS);
  if (room.seenMessageIds.size > MAX_ROOM_EVENTS * 4) room.seenMessageIds = new Set([...room.seenMessageIds].slice(-MAX_ROOM_EVENTS));
}

/**
 * The room's TailInfo. State (kind, lastEventAt) comes from all its lines; events only from those at or after readFrom,
 * so lines from before Tomarigi started leave their state but no event
 */
export function dotTail(room: DotRoom, readFrom: number = DOTS_READ_FROM): TailInfo {
  const last = room.events[room.events.length - 1];
  const tail = tailFromEvents(
    room.events.filter((e) => e.at >= readFrom),
    { lastEventAt: last?.at },
  );
  return {
    ...tail,
    kind: last?.kind ?? "unknown",
    name: DOT_NAME,
    ...(last?.kind === "assistant_text" && { turnEnded: true as const }),
    ...(room.phase !== "idle" && { waitsWhenQuietMs: DOT_QUIET_WAIT_MS }),
  };
}

// ---- Listing the log files ----

const LOG_FILE = /^codex-desktop-[0-9a-f-]+-(\d+)-t\d+-i\d+-\d{6}-\d+\.log$/;

/** The pid a log file of the app was written by, from its name */
export function pidOfLogFile(name: string): number | undefined {
  const match = LOG_FILE.exec(name);
  return match ? Number(match[1]) : undefined;
}

/** The day folders `<yyyy>/<mm>/<dd>` (local dates) from the day before startedAt through the day of now */
export function dayFoldersSince(startedAt: number, now: number): string[][] {
  const out: string[][] = [];
  // Bounded so a wrong start (the epoch) can't walk years of folders
  const day = new Date(Math.max(startedAt, now - MAX_LAUNCH_DAYS * 86_400_000));
  day.setHours(0, 0, 0, 0);
  day.setDate(day.getDate() - 1);
  const end = new Date(now);
  end.setHours(0, 0, 0, 0);
  while (day.getTime() <= end.getTime()) {
    out.push([
      String(day.getFullYear()),
      String(day.getMonth() + 1).padStart(2, "0"),
      String(day.getDate()).padStart(2, "0"),
    ]);
    day.setDate(day.getDate() + 1);
  }
  return out;
}
const MAX_LAUNCH_DAYS = 60;

/**
 * The complete lines of text read from byte offset start, and the offset just after the last of them (a partial last
 * line is read again next time)
 */
export function completeLines(text: string, start: number): { lines: string[]; end: number } {
  const cut = text.lastIndexOf("\n");
  if (cut < 0) return { lines: [], end: start };
  const head = text.slice(0, cut);
  return { lines: head.split("\n"), end: start + new TextEncoder().encode(head).length + 1 };
}

/**
 * The rooms of one launch: file offsets and rooms, fed with the appended text of its files. New lines of all its files
 * in one poll are applied in time order
 */
export class DotLaunch {
  readonly offsets = new Map<string, number>();
  readonly rooms = new Map<string, DotRoom>();

  feed(chunks: { path: string; text: string; start: number }[]): void {
    const lines: DotLine[] = [];
    for (const { path, text, start } of chunks) {
      const { lines: complete, end } = completeLines(text, start);
      this.offsets.set(path, end);
      for (const raw of complete) {
        const line = parseDotLine(raw);
        if (line) lines.push(line);
      }
    }
    lines.sort((a, b) => a.at - b.at);
    for (const line of lines) {
      let room = this.rooms.get(line.roomId);
      if (!room) this.rooms.set(line.roomId, (room = newDotRoom()));
      applyDotLine(room, line);
    }
  }

  reset(): void {
    this.offsets.clear();
    this.rooms.clear();
  }
}
