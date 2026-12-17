// ChatGPT dots read from the ChatGPT desktop app's log (docs/design/chatgpt-dots.md "Detailed design"). Pure: the adapter in
// lib/agents.ts reads the files and hands the lines here
import type { TailEvent, TailInfo } from "./transcript";
import { tailFromEvents } from "./agent-tail";
import { completeLines } from "./complete-lines";

export const DOT_NAME = "ChatGPT dot";
/** The ChatGPT desktop app's main process (its helpers are com.openai.codex.helper) */
export const CHATGPT_APP_BUNDLE_ID = "com.openai.codex";
export const DOT_QUIET_WAIT_MS = 10 * 60_000;
const MAX_ROOM_EVENTS = 50;

/** Lines from before this Tomarigi started make no event (docs/design/chatgpt-dots.md "Requirements") */
export const DOTS_READ_FROM = Date.now();

/**
 * send: the user sent. dot: a message from the dot came over the live connection. refetch: the app fetched the room
 * while its page was shown but its window was not in front, which it does when the room changed (a dot message that
 * the live connection didn't deliver arrives this way, and none of these lines carries the message). resubscribe: the
 * app reconnected the room's live topic. transport: the app's whole live connection closed or opened (roomId "", for
 * every room); the app refetches rooms around it with nothing new. notice: the app handed a message of the room to its
 * notifications, with or without its window in front; it carries no room kind, so it counts only for a dot room
 */
export interface DotLine {
  at: number;
  roomId: string;
  /** status: a line of the dot's status file (roomId "", given to a room when applied) */
  kind: "send" | "dot" | "refetch" | "resubscribe" | "transport" | "status" | "notice";
  messageId?: string;
  state?: DotStatus;
  /** The dot's own note, for done / waiting only */
  text?: string;
}

export type DotStatus = "working" | "done" | "waiting";

const ROOM_ID = /^[0-9a-f]{32}$/;
const LINE_TIME = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)\s/;
const ROOM_TOPIC = "calpico-room-live:";
const TRANSPORT = / chatgpt_pubsub_transport_(?:closed|opened) /;

/** The time at the start of a log line of the app */
export function logLineTime(line: string): number | undefined {
  const time = LINE_TIME.exec(line);
  if (!time) return undefined;
  const at = Date.parse(time[1]);
  return Number.isNaN(at) ? undefined : at;
}

function fieldsOf(line: string): Map<string, string> {
  const fields = new Map<string, string>();
  for (const token of line.split(" ")) {
    const eq = token.indexOf("=");
    if (eq > 0) fields.set(token.slice(0, eq), token.slice(eq + 1));
  }
  return fields;
}

export function parseDotLine(line: string): DotLine | undefined {
  const at = logLineTime(line);
  if (at === undefined) return undefined;
  const fields = fieldsOf(line);
  if (TRANSPORT.test(line)) return { at, roomId: "", kind: "transport" };
  if (line.includes(" forward show ") && fields.get("kind") === "agent-message") return noticeOf(at, fields.get("notificationId"));
  const topic = fields.get("topicId");
  if (line.includes(" chatgpt_pubsub_topic_subscribed ") && topic?.startsWith(ROOM_TOPIC)) {
    const roomId = topic.slice(ROOM_TOPIC.length);
    return ROOM_ID.test(roomId) ? { at, roomId, kind: "resubscribe" } : undefined;
  }
  if (fields.get("event") !== "orbit.messaging.stage") return undefined;
  const roomId = dotRoomOfFields(fields);
  if (!roomId) return undefined;
  const stage = fields.get("stage");
  const outcome = fields.get("outcome");
  if (stage === "client.send" && outcome === "started") return { at, roomId, kind: "send" };
  if (stage === "client.pubsub_received" && outcome === "unmatched") {
    const messageId = fields.get("messageId");
    return { at, roomId, kind: "dot", ...(messageId && messageId !== "undefined" && { messageId }) };
  }
  if (
    stage === "client.room_fetch" &&
    outcome === "started" &&
    fields.get("rendererWindowFocused") === "false" &&
    fields.get("documentVisible") === "true"
  ) {
    return { at, roomId, kind: "refetch" };
  }
  return undefined;
}

const NOTICE_PREFIX = "orbit-message-";

