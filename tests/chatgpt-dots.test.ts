// ChatGPT dots read from the ChatGPT desktop app's log (docs/design/chatgpt-dots.md). The fixture is an excerpt of a real
// log (ChatGPT app with Codex framework 159.0.8154.108) with every id made up; the other lines are built in the same shape
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  DOT_NAME,
  DOT_QUIET_WAIT_MS,
  DotLaunch,
  applyDotLine,
  dayFoldersSince,
  dotTail,
  newDotRoom,
  parseDotLine,
  pidOfLogFile,
  type DotRoom,
} from "../src/lib/chatgpt-dots.ts";
import { completeLines } from "../src/lib/complete-lines.ts";
import { deriveState } from "../src/lib/bird-state.ts";
import { deriveSessionEvents } from "../src/lib/session-events.ts";
import { spokenReplyOf } from "../src/lib/turn-verdict.ts";
import type { BirdState, SessionEvent } from "../src/lib/session-types.ts";

const ROOM_A = "0123456789abcdef0123456789abcdef";
const ROOM_B = "fedcba9876543210fedcba9876543210";
const T0 = Date.parse("2026-12-17T05:00:00.000Z");
const iso = (s: number) => new Date(T0 + s * 1000).toISOString();

/** A log line in the shape of the app's (fields in its order, values made up) */
function logLine(
  s: number,
  stage: string,
  outcome: string,
  opts: { room?: string; kind?: string; messageId?: string; focused?: boolean } = {},
): string {
  const { room = ROOM_A, kind = "dot", messageId = "undefined", focused = true } = opts;
  return (
    `${iso(s)} info [electron-message-handler] Orbit messaging stage clientRequestId=undefined clientTimestampMs=${T0 + s * 1000} ` +
    `documentVisible=true durationMs=undefined entryPoint=undefined event=orbit.messaging.stage failureStage=undefined ` +
    `inputTextCharacters=undefined isRetry=undefined measurement=instant measurementId=undefined messageId=${messageId} ` +
    `metadataKinds=undefined observationInterrupted=undefined outcome=${outcome} rendererWebContentsId=1 ` +
    `rendererWindowAppearance=primary rendererWindowFocused=${focused} rendererWindowId=1 rendererWindowVisible=true ` +
    `replyTextCharacters=undefined replyToMessageId=undefined responseType=undefined roomId=${room} roomKind=${kind} ` +
    `serverRequestId=undefined sessionActive=true stage=${stage} surface=orbit traceId=undefined`
  );
}
let nextMessage = 0;
const send = (s: number, room = ROOM_A) => logLine(s, "client.send", "started", { room });
const echo = (s: number, room = ROOM_A) => logLine(s, "client.pubsub_received", "success", { room });
const dot = (s: number, room = ROOM_A) =>
  logLine(s, "client.pubsub_received", "unmatched", { room, messageId: `m~${room}~CalpicoMessage~Sentinel_${nextMessage++}` });
const timeouts = (s: number) => [logLine(s, "client.round_trip", "timeout"), logLine(s, "client.first_response", "timeout")];
const fetches = (s: number) => [logLine(s, "client.history_fetch", "started"), logLine(s, "client.room_fetch", "success")];
/** The app fetching the room while its window is not in front (focused false), or in front */
const refetch = (s: number, focused = false, room = ROOM_A) => logLine(s, "client.room_fetch", "started", { room, focused });
const transport = (s: number, what: "closed" | "opened") =>
  `${iso(s)} ${what === "closed" ? "warning" : "info"} [electron-message-handler] chatgpt_pubsub_transport_${what} ` +
  `rendererWindowFocused=false rendererWindowVisible=true topicCount=6 windowFocused=false`;
