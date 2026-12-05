// What a Copy button says after a press, and when it goes back to its label (copyStatus): the report window's ("Copy
// all" and the one by a selection, through reportCopy) and the settings window's
import { expect, test } from "bun:test";
import { COPIED_MS, COPY_FAILED_MS, copyStatus, reportCopy, SETTINGS_COPIED_MS } from "../src/lib/copy-status.ts";
import { fakeTimers } from "./helpers/fake-timers.ts";

function setUp<T>() {
  const clock = fakeTimers();
  const seen: (T | null)[] = [];
  const status = copyStatus<T>((s) => seen.push(s), clock.timers);
  return { clock, seen, status, now: () => seen.at(-1) };
}

test.each([
  ["copied", true, COPIED_MS],
  ["failed", false, COPY_FAILED_MS],
] as const)("the report window: %s goes back to the label after its time", (said, copied, ms) => {
  const { clock, status, now } = setUp<string>();
  status.show(...reportCopy(copied));
  expect(now()).toBe(said);
  clock.advance(ms - 1);
  expect(now()).toBe(said);
  clock.advance(1);
  expect(now()).toBe(null);
});

test("a failure stays longer than a copy", () => {
  expect(COPY_FAILED_MS).toBeGreaterThan(COPIED_MS);
});

test("the settings window's copy goes back after its own time", () => {
  const { clock, status, now } = setUp<string>();
  status.show("claude", SETTINGS_COPIED_MS);
  clock.advance(SETTINGS_COPIED_MS - 1);
  expect(now()).toBe("claude");
  clock.advance(1);
  expect(now()).toBe(null);
});

test("pressing again counts the time from the new press", () => {
  const { clock, seen, status, now } = setUp<string>();
  status.show(...reportCopy(true));
  clock.advance(COPIED_MS - 1000);
  status.show(...reportCopy(true));
  clock.advance(1000);
  expect(now()).toBe("copied");
  clock.advance(COPIED_MS - 1000);
  expect(now()).toBe(null);
  expect(seen).toEqual(["copied", "copied", null]);
});

test("a copy after a failure goes back after the copy's time", () => {
  const { clock, status, now } = setUp<string>();
  status.show(...reportCopy(false));
  clock.advance(1000);
  status.show(...reportCopy(true));
  clock.advance(COPIED_MS);
  expect(now()).toBe(null);
});

test("another item copied before the first went back: the second is said, for its own time", () => {
  const { clock, seen, status } = setUp<string>();
  status.show("claude", SETTINGS_COPIED_MS);
  clock.advance(1000);
  status.show("codex", SETTINGS_COPIED_MS);
  clock.advance(1000);
  expect(seen).toEqual(["claude", "codex"]);
  clock.advance(SETTINGS_COPIED_MS - 1000);
  expect(seen).toEqual(["claude", "codex", null]);
});

test("stopped (the window closed), nothing is said afterwards", () => {
  const { clock, seen, status } = setUp<string>();
  status.show(...reportCopy(true));
  status.stop();
  clock.advance(COPY_FAILED_MS);
  expect(seen).toEqual(["copied"]);
});
