// Sessions on screen that would show the same display name are told apart: by the session's own name when it
// has one, otherwise by a number in the order they started (docs/design/display-names.md "Display names")
import { describe, expect, test } from "bun:test";
import { displayNamesOf, type NameCandidate } from "../src/lib/display-names.ts";

const session = (id: string, base: string, more: Partial<NameCandidate> = {}): NameCandidate => ({
  id,
  base,
  rootId: "claude",
  rootLabel: "Claude Code",
  ...more,
});

const namesOf = (entries: NameCandidate[]) =>
  Object.fromEntries([...displayNamesOf(entries)].map(([id, { name }]) => [id, name]));
const suffixesOf = (entries: NameCandidate[]) =>
  Object.fromEntries([...displayNamesOf(entries)].map(([id, { suffix }]) => [id, suffix]));

describe("display names", () => {
  test("names that don't collide stay as they are", () => {
    expect(namesOf([session("a", "app-l"), session("b", "tomarigi-desktop")])).toEqual({
      a: "app-l",
      b: "tomarigi-desktop",
    });
  });

  test("a session name isn't used when the name doesn't collide", () => {
    expect(namesOf([session("a", "app-l", { sessionName: "app-l-daily" })])).toEqual({
      a: "app-l",
    });
  });

  test("two the same without session names: numbered in the order they started, the first keeps the plain name", () => {
    expect(
      namesOf([session("a", "app-l", { startedAt: 2000 }), session("b", "app-l", { startedAt: 1000 })]),
    ).toEqual({ a: "app-l 2", b: "app-l" });
  });

  test("three the same: 1st plain, then 2 and 3", () => {
    expect(
      namesOf([
        session("a", "app-l", { startedAt: 3000 }),
        session("b", "app-l", { startedAt: 1000 }),
        session("c", "app-l", { startedAt: 2000 }),
      ]),
    ).toEqual({ a: "app-l 3", b: "app-l", c: "app-l 2" });
  });

  test("sessions with no start time come after those with one, then by id, so the numbers don't change between scans", () => {
    const entries = [
      session("z", "app-l"),
      session("y", "app-l"),
      session("x", "app-l", { startedAt: 5000 }),
    ];
    expect(namesOf(entries)).toEqual({ x: "app-l", y: "app-l 2", z: "app-l 3" });
    expect(namesOf([...entries].reverse())).toEqual(namesOf(entries));
  });

  test("session names tell them apart when each has one", () => {
    expect(
      namesOf([
        session("a", "app-l", { sessionName: "app-l-daily", startedAt: 1000 }),
        session("b", "app-l", { sessionName: "app-l-render", startedAt: 2000 }),
      ]),
    ).toEqual({ a: "app-l-daily", b: "app-l-render" });
  });

  test("one with a session name, one without: the named one shows its name, the other keeps the plain name", () => {
    expect(
      namesOf([
        session("a", "app-l", { startedAt: 1000 }),
        session("b", "app-l", { sessionName: "app-l-daily", startedAt: 2000 }),
      ]),
    ).toEqual({ a: "app-l", b: "app-l-daily" });
  });

  test("a session name equal to the base name doesn't count", () => {
    expect(
      namesOf([
        session("a", "app-l", { sessionName: "app-l", startedAt: 2000 }),
        session("b", "app-l", { startedAt: 1000 }),
      ]),
    ).toEqual({ a: "app-l 2", b: "app-l" });
  });

  test("the same session name on two sessions: numbered after the session name", () => {
    expect(
      namesOf([
        session("a", "app-l", { sessionName: "daily", startedAt: 2000 }),
        session("b", "app-l", { sessionName: "daily", startedAt: 1000 }),
        session("c", "app-l", { startedAt: 500 }),
      ]),
    ).toEqual({ a: "daily 2", b: "daily", c: "app-l" });
  });

  test("a session name that equals another session's plain name is numbered with it", () => {
    expect(
      namesOf([
        session("a", "app-l", { startedAt: 1000 }),
        session("b", "app-l", { sessionName: "tomarigi-desktop", startedAt: 2000 }),
        session("c", "tomarigi-desktop", { startedAt: 500 }),
      ]),
    ).toEqual({ a: "app-l", b: "tomarigi-desktop 2", c: "tomarigi-desktop" });
  });

  test("the same project in two agent folders still gets the folder's label", () => {
    expect(
      namesOf([
        session("a", "app-l", { rootId: "c1", rootLabel: "claude" }),
        session("b", "app-l", { rootId: "c2", rootLabel: "claude2" }),
      ]),
    ).toEqual({ a: "app-l (claude)", b: "app-l (claude2)" });
  });

  test("two in one folder and one in another: the folder's label, then numbers within the folder", () => {
    expect(
      namesOf([
        session("a", "app-l", { rootId: "c1", rootLabel: "claude", startedAt: 1000 }),
        session("b", "app-l", { rootId: "c1", rootLabel: "claude", startedAt: 2000 }),
        session("c", "app-l", { rootId: "c2", rootLabel: "claude2", startedAt: 500 }),
      ]),
    ).toEqual({ a: "app-l (claude)", b: "app-l (claude) 2", c: "app-l (claude2)" });
  });

  test("two in one folder with session names and one in another folder", () => {
    expect(
      namesOf([
        session("a", "app-l", { rootId: "c1", rootLabel: "claude", sessionName: "daily", startedAt: 1000 }),
        session("b", "app-l", { rootId: "c1", rootLabel: "claude", startedAt: 2000 }),
        session("c", "app-l", { rootId: "c2", rootLabel: "claude2", startedAt: 500 }),
      ]),
    ).toEqual({ a: "daily", b: "app-l (claude)", c: "app-l (claude2)" });
  });

  test("a numbered name never repeats a name already on screen", () => {
    expect(
      namesOf([
        session("a", "app-l", { startedAt: 1000 }),
        session("b", "app-l", { startedAt: 2000 }),
        session("c", "app-l 2", { startedAt: 3000 }),
      ]),
    ).toEqual({ a: "app-l", b: "app-l 3", c: "app-l 2" });
  });

  test("the end that tells a name apart is kept as its suffix, so it stays visible when the name is cut", () => {
    expect(
      suffixesOf([
        session("a", "app-l", { startedAt: 1000 }),
        session("b", "app-l", { startedAt: 2000 }),
        session("c", "tomarigi-desktop", { sessionName: "tomarigi-desktop-advice-links", startedAt: 1000 }),
        session("d", "tomarigi-desktop", { startedAt: 2000 }),
        session("e", "blog"),
      ]),
    ).toEqual({ a: undefined, b: " 2", c: "-advice-links", d: undefined, e: undefined });
  });

  test("suffixes of folder labels, numbers after a label, and numbers after a session name", () => {
    expect(
      suffixesOf([
        session("a", "app-l", { rootId: "c1", rootLabel: "claude", startedAt: 1000 }),
        session("b", "app-l", { rootId: "c1", rootLabel: "claude", startedAt: 2000 }),
        session("c", "app-l", { rootId: "c2", rootLabel: "claude2" }),
        session("d", "blog", { sessionName: "daily", startedAt: 1000 }),
        session("e", "blog", { sessionName: "daily", startedAt: 2000 }),
      ]),
    ).toEqual({ a: " (claude)", b: " (claude) 2", c: " (claude2)", d: undefined, e: " 2" });
  });
});