const resubscribe = (s: number, room = ROOM_A) =>
  `${iso(s)} info [electron-message-handler] chatgpt_pubsub_topic_subscribed catchupCount=0 hadPreviousOffset=false ` +
  `recovered=false rendererWebContentsId=1 rendererWindowAppearance=primary rendererWindowFocused=false rendererWindowId=1 ` +
  `rendererWindowVisible=true topicId=calpico-room-live:${room}`;

/** The app handing a message to its notifications (the array as the app writes it, no spaces) */
const notice = (s: number, room: string, messageId: string) =>
  `${iso(s)} info [notifications-service] [desktop-notifications] forward show kind=agent-message ` +
  `notificationId=orbit-message-["d0bc5a9f-0000-0000-0000-000000000000","user-x","${room}","${messageId}"]`;

function roomsOf(lines: string[]): Map<string, DotRoom> {
  const launch = new DotLaunch();
  launch.feed([{ path: "a.log", text: `${lines.join("\n")}\n`, start: 0 }]);
  return launch.rooms;
}

/** The bird's state and the events of room after lines, at now (seconds from T0); read from T0 unless readFrom given */
function birdAfter(lines: string[], nowS: number, room = ROOM_A, readFromS = -1e6) {
  const r = roomsOf(lines).get(room);
  if (!r) throw new Error("no room");
  const tail = dotTail(r, T0 + readFromS * 1000);
  const now = T0 + nowS * 1000;
  const state: BirdState = deriveState(tail, now - (tail.lastEventAt ?? now), false);
  const events = deriveSessionEvents(tail, "dot", DOT_NAME, [], new Map(), undefined, now).map((e) => e.type);
  return { state, events, tail, reply: spokenReplyOf(tail.events) };
}

