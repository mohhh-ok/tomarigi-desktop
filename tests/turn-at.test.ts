// turnAt picks the turn that was running at a time from a session's ledger of turn sends: the last turn that started at
// or before it. turnSentToAt, turnMessagesAt and turnAfterWatch all look the turn up through it
import { describe, expect, test } from "bun:test";
import { turnAt, type TurnSends } from "../src/lib/turn-sends.ts";

const turn = (startAt: number): TurnSends => ({ startAt, sentTo: new Set(), messages: [] });

describe("turnAt", () => {
  const ledger = [turn(-Infinity), turn(100), turn(200)];

  test("a turn that started exactly at the time is the one running then", () => {
    expect(turnAt(ledger, 100)).toBe(ledger[1]);
    expect(turnAt(ledger, 200)).toBe(ledger[2]);
  });

  test("between two starts, the earlier turn is running", () => {
    expect(turnAt(ledger, 150)).toBe(ledger[1]);
    expect(turnAt(ledger, 10_000)).toBe(ledger[2]);
  });

  test("a turn whose start wasn't read (-Infinity) runs before the first known start", () => {
    expect(turnAt(ledger, 50)).toBe(ledger[0]);
  });

  test("undefined before every start", () => {
    expect(turnAt([turn(100), turn(200)], 99)).toBeUndefined();
  });

  test("undefined for an empty or missing ledger, or a missing time", () => {
    expect(turnAt([], 100)).toBeUndefined();
    expect(turnAt(undefined, 100)).toBeUndefined();
    expect(turnAt(ledger, undefined)).toBeUndefined();
  });
});
