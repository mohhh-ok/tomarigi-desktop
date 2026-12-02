// Replays the Requests tab's list for one Claude Code session from the app's kept list and the session's transcript
// (docs/design/requests.md "Right after a message is sent"): loads the kept list as the app does (parseKeptRequests),
// reads the typed messages as a session first seen is read (the 1 MiB read back and the tail, readTypedInRange /
// readTail, merged by mergeTyped) and the running turn's start (feedTurnMessages / turnStartOf), then runs the polls'
// steps (addTypedRows, sentAsk, applySentAnswer with a stand-in answer that adds one row per ask) until nothing is left
// to send. Prints ids, times and counts only, no text.
// The kept list is read from a copy of the app's WebKit IndexedDB file (Records, key "requests"); copy the .sqlite3
// with its -wal and -shm first, so the running app's file isn't opened.
// Usage: bun tools/requests-replay.ts <IndexedDB.sqlite3 copy> <transcript.jsonl> [--root <root id>]
import { Database } from "bun:sqlite";
import { closeSync, openSync, readSync, statSync } from "node:fs";
import { basename, dirname } from "node:path";
import type { NativeFile } from "../src/lib/native-fs.ts";
import {
  addTypedRows,
  answeredUntil,
  applySentAnswer,
  parseKeptRequests,
  sentAsk,
  shownRequests,
  type RequestsKept,
} from "../src/lib/requests.ts";
import type { SessionView } from "../src/lib/session-types.ts";
import { feedTurnMessages, TYPED_BACK_READ_BYTES, turnStartOf } from "../src/lib/session-tail.ts";
import { readTail, readTypedInRange } from "../src/lib/transcript.ts";
import { mergeTyped } from "../src/lib/typed-messages.ts";

function fileAt(path: string): NativeFile {
  const size = statSync(path).size;
  const read = (start: number, end: number) => {
    const fd = openSync(path, "r");
    try {
      const buf = Buffer.alloc(Math.max(0, end - start));
      readSync(fd, buf, 0, buf.length, start);
      return buf.toString("utf8");
    } finally {
      closeSync(fd);
    }
  };
  return {
    path,
    name: basename(path),
    size,
    lastModified: statSync(path).mtimeMs,
    slice: (start = 0, end = size) => ({ text: async () => read(start, Math.min(end, size)) }),
    text: async () => read(0, size),
  } as unknown as NativeFile;
}

/**
 * WebKit's SerializedScriptValue, the subset IndexedDB holds for plain JSON-like values (objects, arrays, strings,
 * numbers, booleans, null). WebKit's own format (Source/WebCore/bindings/js/SerializedScriptValue.cpp), not a public
 * spec: a tag this doesn't know throws
 */
function decodeWebKit(bytes: Uint8Array): unknown {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 4; // version
  const pool: string[] = [];
  const u8 = () => bytes[p++];
  const u32 = () => ((p += 4), view.getUint32(p - 4, true));
  const TERMINATOR = 0xffffffff;
  const STRING_POOL = 0xfffffffe;
  const NON_INDEX = 0xfffffffd;
  const stringData = (): string | undefined => {
    const len = u32();
    if (len === TERMINATOR) return undefined;
    if (len === STRING_POOL) {
      const i = pool.length <= 0xff ? u8() : pool.length <= 0xffff ? ((p += 2), view.getUint16(p - 2, true)) : u32();
      return pool[i];
    }
    const n = len & 0x7fffffff;
    let s: string;
    if (len & 0x80000000) {
      s = new TextDecoder("latin1").decode(bytes.subarray(p, p + n));
      p += n;
    } else {
      s = new TextDecoder("utf-16le").decode(bytes.subarray(p, p + n * 2));
      p += n * 2;
    }
    pool.push(s);
    return s;
  };
  const members = (o: Record<string, unknown>) => {
    for (let name = stringData(); name !== undefined; name = stringData()) o[name] = value();
  };
  const value = (): unknown => {
    const tag = u8();
    switch (tag) {
      case 1: {
        const arr: unknown[] = new Array(u32());
        for (let i = u32(); i !== TERMINATOR && i !== NON_INDEX; i = u32()) arr[i] = value();
        members(arr as unknown as Record<string, unknown>);
        return arr;
      }
      case 2: {
        const o: Record<string, unknown> = {};
        members(o);
        return o;
      }
      case 3:
        return undefined;
      case 4:
        return null;
      case 5:
        return ((p += 4), view.getInt32(p - 4, true));
      case 6:
        return 0;
      case 7:
        return 1;
      case 8:
        return false;
      case 9:
        return true;
      case 10:
        return ((p += 8), view.getFloat64(p - 8, true));
      case 16:
        return stringData() ?? "";
      case 17:
        return "";
      default:
        throw new Error(`unknown tag ${tag} at ${p - 1}`);
    }
  };
  return value();
}