/** notificationId is orbit-message-["<uuid>","user-…","<roomId>","<messageId>"] */
function noticeOf(at: number, notificationId: string | undefined): DotLine | undefined {
  if (!notificationId?.startsWith(NOTICE_PREFIX)) return undefined;
  let items: unknown;
  try {
    items = JSON.parse(notificationId.slice(NOTICE_PREFIX.length));
  } catch {
    return undefined;
  }
  if (!Array.isArray(items)) return undefined;
  const [, , roomId, messageId] = items;
  if (typeof roomId !== "string" || !ROOM_ID.test(roomId) || typeof messageId !== "string" || !messageId) return undefined;
  return { at, roomId, kind: "notice", messageId };
}

/** The room of any log line of a dot room (roomKind=dot), so a notice is taken only for a dot */
export function dotRoomOfLine(line: string): string | undefined {
  return line.includes("roomKind=dot") ? dotRoomOfFields(fieldsOf(line)) : undefined;
}

function dotRoomOfFields(fields: Map<string, string>): string | undefined {
  if (fields.get("roomKind") !== "dot") return undefined;
  const roomId = fields.get("roomId");
  return roomId && ROOM_ID.test(roomId) ? roomId : undefined;
}

/** How near another line of the room a refetch is taken as part of it, not as a message of its own */
export const DOT_REFETCH_PAIR_MS = 2_000;
/** How long after the live connection closed or opened a refetch is taken as the app catching up */
export const DOT_TRANSPORT_MS = 10_000;

/** Whether a refetch is part of something else, not a dot message of its own (docs/design/chatgpt-dots.md) */
function refetchIsPartOfOther(line: DotLine, lines: DotLine[]): boolean {
  return lines.some((other) => {
    if (other === line) return false;
    const gap = line.at - other.at;
    if (other.kind === "transport") return gap >= -DOT_REFETCH_PAIR_MS && gap <= DOT_TRANSPORT_MS;
    if (other.roomId !== line.roomId) return false;
    // Of a burst of refetches only the first stands for a message
    if (other.kind === "refetch") return gap > 0 && gap <= DOT_REFETCH_PAIR_MS;
    return Math.abs(gap) <= DOT_REFETCH_PAIR_MS;
  });
}

/**
 * The lines that stand for messages, from lines in time order: sends and dot messages, and a refetch as a dot message
 * when it isn't part of another line (refetchIsPartOfOther). The other kinds only give that context
 */
export function messageLines(lines: DotLine[]): DotLine[] {
  return lines.flatMap((line) => messageOf(line, lines) ?? []);
}

/** The message line stands for, judged among context (which holds line) */
function messageOf(line: DotLine, context: DotLine[]): DotLine | undefined {
  if (line.kind === "send" || line.kind === "dot" || line.kind === "status") return line;
  if (line.kind === "notice") return { at: line.at, roomId: line.roomId, kind: "dot", messageId: line.messageId };
  if (line.kind !== "refetch" || refetchIsPartOfOther(line, context)) return undefined;
  return { at: line.at, roomId: line.roomId, kind: "dot" };
}

/** The question tool a dot's `waiting` stands for, so it waits on the user as any question tool does */
export const DOT_WAITING_TOOL = "tomarigi_dot_waiting";
/** Quiet time before a dot that wrote `working` and then nothing shows needs reply */
export const DOT_WORKING_QUIET_MS = 60 * 60_000;
/** How long after a done / waiting the dot's message is taken as the one that status was written for */
export const DOT_MARK_MS = 60_000;
/** How close a further message follows the one the mark took, to be part of the same answer */
export const DOT_MARK_CHAIN_MS = 3_000;
/** How long a status line that finds no room waits for one */
export const DOT_ORPHAN_MS = 60_000;
const DOT_TEXT_MAX = 200;
/** Status lines a launch keeps to apply again after its log is read again; far more than the 50 events a room keeps */
const DOT_STATUS_KEPT = 1000;

/**
 * One dot's conversation in one launch of the app. phase: idle (no send since the dot's last message, also before any
 * send), sent (the user sent, the dot hasn't answered), answered (the dot answered the send once). turn: working while
 * the dot's status file says it is working. lastAt: the last line applied (the quiet timer). mark: the last done /
 * waiting, and when a dot message last was taken as written for it (docs/design/chatgpt-dots.md "Status file: basic
 * design")
 */
export interface DotRoom {
  phase: "idle" | "sent" | "answered";
  turn: "none" | "working";
  events: TailEvent[];
  seenMessageIds: Set<string>;
  lastAt?: number;
  lastMessageAt?: number;
  mark?: { at: number; usedAt?: number };
}

