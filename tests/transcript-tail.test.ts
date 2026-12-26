// readTail's time basis (lastEventAt): lines Claude Code writes while the session sits idle must not make a finished
// session look like it just wrote something (docs/design/bird-states.md "Bird states")
import { describe, expect, test } from "bun:test";
import { lastSaidAt, readTail } from "../src/lib/transcript.ts";
import { fileOf } from "./helpers/native-file.ts";

const reply = {
  type: "assistant",
  timestamp: "2026-10-22T23:18:01.118Z",
  message: { content: [{ type: "text", text: "写真の候補が届いたら、すぐお見せします。" }] },
};

describe("readTail lastEventAt", () => {
  test("an away_summary line written minutes after the last reply doesn't move it", async () => {
    // The recap Claude Code writes while the user is away. Before, it made a finished session working for 6 seconds,
    // so its turn was summarized again and the concierge asked again
    const tail = await readTail(
      fileOf([
        reply,
        {
          type: "system",
          subtype: "away_summary",
          timestamp: "2026-10-22T23:21:04.559Z",
          content: "候補が届いたら、1 枚選んでいただきます。",
        },
      ]),
    );
    expect(tail.kind).toBe("assistant_text");
    expect(tail.lastEventAt).toBe(Date.parse("2026-10-22T23:18:01.118Z"));
  });

  test("other lines without a turn still count, as before", async () => {
    const tail = await readTail(
      fileOf([
        reply,
        { type: "system", subtype: "turn_duration", timestamp: "2026-10-22T23:18:02.000Z" },
        { type: "queue-operation", operation: "enqueue", timestamp: "2026-10-22T23:19:00.000Z", content: "x" },
      ]),
    );
    expect(tail.lastEventAt).toBe(Date.parse("2026-10-22T23:19:00.000Z"));
  });
});

test("lastSaidAt: the lines that end a turn after long Stop hooks aren't the session at work again, a new turn is", async () => {
  const end = "2026-10-22T23:18:09.000Z";
  const ended = [
    reply,
    { type: "system", subtype: "stop_hook_summary", timestamp: end },
    { type: "system", subtype: "turn_duration", timestamp: end },
  ];
  expect(lastSaidAt(await readTail(fileOf(ended)), 0)).toBe(Date.parse(reply.timestamp));
  // What Claude Code writes as it exits, having stopped its background command
  const killed = {
    type: "queue-operation",
    operation: "enqueue",
    timestamp: "2026-10-22T23:19:00.000Z",
    content: "<task-notification>\n<task-id>b1</task-id>\n<status>killed</status>\n</task-notification>",
  };
  const off = { type: "queue-operation", operation: "dequeue", timestamp: "2026-10-22T23:19:00.005Z" };
  expect(lastSaidAt(await readTail(fileOf([...ended, killed, off])), 0)).toBe(Date.parse(reply.timestamp));
  expect(lastSaidAt(await readTail(fileOf([...ended, off])), 0)).toBe(Date.parse(off.timestamp));
  const done = { ...killed, content: killed.content.replace("killed", "completed") };
  expect(lastSaidAt(await readTail(fileOf([...ended, done])), 0)).toBe(Date.parse(done.timestamp));
  const woken = { type: "user", timestamp: "2026-10-22T23:20:00.000Z", message: { content: "<task-notification></task-notification>" } };
  expect(lastSaidAt(await readTail(fileOf([...ended, woken])), 0)).toBe(Date.parse(woken.timestamp));
  expect(lastSaidAt(await readTail(fileOf([...ended, killed, off, woken])), 0)).toBe(Date.parse(woken.timestamp));
});
