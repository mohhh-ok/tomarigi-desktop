// A ChatGPT dot's own status file read with the app's log (docs/design/chatgpt-dots.md "The dot's status file"). Log
// lines and status lines are built in the shape of the real ones; room ids, message ids and the dot's notes are made up
import { describe, expect, test } from "bun:test";
import {
  DOT_NAME,
  DOT_STATUS_FIRST_BYTES,
  DOT_WAITING_TOOL,
  DotLaunch,
  DotStatusReader,
  dotTail,
  parseDotStatusLine,
  type DotLine,
} from "../src/lib/chatgpt-dots.ts";
import { deriveState, replyWaitOf } from "../src/lib/bird-state.ts";
import { deriveSessionEvents } from "../src/lib/session-events.ts";
import { spokenReplyOf } from "../src/lib/turn-verdict.ts";
import type { BirdState, SessionEvent } from "../src/lib/session-types.ts";

const ROOM_A = "0123456789abcdef0123456789abcdef";
const ROOM_B = "fedcba9876543210fedcba9876543210";
const T0 = Date.parse("2026-12-17T05:00:00.000Z");
const MIN = 60;

const iso = (s: number) => new Date(T0 + s * 1000).toISOString();
/** The time as the dot's command writes it: local time with its offset, whole seconds (here +09:00) */
const localIso = (s: number) => {
  const d = new Date(T0 + Math.floor(s) * 1000 + 9 * 3600_000);
  return `${d.toISOString().slice(0, 19)}+09:00`;
};

let nextMessage = 0;
const logLine = (s: number, stage: string, outcome: string, room: string, messageId = "undefined") =>
  `${iso(s)} info [electron-message-handler] Orbit messaging stage documentVisible=true event=orbit.messaging.stage ` +
  `messageId=${messageId} outcome=${outcome} rendererWindowFocused=true roomId=${room} roomKind=dot stage=${stage} surface=orbit`;
const send = (s: number, room = ROOM_A) => logLine(s, "client.send", "started", room);
const dot = (s: number, room = ROOM_A) => logLine(s, "client.pubsub_received", "unmatched", room, `m${nextMessage++}`);
const working = (s: number, text = "Checking the build") => JSON.stringify({ at: localIso(s), state: "working", text });
const done = (s: number, text = "Build fixed and tests pass") => JSON.stringify({ at: localIso(s), state: "done", text });
const waiting = (s: number, text = "Waiting for your go-ahead") => JSON.stringify({ at: localIso(s), state: "waiting", text });

type Line = { log: string; s: number } | { status: string; s: number };
const L = (s: number, log: string): Line => ({ log, s });
const S = (s: number, status: string): Line => ({ status, s });

function feedPoll(launch: DotLaunch, lines: Line[], now: number): void {
  const log = lines.flatMap((l) => ("log" in l ? [l.log] : []));
  const status = lines.flatMap((l) => ("status" in l ? [parseDotStatusLine(l.status, now === Infinity ? T0 + 1e9 : now)] : []));
  launch.feed(
    log.length ? [{ path: "a.log", text: `${log.join("\n")}\n`, start: launch.offsets.get("a.log") ?? 0 }] : [],
    now,
    status.filter((l): l is DotLine => l !== undefined),
  );
}

/** The bird and its events after lines, at nowS; split: also read in two polls, cut at that second */
function birdAfter(lines: Line[], nowS: number, opts: { room?: string; readFromS?: number; split?: number } = {}) {
  const { room = ROOM_A, readFromS = -1e6, split } = opts;
  const launch = new DotLaunch();
  if (split === undefined) feedPoll(launch, lines, Infinity);
  else {
    // The log file grows; offsets are bytes of the whole text, so the second poll passes only what was appended
    const first = lines.filter((l) => l.s < split);
    const rest = lines.filter((l) => l.s >= split);
    feedPoll(launch, first, T0 + split * 1000);
    const firstLog = first.flatMap((l) => ("log" in l ? [l.log] : []));
    const offset = firstLog.length ? new TextEncoder().encode(`${firstLog.join("\n")}\n`).length : 0;
    launch.offsets.set("a.log", offset);
    feedPoll(launch, rest, Infinity);
  }
  const r = launch.rooms.get(room);
  if (!r) throw new Error("no room");
  const tail = dotTail(r, T0 + readFromS * 1000);
  const now = T0 + nowS * 1000;
  const state: BirdState = deriveState(tail, now - (tail.lastEventAt ?? now), false);
  const events: SessionEvent[] = deriveSessionEvents(tail, "dot", DOT_NAME, [], new Map(), undefined, now);
  const spoken = state === "done" || state === "dozing" ? spokenReplyOf(tail.events) : undefined;
  const wait = replyWaitOf(tail.events, state, undefined, []);
  return { state, types: events.map((e) => e.type), events, tail, spoken, wait, launch };
}

