import { describe, expect, test } from "bun:test";
import {
  addTypedRows,
  applyAnswer,
  applySentAnswer,
  cutKept,
  EMPTY_KEPT,
  isSentStale,
  linkCandidatesOf,
  markDone,
  MAX_ROWS,
  orderRequests,
  parseKeptRequests,
  removeRow,
  requestState,
  sentAsk,
  sentRetryAt,
  turnAsk,
  typedOnlyRows,
  typedRowText,
  type RequestRow,
  type RequestsKept,
} from "@/lib/requests";
import {
  parseRequestsAnswer,
  parseSentRequestsAnswer,
  requestsPayload,
  sentRequestsPayload,
  type RequestsAnswer,
  type SentRequestsAnswer,
} from "@/lib/requests-judge";
import type { SessionView } from "@/lib/session-types";

const view = (id: string, over: Partial<SessionView> = {}): SessionView => ({
  id,
  project: id,
  slug: id,
  state: "done",
  sinceMs: 60_000,
  ...over,
});
const row = (over: Partial<RequestRow> & Pick<RequestRow, "id">): RequestRow => ({
  viewId: "a",
  session: "a",
  text: over.id,
  ai: "open",
  at: 1,
  links: [],
  ...over,
});
const kept = (rows: RequestRow[], seenUntil: Record<string, number> = {}): RequestsKept => ({ ...EMPTY_KEPT, rows, seenUntil });
const answer = (over: Partial<RequestsAnswer> = {}): RequestsAnswer => ({ added: [], updates: [], links: [], ...over });

describe("typed rows", () => {
  test("first line with text, image marks dropped, whitespace collapsed", () => {
    expect(typedRowText("\n[Image #1]  fix   the login\nmore")).toBe("fix the login");
  });
  test("one row per message after seenUntil; a removed one isn't brought back; not added twice", () => {
    let k = kept([], { a: 10 });
    k = addTypedRows(k, "a", "app-a", [
      { at: 5, text: "old" },
      { at: 20, text: "new one" },
      { at: 30, text: "removed" },
    ]);
    k = removeRow(k, "t:a:30");
    k = addTypedRows(k, "a", "app-a", [
      { at: 20, text: "new one" },
      { at: 30, text: "removed" },
    ]);
    expect(k.rows.map((r) => [r.text, r.ai])).toEqual([["new one", "typed"]]);
  });
});

describe("turnAsk", () => {
  const typed = [
    { at: 10, text: "first" },
    { at: 20, text: "second" },
  ];
  test("nothing to ask without messages or open requests", () => {
    expect(turnAsk(kept([], { a: 30 }), "a", 40, typed, [], [])).toBeUndefined();
  });
  test("asked with open requests alone (a turn started by another session's report)", () => {
    const ask = turnAsk(kept([row({ id: "x" })], { a: 30 }), "a", 40, typed, [], []);
    expect(ask?.messages).toEqual([]);
    expect(ask?.openRequests).toEqual([{ id: "r1", text: "x", closed_by_user: false }]);
    expect(ask?.requestIds.get("r1")).toBe("x");
  });
  test("messages after seenUntil up to the reply; backlog when they start before the turn's own", () => {
    const ask = turnAsk(kept([], { a: 15 }), "a", 25, typed, [{ at: 20, text: "second" }], []);
    expect(ask?.messages.map((m) => m.text)).toEqual(["second"]);
    expect(ask?.backlog).toBe(false);
    const late = turnAsk(kept([]), "a", 25, typed, [{ at: 20, text: "second" }], []);
    expect(late?.messages.map((m) => m.text)).toEqual(["first", "second"]);
    expect(late?.backlog).toBe(true);
  });
  test("done and called off ones aren't sent; the user's closed ones are, marked; the newest 8", () => {
    const rows = [
      row({ id: "done", ai: "done" }),
      row({ id: "off", ai: "called_off" }),
      row({ id: "marked", marked: true, at: 2 }),
      ...Array.from({ length: 9 }, (_, i) => row({ id: `o${i}`, at: 10 + i })),
    ];
    const ask = turnAsk(kept(rows), "a", 100, [], [], [])!;
    expect(ask.openRequests).toHaveLength(8);
    expect(ask.openRequests.map((r) => r.text)).not.toContain("done");
    expect(ask.openRequests.map((r) => r.text)).not.toContain("off");
    expect(ask.openRequests.at(-1)?.text).toBe("o8");
  });
  test("links begun after seenUntil", () => {
    const ask = turnAsk(kept([row({ id: "x" })], { a: 30 }), "a", 40, [], [], [
      { viewId: "old", name: "old", since: 20 },
      { viewId: "kid", name: "kid", since: 35, firstMessage: "build it" },
    ])!;
    expect(ask.links).toEqual([{ id: "s1", first_message: "build it" }]);
    expect(ask.linkIds.get("s1")).toEqual({ viewId: "kid", name: "kid" });
  });
});

