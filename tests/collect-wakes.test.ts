// collectWakes on the lines that carry a <task-notification> (a queue-operation line or a user line's text): a
// notification with a status ends that monitor, and such a line is not read further for a tool result
import { expect, test } from "bun:test";
import { collectWakes } from "../src/lib/transcript-wakes.ts";
import type { TranscriptEntry } from "../src/lib/transcript-entry.ts";

const note = (id: string, status: boolean) =>
  `<task-notification>\n<task-id>${id}</task-id>\n${status ? "<status>completed</status>\n" : ""}<summary>x</summary>\n</task-notification>`;

function run(entry: object) {
  const starts = new Map<string, { at: number; until?: number }>();
  const ends = new Map<string, number>();
  collectWakes(entry as TranscriptEntry, 5, starts, ends);
  return { starts: [...starts], ends: [...ends] };
}

test("a queue-operation line's notification with a status ends the monitor", () => {
  expect(run({ type: "queue-operation", content: note("m1", true) })).toEqual({ starts: [], ends: [["monitor:m1", 5]] });
});

test("a user line's text notification with a status ends the monitor", () => {
  expect(run({ type: "user", message: { content: note("m2", true) } })).toEqual({ starts: [], ends: [["monitor:m2", 5]] });
});

test("a notification without a status, or a text without one, ends nothing", () => {
  expect(run({ type: "queue-operation", content: note("m3", false) })).toEqual({ starts: [], ends: [] });
  expect(run({ type: "user", message: { content: "hello" } })).toEqual({ starts: [], ends: [] });
});

test("a user line with text content is not read for a tool result", () => {
  const entry = { type: "user", message: { content: "hello" }, toolUseResult: { taskId: "m4", timeoutMs: 1000 } };
  expect(run(entry)).toEqual({ starts: [], ends: [] });
});

test("a user line with block content is still read for its tool result", () => {
  const entry = { type: "user", message: { content: [] }, toolUseResult: { taskId: "m5", timeoutMs: 1000 } };
  expect(run(entry)).toEqual({ starts: [["monitor:m5", { at: 5, until: 1005 }]], ends: [] });
});