describe("reading the lines", () => {
  test("the real excerpt: one send, the user's echo ignored, then two dot messages in the same second", () => {
    const lines = readFileSync(new URL("./fixtures/chatgpt-dot-lines.txt", import.meta.url), "utf8").split("\n");
    const parsed = lines.map(parseDotLine).filter((l) => l !== undefined);
    expect(parsed.map((l) => [new Date(l.at).toISOString(), l.kind])).toEqual([
      ["2026-12-17T05:18:01.777Z", "send"],
      ["2026-12-17T05:18:05.575Z", "dot"],
      ["2026-12-17T05:18:05.676Z", "dot"],
    ]);
    expect(new Set(parsed.map((l) => l.roomId))).toEqual(new Set([ROOM_A]));
  });

  test.each([
    ["the user's echo", echo(0)],
    ["round_trip timeout", timeouts(0)[0]],
    ["first_response timeout", timeouts(0)[1]],
    ["history_fetch", fetches(0)[0]],
    ["room_fetch", fetches(0)[1]],
    ["another room kind", logLine(0, "client.send", "started", { kind: "group" })],
    ["no room kind (another version)", send(0).replace(" roomKind=dot", "")],
    ["another stage name (another version)", logLine(0, "client.message_send", "started")],
    ["a room id that isn't 32 hex", send(0, "abc")],
    ["no time at the start", send(0).slice(25)],
    ["a time that doesn't parse", send(0).replace(/^\S+/, "2026-13-45T99:99:99.000Z")],
    ["an empty line", ""],
    ["another app line", `${iso(0)} info [orbit-messaging] Orbit messaging stage event=orbit.messaging.stage stage=host.auth`],
  ])("%s gives nothing", (_, line) => {
    expect(parseDotLine(line)).toBeUndefined();
  });

  test("lines that aren't messages don't move the last write", () => {
    const { tail } = birdAfter([send(0), echo(1), dot(4), ...timeouts(300), ...fetches(400)], 500);
    expect(tail.lastEventAt).toBe(T0 + 4000);
  });

  test("a notice line gives its room and message id", () => {
    expect(parseDotLine(notice(0, ROOM_A, "m~x~CalpicoMessage~Sentinel_1"))).toEqual({
      at: T0,
      roomId: ROOM_A,
      kind: "notice",
      messageId: "m~x~CalpicoMessage~Sentinel_1",
    });
    expect(parseDotLine(notice(0, "abc", "m1"))).toBeUndefined();
    expect(parseDotLine(notice(0, ROOM_A, "m1").replace("forward show", "show notification"))).toBeUndefined();
    expect(parseDotLine(notice(0, ROOM_A, "m1").replace('"]', '"'))).toBeUndefined();
  });

  test("a notice with the message's own line counts once", () => {
    const own = logLine(60, "client.pubsub_received", "unmatched", { messageId: "both" });
    expect(birdAfter([send(0), dot(4), own, notice(60.1, ROOM_A, "both")], 61).events).toEqual(["started", "done"]);
    expect(birdAfter([send(0), dot(4), notice(59.9, ROOM_A, "both"), own], 61).events).toEqual(["started", "done"]);
  });

  test("a notice alone is a dot message (no unmatched line, window in front or not)", () => {
    expect(birdAfter([send(0), dot(4), notice(60, ROOM_A, "n1")], 61).events).toEqual(["started", "done"]);
  });

  test("a notice right after the live connection reopened, whose refetch is dropped, still counts", () => {
    const lines = [send(0), dot(4), transport(100, "closed"), notice(101.5, ROOM_A, "n1"), refetch(101.6)];
    const more = [...lines, transport(108.8, "opened"), notice(118.5, ROOM_A, "n2"), refetch(118.6)];
    expect(birdAfter(lines, 104).events).toEqual(["started", "done"]);
    expect(birdAfter(more, 121).events).toEqual(["started", "done", "done"]);
  });

  test("a refetch next to a notice is part of it", () => {
    expect(birdAfter([send(0), dot(4), notice(60, ROOM_A, "n1"), refetch(60.1)], 63).events).toEqual(["started", "done"]);
  });

  test("a dot line with its room fields at the end of the line still lets a notice of the room count", () => {
    const moved = (line: string) => `${line.replace(` roomId=${ROOM_A} roomKind=dot`, "")} roomId=${ROOM_A} roomKind=dot`;
    expect(birdAfter([moved(send(0)), moved(dot(4)), notice(60, ROOM_A, "n1")], 61).events).toEqual(["started", "done"]);
  });

  test("a notice for a room with no dot line gives nothing", () => {
    expect(roomsOf([send(0), dot(4), notice(60, ROOM_B, "n1")]).has(ROOM_B)).toBe(false);
  });

  test("a dot message delivered twice counts once", () => {
    const twice = logLine(4, "client.pubsub_received", "unmatched", { messageId: "same" });
    const again = logLine(5, "client.pubsub_received", "unmatched", { messageId: "same" });
    expect(birdAfter([send(0), twice, again], 6).state).toBe("working");
  });
});