const types = (lines: Line[], nowS: number, opts?: { split?: number }) => {
  const { state, types: t } = birdAfter(lines, nowS, opts);
  return { state, types: t };
};

describe("the table of what the dot wrote", () => {
  test("send then working: no started row beyond the send's", () => {
    expect(types([L(0, send(0)), S(15, working(15)), L(16, dot(16))], 20)).toEqual({ state: "working", types: ["started"] });
  });

  test("a bare working while done: one started row; a second working in that turn tells nothing", () => {
    const lines = [L(0, send(0)), S(15, working(15)), S(30, done(30)), L(31, dot(31)), S(200, working(200)), S(210, working(210))];
    expect(types(lines, 220)).toEqual({ state: "working", types: ["started", "done", "started"] });
  });

  test("a bare working also after a turn the log rules ended", () => {
    const lines = [L(0, send(0)), L(3, dot(3)), L(60, dot(60)), S(200, working(200))];
    expect(types(lines, 220)).toEqual({ state: "working", types: ["started", "done", "started"] });
  });

  test("the first answer under working: working, no event", () => {
    const lines = [L(0, send(0)), S(15, working(15)), L(16, dot(16))];
    expect(types(lines, 30)).toEqual({ state: "working", types: ["started"] });
  });

  test("a progress message under working with no done / waiting before it: done, and the working ends", () => {
    const lines = [L(0, send(0)), S(15, working(15)), L(16, dot(16)), L(120, dot(120))];
    const bird = birdAfter(lines, 130);
    expect(bird.state).toBe("done");
    expect(bird.types).toEqual(["started", "done"]);
    expect(bird.tail.waitsWhenQuietMs).toBeUndefined();
    expect(birdAfter(lines, 120 + 61 * MIN).state).toBe("dozing");
  });

  test("the dot wrote working but no end line, then three messages: done at the first", () => {
    const lines = [L(0, send(0)), L(3, dot(3)), S(35, working(35)), L(561, dot(561)), L(942, dot(942)), L(959, dot(959))];
    expect(types(lines.slice(0, 4), 562)).toEqual({ state: "done", types: ["started", "done"] });
    expect(types(lines, 960)).toEqual({ state: "done", types: ["started", "done", "done", "done"] });
  });

  test("done, then its message, then messages 2 s and 4 s after it: one done with the dot's note", () => {
    const lines = [L(0, send(0)), S(15, working(15)), L(16, dot(16)), S(60, done(60)), L(62, dot(62)), L(64, dot(64)), L(66, dot(66))];
    const bird = birdAfter(lines, 70);
    expect(bird.state).toBe("done");
    expect(bird.types).toEqual(["started", "done"]);
    expect(bird.spoken?.text).toBe("Build fixed and tests pass");
    expect(bird.spoken?.textAsIs).toBe(true);
    const doneEvent = bird.events.find((e) => e.type === "done");
    expect(doneEvent?.assistantText).toBe("Build fixed and tests pass");
    expect(doneEvent?.replyAsIs).toBe(true);
  });

  test("done with an empty note: still one done, with no reply, not an older note", () => {
    const lines = [L(0, send(0)), S(15, working(15)), S(30, done(30)), L(31, dot(31)), L(100, send(100))];
    const empty = [...lines, S(120, done(120, " ")), L(121, dot(121))];
    const bird = birdAfter(empty, 125);
    expect(bird.state).toBe("done");
    expect(bird.types).toEqual(["started", "done", "started", "done"]);
    expect(bird.spoken).toBeUndefined();
  });

  test("a message 2 minutes after done: a second done by the log rules, without the older note", () => {
    const lines = [L(0, send(0)), S(15, working(15)), S(60, done(60)), L(61, dot(61)), L(181, dot(181))];
    const bird = birdAfter(lines, 185);
    expect(bird.types).toEqual(["started", "done", "done"]);
    expect(bird.state).toBe("done");
    expect(bird.spoken).toBeUndefined();
  });

  test("done and its message in the same second: one done", () => {
    const lines = [L(0, send(0)), S(15, working(15)), S(60, done(60)), L(60.4, dot(60.4))];
    expect(types(lines, 70)).toEqual({ state: "done", types: ["started", "done"] });
  });

  test("done and a send in the same second: done, then working", () => {
    const lines = [L(0, send(0)), S(15, working(15)), L(60.2, send(60.2)), S(60, done(60))];
    expect(types(lines, 70)).toEqual({ state: "working", types: ["started", "done", "started"] });
  });

  test("working then waiting: needs reply, its event, and the dot's note as what it waits for", () => {
    const lines = [L(0, send(0)), S(15, working(15)), L(16, dot(16)), S(40, waiting(40)), L(41, dot(41))];
    const bird = birdAfter(lines, 45);
    expect(bird.state).toBe("waiting");
    expect(bird.types).toEqual(["started", "waiting"]);
    expect(bird.tail.toolName).toBe(DOT_WAITING_TOOL);
    expect(bird.wait).toEqual({ source: "question_tool", question: "Waiting for your go-ahead", waitingOn: "question" });
  });

  test("waiting with no send: needs reply and its event", () => {
    const lines = [L(0, send(0)), L(3, dot(3)), L(60, dot(60)), S(300, waiting(300)), L(301, dot(301))];
    expect(types(lines, 310)).toEqual({ state: "waiting", types: ["started", "done", "waiting"] });
  });

  test("waiting stays until the next send", () => {
    const lines = [L(0, send(0)), S(15, working(15)), S(40, waiting(40)), L(41, dot(41))];
    expect(birdAfter(lines, 40 + 3 * 60 * MIN).state).toBe("waiting");
    expect(types([...lines, L(500, send(500))], 510).state).toBe("working");
  });

  test("done then 10 quiet minutes: dozing, not needs reply", () => {
    const lines = [L(0, send(0)), S(15, working(15)), L(16, dot(16)), S(60, done(60)), L(61, dot(61))];
    expect(birdAfter(lines, 61 + 10 * MIN).state).toBe("dozing");
  });

  test("a short turn of one message (working, done, message): done", () => {
    const lines = [L(0, send(0)), S(15, working(15)), S(16, done(16)), L(17, dot(17))];
    expect(types(lines, 20)).toEqual({ state: "done", types: ["started", "done"] });
  });

  test("nothing written after a send: the log rules for the whole turn", () => {
    expect(birdAfter([L(0, send(0)), L(3, dot(3))], 3 + 10 * MIN).state).toBe("waiting");
    expect(types([L(0, send(0)), L(3, dot(3)), L(60, dot(60))], 65)).toEqual({ state: "done", types: ["started", "done"] });
  });

  test("working then nothing: working at 59:59, needs reply at 60:00 with no event, and a dot message at 61:00 is done", () => {
    const lines = [L(0, send(0)), S(15, working(15)), L(16, dot(16))];
    expect(types(lines, 16 + 60 * MIN - 1)).toEqual({ state: "working", types: ["started"] });
    expect(types(lines, 16 + 60 * MIN)).toEqual({ state: "waiting", types: ["started"] });
    expect(types([...lines, L(16 + 61 * MIN, dot(16 + 61 * MIN))], 16 + 61 * MIN + 1)).toEqual({
      state: "done",
      types: ["started", "done"],
    });
  });

  test("a bare working then nothing: needs reply at 60:00", () => {
    const lines = [L(0, send(0)), L(3, dot(3)), L(60, dot(60)), S(100, working(100))];
    expect(birdAfter(lines, 100 + 60 * MIN - 1).state).toBe("working");
    expect(birdAfter(lines, 100 + 60 * MIN).state).toBe("waiting");
  });

  test("a first answer at 50 minutes starts the 60 minutes again", () => {
    const lines = [L(0, send(0)), S(15, working(15)), L(16 + 50 * MIN, dot(16 + 50 * MIN))];
    expect(birdAfter(lines, 16 + 110 * MIN - 1).state).toBe("working");
    expect(birdAfter(lines, 16 + 110 * MIN).state).toBe("waiting");
  });

  test("the working text never reaches the user's words", () => {
    const lines = [L(0, send(0)), L(3, dot(3)), L(60, dot(60)), S(100, working(100, "Reading the private notes"))];
    const { tail } = birdAfter(lines, 110);
    const started = tail.events[tail.events.length - 1];
    expect(started).toEqual({ at: started.at, kind: "user", machine: true });
    expect(JSON.stringify(tail)).not.toContain("private notes");
  });
});

