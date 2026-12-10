import { describe, expect, test } from "bun:test";
import {
  addTypedRows,
  applyAnswer,
  applySentAnswer,
  cutKept,
  dropChildBriefRows,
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
  applyProgress,
  finishProgressAsk,
  linkFinishes,
  markProgressEvent,
  movedToAnother,
  progressAsk,
  takeProgressAsk,
  type ProgressState,
  sentRetryAt,
  sessionsAskedInTurn,
  shownRequests,
  turnAsk,
  typedOnlyRows,
  typedRowText,
  type RequestRow,
  type RequestsKept,
} from "@/lib/requests";
import {
  foldFollows,
  parseRequestsAnswer,
  parseSentRequestsAnswer,
  requestsPayload,
  requestsTaskFor,
  sentRequestsPayload,
  sentRequestsTaskFor,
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
const answer = (over: Partial<RequestsAnswer> = {}): RequestsAnswer => ({ added: [], updates: [], links: [], folded: 0, ...over });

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
    expect(ask?.requests).toEqual([{ id: "r1", text: "x", state: "open", closed_by_user: false, reply: "" }]);
    expect(ask?.requestIds.get("r1")).toBe("x");
  });
  test("closed requests alone are no reason to ask", () => {
    expect(turnAsk(kept([row({ id: "d", ai: "done" })], { a: 30 }), "a", 40, typed, [], [])).toBeUndefined();
  });
  test("messages after seenUntil up to the reply; backlog when they start before the turn's own", () => {
    const ask = turnAsk(kept([], { a: 15 }), "a", 25, typed, [{ at: 20, text: "second" }], []);
    expect(ask?.messages.map((m) => m.text)).toEqual(["second"]);
    expect(ask?.backlog).toBe(false);
    const late = turnAsk(kept([]), "a", 25, typed, [{ at: 20, text: "second" }], []);
    expect(late?.messages.map((m) => m.text)).toEqual(["first", "second"]);
    expect(late?.backlog).toBe(true);
  });
  test("the newest 8 open and the newest 4 closed are sent with their state, by when they were last asked for", () => {
    const rows = [
      row({ id: "done-old", ai: "done", at: 1 }),
      ...Array.from({ length: 3 }, (_, i) => row({ id: `d${i}`, ai: "done", at: 3 + i })),
      row({ id: "off", ai: "called_off", at: 7 }),
      row({ id: "marked", marked: true, at: 2, askedAt: 8 }),
      ...Array.from({ length: 9 }, (_, i) => row({ id: `o${i}`, at: 10 + i })),
    ];
    const ask = turnAsk(kept(rows), "a", 100, [], [], [])!;
    const texts = ask.requests.map((r) => r.text);
    expect(texts.filter((t) => /^o\d$/.test(t))).toHaveLength(8);
    expect(texts).not.toContain("o0");
    expect(texts).not.toContain("done-old");
    expect(texts).not.toContain("d0");
    expect(ask.requests.filter((r) => r.state !== "open").map((r) => [r.text, r.state, r.closed_by_user])).toEqual([
      ["d1", "done", false],
      ["d2", "done", false],
      ["off", "called_off", false],
      ["marked", "done", true],
    ]);
    expect(ask.requests.at(-1)?.text).toBe("o8");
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
          { text: "fix the footer", state: "open", reply: "" },
          { text: "fix the header", state: "done", reply: "pushed" },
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
          { id: openShort, state: "open", workedOn: true, text: "build the page in blue", reply: "" },
          { id: mineShort, state: "open", workedOn: true, reply: "" },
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
      answer: answer({ updates: [{ id: "r1", state: "called_off", workedOn: false, reply: "not needed" }] }),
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
          { text: "footer", state: "open", reply: "" },
          { text: "header", state: "open", reply: "" },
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
      answer: answer({ updates: [{ id: "r1", state: "open", workedOn: true, reply: "" }] }),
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
  test("the rows an answer marks worked on are the ones its session decides after it (workedAt and seenUntil agree)", () => {
    // One summarized right after it was sent in the turn, one the answer names as worked on, one it leaves alone, and
    // one summarized after the reply (the next turn's)
    let k = kept(
      [
        row({ id: "sent", at: 12, askedAt: 12 }),
        row({ id: "named", at: 2 }),
        row({ id: "left", at: 3 }),
        row({ id: "next", at: 25, askedAt: 25 }),
      ],
      { a: 5 },
    );
    const ask = turnAsk(k, "a", 20, [], [{ at: 10, text: "x" }], [])!;
    const short = (id: string) => [...ask.requestIds].find(([, rowId]) => rowId === id)![0];
    k = applyAnswer(k, {
      viewId: "a",
      session: "a",
      replyAt: 20,
      turnKey: "a:20",
      ask,
      answer: answer({ updates: [{ id: short("named"), state: "open", workedOn: true, reply: "" }] }),
    });
    const waiting = new Map([["a", view("a", { state: "waiting" })]]);
    const statusOf = (id: string) => requestState(k.rows.find((r) => r.id === id)!, waiting, new Set(), k.seenUntil, sessionsAskedInTurn(k)).status;
    // The next turn's row is asked in the running turn, so only it takes the session's state then
    expect(["sent", "named", "left", "next"].map(statusOf)).toEqual(["stuck", "stuck", "stuck", "reply"]);
    const withoutNext = { ...k, rows: k.rows.filter((r) => r.id !== "next") };
    const statusAfter = (id: string) =>
      requestState(withoutNext.rows.find((r) => r.id === id)!, waiting, new Set(), withoutNext.seenUntil, sessionsAskedInTurn(withoutNext)).status;
    expect(["sent", "named", "left"].map(statusAfter)).toEqual(["reply", "reply", "stuck"]);
  });
  test("a typed row takes its session's state", () => {
    expect(requestState(row({ id: "t", ai: "typed" }), views(view("a", { state: "working" })), new Set(), {}).status).toBe("going");
  });
});