describe("applyAnswer", () => {
  const base = () => {
    let k = kept([row({ id: "open1", text: "build the page", at: 1 })], { a: 5 });
    k = addTypedRows(k, "a", "a", [{ at: 10, text: "also fix the footer and the header" }]);
    return k;
  };
  const askOf = (k: RequestsKept, links: { viewId: string; name: string; since: number }[] = []) =>
    turnAsk(k, "a", 20, [{ at: 10, text: "also fix the footer and the header" }], [{ at: 10, text: "x" }], links)!;

  test("the stretch's typed rows are replaced by added requests; seenUntil moves; the turn is answered", () => {
    const k = base();
    const after = applyAnswer(k, {
      viewId: "a",
      session: "a",
      replyAt: 20,
      turnKey: "a:20",
      ask: askOf(k),
      answer: answer({
        added: [
          { text: "fix the footer", state: "open", reason: "" },
          { text: "fix the header", state: "done", reason: "pushed" },
        ],
      }),
    });
    expect(after.rows.map((r) => [r.text, r.ai])).toEqual([
      ["build the page", "open"],
      ["fix the footer", "open"],
      ["fix the header", "done"],
    ]);
    expect(after.seenUntil.a).toBe(20);
    expect(after.answered).toEqual(["a:20"]);
    // Shown newest first, the first one asked in a message gets the later time
    const at = (text: string) => after.rows.find((r) => r.text === text)!.at;
    expect(at("fix the footer")).toBeGreaterThan(at("fix the header"));
  });
  test("an update changes the text and state and marks it worked on; a user-marked one isn't changed", () => {
    let k = base();
    k = { ...k, rows: [...k.rows, row({ id: "mine", text: "mine", marked: true, at: 2 })] };
    const ask = askOf(k);
    const mineShort = [...ask.requestIds].find(([, id]) => id === "mine")![0];
    const openShort = [...ask.requestIds].find(([, id]) => id === "open1")![0];
    const after = applyAnswer(k, {
      viewId: "a",
      session: "a",
      replyAt: 20,
      turnKey: "a:20",
      ask,
      answer: answer({
        updates: [
          { id: openShort, state: "open", workedOn: true, text: "build the page in blue", reason: "" },
          { id: mineShort, state: "open", workedOn: true, reason: "" },
        ],
      }),
    });
    const open1 = after.rows.find((r) => r.id === "open1")!;
    expect(open1.text).toBe("build the page in blue");
    expect(open1.workedAt).toBe(20);
    expect(after.rows.find((r) => r.id === "mine")).toEqual(k.rows.find((r) => r.id === "mine"));
  });
  test("called off", () => {
    const k = base();
    const ask = askOf(k);
    const after = applyAnswer(k, {
      viewId: "a",
      session: "a",
      replyAt: 20,
      turnKey: "a:20",
      ask,
      answer: answer({ updates: [{ id: "r1", state: "called_off", workedOn: false, reason: "not needed" }] }),
    });
    expect(after.rows.find((r) => r.id === "open1")).toMatchObject({ ai: "called_off", reason: "not needed" });
  });
  test("links go where the answer says; one it leaves out goes under the turn's newest request", () => {
    const k = base();
    const ask = askOf(k, [
      { viewId: "kid1", name: "kid1", since: 12 },
      { viewId: "kid2", name: "kid2", since: 13 },
    ]);
    const after = applyAnswer(k, {
      viewId: "a",
      session: "a",
      replyAt: 20,
      turnKey: "a:20",
      ask,
      answer: answer({
        added: [
          { text: "footer", state: "open", reason: "" },
          { text: "header", state: "open", reason: "" },
        ],
        links: [{ link: "s1", request: "n0" }],
      }),
    });
    expect(after.rows.find((r) => r.text === "footer")?.links.map((l) => l.viewId)).toEqual(["kid1"]);
    expect(after.rows.find((r) => r.text === "header")?.links.map((l) => l.viewId)).toEqual(["kid2"]);
    // The kept list before isn't changed
    expect(k.rows.every((r) => r.links.length === 0)).toBe(true);
  });
  test("a removed row isn't brought back by an update", () => {
    let k = base();
    const ask = askOf(k);
    k = removeRow(k, "open1");
    const after = applyAnswer(k, {
      viewId: "a",
      session: "a",
      replyAt: 20,
      turnKey: "a:20",
      ask,
      answer: answer({ updates: [{ id: "r1", state: "open", workedOn: true, reason: "" }] }),
    });
    expect(after.rows.some((r) => r.id === "open1")).toBe(false);
  });
});