export function newDotRoom(): DotRoom {
  return { phase: "idle", turn: "none", events: [], seenMessageIds: new Set() };
}

/** Applies one line, in time order (the rules of docs/design/chatgpt-dots.md "Requirements" and "Status file: basic design") */
export function applyDotLine(room: DotRoom, line: DotLine): void {
  if (line.kind === "dot" && line.messageId !== undefined) {
    if (room.seenMessageIds.has(line.messageId)) return;
    room.seenMessageIds.add(line.messageId);
  }
  if (room.turn === "working" && room.lastAt !== undefined && line.at - room.lastAt >= DOT_WORKING_QUIET_MS) {
    // The dot forgot its done: from here the log rules judge the turn
    room.turn = "none";
    room.phase = "answered";
  }
  room.lastAt = line.at;
  if (line.kind === "status") {
    applyStatus(room, line);
    return;
  }
  room.lastMessageAt = line.at;
  if (line.kind === "send") {
    push(room, { at: line.at, kind: "user" });
    room.phase = "sent";
    room.turn = "none";
    room.mark = undefined;
    return;
  }
  const mark = room.mark;
  if (mark) {
    const fresh = mark.usedAt === undefined && line.at - mark.at >= 0 && line.at - mark.at <= DOT_MARK_MS;
    const chained = mark.usedAt !== undefined && line.at - mark.usedAt >= 0 && line.at - mark.usedAt <= DOT_MARK_CHAIN_MS;
    if (fresh || chained) {
      mark.usedAt = line.at;
      return;
    }
  }
  // No done / waiting was written for this message: the log rules judge it, also under working, since a dot often
  // forgets its end line (docs/design/chatgpt-dots.md "The dot's status file")
  if (room.phase === "sent") {
    // The dot's first answer to a send: read as "I'll start", the bird keeps working
    push(room, { at: line.at, kind: "tool_result" });
    room.phase = "answered";
    return;
  }
  push(room, { at: line.at, kind: "assistant_text", textUnknown: true });
  room.phase = "idle";
  room.turn = "none";
}

function applyStatus(room: DotRoom, line: DotLine): void {
  if (line.state === "working") {
    if (room.turn === "working") return;
    // A dot starting on its own gets the started row; after a send that row is already there
    if (room.phase === "idle") push(room, { at: line.at, kind: "user", machine: true });
    room.turn = "working";
    return;
  }
  if (line.state === "done") {
    push(room, { at: line.at, kind: "assistant_text", text: line.text ?? "", textAsIs: true });
  } else {
    push(room, { at: line.at, kind: "tool_use", toolName: DOT_WAITING_TOOL, text: JSON.stringify({ question: line.text ?? "" }) });
  }
  room.phase = "idle";
  room.turn = "none";
  room.mark = { at: line.at };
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
    { lastEventAt: room.lastAt ?? last?.at },
  );
  const waitsWhenQuietMs =
    room.turn === "working" ? DOT_WORKING_QUIET_MS : room.phase !== "idle" ? DOT_QUIET_WAIT_MS : undefined;
  return {
    ...tail,
    kind: last?.kind ?? "unknown",
    toolName: last?.kind === "tool_use" ? last.toolName : undefined,
    name: DOT_NAME,
    ...(last?.kind === "assistant_text" && { turnEnded: true as const }),
    ...(waitsWhenQuietMs !== undefined && { waitsWhenQuietMs }),
  };
}

// ---- The dot's status file ----

const STATUS_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
/** A line dated further ahead of this Mac's clock than this is not taken */
const STATUS_FUTURE_MS = 60_000;

/** One line of the status file, or undefined when it isn't one (docs/design/chatgpt-dots.md "The dot's status file") */
export function parseDotStatusLine(raw: string, now: number): DotLine | undefined {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const { at: atText, state, text } = value as Record<string, unknown>;
  if (typeof atText !== "string" || !STATUS_AT.test(atText)) return undefined;
  const at = Date.parse(atText);
  if (Number.isNaN(at) || at - now > STATUS_FUTURE_MS) return undefined;
  if (state === "working") return { at, roomId: "", kind: "status", state };
  if (state !== "done" && state !== "waiting") return undefined;
  if (typeof text !== "string") return undefined;
  return { at, roomId: "", kind: "status", state, text: text.trim().slice(0, DOT_TEXT_MAX) };
}