describe("the bird's state, from the order of messages", () => {
  const cases: [string, string[], number, BirdState, SessionEvent["type"][]][] = [
    ["send → working", [send(0)], 1, "working", ["started"]],
    ["the first answer keeps it working", [send(0), echo(1), dot(4)], 30, "working", ["started"]],
    ["the next dot message with no send → done", [send(0), echo(1), dot(4), dot(60)], 61, "done", ["started", "done"]],
    ["done at once, not after 6 seconds", [send(0), dot(4), dot(60)], 60.5, "done", ["started", "done"]],
    ["each further message is done again", [send(0), dot(4), dot(60), dot(120)], 121, "done", ["started", "done", "done"]],
    ["a send after done → working", [send(0), dot(4), dot(60), send(100)], 101, "working", ["started", "done", "started"]],
    ["the first answer after a new send keeps it working", [send(0), dot(4), dot(60), send(100), dot(103)], 110, "working", ["started", "done", "started"]],
    ["quiet 9:59 after the first answer → still working", [send(0), dot(4)], 4 + 599, "working", ["started"]],
    ["quiet 10 minutes after the first answer → needs reply", [send(0), dot(4)], 4 + 600, "waiting", ["started"]],
    ["a send never answered → working", [send(0)], 599, "working", ["started"]],
    ["a send never answered, 10 minutes → needs reply", [send(0)], 600, "waiting", ["started"]],
    ["the user's echo doesn't count as an answer", [send(0), echo(1)], 600, "waiting", ["started"]],
    ["the timeout lines say nothing", [send(0), dot(4), ...timeouts(300)], 4 + 600, "waiting", ["started"]],
    ["a dot message before any send → done", [dot(0)], 1, "done", ["done"]],
    ["two dot messages in the same second right after a send: working, then done", [send(0), echo(0.7), dot(3.8), dot(3.9)], 4, "done", ["started", "done"]],
    ["done turns to dozing after 5 minutes", [send(0), dot(4), dot(60)], 60 + 300, "dozing", ["started", "done"]],
    ["needs reply ends with the next message", [send(0), dot(4), dot(700)], 701, "done", ["started", "done"]],
  ];
  test.each(cases)("%s", (_, lines, nowS, state, events) => {
    const got = birdAfter(lines, nowS);
    expect(got.state).toBe(state);
    expect(got.events).toEqual(events);
  });

  test("the first of two dot messages in the same second leaves it working", () => {
    expect(birdAfter([send(0), dot(3.8)], 3.85).state).toBe("working");
  });

  test("needs reply makes no event, and only while sent or answered", () => {
    expect(birdAfter([send(0), dot(4)], 4 + 600).tail.waitsWhenQuietMs).toBe(DOT_QUIET_WAIT_MS);
    expect(birdAfter([send(0), dot(4), dot(60)], 61).tail.waitsWhenQuietMs).toBeUndefined();
  });

  test("no text: no reply for a bubble, verdict or summary, and the done has no text to summarize", () => {
    const r = roomsOf([send(0), dot(4), dot(60)]).get(ROOM_A)!;
    const tail = dotTail(r, 0);
    expect(spokenReplyOf(tail.events)).toBeUndefined();
    const done = deriveSessionEvents(tail, "dot", DOT_NAME, [], new Map(), undefined, T0 + 61_000).find((e) => e.type === "done");
    expect(done?.assistantText).toBeUndefined();
    expect(tail.events.filter((e) => e.kind === "user").every((e) => e.text === undefined)).toBe(true);
  });

  test("named ChatGPT dot, with no folder", () => {
    const { tail } = birdAfter([send(0)], 1);
    expect(tail.name).toBe("ChatGPT dot");
    expect(tail.cwd).toBeUndefined();
  });
});