describe("requestState", () => {
  const seen = { a: 20 };
  const views = (...vs: SessionView[]) => new Map(vs.map((v) => [v.id, v]));
  test("done, called off, the user's mark", () => {
    expect(requestState(row({ id: "d", ai: "done", reason: "pushed" }), views(), new Set(), seen)).toMatchObject({
      status: "done",
      reason: { kind: "ai", text: "pushed" },
    });
    expect(requestState(row({ id: "c", ai: "called_off" }), views(), new Set(), seen).status).toBe("done");
    expect(requestState(row({ id: "m", marked: true }), views(), new Set(), seen)).toMatchObject({ status: "done", reason: { kind: "marked" } });
  });
  test("its own session decides when worked on in its latest answered turn", () => {
    const r = row({ id: "x", workedAt: 20 });
    expect(requestState(r, views(view("a", { state: "working" })), new Set(), seen).status).toBe("going");
    expect(requestState(r, views(view("a", { state: "waiting" })), new Set(), seen).status).toBe("reply");
    expect(requestState(r, views(view("a")), new Set(), seen).status).toBe("stuck");
    expect(requestState(r, views(view("a", { state: "done", continuing: true })), new Set(), seen).status).toBe("going");
  });
  test("an older open request isn't made going on by its session working on something newer", () => {
    const old = row({ id: "old", workedAt: 10 });
    expect(requestState(old, views(view("a", { state: "working" })), new Set(), seen).status).toBe("stuck");
  });
  test("a question its parent can answer isn't needs your reply", () => {
    const r = row({ id: "x", workedAt: 20 });
    const waitingOnParent = view("a", { state: "waiting", parentTakesOver: true, wrapUpAsk: true });
    expect(requestState(r, views(waitingOnParent), new Set(), seen).status).not.toBe("reply");
  });
  test("handed-to sessions: any waiting makes it needs your reply, else any working makes it going on", () => {
    const r = row({ id: "x", workedAt: 10, links: [{ viewId: "k1", name: "k1" }, { viewId: "k2", name: "k2" }] });
    const both = (s1: SessionView["state"], s2: SessionView["state"]) =>
      requestState(r, views(view("a"), view("k1", { state: s1 }), view("k2", { state: s2 })), new Set(), seen);
    expect(both("working", "waiting").status).toBe("reply");
    expect(both("working", "done").status).toBe("going");
    expect(both("done", "done").status).toBe("stuck");
    expect(both("working", "done").links.map((l) => l.status)).toEqual(["working", "done"]);
  });
  test("a session that ended: stuck, session ended, no jump", () => {
    const shown = requestState(row({ id: "x", workedAt: 20 }), views(), new Set(["a"]), seen);
    expect(shown).toMatchObject({ status: "stuck", reason: { kind: "ended" }, ended: true });
  });
  test("a typed row takes its session's state", () => {
    expect(requestState(row({ id: "t", ai: "typed" }), views(view("a", { state: "working" })), new Set(), {}).status).toBe("going");
  });
});