describe("time order and polls", () => {
  const cases: [string, Line[], number][] = [
    ["send then working", [L(0, send(0)), S(15, working(15)), L(16, dot(16))], 20],
    ["done, its message, more", [L(0, send(0)), S(15, working(15)), S(60, done(60)), L(62, dot(62)), L(64, dot(64))], 70],
    ["done and a send in one second", [L(0, send(0)), S(15, working(15)), L(60.2, send(60.2)), S(60, done(60))], 70],
    ["waiting", [L(0, send(0)), S(15, working(15)), S(40, waiting(40)), L(41, dot(41))], 45],
    ["a bare working", [L(0, send(0)), L(3, dot(3)), L(60, dot(60)), S(100, working(100))], 110],
  ];
  for (const [name, lines, nowS] of cases) {
    test(`${name}: the same when split over two polls at any line`, () => {
      const whole = types(lines, nowS);
      for (const split of [...new Set(lines.map((l) => Math.floor(l.s)))]) {
        expect([split, types(lines, nowS, { split })]).toEqual([split, whole]);
      }
    });
  }

  test("a status line read before the log lines older than it waits for them (the log not read to its end yet)", () => {
    const launch = new DotLaunch();
    const status = [parseDotStatusLine(done(60), T0 + 1e9) as DotLine];
    launch.feed([{ path: "a.log", text: `${send(0)}\n`, start: 0 }], T0 + 100_000, status, false);
    const offset = new TextEncoder().encode(`${send(0)}\n`).length;
    launch.feed([{ path: "a.log", text: `${dot(3)}\n${dot(59)}\n${dot(61)}\n`, start: offset }], Infinity, [], true);
    const room = launch.rooms.get(ROOM_A);
    if (!room) throw new Error("no room");
    const tail = dotTail(room, -Infinity);
    // answer at 3, a log-rules done at 59, the dot's done at 60, its message at 61 taken by it
    expect(tail.events.map((e) => e.kind)).toEqual(["user", "tool_result", "assistant_text", "assistant_text"]);
    expect(tail.events[3].textAsIs).toBe(true);
  });
});