describe("one session's requests told apart", () => {
  const views = (...vs: SessionView[]) => new Map(vs.map((v) => [v.id, v]));
  const working = views(view("a", { state: "working" }), view("b", { state: "working" }));
  const status = (k: RequestsKept, id: string) => shownRequests(k, working, new Set()).find((s) => s.row.id === id)?.status;
  const previous = row({ id: "prev", workedAt: 20, reason: "checked" });

  test("a row worked on in the previous turn doesn't take the session's state while the running turn is on another", () => {
    const k = kept([previous, row({ id: "now", at: 5, askedAt: 30 })], { a: 20 });
    expect(sessionsAskedInTurn(k)).toEqual(new Set(["a"]));
    expect(status(k, "prev")).toBe("stuck");
    expect(status(k, "now")).toBe("going");
  });
  test("a typed message not summarized yet already moves the session off the previous turn's row", () => {
    const k = kept([previous, row({ id: "t:a:30", ai: "typed", at: 30 })], { a: 20 });
    expect(status(k, "prev")).toBe("stuck");
    expect(status(k, "t:a:30")).toBe("going");
  });
  test("with no row asked in the running turn (a child's report started it), the previous turn's row still does", () => {
    const k = kept([previous, row({ id: "older", at: 5, askedAt: 15, workedAt: 10 })], { a: 20 });
    expect(sessionsAskedInTurn(k).size).toBe(0);
    expect(status(k, "prev")).toBe("going");
    expect(status(k, "older")).toBe("stuck");
  });
  test("another session's asked row doesn't change this session's rows", () => {
    const k = kept([previous, row({ id: "other", viewId: "b", askedAt: 30 })], { a: 20, b: 20 });
    expect(status(k, "prev")).toBe("going");
  });
  test("one turn on two requests in turn: the first finished mid-turn is done at once, the second stays going on", () => {
    // Both summarized right after sending in the running turn; the turn's text so far finished the first
    let k = kept([row({ id: "first", at: 21, askedAt: 21 }), row({ id: "second", at: 25, askedAt: 25 })], { a: 20 });
    const vs = views(view("a", { state: "working", turnText: { at: 40, text: "first is done; on the second now" } }));
    const states = new Map<string, ProgressState>();
    markProgressEvent(states, "a");
    const ask = takeProgressAsk(states, k, vs.get("a")!, false)!;
    expect(ask.requests.map((r) => r.text)).toEqual(["first", "second"]);
    k = applyProgress(k, {
      viewId: "a",
      ask,
      answer: answer({
        updates: [
          { id: "r1", state: "done", workedOn: true, reply: "first is done" },
          { id: "r2", state: "open", workedOn: true, reply: "on it" },
        ],
      }),
    });
    const shown = shownRequests(k, vs, new Set());
    expect(shown.find((s) => s.row.id === "first")).toMatchObject({ status: "done", reason: { kind: "ai", text: "first is done" } });
    expect(shown.find((s) => s.row.id === "second")?.status).toBe("going");
    expect(k.seenUntil).toEqual({ a: 20 });
  });
  test("the previous turn's row keeps its handed-to sessions' states", () => {
    const withLink = { ...previous, links: [{ viewId: "k1", name: "k1" }] };
    const k = kept([withLink, row({ id: "now", askedAt: 30 })], { a: 20 });
    const vs = views(view("a", { state: "working" }), view("k1", { state: "working" }));
    expect(shownRequests(k, vs, new Set()).find((s) => s.row.id === "prev")?.status).toBe("going");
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
      added: [{ text: "a", state: "unknown", reply: "" }],
      updates: [{ id: "r1", state: "done", worked_on: true, text: "", reply: "pushed" }],
      links: [{ link: "s1", request: "n0" }],
    };
    expect(parseRequestsAnswer(verdict, false, new Set(["r1"]))?.added[0].state).toBe("open");
    expect(parseRequestsAnswer(verdict, true, new Set(["r1"]))?.added[0].state).toBe("unknown");
    expect(parseRequestsAnswer(verdict, true, new Set(["r1"]))?.updates[0]).toEqual({ id: "r1", state: "done", workedOn: true, reply: "pushed" });
    expect(parseRequestsAnswer({ added: [{ text: "a", state: "maybe" }], updates: [], links: [] }, false, new Set(["r1"]))).toBeUndefined();
    expect(parseRequestsAnswer({}, false, new Set(["r1"]))).toBeUndefined();
  });
  test("the payload keeps the newest 10 messages", () => {
    const p = requestsPayload({
      language: "en",
      backlog: true,
      userMessages: Array.from({ length: 12 }, (_, i) => `m${i}`),
      assistantText: "x",
      requests: [],
      links: [],
    });
    expect(p.user_messages[0]).toBe("m2");
    expect(p.user_messages).toHaveLength(10);
  });
});