/** The dot's status file, the same for every build of Tomarigi (the dot writes one place) */
export const DOT_STATUS_PATH = "~/.tomarigi/dots/status.jsonl";

/** The first read of the status file starts this far before its end */
export const DOT_STATUS_FIRST_BYTES = 256 * 1024;
const DOT_STATUS_READ_BYTES = 8 * 1024 * 1024;

/**
 * Where the status file was read to. The first read, and a read after the file got shorter than what was read of it,
 * start DOT_STATUS_FIRST_BYTES before the end; after such a restart the lines up to the last one handed out are
 * skipped, so no line is handed out twice
 */
export class DotStatusReader {
  private offset?: number;
  private last?: DotLine;

  /** The byte range to read of a file of this size, or undefined when there is nothing new */
  range(size: number): { start: number; end: number; restart: boolean } | undefined {
    const restart = this.offset === undefined || size < this.offset;
    const start = restart ? Math.max(0, size - DOT_STATUS_FIRST_BYTES) : (this.offset as number);
    if (size <= start) {
      this.offset = start;
      return undefined;
    }
    return { start, end: Math.min(size, start + DOT_STATUS_READ_BYTES), restart };
  }

  /** The lines of text read at range, moving the offset past its last whole line */
  take(text: string, range: { start: number; end: number; restart: boolean }, now: number): DotLine[] {
    const cut = text.lastIndexOf("\n");
    if (cut < 0) return [];
    // The offset is counted back from the end of the range: a read that starts inside the file may start inside a
    // character, whose bytes come back as replacement characters of another length. Counted from the end, a cut
    // character in the unfinished last line can only make the next read start a little early, inside a line that
    // doesn't parse
    this.offset = range.end - new TextEncoder().encode(text.slice(cut + 1)).length;
    const raw = text.slice(0, cut).split("\n");
    // A read that starts inside the file may start inside a line
    const whole = range.restart && range.start > 0 ? raw.slice(1) : raw;
    let lines = whole.flatMap((r) => parseDotStatusLine(r, now) ?? []);
    const last = this.last;
    if (range.restart && last) {
      const same = lines.findIndex((l) => l.at === last.at && l.state === last.state && l.text === last.text);
      lines = same >= 0 ? lines.slice(same + 1) : lines.filter((l) => l.at > last.at);
    }
    if (lines.length > 0) this.last = lines[lines.length - 1];
    return lines;
  }
}

const RANK: Record<string, number> = { done: 0, waiting: 0, send: 1, working: 2 };

/**
 * Lines in time order. Within a whole second that holds a status line (whose time has whole seconds) the order is done /
 * waiting, send, working, dot message; other seconds keep the log's millisecond order
 */
