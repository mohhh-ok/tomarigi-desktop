// A parent takes over the question a child's reply asks only when the child's turn sent the parent a message
// (docs/design/watching.md "Sessions started by another session"). The scene is the reported one, with made-up names and texts:
// a session another session started asked the user, in its own pane, to open a URL and allow a sign-in, while its own
// child kept working and that child's messages started its later turns. Its turns sent messages only to its own child,
// so the question stayed with the user, yet the concierge was given needs_reply false and never brought it up
import { describe, expect, test } from "bun:test";
import { buildConciergePayload, dropReason } from "../src/lib/concierge.ts";
import { readTail } from "../src/lib/transcript.ts";
import { waitsOnDeveloper } from "../src/lib/turn-verdict.ts";
import { askSentToParent, messagesToParent, takenOverByParent, takenOverWorld } from "../src/lib/watching.ts";
import { rememberTurnSends, turnSentToAt } from "../src/lib/turn-sends.ts";
import type { TailInfo } from "../src/lib/transcript.ts";
import { fileOf } from "./helpers/native-file.ts";
import { DESKTOP_CHILD, DESKTOP_USER, takenOverChildView, watchScene, type Scene } from "./helpers/watch-scene.ts";

/** What the reply's turn sent, as lib/sessions.ts reads it: one tail read into a fresh ledger */
function replySentTo(tail: TailInfo): string[] | undefined {
  const ledgers = new Map();
  rememberTurnSends(ledgers, "v", tail.turnSends!);
  return turnSentToAt(ledgers.get("v"), tail.events.at(-1)?.at);
}


const at = (s: number) => `2026-01-01T00:${String(8 + Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}.000Z`;
const say = (s: number, text: string) => ({ type: "assistant", timestamp: at(s), message: { content: [{ type: "text", text }] } });
const tool = (s: number, name: string, input: object) => ({
  type: "assistant",
  timestamp: at(s),
  message: { content: [{ type: "tool_use", id: `t${s}`, name, input }] },
});
const result = (s: number) => ({ type: "user", timestamp: at(s), message: { content: [{ type: "tool_result", tool_use_id: `t${s - 1}`, content: "ok" }] } });
const fromPeer = (s: number, name: string, pid: number) => ({
  type: "user",
  isMeta: true,
  timestamp: at(s),
  origin: { kind: "peer", name, from: `uds:/tmp/cc-socks/${pid}.sock`, verifiedPeerPid: pid },
  message: { content: `Another Claude session sent a message:\n<cross-session-message from-name="${name}">…</cross-session-message>` },
});

const HUB = { id: "hub", pid: 100, name: "hub-1", startedAt: 1 };
const CHILD = { id: "child", pid: 200, name: "app-x-chores", startedAt: 2 };
const GRANDCHILD = { id: "grandchild", pid: 300, name: "app-x-chores-deps", startedAt: 3 };

/** The child's transcript, in the shape of the reported one */
const CHILD_LINES = [
  { type: "user", timestamp: at(0), turnOrigin: "peer", origin: { kind: "human" }, message: { content: "# 担当: app-x-chores\n親のセッション名: hub-1" } },
  tool(10, "SendMessage", { to: "hub-1", message: "起動しました" }),
  result(11),
  say(60, "続きにはサインインが要ります。下の URL で許可をお願いします。\nhttps://login.example.com/authorize?state=x"),
  fromPeer(400, GRANDCHILD.name, GRANDCHILD.pid),
  tool(410, "SendMessage", { to: GRANDCHILD.name, message: "まず一覧だけ見てください" }),
  result(411),
  say(418, "まだサインインできていません。先ほど貼った URL を開いて許可してもらえたら、続きに進みます。"),
  fromPeer(419, GRANDCHILD.name, GRANDCHILD.pid),
  tool(425, "Bash", { command: "ls" }),
  result(426),
  say(443, "サインインはまだ終わっていません。先ほどの URL から許可してもらえるのを待っています。"),
];

// hub was started by the user, the child by hub, and the child's own child by the child
const SCENE: Scene = {
  sessions: {
    hub: { ...HUB, first: DESKTOP_USER },
    child: { ...CHILD, first: DESKTOP_CHILD },
    grandchild: { ...GRANDCHILD, first: DESKTOP_CHILD },
  },
  links: [
    ["hub", "child"],
    ["child", "grandchild"],
  ],
};
const watchOf = () => watchScene(0).watchOf(SCENE);