test("order: needs your reply, stuck, going on, unknown, done; newest first within each", () => {
  const s = (id: string, status: "reply" | "stuck" | "going" | "unknown" | "done", at: number) => ({
    row: row({ id, at }),
    status,
    ended: false,
    links: [],
  });
  const ordered = orderRequests([s("d", "done", 9), s("g", "going", 1), s("r1", "reply", 1), s("r2", "reply", 5), s("u", "unknown", 1), s("s", "stuck", 1)]);
  expect(ordered.map((o) => o.row.id)).toEqual(["r2", "r1", "s", "g", "u", "d"]);
});

test("without a provider: the latest row of each session has its state, the others none and after", () => {
  const k = kept([row({ id: "t1", ai: "typed", at: 1 }), row({ id: "t2", ai: "typed", at: 2 })]);
  const shown = typedOnlyRows(k, new Map([["a", view("a", { state: "waiting" })]]), new Set());
  expect(shown.map((s) => [s.row.id, s.status, s.stateless ?? false])).toEqual([
    ["t2", "reply", false],
    ["t1", "going", true],
  ]);
});

test("without a provider only a session that needs a reply or works shows its state: one that replied or ended shows none", () => {
  const k = kept([
    row({ id: "w", viewId: "working", ai: "typed", at: 1 }),
    row({ id: "d", viewId: "a", ai: "typed", at: 2 }),
    row({ id: "e", viewId: "gone", ai: "typed", at: 3 }),
  ]);
  const views = new Map([
    ["a", view("a", { state: "done" })],
    ["working", view("working", { state: "working" })],
  ]);
  const shown = typedOnlyRows(k, views, new Set(["gone"]));
  expect(shown.map((s) => [s.row.id, s.sessionState ?? "-", s.stateless ?? false, s.earlier ?? false])).toEqual([
    ["w", "working", false, false],
    ["e", "-", true, false],
    ["d", "-", true, false],
  ]);
});

test("cut by count: the oldest done ones go first", () => {
  const rows = Array.from({ length: MAX_ROWS + 2 }, (_, i) => row({ id: `r${i}`, at: i, ai: i === 5 || i === 7 ? "done" : "open" }));
  const cut = cutKept(kept(rows));
  expect(cut.rows).toHaveLength(MAX_ROWS);
  expect(cut.rows.some((r) => r.id === "r5" || r.id === "r7")).toBe(false);
  expect(cut.rows.some((r) => r.id === "r0")).toBe(true);
});

test("markDone keeps the row; removeRow takes it off and remembers the id", () => {
  const k = kept([row({ id: "x" })]);
  expect(markDone(k, "x").rows[0].marked).toBe(true);
  expect(removeRow(k, "x")).toMatchObject({ rows: [], removed: ["x"] });
});

test("the kept list as saved: broken entries are dropped one by one", () => {
  const parsed = parseKeptRequests({
    rows: [row({ id: "ok" }), { id: "broken" }],
    removed: ["a", 3],
    seenUntil: { a: 5, b: "x" },
    answered: ["a:5"],
  });
  expect(parsed.rows.map((r) => r.id)).toEqual(["ok"]);
  expect(parsed.removed).toEqual(["a"]);
  expect(parsed.seenUntil).toEqual({ a: 5 });
  expect(parseKeptRequests("nonsense")).toEqual(EMPTY_KEPT);
});

test("link candidates: on screen, not the session's own starter, since the first message sent", () => {
  const v = view("a", {
    startedAt: 100,
    peers: [
      { sessionId: "p", viewId: "p", name: "parent", active: false, startedAt: 50 },
      { sessionId: "k", viewId: "k", name: "kid", active: true, startedAt: 200 },
      { sessionId: "off", name: "offscreen", active: true, startedAt: 300 },
    ],
    linkFirstMessages: { k: { text: "build it", at: 210 } },
  });
  expect(linkCandidatesOf(v, new Map())).toEqual([{ viewId: "k", name: "kid", since: 210, firstMessage: "build it" }]);
});