describe("a dot message the live connection didn't deliver", () => {
  // The shape seen on 2026-12-17: send, the dot's first answer, the live topic reconnected, then the app fetched the
  // room with its window not in front, which brought the dot's next message (no pubsub_received line for it)
  test("a refetch with the window not in front, alone, is the dot's next message: done", () => {
    const lines = [send(0), echo(1), dot(3), refetch(3), resubscribe(27), resubscribe(330), refetch(350)];
    expect(birdAfter(lines, 360)).toMatchObject({ state: "done", events: ["started", "done"] });
    expect(birdAfter(lines, 360).tail.lastEventAt).toBe(T0 + 350_000);
  });

  test.each([
    ["the fetch of a message over the live connection", [send(0), dot(3), refetch(3), dot(60), refetch(61)], 2],
    ["the fetch on reconnecting", [send(0), dot(3), resubscribe(60), refetch(61)], 1],
    ["a fetch with the window in front (the user browsing)", [send(0), dot(3), refetch(60, true)], 1],
    ["a fetch of another room", [send(0), dot(3), refetch(60, false, ROOM_B)], 1],
    ["a fetch as the whole live connection closes", [send(0), dot(3), transport(60, "closed"), refetch(60)], 1],
    ["a fetch up to 10 s after it opens again", [send(0), dot(3), transport(60, "opened"), refetch(69)], 1],
    ["a fetch while the page isn't shown", [send(0), dot(3), refetch(60).replace("documentVisible=true", "documentVisible=false")], 1],
    ["the second of two fetches 2 ms apart (counted once)", [send(0), dot(3), refetch(60), refetch(60.002)], 2],
  ])("%s is not a message of its own", (_, lines, dotMessages) => {
    const room = roomsOf(lines).get(ROOM_A);
    expect(room?.events.filter((e) => e.kind !== "user").length).toBe(dotMessages);
  });

  test("a refetch is held until the lines around it are known, also across polls", () => {
    const launch = new DotLaunch();
    const first = [send(0), dot(3), refetch(60)];
    const firstText = `${first.join("\n")}\n`;
    launch.feed([{ path: "a.log", text: firstText, start: 0 }], T0 + 60_500);
    // Not applied yet: the live message of the same moment may come in the next poll
    expect(launch.rooms.get(ROOM_A)?.events.length).toBe(2);
    launch.feed([{ path: "a.log", text: `${dot(60)}\n`, start: Buffer.byteLength(firstText) }], T0 + 70_000);
    expect(launch.rooms.get(ROOM_A)?.events.map((e) => e.kind)).toEqual(["user", "tool_result", "assistant_text"]);
  });

  test("a fetch 10 s after the connection opened, read in a later poll, still sees it (no done)", () => {
    const launch = new DotLaunch();
    const first = [send(0), dot(3), transport(60, "opened")];
    const firstText = `${first.join("\n")}\n`;
    launch.feed([{ path: "a.log", text: firstText, start: 0 }], T0 + 65_000);
    launch.feed([{ path: "a.log", text: `${refetch(68)}\n`, start: Buffer.byteLength(firstText) }], T0 + 80_000);
    expect(launch.rooms.get(ROOM_A)?.events.map((e) => e.kind)).toEqual(["user", "tool_result"]);
  });

  test("a held refetch with nothing around it is applied once the pairing time has passed", () => {
    const launch = new DotLaunch();
    launch.feed([{ path: "a.log", text: `${[send(0), dot(3), refetch(60)].join("\n")}\n`, start: 0 }], T0 + 60_500);
    launch.feed([], T0 + 63_000);
    expect(launch.rooms.get(ROOM_A)?.events.map((e) => e.kind)).toEqual(["user", "tool_result", "assistant_text"]);
  });
});

describe("two dots in one log", () => {
  test("interleaved lines give each its own state", () => {
    const lines = [send(0, ROOM_A), send(1, ROOM_B), dot(3, ROOM_A), dot(4, ROOM_B), dot(30, ROOM_B)];
    expect(birdAfter(lines, 31, ROOM_A).state).toBe("working");
    expect(birdAfter(lines, 31, ROOM_B).state).toBe("done");
    expect([...roomsOf(lines).keys()].sort()).toEqual([ROOM_A, ROOM_B].sort());
  });
});

describe("lines from before Tomarigi started", () => {
  test("give the state but no event; lines after it give events", () => {
    const lines = [send(0), dot(4), dot(60)];
    const before = birdAfter(lines, 61, ROOM_A, 100);
    expect(before.state).toBe("done");
    expect(before.events).toEqual([]);
    const across = birdAfter([...lines, send(200), dot(204), dot(260)], 261, ROOM_A, 100);
    expect(across.state).toBe("done");
    expect(across.events).toEqual(["started", "done"]);
  });

  test("a dot left quiet before the start still goes to needs reply", () => {
    expect(birdAfter([send(0), dot(4)], 700, ROOM_A, 100).state).toBe("waiting");
  });
});

