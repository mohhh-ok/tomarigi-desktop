// A last line longer than the tail window can grow to (a Codex image generation result is 3 to 3.8MB) leaves the window
// with nothing that says what happened: the previous read of the same file stands (docs/design/bird-states.md)
import { describe, expect, test } from "bun:test";
import { readCodexTailCached, readTailCached, readTailCachedWith } from "../src/lib/session-tail.ts";
import { readSakanaTail } from "../src/lib/sakana-transcript.ts";
import { tailCache } from "../src/lib/session-store.ts";
import type { TailInfo, TailKind } from "../src/lib/transcript.ts";
import { fileOf } from "./helpers/native-file.ts";

const huge = "x".repeat(3 * 1024 * 1024);
const iso = (s: number) => new Date(s * 1000).toISOString();

type Read = (id: string, file: ReturnType<typeof fileOf>) => Promise<TailInfo>;

const agents: { name: string; read: Read; before: object[]; long: (s: number) => object; kind: TailKind }[] = [
  {
    name: "Claude Code",
    read: (id, file) => readTailCached(id, file),
    before: [
      { type: "user", timestamp: iso(1), message: { content: "画像を作って" } },
      { type: "assistant", timestamp: iso(2), message: { content: [{ type: "tool_use", id: "t1", name: "Bash", input: {} }] } },
    ],
    long: (s) => ({ type: "progress", timestamp: iso(s), data: huge }),
    kind: "tool_use",
  },
  {
    name: "Codex",
    read: (id, file) => readCodexTailCached(id, file),
    before: [
      { type: "event_msg", timestamp: iso(1), payload: { type: "task_started" } },
      { type: "response_item", timestamp: iso(2), payload: { type: "function_call", name: "image_gen" } },
    ],
    long: (s) => ({ type: "event_msg", timestamp: iso(s), payload: { type: "item_completed", item: { result: huge } } }),
    kind: "tool_use",
  },
  {
    name: "agent-tail (Sakana Code)",
    read: (id, file) => readTailCachedWith(id, file, (f) => readSakanaTail(f)),
    before: [
      { type: "message", ts: 1000, role: "user", content: "画像を作って" },
      { type: "message", ts: 2000, role: "assistant", content: "", tool_calls: [{ function: { name: "image_gen", arguments: "{}" } }] },
    ],
    long: (s) => ({ type: "message", ts: s * 1000, role: "tool", content: huge, junk: true }),
    kind: "tool_use",
  },
];

describe.each(agents)("$name: a last line longer than the window", ({ name, read, before, long, kind }) => {
  test("keeps the previous read of the same file", async () => {
    const id = `carry/${name}`;
    tailCache.delete(id);
    const first = await read(id, fileOf(before, { lastModified: 1 }));
    expect(first.kind).toBe(kind);
    const next = await read(id, fileOf([...before, long(3)], { lastModified: 9_000 }));
    expect(next.kind).toBe(kind);
    expect(next.events).toEqual(first.events);
    expect(first.lastEventAt).toBe(2_000);
    expect(next.lastEventAt).toBe(9_000);
  });

  test("not from another file, nor from a file that shrank", async () => {
    const id = `carry/${name}/shrank`;
    tailCache.delete(id);
    const first = await read(id, fileOf(before, { lastModified: 1 }));
    // As if the earlier file had been larger than the one read now
    tailCache.set(id, { size: 8 * 1024 * 1024, lastModified: 1, tail: first });
    const shrank = await read(id, fileOf([...before, long(3)], { lastModified: 2 }));
    expect(shrank.events).toEqual([]);
    const other = await read(`${id}/other`, fileOf([...before, long(3)], { lastModified: 2 }));
    expect(other.events).toEqual([]);
  });
});