describe("the answer", () => {
  test("matches the schema; unknown only with backlog", () => {
    const verdict = {
      added: [{ text: "a", state: "unknown", reason: "" }],
      updates: [{ id: "r1", state: "done", worked_on: true, text: "", reason: "pushed" }],
      links: [{ link: "s1", request: "n0" }],
    };
    expect(parseRequestsAnswer(verdict, false)?.added[0].state).toBe("open");
    expect(parseRequestsAnswer(verdict, true)?.added[0].state).toBe("unknown");
    expect(parseRequestsAnswer(verdict, true)?.updates[0]).toEqual({ id: "r1", state: "done", workedOn: true, reason: "pushed" });
    expect(parseRequestsAnswer({ added: [{ text: "a", state: "maybe" }], updates: [], links: [] }, false)).toBeUndefined();
    expect(parseRequestsAnswer({}, false)).toBeUndefined();
  });
  test("the payload keeps the newest 10 messages", () => {
    const p = requestsPayload({
      language: "en",
      backlog: true,
      userMessages: Array.from({ length: 12 }, (_, i) => `m${i}`),
      assistantText: "x",
      openRequests: [],
      links: [],
    });
    expect(p.user_messages[0]).toBe("m2");
    expect(p.user_messages).toHaveLength(10);
  });
});

