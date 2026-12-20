import { describe, expect, test } from "bun:test";
import { MESSAGE_MARK, splitAround } from "@/lib/message-mark";

const M = MESSAGE_MARK;

describe("a message split around its mark", () => {
  test("one mark: in the middle, first and last", () => {
    expect(splitAround(`From ${M} · 13:42`, M)).toEqual({ before: "From ", after: " · 13:42", found: true });
    expect(splitAround(`${M} から · 13:42`, M)).toEqual({ before: "", after: " から · 13:42", found: true });
    expect(splitAround(`13:42 · ${M}`, M)).toEqual({ before: "13:42 · ", after: "", found: true });
  });

  test("no mark: all of it before, and told apart from a mark at the end", () => {
    expect(splitAround("13:42", M)).toEqual({ before: "13:42", after: "", found: false });
    expect(splitAround("", M)).toEqual({ before: "", after: "", found: false });
  });

  test("several marks: split at the first, the rest stays after", () => {
    expect(splitAround(`a${M}b${M}c`, M)).toEqual({ before: "a", after: `b${M}c`, found: true });
  });

  test("a mark longer than one character", () => {
    expect(splitAround("From $NAME$ · 13:42", "$NAME$")).toEqual({ before: "From ", after: " · 13:42", found: true });
  });
});
