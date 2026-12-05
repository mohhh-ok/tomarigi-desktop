// What the report window's Copy buttons ("Copy all" and the one by a selection) say after a press, and when they go
// back to their label (copyStatus)
import { expect, test } from "bun:test";
import { COPIED_MS, COPY_FAILED_MS, copyStatus, type CopyStatus } from "../src/lib/copy-status.ts";
import { fakeTimers } from "./helpers/fake-timers.ts";

function setUp() {
  const clock = fakeTimers();
  const seen: CopyStatus[] = [];
  const status = copyStatus((s) => seen.push(s), clock.timers);
  return { clock, seen, status, now: () => seen.at(-1) };
}

test.each([
  ["copied", true, COPIED_MS],
  ["failed", false, COPY_FAILED_MS],
] as const)("%s goes back to the label after its time", (said, copied, ms) => {
  const { clock, status, now } = setUp();
  status.show(copied);
  expect(now()).toBe(said);
  clock.advance(ms - 1);
  expect(now()).toBe(said);
  clock.advance(1);
  expect(now()).toBe(null);
});

test("a failure stays longer than a copy", () => {
  expect(COPY_FAILED_MS).toBeGreaterThan(COPIED_MS);
});

test("pressing again counts the time from the new press", () => {
  const { clock, seen, status, now } = setUp();
  status.show(true);
  clock.advance(COPIED_MS - 1000);
  status.show(true);
  clock.advance(1000);
  expect(now()).toBe("copied");
  clock.advance(COPIED_MS - 1000);
  expect(now()).toBe(null);
  expect(seen).toEqual(["copied", "copied", null]);
});

test("a copy after a failure goes back after the copy's time", () => {
  const { clock, status, now } = setUp();
  status.show(false);
  clock.advance(1000);
  status.show(true);
  clock.advance(COPIED_MS);
  expect(now()).toBe(null);
});

test("stopped (the window closed), nothing is said afterwards", () => {
  const { clock, seen, status } = setUp();
  status.show(true);
  status.stop();
  clock.advance(COPY_FAILED_MS);
  expect(seen).toEqual(["copied"]);
});