describe("right after a message is sent", () => {
  const working = (over: Partial<SessionView> = {}) => view("a", { state: "working", ...over });
  const sentAnswer = (over: Partial<SentRequestsAnswer> = {}): SentRequestsAnswer => ({ added: [], updates: [], ...over });
  const typedNow = [
    { at: 5, text: "an earlier turn's message" },
    { at: 10, text: "make the header sticky and fix the footer's links, then check it on a phone" },
  ];

  test("a working session's new message is summarized before its turn ends, and shows going on", () => {
    let k = kept([], { a: 6 });
    k = addTypedRows(k, "a", "a", typedNow);
    const ask = sentAsk(k, "a", typedNow, { turnFrom: 10 })!;
    expect(ask.messages.map((m) => m.at)).toEqual([10]);
    const after = applySentAnswer(k, {
      viewId: "a",
      session: "a",
      ask,
      answer: sentAnswer({ added: [{ text: "Sticky header" }, { text: "Footer links" }, { text: "Check on a phone" }] }),
    });
    expect(after.rows.map((r) => [r.text, r.ai])).toEqual([
      ["Sticky header", "open"],
      ["Footer links", "open"],
      ["Check on a phone", "open"],
    ]);
    expect(after.summarizedUntil.a).toBe(10);
    // Shown newest first, the rows of one message read in the order asked
    expect(orderRequests(after.rows.map((r) => requestState(r, new Map(), new Set(), after.seenUntil))).map((s) => s.row.text)).toEqual([
      "Sticky header",
      "Footer links",
      "Check on a phone",
    ]);
    const views = new Map([["a", working()]]);
    expect(after.rows.map((r) => requestState(r, views, new Set(), after.seenUntil).status)).toEqual(["going", "going", "going"]);
  });

  test("a session seen for the first time: its running turn's messages are sent, the earlier ones left to the turn end", () => {
    const ask = sentAsk(EMPTY_KEPT, "a", typedNow, { turnFrom: 10 })!;
    expect(ask.messages.map((m) => m.at)).toEqual([10]);
  });

  test("nothing is sent once the session stopped, without a running turn, or after summarizedUntil", () => {
    expect(sentAsk(EMPTY_KEPT, "a", typedNow, { reply: { at: 12 }, turnFrom: 10 })).toBeUndefined();
    expect(sentAsk(EMPTY_KEPT, "a", typedNow, {})).toBeUndefined();
    expect(sentAsk({ ...EMPTY_KEPT, summarizedUntil: { a: 10 } }, "a", typedNow, { turnFrom: 10 })).toBeUndefined();
  });

  test("open requests go with ids; updates change text, call off; a marked one is untouched", () => {
    const k = kept([row({ id: "x", text: "sort by date", at: 1 }), row({ id: "m", text: "drop CSV", at: 2, marked: true })], { a: 3 });
    const msgs = [{ at: 10, text: "sort by name instead, and the CSV one, stop it" }];
    const withTyped = addTypedRows(k, "a", "a", msgs);
    const ask = sentAsk(withTyped, "a", msgs, { turnFrom: 10 })!;
    expect(ask.openRequests.map((r) => [r.id, r.text, r.closed_by_user])).toEqual([
      ["r1", "sort by date", false],
      ["r2", "drop CSV", true],
    ]);
    const after = applySentAnswer(withTyped, {
      viewId: "a",
      session: "a",
      ask,
      answer: sentAnswer({
        updates: [
          { id: "r1", state: "open", text: "sort by name", reason: "" },
          { id: "r2", state: "called_off", reason: "not needed" },
        ],
      }),
    });
    expect(after.rows.map((r) => [r.id, r.text, r.ai, r.askedAt])).toEqual([
      ["x", "sort by name", "open", 10],
      ["m", "drop CSV", "open", undefined],
    ]);
  });

  test("stale: an answer after the turn end already answered those messages changes nothing", () => {
    const k = addTypedRows(kept([], { a: 6 }), "a", "a", typedNow);
    const ask = sentAsk(k, "a", typedNow, { turnFrom: 10 })!;
    const answered = { ...k, seenUntil: { a: 20 } };
    expect(isSentStale(answered, "a", ask)).toBe(true);
    expect(applySentAnswer(answered, { viewId: "a", session: "a", ask, answer: sentAnswer({ added: [{ text: "x" }] }) })).toBe(answered);
  });

  test("the turn end after it: a summarized message isn't sent again; a row asked in the turn is worked on by it", () => {
    let k = addTypedRows(kept([], { a: 6 }), "a", "a", typedNow);
    k = applySentAnswer(k, {
      viewId: "a",
      session: "a",
      ask: sentAsk(k, "a", typedNow, { turnFrom: 10 })!,
      answer: sentAnswer({ added: [{ text: "Sticky header" }, { text: "Footer links" }] }),
    });
    const ask = turnAsk(k, "a", 30, typedNow, [typedNow[1]], [])!;
    expect(ask.messages).toEqual([]);
    expect(ask.openRequests.map((r) => r.text).sort()).toEqual(["Footer links", "Sticky header"]);
    const sticky = ask.openRequests.find((r) => r.text === "Sticky header")!.id;
    const after = applyAnswer(k, {
      viewId: "a",
      session: "a",
      replyAt: 30,
      turnKey: "a:30",
      ask,
      answer: answer({ updates: [{ id: sticky, state: "done", workedOn: true, reason: "pushed" }] }),
    });
    expect(after.rows.map((r) => [r.text, r.ai, r.workedAt])).toEqual([
      ["Sticky header", "done", 30],
      ["Footer links", "open", 30],
    ]);
    const views = new Map([["a", working()]]);
    expect(requestState(after.rows[1], views, new Set(), after.seenUntil).status).toBe("going");
  });

  test("retries: 30 s and 2 min after the 1st and 2nd failure, then none", () => {
    expect(sentRetryAt(1, 1_000)).toBe(31_000);
    expect(sentRetryAt(2, 1_000)).toBe(121_000);
    expect(sentRetryAt(3, 1_000)).toBeUndefined();
  });

  test("the answer: added text only; updates open or called off", () => {
    expect(
      parseSentRequestsAnswer({ added: [{ text: " a " }], updates: [{ id: "r1", state: "called_off", text: "", reason: "no" }] }),
    ).toEqual({ added: [{ text: "a" }], updates: [{ id: "r1", state: "called_off", reason: "no" }] });
    expect(parseSentRequestsAnswer({ added: [], updates: [{ id: "r1", state: "done" }] })).toBeUndefined();
    expect(parseSentRequestsAnswer({ added: [{ text: "" }], updates: [] })).toBeUndefined();
    expect(sentRequestsPayload({ language: "en", userMessages: ["m"], openRequests: [] })).toEqual({
      language: "en",
      user_messages: ["m"],
      open_requests: [],
    });
  });

  test("kept: summarizedUntil and askedAt survive a reload", () => {
    const parsed = parseKeptRequests({
      rows: [row({ id: "x", askedAt: 7 })],
      removed: [],
      seenUntil: {},
      summarizedUntil: { a: 7, b: "x" },
      answered: [],
    });
    expect(parsed.summarizedUntil).toEqual({ a: 7 });
    expect(parsed.rows[0].askedAt).toBe(7);
  });
});
