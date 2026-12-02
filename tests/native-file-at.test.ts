// The tools' file on disk as a NativeFile (tools/native-file-at.ts) reads ranges as Blob.slice does, which the app's
// readers rely on (readTail reads `slice(size - window)`, the gap reads `slice(start, end)` past the end)
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileAt } from "../tools/native-file-at.ts";

const dir = mkdtempSync(join(tmpdir(), "tomarigi-file-at-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("slice: a range inside, past the end, from the end, and an empty one", async () => {
  const path = join(dir, "t.jsonl");
  writeFileSync(path, "0123456789");
  const file = fileAt(path);
  expect(file.size).toBe(10);
  expect(file.name).toBe("t.jsonl");
  expect(await file.slice(2, 5).text()).toBe("234");
  expect(await file.slice(7, 50).text()).toBe("789");
  expect(await file.slice(-3).text()).toBe("789");
  expect(await file.slice(-50, 2).text()).toBe("01");
  expect(await file.slice(6, 3).text()).toBe("");
  expect(await file.slice().text()).toBe("0123456789");
  expect(await file.text()).toBe("0123456789");
});
