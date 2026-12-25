import { describe, expect, test } from "bun:test";
import { followAppList } from "../src/lib/app-list.ts";
import { keepListening } from "../src/lib/keep-listening.ts";

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** The page side of tauri's callbacks (scripts/core.js): one map for listeners and replies, ids not checked */
function page() {
  const callbacks = new Map<number, (data: string) => void>();
  const listeners = new Set<number>();
  let next = 1;
  return {
    listeners,
    register: async (handler: (data: string) => void) => {
      const id = next++;
      callbacks.set(id, handler);
      listeners.add(id);
      return () => {
        listeners.delete(id);
        callbacks.delete(id);
      };
    },
    replyDrawing(id: number) {
      callbacks.set(id, () => callbacks.delete(id));
      callbacks.get(id)!("reply");
    },
    emit(data: string) {
      for (const id of [...listeners]) callbacks.get(id)?.(data);
    },
  };
}

describe("a listener whose id a reply took", () => {
  test("hears again after the next renewal, each event once, and nothing after it is stopped", async () => {
    const p = page();
    const heard: string[] = [];
    const stop = await keepListening(p.register, (e) => heard.push(e), 20);
    p.emit("a");
    p.replyDrawing([...p.listeners][0]);
    p.emit("lost");
    await wait(50);
    p.emit("b");
    expect(heard).toEqual(["a", "b"]);
    expect(p.listeners.size).toBe(1);
    stop();
    p.emit("c");
    await wait(30);
    expect(heard).toEqual(["a", "b"]);
    expect(p.listeners.size).toBe(0);
  });

  test("an event during a renewal is handed on once", async () => {
    const handlers: ((e: string) => void)[] = [];
    const heard: string[] = [];
    let release = () => {};
    const stop = await keepListening<string>(
      (handler) => {
        handlers.push(handler);
        if (handlers.length === 1) return Promise.resolve(() => {});
        return new Promise((done) => (release = () => done(() => {})));
      },
      (e) => heard.push(e),
      40,
    );
    await wait(60);
    expect(handlers.length).toBe(2);
    for (const h of handlers) h("both");
    release();
    await wait(0);
    for (const h of handlers.slice(0, 2)) h("after");
    stop();
    expect(heard).toEqual(["both", "after"]);
  });

  test("stopped during a renewal, the new registration goes too", async () => {
    let count = 0;
    let offs = 0;
    let release = () => {};
    const stop = await keepListening<string>(
      () => {
        count += 1;
        const off = () => void (offs += 1);
        return count === 1 ? Promise.resolve(off) : new Promise((done) => (release = () => done(off)));
      },
      () => {},
      40,
    );
    await wait(60);
    stop();
    release();
    await wait(0);
    expect({ count, offs }).toEqual({ count: 2, offs: 2 });
  });

  test("a renewal whose answer never comes doesn't stop the ones after it", async () => {
    const p = page();
    const heard: string[] = [];
    let count = 0;
    const stop = await keepListening<string>(
      (handler) => (++count === 2 ? new Promise(() => {}) : p.register(handler)),
      (e) => heard.push(e),
      10,
    );
    p.replyDrawing([...p.listeners][0]);
    await wait(60);
    p.emit("a");
    stop();
    expect(heard).toEqual(["a"]);
  });
});

describe("followAppList", () => {
  test("a list whose event never came is shown at the next read", async () => {
    let kept = ["checking"];
    const shown: string[][] = [];
    const stop = followAppList(async () => kept, async () => () => {}, (l) => shown.push(l), 10);
    await wait(5);
    kept = ["closable"];
    await wait(30);
    stop();
    // Read several times, set only when it changed
    expect(shown).toEqual([["checking"], ["closable"]]);
  });

  test("a read whose answer never comes doesn't stop the ones after it", async () => {
    let count = 0;
    const shown: string[][] = [];
    const stop = followAppList<string>(
      () => (++count === 1 ? new Promise(() => {}) : Promise.resolve(["closable"])),
      async () => () => {},
      (l) => shown.push(l),
      10,
    );
    await wait(40);
    stop();
    expect(shown).toEqual([["closable"]]);
  });

  test("a read that began before an event doesn't put the older list back", async () => {
    let answer = (_: string[]) => {};
    let event = (_: string[]) => {};
    const shown: string[][] = [];
    const stop = followAppList<string>(
      () => new Promise((done) => (answer = done)),
      async (onList) => {
        event = onList;
        return () => {};
      },
      (l) => shown.push(l),
      1_000,
    );
    event(["new"]);
    answer(["old"]);
    await wait(0);
    stop();
    expect(shown).toEqual([["new"]]);
  });
});
