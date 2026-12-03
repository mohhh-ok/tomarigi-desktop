// The report window's book of copies (src/lib/report-copies.ts, docs/design/reports.md "Attachments (R14)"): however
// the dev run's answer and the copies' ends interleave, nothing stays "copying" once its end has come. The case the user
// met: small files whose copies end before the answer that names them reaches the window
import { describe, expect, test } from "bun:test";
import { emptyBook, ended, planned, progressed, removed, type CopyBook, type Effect } from "../src/lib/report-copies.ts";
import type { Attachment } from "../src/lib/report-attachments.ts";

const file = (n: number): Attachment => ({ id: `f${n}.txt`, name: `f${n}.txt`, bytes: 2048, type: "text/plain" });
const attached = (effects: Effect[]) => effects.flatMap((e) => ("attach" in e ? [e.attach.attachment.id] : []));

/** Runs steps in order on one book, as the window does, collecting what got attached */
function run(steps: ((b: CopyBook) => { book: CopyBook; effects: Effect[] })[]) {
  let book = emptyBook();
  const got: string[] = [];
  for (const s of steps) {
    const r = s(book);
    book = r.book;
    got.push(...attached(r.effects));
  }
  return { book, got };
}

describe("copies of attachments", () => {
  test("ends after the answer: attached when each ends", () => {
    const files = [1, 2, 3].map(file);
    const { book, got } = run([
      (b) => planned(b, "note", files),
      ...files.map((f) => (b: CopyBook) => ended(b, f.id, "done")),
    ]);
    expect(got).toEqual(["f1.txt", "f2.txt", "f3.txt"]);
    expect(book.copying).toEqual([]);
  });

  test("ends before the answer (small files): attached when the answer comes, none left copying", () => {
    const files = Array.from({ length: 20 }, (_, i) => file(i));
    const { book, got } = run([
      ...files.map((f) => (b: CopyBook) => ended(b, f.id, "done")),
      (b) => planned(b, { comment: "c1" }, files),
    ]);
    expect(got).toEqual(files.map((f) => f.id));
    expect(book.copying).toEqual([]);
    expect(book.endedEarly).toEqual({});
  });

  test("several small attaches in a row, each answer and its ends interleaved every way", () => {
    const a = [file(1), file(2)];
    const b = [file(3), file(4)];
    const { book, got } = run([
      (x) => ended(x, "f1.txt", "done"),
      (x) => planned(x, "note", a),
      (x) => ended(x, "f2.txt", "done"),
      (x) => ended(x, "f4.txt", "done"),
      (x) => planned(x, "note", b),
      (x) => ended(x, "f3.txt", "done"),
    ]);
    expect(got.sort()).toEqual(["f1.txt", "f2.txt", "f3.txt", "f4.txt"]);
    expect(book.copying).toEqual([]);
  });

  test("an end missed altogether is put right when the dev run is asked (the same step)", () => {
    const { book } = run([(b) => planned(b, "note", [file(1)])]);
    expect(book.copying.map((c) => c.id)).toEqual(["f1.txt"]);
    const asked = ended(book, "f1.txt", "done");
    expect(attached(asked.effects)).toEqual(["f1.txt"]);
    expect(asked.book.copying).toEqual([]);
  });

  test("a failure says why under the place it was meant for", () => {
    const r = ended(planned(emptyBook(), { comment: "c2" }, [file(1)]).book, "f1.txt", "unreadable");
    expect(r.effects).toEqual([{ refuse: { target: { comment: "c2" }, refused: { name: "f1.txt", failed: "unreadable" } } }]);
    expect(r.book.copying).toEqual([]);
  });

  test("refused in the answer, progress, and removing while copying", () => {
    const r = planned(emptyBook(), "note", [{ name: "big.iso", failed: "too-large" }, file(1)]);
    expect(r.effects).toEqual([{ refuse: { target: "note", refused: { name: "big.iso", failed: "too-large" } } }]);
    const moved = progressed(r.book, "f1.txt", 1024);
    expect(moved.copying[0].copied).toBe(1024);
    expect(removed(moved, "f1.txt").copying).toEqual([]);
  });
});