describe("a launch's log read over files and polls", () => {
  const lines = [send(0), echo(1), dot(4), ...timeouts(10), dot(60), send(100), dot(103)];
  const oneRead = () => roomsOf(lines).get(ROOM_A)!.events;

  test("split over two files and read in polls with a partial last line: the same history", () => {
    const fileA = `${[lines[0], lines[3], lines[5]].join("\n")}\n`;
    const fileB = `${[lines[1], lines[2], lines[4], lines[6], lines[7]].join("\n")}\n`;
    const launch = new DotLaunch();
    const cut = (text: string, bytes: number) => text.slice(0, bytes);
    // First poll: each file read up to the middle of a line
    const aCut = fileA.indexOf("\n") + 40;
    const bCut = fileB.indexOf("\n", fileB.indexOf("\n") + 1) + 40;
    launch.feed([
      { path: "a.log", text: cut(fileA, aCut), start: 0 },
      { path: "b.log", text: cut(fileB, bCut), start: 0 },
    ]);
    // Second poll: the rest, from the offsets reached
    const aAt = launch.offsets.get("a.log")!;
    const bAt = launch.offsets.get("b.log")!;
    launch.feed([
      { path: "a.log", text: fileA.slice(aAt), start: aAt },
      { path: "b.log", text: fileB.slice(bAt), start: bAt },
    ]);
    expect(launch.rooms.get(ROOM_A)!.events).toEqual(oneRead());
    expect(launch.offsets.get("a.log")).toBe(new TextEncoder().encode(fileA).length);
  });

  test("offsets count bytes, not characters", () => {
    const text = "あ\nb\nc";
    expect(completeLines(text, 10)).toEqual({ lines: ["あ", "b"], end: 10 + 3 + 1 + 1 + 1 });
    expect(completeLines("partial", 5)).toEqual({ lines: [], end: 5 });
  });

  test("reset forgets offsets and rooms (a replaced file is read again)", () => {
    const launch = new DotLaunch();
    launch.feed([{ path: "a.log", text: `${lines.join("\n")}\n`, start: 0 }]);
    launch.reset();
    expect(launch.offsets.size).toBe(0);
    expect(launch.rooms.size).toBe(0);
  });

  test("only the last 50 events are kept, the state still from all", () => {
    const room = newDotRoom();
    for (let i = 0; i < 60; i++) applyDotLine(room, parseDotLine(send(i * 10))!);
    applyDotLine(room, parseDotLine(dot(700))!);
    expect(room.events.length).toBe(50);
    expect(room.phase).toBe("answered");
  });
});

describe("listing the log files", () => {
  test.each([
    ["codex-desktop-00000000-0000-4000-8000-000000000000-4688-t0-i1-041613-0.log", 4688],
    ["codex-desktop-00000000-0000-4000-8000-000000000000-5217-t0-i1-041616-0.log", 5217],
    ["codex-desktop-00000000-0000-4000-8000-000000000000-4688-t8-i1-054207-0.log", 4688],
    ["codex-desktop-00000000-0000-4000-8000-000000000000-4688-t0-i1-041613-0.log.bak", undefined],
    ["something-else.log", undefined],
  ])("%s → pid %p", (name, pid) => {
    expect(pidOfLogFile(name)).toBe(pid);
  });

  test("day folders from the day before the launch through today", () => {
    const local = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();
    expect(dayFoldersSince(local(2026, 12, 17, 13), local(2026, 12, 17, 15))).toEqual([
      ["2026", "12", "16"],
      ["2026", "12", "17"],
    ]);
    expect(dayFoldersSince(local(2026, 12, 30), local(2027, 1, 2))).toEqual([
      ["2026", "12", "29"],
      ["2026", "12", "30"],
      ["2026", "12", "31"],
      ["2027", "01", "01"],
      ["2027", "01", "02"],
    ]);
  });

  test("a start that can't be right (the epoch) walks at most 60 days back", () => {
    expect(dayFoldersSince(0, new Date(2026, 11, 17, 12).getTime()).length).toBeLessThanOrEqual(62);
  });
});