describe("the app's log replaced after status lines were applied", () => {
  const status = [working(15), done(60)].map((r) => parseDotStatusLine(r, T0 + 1e9) as DotLine);
  const log = `${[send(0), dot(16), dot(61)].join("\n")}\n`;
  const snapshot = (launch: DotLaunch) => {
    const room = launch.rooms.get(ROOM_A);
    if (!room) throw new Error("no room");
    const tail = dotTail(room, -Infinity);
    const now = T0 + 70_000;
    return {
      state: deriveState(tail, now - (tail.lastEventAt ?? now), false),
      events: deriveSessionEvents(tail, "dot", DOT_NAME, [], new Map(), undefined, now).map((e) => e.key),
    };
  };

  test("read again from the start: the same bird and the same events, none of them twice", () => {
    const launch = new DotLaunch();
    launch.feed([{ path: "a.log", text: log, start: 0 }], Infinity, status);
    const before = snapshot(launch);
    expect(before.state).toBe("done");
    launch.reset();
    launch.feed([{ path: "a.log", text: log, start: 0 }], Infinity);
    const after = snapshot(launch);
    expect(after).toEqual(before);
    expect(new Set(after.events).size).toBe(after.events.length);
  });

  test("read again over two polls: the status lines wait for the log lines older than them", () => {
    const launch = new DotLaunch();
    launch.feed([{ path: "a.log", text: log, start: 0 }], Infinity, status);
    const before = snapshot(launch);
    launch.reset();
    const first = `${send(0)}\n`;
    launch.feed([{ path: "a.log", text: first, start: 0 }], Infinity, [], false);
    launch.feed([{ path: "a.log", text: `${dot(16)}\n${dot(61)}\n`, start: new TextEncoder().encode(first).length }], Infinity);
    expect(snapshot(launch)).toEqual(before);
  });
});

