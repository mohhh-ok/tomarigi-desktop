// The lines of the sessions asked whether they can be closed, as the app is told them (docs/design/reports-app.md "The
// report window in Hatobumi")
import { expect, test } from "bun:test";
import type { CloseRequestLine } from "../src/lib/close-requests";
import { answered, answerLines, type AnswerFailure } from "../src/lib/report-answers";

const line = (over: Partial<CloseRequestLine>): CloseRequestLine => ({ key: "claude-a", state: "closable", name: "docs", changedAt: 5, ...over }) as CloseRequestLine;
const none = new Map<string, AnswerFailure>();

test("a session is gone to only when it is found and its terminal can be, and closed only with a way to close it", () => {
  expect(answerLines([line({ viewId: "v", closePane: async () => {} })], () => true, none)[0]).toEqual({
    key: "claude-a", state: "closable", name: "docs", changedAt: 5, canGo: true, canClose: true,
  });
  expect(answerLines([line({ viewId: "v" })], () => false, none)[0]).toMatchObject({ canGo: false, canClose: false });
  expect(answerLines([line({})], () => true, none)[0]).toMatchObject({ canGo: false });
});

test("what the last press got is on its own line, a close that did nothing first", () => {
  const failures = new Map<string, AnswerFailure>([["claude-a", "none"]]);
  const [a, b, c] = answerLines([line({}), line({ key: "claude-b" }), line({ closeFailed: true })], () => true, failures);
  expect([a.failed, b.failed, c.failed]).toEqual(["none", undefined, "close"]);
});

test("one still being checked is no answer", () => {
  const states = answerLines((["checking", "closable", "not-yet", "no-answer"] as const).map((state) => line({ state })), () => true, none);
  expect(states.map(answered)).toEqual([false, true, true, true]);
});