describe("the question a child's reply asks, by whether its turn sent its parent a message", () => {
  test("the reported child: its last turn sent nothing to its parent, so its question waits on the user", async () => {
    const tail = await readTail(fileOf(CHILD_LINES));
    // The last turn was started by its own child's message and only ran a command
    expect(replySentTo(tail)).toEqual([]);
    const world = takenOverWorld(watchOf());
    expect(takenOverByParent("child", world)).toBe(true);
    expect(askSentToParent("child", replySentTo(tail), world)).toBe(false);

    // The app's facts when it was left out: done, its turn verdict asking, its parent taking it over
    const child = takenOverChildView({ sinceMs: 229_000, continuing: true });
    expect(waitsOnDeveloper(child)).toBe(true);
    const p = buildConciergePayload(
      [
        { view: { id: "hub", project: "hub", slug: "hub", state: "done", sinceMs: 60_000 } },
        { view: child, parentId: "hub" },
      ],
      [],
      [],
      0,
      "ja",
    );
    const fact = p.sessions.find((s) => s.id === "child")!;
    expect(fact.needs_reply).toBe(true);
    expect(fact.needs_reply_source).toBe("verdict");
    expect(dropReason({ line: "app-xのURLを開いて許可", targetId: "child" }, "reply", p.sessions)).toBeUndefined();
  });

  test("a turn that sent a message to its own child doesn't count as sending to its parent", async () => {
    const tail = await readTail(fileOf(CHILD_LINES.slice(0, 8)));
    expect(replySentTo(tail)).toEqual([GRANDCHILD.name]);
    expect(askSentToParent("child", replySentTo(tail), takenOverWorld(watchOf()))).toBe(false);
  });

  test("a turn that sent its question to the parent is taken over", async () => {
    const tail = await readTail(
      fileOf([
        ...CHILD_LINES,
        fromPeer(500, HUB.name, HUB.pid),
        tool(510, "SendMessage", { to: `${HUB.name} [3fa9c1]`, message: "コンテナを立ててよいですか？" }),
        result(511),
        say(520, "親に、コンテナを立ててよいかを聞きました。返事を待っています。"),
      ]),
    );
    expect(replySentTo(tail)).toEqual([HUB.name]);
    const world = takenOverWorld(watchOf());
    expect(askSentToParent("child", replySentTo(tail), world)).toBe(true);
    const child = takenOverChildView({ sinceMs: 10_000, askSentToParent: true });
    expect(waitsOnDeveloper(child)).toBe(false);
  });

  // A SendMessage reply copies the sender's `from` into `to`, so a child answers its parent at `uds:…/<pid>.sock`
  test("a question sent to the parent's socket address is taken over too", async () => {
    const tail = await readTail(
      fileOf([
        ...CHILD_LINES,
        fromPeer(500, HUB.name, HUB.pid),
        tool(510, "SendMessage", { to: `uds:/tmp/cc-socks/${HUB.pid}.sock`, message: "ここで止まり、了解を待ちます。" }),
        result(511),
        say(520, "了解が出るまで止まっています。"),
      ]),
    );
    const sentTo = replySentTo(tail);
    expect(sentTo).toEqual([`uds:/tmp/cc-socks/${HUB.pid}.sock`]);
    const world = takenOverWorld(watchOf());
    expect(askSentToParent("child", sentTo, world)).toBe(true);
    expect(messagesToParent("child", [{ to: sentTo![0]!, text: "ここで止まり、了解を待ちます。" }], world)).toEqual([
      "ここで止まり、了解を待ちます。",
    ]);
  });

  test("a socket address of its own child, or of a pid no running session has, isn't the parent", () => {
    const world = takenOverWorld(watchOf());
    expect(askSentToParent("child", [`uds:/tmp/cc-socks/${GRANDCHILD.pid}.sock`], world)).toBe(false);
    // The parent closed, or was resumed under a new pid: the address names no running session, so the question stays
    // the user's, as a send to a name no running session has
    expect(askSentToParent("child", ["uds:/tmp/cc-socks/999.sock"], world)).toBe(false);
    expect(messagesToParent("child", [{ to: "uds:/tmp/cc-socks/999.sock", text: "x" }], world)).toEqual([]);
  });

  test("a window that doesn't reach the turn's prompt still counts the messages it read", async () => {
    const tail = await readTail(fileOf([tool(10, "SendMessage", { to: HUB.name, message: "x" }), result(11), say(20, "済みました")]));
    expect(replySentTo(tail)).toEqual([HUB.name]);
  });
});