function keptFromIdb(path: string): unknown {
  const db = new Database(path, { readonly: true });
  try {
    // The key "requests" serialized: a string tag, its length as 8-bit, then the characters as UTF-16
    const rows = db.query("select key, value from Records").all() as { key: Uint8Array; value: Uint8Array }[];
    const key = rows.find((r) => Buffer.from(r.key).toString("utf16le").includes("requests"));
    if (!key) throw new Error("no requests record");
    return decodeWebKit(key.value);
  } finally {
    db.close();
  }
}

const args = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const at = args.indexOf(name);
  if (at < 0) return undefined;
  const value = args[at + 1];
  args.splice(at, 2);
  return value;
};
const root = option("--root") ?? "default:claude";
const seenOverride = option("--seen-until");
const [idb, transcript] = args;
if (!idb || !transcript) {
  console.error(
    "usage: bun tools/requests-replay.ts <IndexedDB.sqlite3 copy> <transcript.jsonl> [--root <root id>] [--seen-until <ms>]",
  );
  process.exit(2);
}
const viewId = `${root}/${basename(dirname(transcript))}/${basename(transcript)}`;
const saved = keptFromIdb(idb) as { rows?: { viewId?: string; ai?: string }[] };
const summary = (k: { rows?: { viewId?: string; ai?: string; id?: string }[] }) => {
  const mine = (k.rows ?? []).filter((r) => r.viewId === viewId);
  const by = new Map<string, number>();
  for (const r of mine) by.set(r.ai ?? "?", (by.get(r.ai ?? "?") ?? 0) + 1);
  return `${mine.length} rows (${[...by].map(([ai, n]) => `${ai}=${n}`).join(" ")})`;
};
console.log(`session ${viewId}`);
console.log(`saved:  ${summary(saved)}`);
let kept: RequestsKept = parseKeptRequests(saved);
console.log(`loaded: ${summary(kept)}  answeredUntil=${answeredUntil(kept, viewId)}`);
console.log(`seenUntil=${kept.seenUntil[viewId] ?? "-"} summarizedUntil=${kept.summarizedUntil[viewId] ?? "-"}`);
for (const r of kept.rows.filter((r) => r.viewId === viewId)) {
  console.log(
    `  ${r.id.replace(viewId, "<view>")} ai=${r.ai} at=${r.at} askedAt=${r.askedAt ?? "-"} workedAt=${r.workedAt ?? "-"}` +
      ` line=${r.reason ? "yes" : "no"} links=${r.links.length}${r.marked ? " marked" : ""}`,
  );
}
// The rows' states as the tab shows them (shownRequests) while the session works and its handed-to sessions have
// ended; --seen-until puts the session's last answered turn back, to see a moment before a later turn end
{
  const at = kept.seenUntil[viewId];
  const k: RequestsKept = seenOverride ? { ...kept, seenUntil: { ...kept.seenUntil, [viewId]: Number(seenOverride) } } : kept;
  const working: SessionView = { id: viewId, project: "session", slug: "session", state: "working", sinceMs: 0 };
  const shown = shownRequests(k, new Map([[viewId, working]]), new Set()).filter((s) => s.row.viewId === viewId);
  console.log(`shown while the session works (seenUntil=${k.seenUntil[viewId] ?? "-"}${seenOverride ? `, kept ${at}` : ""}):`);
  for (const s of shown) console.log(`  ${s.row.id.replace(viewId, "<view>")} ${s.status} line=${s.reason?.kind ?? "-"}`);
}

const file = fileAt(transcript);
const tail = await readTail(file, { typed: true });
const typed = mergeTyped(await readTypedInRange(file, Math.max(0, file.size - TYPED_BACK_READ_BYTES), file.size), tail.typed ?? []);
feedTurnMessages(viewId, tail.events);
const turnFrom = turnStartOf(viewId);
const last = tail.events.at(-1);
const reply = last?.kind === "assistant_text" && last.text ? { at: last.at } : undefined;
console.log(`typed messages read: ${typed.length} (${typed.map((m) => m.at).join(" ")})`);
console.log(`turnFrom=${turnFrom ?? "-"} last line ${last?.kind ?? "-"}${reply ? " (a reply: the turn end asks, nothing is sent right after sending)" : ""}`);

for (let poll = 1; poll <= 12; poll++) {
  kept = addTypedRows(kept, viewId, "session", typed);
  const typedRows = kept.rows.filter((r) => r.viewId === viewId && r.ai === "typed").map((r) => r.at);
  const ask = reply ? undefined : sentAsk(kept, viewId, typed, { turnFrom });
  console.log(
    `poll ${poll}: typed rows ${typedRows.length} (${typedRows.join(" ")}); ` +
      (ask ? `sent ${ask.messages.length} (${ask.messages.map((m) => m.at).join(" ")})${ask.backlog ? " backlog" : ""} listed=${ask.requests.length}` : "nothing sent"),
  );
  if (!ask) break;
  kept = applySentAnswer(kept, { viewId, session: "session", ask, answer: { added: [{ text: "(summary)" }], updates: [], folded: 0 } });
}
console.log(`after:  ${summary(kept)}`);