describe("which lines count", () => {
  test("lines from before the launch started are not applied", () => {
    const launch = new DotLaunch();
    launch.startedAt = T0 + 10_000;
    const status = [done(5), working(20)].map((r) => parseDotStatusLine(r, T0 + 1e9) as DotLine);
    launch.feed([{ path: "a.log", text: `${send(0)}\n${dot(3)}\n${dot(60)}\n`, start: 0 }], Infinity, status);
    const room = launch.rooms.get(ROOM_A);
    if (!room) throw new Error("no room");
    // The done at 5 is dropped (before the launch), so it doesn't take the message at 60, which is done by the log rules
    expect(dotTail(room, -Infinity).events.map((e) => e.kind)).toEqual(["user", "tool_result", "assistant_text"]);
    expect(room.turn).toBe("none");
  });

  test("lines from before Tomarigi started give the state only", () => {
    const lines = [L(0, send(0)), S(15, working(15)), S(40, waiting(40)), L(41, dot(41))];
    const before = birdAfter(lines, 45, { readFromS: 100 });
    expect(before.state).toBe("waiting");
    expect(before.types).toEqual([]);
    const after = birdAfter([...lines, L(200, send(200)), S(215, working(215)), S(260, done(260)), L(261, dot(261))], 265, {
      readFromS: 100,
    });
    expect(after.types).toEqual(["started", "done"]);
  });

  test.each([
    ["not JSON", "at=2026-12-17T14:00:00+09:00 state=done"],
    ["an unknown state", JSON.stringify({ at: localIso(0), state: "finished", text: "x" })],
    ["a time with no offset", JSON.stringify({ at: "2026-12-17T14:00:00", state: "done", text: "x" })],
    ["a time that doesn't parse", JSON.stringify({ at: "2026-13-45T99:00:00+09:00", state: "done", text: "x" })],
    ["done with no text", JSON.stringify({ at: localIso(0), state: "done" })],
    ["a JSON array", "[]"],
    ["an empty line", ""],
  ])("%s gives nothing", (_, raw) => {
    expect(parseDotStatusLine(raw, T0 + 1e9)).toBeUndefined();
  });

  test("a line dated more than a minute after this Mac's time gives nothing", () => {
    expect(parseDotStatusLine(done(61), T0)).toBeUndefined();
    expect(parseDotStatusLine(done(60), T0)?.state).toBe("done");
  });

  test("a line with a UTC time and a long note: read, the note trimmed and kept to 200 characters", () => {
    const line = parseDotStatusLine(JSON.stringify({ at: "2026-12-17T05:00:00Z", state: "done", text: ` ${"a".repeat(300)} ` }), T0);
    expect(line?.at).toBe(T0);
    expect(line?.text).toBe("a".repeat(200));
  });

  test("the offset in the time is honoured: +09:00 local is the same instant as the log's UTC", () => {
    expect(parseDotStatusLine(done(30), T0 + 1e9)?.at).toBe(T0 + 30_000);
  });
});

describe("one file for all dots", () => {
  test("two dots get the lines by the latest send or message before them", () => {
    const lines = [
      L(0, send(0, ROOM_A)),
      L(3, dot(3, ROOM_A)),
      L(10, send(10, ROOM_B)),
      S(25, working(25)),
      L(26, dot(26, ROOM_B)),
      S(40, done(40)),
      L(41, dot(41, ROOM_B)),
    ];
    expect(birdAfter(lines, 45, { room: ROOM_B }).types).toEqual(["started", "done"]);
    expect(birdAfter(lines, 45, { room: ROOM_A }).state).toBe("working");
    expect(birdAfter(lines, 45, { room: ROOM_A }).types).toEqual(["started"]);
  });

  test("a status line before any room goes to a room appearing within a minute", () => {
    // The bare working gives the started row; the messages, with no done / waiting written for them, are done
    const lines = [S(0, working(0)), L(30, dot(30)), L(50, dot(50))];
    const bird = birdAfter(lines, 55);
    expect(bird.state).toBe("done");
    expect(bird.types).toEqual(["started", "done", "done"]);
  });

  test("and is dropped after a minute", () => {
    const lines = [S(0, working(0)), L(90, dot(90))];
    expect(types(lines, 95)).toEqual({ state: "done", types: ["done"] });
  });

  test("and is dropped after a minute when no line comes in that poll", () => {
    const launch = new DotLaunch();
    launch.feed([], T0 + 70_000, [parseDotStatusLine(working(0), T0 + 70_000) as DotLine]);
    launch.feed([{ path: "a.log", text: `${dot(75)}\n`, start: 0 }], Infinity);
    const room = launch.rooms.get(ROOM_A);
    expect(room?.turn).toBe("none");
  });
});