export function orderDotLines(lines: DotLine[]): DotLine[] {
  const statusSeconds = new Set(lines.filter((l) => l.kind === "status").map((l) => Math.floor(l.at / 1000)));
  const rank = (l: DotLine) => {
    if (!statusSeconds.has(Math.floor(l.at / 1000))) return 0;
    return RANK[l.kind === "status" ? (l.state as string) : l.kind] ?? 3;
  };
  return [...lines].sort((a, b) => {
    const sa = Math.floor(a.at / 1000);
    const sb = Math.floor(b.at / 1000);
    if (sa !== sb) return sa - sb;
    return rank(a) - rank(b) || a.at - b.at;
  });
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
 * The rooms of one launch: file offsets and rooms, fed with the appended text of its files. Lines are applied in time
 * order once DOT_REFETCH_PAIR_MS has passed since them (until now), so a refetch is applied with the lines around it
 * known, also when they come in the next poll; later lines wait in pending
 */
export class DotLaunch {
  readonly offsets = new Map<string, number>();
  readonly rooms = new Map<string, DotRoom>();
  private pending: DotLine[] = [];
  /** Lines already applied, kept DOT_TRANSPORT_MS back as context for the refetches after them */
  private recent: DotLine[] = [];

  /** When this launch of the app started (0: unknown); status lines from before it are not applied */
  startedAt = 0;
  /** Status lines that found no room yet, given to a room that appears within DOT_ORPHAN_MS */
  private orphans: DotLine[] = [];
  private newestLogAt = Number.NEGATIVE_INFINITY;
  /** The status lines fed to this launch (the newest DOT_STATUS_KEPT), applied again with the log when it is read again */
  private statusFed: DotLine[] = [];
  /** Rooms with a roomKind=dot line in this launch's log; a notice counts only for one of them */
  private dotRooms = new Set<string>();

  /**
   * status: new lines of the dot's status file. caughtUp: false while a log file of the launch has bytes this poll
   * didn't read; a status line later than every log line read so far then waits, so it never goes before older log lines
   */
  feed(
    chunks: { path: string; text: string; start: number }[],
    now: number = Number.POSITIVE_INFINITY,
    status: DotLine[] = [],
    caughtUp = true,
  ): void {
    const lines = this.pending;
    for (const { path, text, start } of chunks) {
      const { lines: complete, end } = completeLines(text, start);
      this.offsets.set(path, end);
      for (const raw of complete) {
        const dotRoom = dotRoomOfLine(raw);
        if (dotRoom) this.dotRooms.add(dotRoom);
        const line = parseDotLine(raw);
        if (!line) continue;
        lines.push(line);
        this.newestLogAt = Math.max(this.newestLogAt, line.at);
      }
    }
    const own = status.filter((line) => line.at >= this.startedAt);
    lines.push(...own);
    if (own.length > 0) this.statusFed = [...this.statusFed, ...own].slice(-DOT_STATUS_KEPT);
    const ordered = orderDotLines(lines);
    const settled = now - DOT_REFETCH_PAIR_MS;
    // A line within the pairing time of a line still waiting is judged together with it, so the cut is at the first
    // waiting line less the pairing time. It is on a whole second, so a second whose order a status line decides is
    // applied in one piece
    const firstWaiting = ordered.find((l) => l.at > settled)?.at;
    let cut = firstWaiting === undefined ? Number.POSITIVE_INFINITY : firstWaiting - DOT_REFETCH_PAIR_MS;
    if (!caughtUp) {
      const ahead = ordered.find((l) => l.kind === "status" && l.at > this.newestLogAt);
      if (ahead) cut = Math.min(cut, ahead.at);
    }
    if (Number.isFinite(cut)) cut = Math.floor(cut / 1000) * 1000;
    const ready = ordered.filter((l) => l.at < cut);
    this.pending = ordered.filter((l) => l.at >= cut);
    const context = [...this.recent, ...ready, ...this.pending];
    for (const readyLine of ready) {
      if (readyLine.kind === "notice" && !this.dotRooms.has(readyLine.roomId)) continue;
      const line = messageOf(readyLine, context);
      if (!line) continue;
      if (line.kind === "status") {
        const room = this.roomOfStatus(line);
        if (room) applyDotLine(room, line);
        else this.orphans.push(line);
        continue;
      }
      let room = this.rooms.get(line.roomId);
      if (!room) {
        this.rooms.set(line.roomId, (room = newDotRoom()));
        for (const orphan of this.orphans) if (line.at - orphan.at <= DOT_ORPHAN_MS) applyDotLine(room, orphan);
        this.orphans = [];
      }
      applyDotLine(room, line);
    }
    const newest = ready.length ? ready[ready.length - 1].at : undefined;
    if (newest !== undefined) {
      this.recent = [...this.recent, ...ready].filter((l) => l.kind !== "status" && l.at >= newest - DOT_TRANSPORT_MS);
    }
    const settledAt = Number.isFinite(settled) ? settled : newest;
    if (settledAt !== undefined) this.orphans = this.orphans.filter((l) => settledAt - l.at <= DOT_ORPHAN_MS);
  }

  /** The room a status line belongs to: the only one, or the one with the latest send or dot message before it */
  private roomOfStatus(line: DotLine): DotRoom | undefined {
    if (this.rooms.size === 1) return this.rooms.values().next().value;
    let best: DotRoom | undefined;
    for (const room of this.rooms.values()) {
      const at = room.lastMessageAt;
      if (at === undefined || at > line.at) continue;
      if (!best || at > (best.lastMessageAt as number)) best = room;
    }
    return best;
  }

  /**
   * Forgets the log read so far (a log file was replaced; it is read again from the start). The status lines already fed
   * wait in pending, so they are applied again in time order with the log lines read again (the caughtUp hold keeps
   * them behind log lines not read yet); the rebuilt events have the same times, so no event comes twice
   */
  reset(): void {
    this.offsets.clear();
    this.rooms.clear();
    this.pending = [...this.statusFed];
    this.recent = [];
    this.orphans = [];
    this.newestLogAt = Number.NEGATIVE_INFINITY;
    this.dotRooms.clear();
  }
}