describe("right after a message is sent", () => {
  const working = (over: Partial<SessionView> = {}) => view("a", { state: "working", ...over });
  const sentAnswer = (over: Partial<SentRequestsAnswer> = {}): SentRequestsAnswer => ({ added: [], updates: [], folded: 0, ...over });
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

  test("a session seen for the first time: the messages before the running turn are summarized first, as unknown, then the turn's", () => {
    let k = addTypedRows(EMPTY_KEPT, "a", "a", typedNow);
    const first = sentAsk(k, "a", typedNow, { turnFrom: 10 })!;
    expect(first.backlog).toBe(true);
    expect(first.messages.map((m) => m.at)).toEqual([5]);
    k = applySentAnswer(k, { viewId: "a", session: "a", ask: first, answer: sentAnswer({ added: [{ text: "Earlier work" }] }) });
    expect(k.rows.map((r) => [r.text, r.ai])).toEqual([
      ["make the header sticky and fix the footer's links, then check it on a phone", "typed"],
      ["Earlier work", "unknown"],
    ]);
    // The next poll: the old message's typed row isn't made again, and the running turn's message goes
    k = addTypedRows(k, "a", "a", typedNow);
    const second = sentAsk(k, "a", typedNow, { turnFrom: 10 })!;
    expect(second.backlog).toBe(false);
    expect(second.messages.map((m) => m.at)).toEqual([10]);
    k = applySentAnswer(k, { viewId: "a", session: "a", ask: second, answer: sentAnswer({ added: [{ text: "Sticky header" }] }) });
    k = addTypedRows(k, "a", "a", typedNow);
    expect(k.rows.filter((r) => r.ai === "typed")).toEqual([]);
    const views = new Map([["a", working()]]);
    expect(k.rows.map((r) => [r.text, requestState(r, views, new Set(), k.seenUntil).status])).toEqual([
      ["Earlier work", "unknown"],
      ["Sticky header", "going"],
    ]);
  });

  test("a typed row replaced right after sending isn't made again by the next polls, also when the answer adds nothing", () => {
    const msgs = [
      { at: 10, text: "fix the footer" },
      { at: 20, text: "ok, go with a" },
    ];
    let k = kept([], { a: 5 });
    k = addTypedRows(k, "a", "a", msgs.slice(0, 1));
    k = applySentAnswer(k, {
      viewId: "a",
      session: "a",
      ask: sentAsk(k, "a", msgs.slice(0, 1), { turnFrom: 10 })!,
      answer: sentAnswer({ added: [{ text: "Footer" }] }),
    });
    k = addTypedRows(k, "a", "a", msgs);
    // An approval only: the answer adds nothing and updates nothing, and its typed row goes
    k = applySentAnswer(k, { viewId: "a", session: "a", ask: sentAsk(k, "a", msgs, { turnFrom: 10 })!, answer: sentAnswer() });
    for (let i = 0; i < 3; i++) k = addTypedRows(k, "a", "a", msgs);
    expect(k.rows.map((r) => [r.text, r.ai])).toEqual([["Footer", "open"]]);
    expect(sentAsk(k, "a", msgs, { turnFrom: 10 })).toBeUndefined();
  });

  test("the turn end with no message left to send leaves no typed row behind", () => {
    const msgs = [
      { at: 10, text: "fix the footer" },
      { at: 20, text: "and the header" },
    ];
    // Typed rows left by a version that made them again after the answer right after sending
    const k: RequestsKept = {
      ...kept([row({ id: "s:a:20:0", text: "Footer and header", at: 10, askedAt: 20 })], { a: 5 }),
      rows: [
        row({ id: "s:a:20:0", text: "Footer and header", at: 10, askedAt: 20 }),
        row({ id: "t:a:10", text: "fix the footer", ai: "typed", at: 10 }),
        row({ id: "t:a:20", text: "and the header", ai: "typed", at: 20 }),
      ],
      summarizedUntil: { a: 20 },
    };
    const ask = turnAsk(k, "a", 30, msgs, msgs, [])!;
    expect(ask.messages).toEqual([]);
    const after = applyAnswer(k, { viewId: "a", session: "a", replyAt: 30, turnKey: "a:30", ask, answer: answer() });
    expect(after.rows.map((r) => r.id)).toEqual(["s:a:20:0"]);
  });

  test("loading drops typed rows already answered, keeps the summarized rows and the ones not answered yet", () => {
    const saved = {
      ...EMPTY_KEPT,
      rows: [
        row({ id: "s:a:20:0", text: "Footer", at: 20, askedAt: 20 }),
        row({ id: "t:a:20", text: "fix the footer", ai: "typed", at: 20 }),
        row({ id: "t:a:3", text: "before the last turn end", ai: "typed", at: 3 }),
        row({ id: "t:a:25", text: "not answered yet", ai: "typed", at: 25 }),
        row({ id: "t:b:1", viewId: "b", text: "no provider", ai: "typed", at: 1 }),
      ],
      seenUntil: { a: 5 },
      summarizedUntil: { a: 20 },
    };
    expect(parseKeptRequests(saved).rows.map((r) => r.id)).toEqual(["s:a:20:0", "t:a:25", "t:b:1"]);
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
    expect(ask.requests.map((r) => [r.id, r.text, r.closed_by_user])).toEqual([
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

  test("a follow-up opens a done or called-off row again with its new line; on a row marked done only a new line does", () => {
    const k = kept(
      [
        row({ id: "d", text: "build the tab", ai: "done", reason: "pushed", at: 1, links: [{ viewId: "kid", name: "kid" }] }),
        row({ id: "m", text: "fix the log", at: 2, marked: true }),
        row({ id: "m2", text: "rename it", at: 3, marked: true }),
        row({ id: "c", text: "drop the cache", ai: "called_off", reason: "not needed", at: 4 }),
      ],
      { a: 5 },
    );
    const msgs = [{ at: 10, text: "the tab: summarize them too; and the log, also keep a week" }];
    const ask = sentAsk(addTypedRows(k, "a", "a", msgs), "a", msgs, { turnFrom: 10 })!;
    const id = (text: string) => ask.requests.find((r) => r.text === text)!.id;
    const after = applySentAnswer(addTypedRows(k, "a", "a", msgs), {
      viewId: "a",
      session: "a",
      ask,
      answer: sentAnswer({
        updates: [
          { id: id("build the tab"), state: "open", text: "build the tab and summarize them", reason: "" },
          { id: id("fix the log"), state: "open", text: "fix the log and keep a week", reason: "" },
          { id: id("rename it"), state: "open", reason: "" },
          { id: id("drop the cache"), state: "open", reason: "" },
        ],
      }),
    });
    const byId = new Map(after.rows.map((r) => [r.id, r]));
    expect(byId.get("d")).toMatchObject({ ai: "open", text: "build the tab and summarize them", askedAt: 10, links: [{ viewId: "kid" }] });
    expect(byId.get("d")?.reason).toBeUndefined();
    expect(byId.get("m")).toMatchObject({ ai: "open", text: "fix the log and keep a week" });
    expect(byId.get("m")?.marked).toBeUndefined();
    expect(byId.get("m2")).toMatchObject({ marked: true, text: "rename it" });
    expect(byId.get("c")).toMatchObject({ ai: "open", text: "drop the cache" });
    expect(byId.get("c")?.reason).toBeUndefined();
    // The rows a follow-up went into come first among the going-on ones
    const views = new Map([["a", working()]]);
    const order = orderRequests(after.rows.map((r) => requestState(r, views, new Set(), after.seenUntil))).map((s) => s.row.id);
    expect(order.slice(0, 3).sort()).toEqual(["c", "d", "m"]);
  });

  test("the turn end: a follow-up's new line brings the row up (askedAt), a done one opens again", () => {
    const k = kept([row({ id: "d", text: "build the tab", ai: "done", at: 1, workedAt: 4 }), row({ id: "o", text: "other", at: 3 })], { a: 5 });
    const msgs = [{ at: 8, text: "make the tab dev only" }];
    const ask = turnAsk(k, "a", 9, msgs, msgs, [])!;
    const did = ask.requests.find((r) => r.text === "build the tab")!;
    expect(did.state).toBe("done");
    const after = applyAnswer(k, {
      viewId: "a",
      session: "a",
      replyAt: 9,
      turnKey: "a:9",
      ask,
      answer: answer({ updates: [{ id: did.id, state: "open", workedOn: true, text: "build the tab, dev only", reply: "" }] }),
    });
    expect(after.rows.find((r) => r.id === "d")).toMatchObject({ ai: "open", text: "build the tab, dev only", askedAt: 8, workedAt: 9 });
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
    expect(ask.requests.map((r) => r.text).sort()).toEqual(["Footer links", "Sticky header"]);
    const sticky = ask.requests.find((r) => r.text === "Sticky header")!.id;
    const after = applyAnswer(k, {
      viewId: "a",
      session: "a",
      replyAt: 30,
      turnKey: "a:30",
      ask,
      answer: answer({ updates: [{ id: sticky, state: "done", workedOn: true, reply: "pushed" }] }),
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
      parseSentRequestsAnswer({ added: [{ text: " a " }], updates: [{ id: "r1", state: "called_off", text: "", reason: "no" }] }, new Set(["r1"])),
    ).toEqual({ added: [{ text: "a" }], updates: [{ id: "r1", state: "called_off", reason: "no" }], folded: 0 });
    expect(parseSentRequestsAnswer({ added: [], updates: [{ id: "r1", state: "done" }] }, new Set(["r1"]))).toBeUndefined();
    expect(parseSentRequestsAnswer({ added: [{ text: "" }], updates: [] }, new Set(["r1"]))).toBeUndefined();
    expect(
      sentRequestsPayload({ language: "en", earlierMessages: ["one", "two", "x".repeat(400)], userMessages: ["m"], requests: [] }),
    ).toEqual({
      language: "en",
      earlier_messages: ["two", "x".repeat(300)],
      user_messages: ["m"],
      requests: [],
    });
  });

  test("the messages the user typed just before the ones sent go with them, oldest first", () => {
    const typed = [
      { at: 3, text: "build the tab" },
      { at: 1, text: "fix the log" },
      { at: 10, text: "also summarize them" },
    ];
    const ask = sentAsk(kept([], { a: 5 }), "a", typed, { turnFrom: 10 })!;
    expect(ask.messages.map((m) => m.text)).toEqual(["also summarize them"]);
    expect(ask.earlier.map((m) => m.text)).toEqual(["fix the log", "build the tab"]);
  });

  test("a child's first prompt: the rows read from it right after sending, and after a follow-up went into them, are dropped; later ones stay", () => {
    const brief = 1_000;
    const msgs = [{ at: brief, text: "build the page, test it, and write the notes" }];
    let k = addTypedRows(kept([], { a: 500 }), "a", "a", msgs);
    k = applySentAnswer(k, {
      viewId: "a",
      session: "a",
      ask: sentAsk(k, "a", msgs, { turnFrom: brief })!,
      answer: sentAnswer({ added: [{ text: "build the page" }, { text: "write the notes" }] }),
    });
    const later = [{ at: brief + 5_000, text: "and the footer too" }];
    k = addTypedRows(k, "a", "a", later);
    const ask = sentAsk(k, "a", later, { turnFrom: brief + 5_000 })!;
    k = applySentAnswer(k, {
      viewId: "a",
      session: "a",
      ask,
      answer: sentAnswer({
        added: [{ text: "fix the footer" }],
        updates: [{ id: ask.requests.find((r) => r.text === "build the page")!.id, state: "open", text: "build the page with its footer", reason: "" }],
      }),
    });
    expect(dropChildBriefRows(k, "a", brief).rows.map((r) => r.text)).toEqual(["fix the footer"]);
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

describe("follows: an added request that continues a listed one goes into it", () => {
  const sent = new Set(["r1", "r2"]);
  test("the schema: follows is each added item's first field, one of the ids sent or none", () => {
    const requests = [
      { id: "r1", text: "a", state: "open" as const, closed_by_user: false, reply: "" },
      { id: "r2", text: "b", state: "done" as const, closed_by_user: false, reply: "" },
    ];
    const itemsOf = (task: ReturnType<typeof requestsTaskFor>) => {
      const added = task.outputFields.added;
      if (!("items" in added) || added.items.type !== "object") throw new Error("added has no object items");
      return added.items.properties;
    };
    const turn = itemsOf(requestsTaskFor(requestsPayload({ language: "en", backlog: false, userMessages: [], assistantText: "", requests, links: [] })));
    expect(Object.keys(turn)[0]).toBe("follows");
    expect(turn.follows).toMatchObject({ enum: ["r1", "r2", "none"] });
    const justSent = itemsOf(sentRequestsTaskFor(sentRequestsPayload({ language: "en", earlierMessages: [], userMessages: [], requests: [] })));
    expect(Object.keys(justSent)[0]).toBe("follows");
    expect(justSent.follows).toMatchObject({ enum: ["none"] });
    expect(parseSentRequestsAnswer({ added: [{ follows: "none", text: "x" }], updates: [] }, new Set())?.added).toEqual([{ text: "x" }]);
  });
  test("an id sent becomes that id's update with the added text; '' or an id not sent stays added", () => {
    const a = parseRequestsAnswer(
      {
        added: [
          { text: "build the tab and summarize", state: "open", reply: "summarizing now", follows: "r1" },
          { text: "move the logs", state: "done", reply: "moved", follows: "" },
          { text: "rename it", state: "open", reply: "", follows: "r9" },
        ],
        updates: [],
        links: [],
      },
      false,
      sent,
    )!;
    expect(a.added.map((x) => x.text)).toEqual(["move the logs", "rename it"]);
    expect(a.updates).toEqual([{ id: "r1", state: "open", workedOn: true, text: "build the tab and summarize", reply: "summarizing now" }]);
    expect(a.folded).toBe(1);
  });
  test("an update on the same row: the update's text and reply first, open when either is open, worked on", () => {
    const a = foldFollows(
      {
        added: [{ text: "the added part", state: "open", reply: "on it", follows: "r1" }],
        updates: [{ id: "r1", state: "done", workedOn: false, text: "the whole line", reply: "" }],
        links: [],
      },
      sent,
    );
    expect(a.updates).toEqual([{ id: "r1", state: "open", workedOn: true, text: "the whole line", reply: "on it" }]);
    const b = foldFollows(
      {
        added: [{ text: "the added part", state: "done", reply: "added it", follows: "r1" }],
        updates: [{ id: "r1", state: "called_off", workedOn: false, reply: "dropped" }],
        links: [],
      },
      sent,
    );
    expect(b.updates).toEqual([{ id: "r1", state: "called_off", workedOn: true, text: "the added part", reply: "dropped" }]);
  });
  test("two items on one row fold in order; links follow the item or its new index", () => {
    const a = foldFollows(
      {
        added: [
          { text: "new work", state: "open", reply: "", follows: "" },
          { text: "first follow-up", state: "open", reply: "x", follows: "r2" },
          { text: "second follow-up", state: "open", reply: "y", follows: "r2" },
          { text: "more new work", state: "open", reply: "", follows: "" },
        ],
        updates: [],
        links: [
          { link: "s1", request: "n1" },
          { link: "s2", request: "n3" },
          { link: "s3", request: "r1" },
        ],
      },
      sent,
    );
    expect(a.updates).toEqual([{ id: "r2", state: "open", workedOn: true, text: "first follow-up", reply: "x" }]);
    expect(a.added.map((x) => x.text)).toEqual(["new work", "more new work"]);
    expect(a.links).toEqual([
      { link: "s1", request: "r2" },
      { link: "s2", request: "n1" },
      { link: "s3", request: "r1" },
    ]);
    expect(a.folded).toBe(2);
  });
  test("right after sending: an id sent becomes an open update, the update's text first", () => {
    const a = parseSentRequestsAnswer(
      {
        added: [
          { text: "the tab, summarized", follows: "r1" },
          { text: "dev only", follows: "r2" },
          { text: "new work", follows: "" },
        ],
        updates: [{ id: "r2", state: "called_off", text: "", reason: "no" }],
      },
      sent,
    )!;
    expect(a.added).toEqual([{ text: "new work" }]);
    expect(a.updates).toEqual([
      { id: "r2", state: "open", text: "dev only", reason: "" },
      { id: "r1", state: "open", text: "the tab, summarized", reason: "" },
    ]);
    expect(a.folded).toBe(2);
  });
  test("right after sending: two items into one id keep the first text; a bad item after a folded one rejects the answer", () => {
    const two = parseSentRequestsAnswer(
      { added: [{ text: "first", follows: "r1" }, { text: "second", follows: "r1" }], updates: [] },
      sent,
    )!;
    expect(two).toEqual({ added: [], updates: [{ id: "r1", state: "open", text: "first", reason: "" }], folded: 2 });
    expect(parseSentRequestsAnswer({ added: [{ text: "first", follows: "r1" }, { text: "" }], updates: [] }, sent)).toBeUndefined();
  });
  test("a done row a follow-up went into opens again with the new text, at the turn end and right after sending", () => {
    const k = kept([row({ id: "d", text: "build the tab", ai: "done", reason: "pushed", at: 1, workedAt: 5 })], { a: 5 });
    const ask = turnAsk(k, "a", 20, [{ at: 10, text: "make it dev only" }], [{ at: 10, text: "x" }], [])!;
    const parsed = parseRequestsAnswer(
      { added: [{ text: "build the tab, dev only", state: "open", reply: "making it dev only", follows: "r1" }], updates: [], links: [] },
      false,
      new Set(ask.requests.map((r) => r.id)),
    )!;
    const after = applyAnswer(k, { viewId: "a", session: "a", replyAt: 20, turnKey: "a:20", ask, answer: parsed });
    expect(after.rows).toHaveLength(1);
    expect(after.rows[0]).toMatchObject({ id: "d", ai: "open", text: "build the tab, dev only", reason: "making it dev only", workedAt: 20 });

    const typed = [{ at: 10, text: "make it dev only" }];
    const withTyped = addTypedRows(k, "a", "a", typed);
    const sAsk = sentAsk(withTyped, "a", typed, { turnFrom: 10 })!;
    const sParsed = parseSentRequestsAnswer(
      { added: [{ text: "build the tab, dev only", follows: "r1" }], updates: [] },
      new Set(sAsk.requests.map((r) => r.id)),
    )!;
    const sAfter = applySentAnswer(withTyped, { viewId: "a", session: "a", ask: sAsk, answer: sParsed });
    expect(sAfter.rows).toHaveLength(1);
    expect(sAfter.rows[0]).toMatchObject({ id: "d", ai: "open", text: "build the tab, dev only", askedAt: 10 });
    expect(sAfter.rows[0].reason).toBeUndefined();
  });
});

describe("the latest reply on a request", () => {
  const twoOpen = () =>
    kept(
      [
        row({ id: "one", text: "fix the login", at: 1, workedAt: 5, reason: "looking into it" }),
        row({ id: "two", text: "add a language switch", at: 2, workedAt: 5, reason: "added the menu" }),
      ],
      { a: 5 },
    );
  const turn = (k: RequestsKept, updates: RequestsAnswer["updates"]) => {
    const ask = turnAsk(k, "a", 20, [], [], [])!;
    const id = (rowId: string) => [...ask.requestIds].find(([, r]) => r === rowId)![0];
    return applyAnswer(k, {
      viewId: "a",
      session: "a",
      replyAt: 20,
      turnKey: "a:20",
      ask,
      answer: answer({ updates: updates.map((u) => ({ ...u, id: id(u.id) })) }),
    });
  };
  test("an added row has its reply", () => {
    const k = addTypedRows(kept([], { a: 5 }), "a", "a", [{ at: 10, text: "fix the login" }]);
    const ask = turnAsk(k, "a", 20, [{ at: 10, text: "fix the login" }], [{ at: 10, text: "x" }], [])!;
    const after = applyAnswer(k, {
      viewId: "a",
      session: "a",
      replyAt: 20,
      turnKey: "a:20",
      ask,
      answer: answer({ added: [{ text: "fix the login", state: "open", reply: "found the cause" }] }),
    });
    expect(after.rows[0]).toMatchObject({ ai: "open", reason: "found the cause" });
  });
  test("a turn that worked on it, or closed it, replaces the line; one that didn't keeps it", () => {
    const after = turn(twoOpen(), [
      { id: "one", state: "open", workedOn: true, reply: "fixing the refresh" },
      { id: "two", state: "open", workedOn: false, reply: "not this turn" },
    ]);
    expect(after.rows.find((r) => r.id === "one")!.reason).toBe("fixing the refresh");
    expect(after.rows.find((r) => r.id === "two")!.reason).toBe("added the menu");
    const closed = turn(twoOpen(), [{ id: "two", state: "done", workedOn: false, reply: "it was already there" }]);
    expect(closed.rows.find((r) => r.id === "two")).toMatchObject({ ai: "done", reason: "it was already there" });
  });
  test("an empty reply keeps the line", () => {
    const after = turn(twoOpen(), [{ id: "one", state: "open", workedOn: true, reply: "" }]);
    expect(after.rows.find((r) => r.id === "one")!.reason).toBe("looking into it");
  });
  test("shown while going on and needs your reply, not only for stuck and done", () => {
    const r = row({ id: "x", workedAt: 20, reason: "fixing the refresh" });
    const v = (state: SessionView["state"]) => new Map([["a", view("a", { state })]]);
    expect(requestState(r, v("working"), new Set(), { a: 20 })).toMatchObject({ status: "going", reason: { kind: "ai", text: "fixing the refresh" } });
    expect(requestState(r, v("waiting"), new Set(), { a: 20 })).toMatchObject({ status: "reply", reason: { kind: "ai", text: "fixing the refresh" } });
  });
  test("a session that ended keeps the AI's line; unknown and marked keep the app's", () => {
    const none = new Map<string, SessionView>();
    expect(requestState(row({ id: "x", workedAt: 20, reason: "half done" }), none, new Set(["a"]), { a: 20 })).toMatchObject({
      status: "stuck",
      reason: { kind: "ai", text: "half done" },
      ended: true,
    });
    expect(requestState(row({ id: "u", ai: "unknown", reason: "?" }), none, new Set(), {}).reason).toBeUndefined();
    expect(requestState(row({ id: "m", marked: true, reason: "pushed" }), none, new Set(), {}).reason).toEqual({ kind: "marked" });
  });
  test("the requests sent carry the line of the latest reply on each", () => {
    const k = kept([row({ id: "a1", text: "build the tab", reason: "the tab is in" }), row({ id: "a2", text: "fix the log", at: 2 })], { a: 0 });
    expect(sentAsk(k, "a", [{ at: 10, text: "also summarize" }], { turnFrom: 10 })!.requests.map((r) => r.reply)).toEqual(["the tab is in", ""]);
  });
});

describe("asked in the middle of a turn", () => {
  const open = kept([row({ id: "x", at: 21, askedAt: 21 })], { a: 20 });
  const working = (at: number) => ({ id: "a", turnText: { at, text: `text up to ${at}` } });

  test("not asked while the turn's text hasn't grown since the last request", () => {
    expect(progressAsk(open, "a", working(30), undefined)?.text).toBe("text up to 30");
    expect(progressAsk(open, "a", working(30), 30)).toBeUndefined();
    expect(progressAsk(open, "a", working(31), 30)?.textAt).toBe(31);
  });
  test("not asked after the turn ended, without the turn's text, or with no open request", () => {
    expect(progressAsk(open, "a", { ...working(30), reply: { at: 30 } }, undefined)).toBeUndefined();
    expect(progressAsk(open, "a", {}, undefined)).toBeUndefined();
    expect(progressAsk(kept([row({ id: "x", ai: "done" })], { a: 20 }), "a", working(30), undefined)).toBeUndefined();
    // The turn end already answered past this text
    expect(progressAsk(kept(open.rows, { a: 30 }), "a", working(30), undefined)).toBeUndefined();
  });
  test("one at a time per session, only after an event, and none while its other requests are out", () => {
    const states = new Map<string, ProgressState>();
    expect(takeProgressAsk(states, open, working(30), false)).toBeUndefined();
    markProgressEvent(states, "a");
    expect(takeProgressAsk(states, open, working(30), true)).toBeUndefined();
    expect(takeProgressAsk(states, open, working(30), false)).toBeDefined();
    markProgressEvent(states, "a");
    expect(takeProgressAsk(states, open, working(31), false)).toBeUndefined();
    finishProgressAsk(states, "a");
    // The event waits for the text to grow past the one already sent
    expect(takeProgressAsk(states, open, working(30), false)).toBeUndefined();
    expect(takeProgressAsk(states, open, working(31), false)?.textAt).toBe(31);
    finishProgressAsk(states, "a");
    expect(takeProgressAsk(states, open, working(32), false)).toBeUndefined();
  });
  test("only done and called off with their lines are applied; no added row, text, links, workedAt or seenUntil", () => {
    const k = kept(
      [row({ id: "x", at: 21, askedAt: 21, reason: "old" }), row({ id: "y", at: 22, askedAt: 22 }), row({ id: "z", at: 23, askedAt: 23 })],
      { a: 20 },
    );
    const ask = progressAsk(k, "a", working(30), undefined)!;
    const after = applyProgress(k, {
      viewId: "a",
      ask,
      answer: answer({
        added: [{ text: "new", state: "open", reply: "" }],
        updates: [
          { id: "r1", state: "done", workedOn: true, text: "rewritten", reply: "x is pushed" },
          { id: "r2", state: "called_off", workedOn: false, reply: "" },
          { id: "r3", state: "open", workedOn: true, text: "z changed", reply: "on z" },
        ],
        links: [{ link: "s1", request: "r3" }],
      }),
    });
    expect(after.rows).toEqual([
      { ...k.rows[0], ai: "done", reason: "x is pushed" },
      { ...k.rows[1], ai: "called_off" },
      k.rows[2],
    ]);
    expect(after.seenUntil).toEqual({ a: 20 });
    expect(after.answered).toEqual([]);
  });
  test("a marked, removed or already closed row isn't changed, and a late answer after the turn end is dropped", () => {
    const k = { ...kept([row({ id: "x", at: 21, askedAt: 21, marked: true }), row({ id: "y", at: 22, askedAt: 22 })], { a: 20 }), removed: ["y"] };
    const ask = progressAsk(kept([row({ id: "x", at: 21 }), row({ id: "y", at: 22 })], { a: 20 }), "a", working(30), undefined)!;
    const done = answer({ updates: [{ id: "r1", state: "done", workedOn: true, reply: "" }, { id: "r2", state: "done", workedOn: true, reply: "" }] });
    expect(applyProgress(k, { viewId: "a", ask, answer: done })).toBe(k);
    const answered = kept([row({ id: "x", at: 21 })], { a: 30 });
    expect(applyProgress(answered, { viewId: "a", ask, answer: done })).toBe(answered);
  });
  test("the session moved to another request: a summarized row in the turn already, and the answer gave it another", () => {
    const before = kept([row({ id: "first", at: 21, askedAt: 21 }), row({ id: "t:a:30", ai: "typed", at: 30 })], { a: 20 });
    const added = kept([row({ id: "first", at: 21, askedAt: 21 }), row({ id: "s:a:30:0", at: 30, askedAt: 30 })], { a: 20 });
    expect(movedToAnother(before, added, "a")).toBe(true);
    const same = kept([row({ id: "first", at: 21, askedAt: 30 })], { a: 20 });
    expect(movedToAnother(before, same, "a")).toBe(false);
    // The turn's first message: nothing to move from (the previous turn's rows had their turn end)
    const firstOnly = kept([row({ id: "prev", workedAt: 20 }), row({ id: "t:a:30", ai: "typed", at: 30 })], { a: 20 });
    expect(movedToAnother(firstOnly, added, "a")).toBe(false);
  });
  test("a handed-to session of an open request that finished its turn or ended is an event for its working session", () => {
    const k = kept([
      row({ id: "x", links: [{ viewId: "k1", name: "k1" }, { viewId: "k2", name: "k2" }] }),
      row({ id: "d", ai: "done", links: [{ viewId: "k3", name: "k3" }] }),
    ]);
    const vs = (k1: SessionView["state"], k2?: SessionView["state"], own: Partial<SessionView> = { state: "working" }) =>
      new Map(
        [view("a", own), view("k1", { state: k1 }), ...(k2 ? [view("k2", { state: k2 })] : []), view("k3", { state: "done" })].map((v) => [v.id, v]),
      );
    const first = linkFinishes(k, vs("working", "working"), new Map());
    expect(first.sessions.size).toBe(0);
    expect(linkFinishes(k, vs("working", "working"), first.now).sessions.size).toBe(0);
    expect(linkFinishes(k, vs("done", "working"), first.now).sessions).toEqual(new Set(["a"]));
    expect(linkFinishes(k, vs("working"), first.now).sessions).toEqual(new Set(["a"]));
    // The session itself has replied: the turn end reads it
    expect(linkFinishes(k, vs("done", "working", { state: "done", reply: { at: 9, text: "" } }), first.now).sessions.size).toBe(0);
  });
  test("a handed-to session that became partly done is a finish, as done was; partly done to done isn't another", () => {
    const k = kept([row({ id: "x", links: [{ viewId: "k1", name: "k1" }] })]);
    const partly: Partial<SessionView> = { state: "dozing", continuing: true, watching: 1, resultWhileWatching: true };
    const vs = (k1: Partial<SessionView>) => new Map([view("a", { state: "working" }), view("k1", k1)].map((v) => [v.id, v]));
    const first = linkFinishes(k, vs({ state: "working" }), new Map());
    const toPartly = linkFinishes(k, vs(partly), first.now);
    expect(toPartly.sessions).toEqual(new Set(["a"]));
    expect(toPartly.now.get("a>k1")).toBe("result");
    expect(linkFinishes(k, vs({ state: "dozing" }), toPartly.now).sessions.size).toBe(0);
  });
});

test("the running turn's text: its assistant text lines since the turn began, reset by the next turn", async () => {
  const { feedTurnMessages, turnTextOf } = await import("@/lib/session-tail");
  const id = "root/progress/turn-text.jsonl";
  feedTurnMessages(id, [
    { at: 1, kind: "user", text: "previous" },
    { at: 2, kind: "assistant_text", text: "previous reply" },
    { at: 3, kind: "user", text: "do a then b" },
    { at: 4, kind: "assistant_text", text: "a is done" },
    { at: 5, kind: "tool_use", toolName: "Edit" },
    { at: 6, kind: "assistant_text", text: "on b" },
    { at: 7, kind: "tool_use", toolName: "Edit" },
  ]);
  expect(turnTextOf(id)).toEqual({ at: 6, text: "a is done\n\non b" });
  feedTurnMessages(id, [{ at: 8, kind: "assistant_text", text: "b is done" }, { at: 9, kind: "user", text: "next" }]);
  expect(turnTextOf(id)).toBeUndefined();
});

test("a filler reply neither goes into the running turn's text nor moves its time (docs/design/turn-verdicts.md, Input)", async () => {
  const { feedTurnMessages, turnTextOf } = await import("@/lib/session-tail");
  const id = "root/progress/turn-text-filler.jsonl";
  feedTurnMessages(id, [
    { at: 1, kind: "user", text: "build it and report" },
    { at: 2, kind: "assistant_text", text: "The build runs in the background." },
    { at: 3, kind: "user", text: "<task-notification>", machine: true },
    { at: 4, kind: "assistant_text", text: "No response requested." },
    { at: 5, kind: "assistant_text", text: "   " },
  ]);
  expect(turnTextOf(id)).toEqual({ at: 2, text: "The build runs in the background." });
});