describe("reading the status file", () => {
  const enc = (s: string) => new TextEncoder().encode(s).length;
  function read(reader: DotStatusReader, file: string): DotLine[] {
    const range = reader.range(enc(file));
    if (!range) return [];
    const bytes = new TextEncoder().encode(file).slice(range.start, range.end);
    return reader.take(new TextDecoder().decode(bytes), range, T0 + 1e9);
  }
  const states = (lines: DotLine[]) => lines.map((l) => `${(l.at - T0) / 1000}:${l.state}`);

  test("only whole lines, then only what was appended", () => {
    const reader = new DotStatusReader();
    const first = `${working(1)}\n${done(2)}\n${working(3).slice(0, 10)}`;
    expect(states(read(reader, first))).toEqual(["1:working", "2:done"]);
    expect(states(read(reader, `${working(1)}\n${done(2)}\n${working(3)}\n`))).toEqual(["3:working"]);
    expect(read(reader, `${working(1)}\n${done(2)}\n${working(3)}\n`)).toEqual([]);
  });

  test("the first read takes at most the last 256 KB and drops the partial first line", () => {
    const filler = `${JSON.stringify({ at: localIso(0), state: "working", text: "x".repeat(100) })}\n`;
    const file = filler.repeat(Math.ceil((DOT_STATUS_FIRST_BYTES * 2) / filler.length)) + `${done(5)}\n`;
    const reader = new DotStatusReader();
    const range = reader.range(enc(file));
    expect(range?.start).toBe(enc(file) - DOT_STATUS_FIRST_BYTES);
    const lines = read(new DotStatusReader(), file);
    expect(lines[lines.length - 1].state).toBe("done");
    expect(lines.length).toBeLessThan(DOT_STATUS_FIRST_BYTES / filler.length);
    expect(lines.every((l) => l.state === "done" || l.text === undefined)).toBe(true);
  });

  test("a first read starting inside a multibyte character still reads the next appended line", () => {
    const filler = `${JSON.stringify({ at: localIso(0), state: "done", text: "日本語の説明です" })}\n`;
    const body = filler.repeat(Math.ceil((DOT_STATUS_FIRST_BYTES * 2) / enc(filler)));
    // Pads that put the first read's start on a continuation byte (inside a three-byte character)
    const pads = Array.from({ length: enc(filler) }, (_, pad) => pad).filter((pad) => {
      const bytes = new TextEncoder().encode(`${body}${"x".repeat(pad)}\n`);
      return (bytes[bytes.length - DOT_STATUS_FIRST_BYTES] & 0xc0) === 0x80;
    });
    expect(pads.length).toBeGreaterThan(0);
    for (const pad of pads.slice(0, 3)) {
      const head = `${body}${"x".repeat(pad)}\n`;
      const reader = new DotStatusReader();
      read(reader, head);
      expect(states(read(reader, `${head}${done(9)}\n`))).toEqual(["9:done"]);
    }
  });

  test("a file cut shorter applies no line twice", () => {
    const reader = new DotStatusReader();
    read(reader, `${working(1)}\n${done(2)}\n${working(3)}\n${done(4)}\n`);
    expect(states(read(reader, `${working(3)}\n${done(4)}\n${working(5)}\n`))).toEqual(["5:working"]);
  });

  test("a file replaced with other lines: only those after the last line taken", () => {
    const reader = new DotStatusReader();
    read(reader, `${working(1)}\n${done(4)}\n`);
    expect(states(read(reader, `${working(2)}\n${working(6)}\n`))).toEqual(["6:working"]);
  });

  test("a missing or empty file gives nothing", () => {
    expect(read(new DotStatusReader(), "")).toEqual([]);
  });
});
