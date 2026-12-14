import { expect, test } from "bun:test";
import { CodexChildren } from "../src/lib/codex-children";
import { buildConciergePayload, dropReason, parseConciergeSuggestions } from "../src/lib/concierge";
import { fileOf } from "./helpers/native-file";
import { suggestionsAt } from "../src/lib/concierge-status";

const parent = "00000000-0000-7000-8000-000000000001";
const child = "00000000-0000-7000-8000-000000000002";
const other = "00000000-0000-7000-8000-000000000003";
const line = (s: number, payload: object, type = "event_msg") => ({ timestamp: new Date(s * 1000).toISOString(), type, payload });
const meta = (id: string, s: number) => line(s, { id }, "session_meta");
const input = (text: string) => line(12, { type: "message", role: "user", content: [{ type: "input_text", text }] }, "response_item");
const launch = (s = 11, command = "git status && sh open.sh --codex /dev/ttys001 . brief.md", exit_code = 0) =>
  line(s, { type: "item_completed", item: {
    type: "CommandExecution", status: "completed", exit_code, duration: { secs: 2 }, command: ["/bin/sh", "-c", command],
  } });
const start = [meta(child, 10), input("# AGENTS.md instructions\n" + "a".repeat(270000)), input("返信先 Codex " + parent)];
const send = (text = "最終結果。成功", sessionId = parent, status = "socket-written", messageId: string | null = "ok") =>
  line(15, { type: "item_completed", item: {
    type: "McpToolCall", status: "completed", tool: "send_message", arguments: { text, sessionId },
    result: { content: [{ type: "text", text: JSON.stringify({ status, messageId }) }] },
  } });
const done = line(16, { type: "task_complete", last_agent_message: "Finished" });
const closedParent = async (id: string) => id === parent ? fileOf([meta(parent, 1), launch()]) : undefined;
const files = (lines: object[]) => new Map([[child, fileOf(lines)]]);

test("reports stay attached to their completed reply after exit, fresh input keeps only the mark", async () => {
  const scanner = new CodexChildren();
  const lines = [...start, send(), done];
  const scan = (data: object[]) => scanner.scan(files(data), closedParent);
  expect((await scan([start[0], input("<turn_aborted>"), ...start.slice(1)])).has(child)).toBe(true);
  expect((await scan(start)).has(child)).toBe(true);
  expect((await scan(lines)).get(child)?.reportedAt).toBe(16000);
  expect((await scan([...lines, input("Next request")])).get(child)).toEqual({ reportedAt: undefined });
  expect((await scan([...lines, input("Next request"), line(25, { type: "task_complete", last_agent_message: "Next" })])).get(child)?.reportedAt).toBeUndefined();
  expect((await scan([meta(child, 10), input("unrelated")])).size).toBe(0);
});

test("the parent is read however the brief words where to send results", async () => {
  const handoff = "引継ぎ先 /tmp/p/item-" + parent + "-handoff.md。";
  for (const prompt of [
    "# 担当: item\n要件。親 " + parent + " に開始、詳細設計、進捗と完了を返す。担当は A だけ。" + handoff,
    "依頼。親" + parent + "へ各段階報告。" + handoff,
    "合否は実物で確認。 親は " + parent + "。開始・進捗・完了を伝える。" + handoff,
    "send_message で " + parent + " に「ok」と一度だけ返信して終了。",
    "Report progress to `" + parent + "` when done.",
  ]) {
    const found = await new CodexChildren().scan(files([meta(child, 10), input(prompt)]), closedParent);
    expect([prompt, found.has(child)]).toEqual([prompt, true]);
  }
  const started = performance.now();
  const spaces = await new CodexChildren().scan(files([meta(child, 10), input("親" + " ".repeat(2000) + "x " + parent)]), closedParent);
  expect(spaces.size).toBe(0);
  expect(performance.now() - started).toBeLessThan(500);
});

test("children started one after another, each inside the window of the launch before, are all taken", async () => {
  const ids = ["00000000-0000-7000-8000-000000000011", "00000000-0000-7000-8000-000000000012", "00000000-0000-7000-8000-000000000013"];
  const briefs = new Map(ids.map((id, i) => [id, fileOf([meta(id, 12 + i * 9), input("親 " + parent + " に完了を返す")])]));
  const launches = [launch(12), launch(21), launch(30)];
  const parentFile = async () => fileOf([meta(parent, 1), ...launches]);
  expect([...(await new CodexChildren().scan(briefs, parentFile)).keys()].sort()).toEqual(ids);
  const one = async () => fileOf([meta(parent, 1), launch(12, ["a", "b", "c"].map(() => "sh open.sh --codex /dev/ttys001 . b.md").join("; "))]);
  const together = new Map(ids.map((id) => [id, fileOf([meta(id, 12), input("親 " + parent + " に完了を返す")])]));
  expect((await new CodexChildren().scan(together, one)).size).toBe(3);
  expect((await new CodexChildren().scan(briefs, async () => fileOf([meta(parent, 1), launch(12), launch(21)]))).size).toBe(0);
});

test("a second candidate, competing launches, a failed or printed command and incidental ids do not match", async () => {
  const scan = (cmds: object[], prompt = "report to " + parent) => new CodexChildren().scan(
    files([meta(child, 10), input(prompt), input("reply to " + parent)]), async () => fileOf([meta(parent, 1), ...cmds]));
  for (const cmds of [[launch(20)], [launch(9, "codex task", 1)], [launch(9, "echo 'codex task'")]]) {
    expect((await scan(cmds)).size).toBe(0);
  }
  expect((await scan([launch(9), launch(10)])).size).toBe(1);
  for (const prompt of [
    "read /notes/" + parent, "reply to " + parent + " or reply to " + other, "返信先 " + parent + "、" + other,
    "ログ " + parent + " を読む。作業する。", "結果を報告する。引継ぎ先 /tmp/p/item-" + parent + "-handoff.md",
    "親 " + parent + " に返す。" + other + " から送られた結果も報告する",
  ]) {
    expect((await scan([launch()], prompt)).size).toBe(0);
  }
  const pair = files(start);
  pair.set(other, fileOf([meta(other, 11), input("reply to " + parent)]));
  expect((await new CodexChildren().scan(pair, closedParent)).size).toBe(0);
  pair.set(other, fileOf([meta(other, 100), input("reply to " + parent)]));
  expect((await new CodexChildren().scan(pair, async () => fileOf([meta(parent, 1), launch(), launch(99, "codex task")]))).size).toBe(2);
});

test("only successful result messages in this turn count", async () => {
  const summary = send("実装完了。途中経過や作業中の表示も確認しました。未確認の項目も表示されます。");
  const finished = await new CodexChildren().scan(files([...start, summary, done]), closedParent);
  expect(finished.get(child)?.reportedAt).toBe(16000);
  const fixed = await new CodexChildren().scan(files([...start, send("失敗していた処理を修正しました。"), done]), closedParent);
  expect(fixed.get(child)?.reportedAt).toBe(16000);
  const english = await new CodexChildren().scan(files([...start, send("Done."), done]), closedParent);
  expect(english.get(child)?.reportedAt).toBe(16000);
  for (const records of [
    [send("一部完了。実装完了")], [send("最終報告。失敗")], [send("未完了。実装しました")],
    [send("実装完了。検証は作業中です")], [send("実装完了。引き続き検証します")],
    [send("修正しました。検証はまだです")], [send("実装完了。未検証です")], [send("Done. Tests pending.")],
    [send("実装完了。検証は保留です")], [send("実装完了。検証は保留しています")], [send("Done. Verification deferred.")],
    [send("最終報告。作業を中断しています")], [send("最終報告。保留です")], [send("Final report: deferred.")],
    [send("失敗していた処理は現在も動きません。修正は完了しました。")],
    [send("最終報告。作業できませんでした")], [send("Final report: unable to finish.")],
    [send("Done. Tests failed.")], [send("Final report: partially done.")],
    [], [send("進捗です。実装完了")], [send("実装完了予定です")], [send("最終結果", other)], [send("最終報告", parent, "unknown")],
    [send("最終報告", parent, "accepted", null)], [send(), line(16, { type: "turn_aborted" })],
    [send(), line(16, { type: "task_started" })], [send(), line(16, { type: "custom_tool_call" }, "response_item")],
  ]) {
    const result = await new CodexChildren().scan(files([...start, ...records, done]), closedParent);
    expect(result.get(child)).toEqual({ reportedAt: undefined });
  }
});

test("a missing or unreadable starter leaves the child independent and can be retried", async () => {
  const scanner = new CodexChildren();
  const active = files(start);
  expect((await scanner.scan(active, async () => { throw new Error("gone"); })).size).toBe(0);
  expect((await scanner.scan(active, async () => ({
    size: 100, lastModified: 1, slice: () => ({ text: async () => { throw new Error("gone"); } }),
  }))).size).toBe(0);
  expect((await scanner.scan(active, closedParent)).has(child)).toBe(true);
});

test("reported results leave advice and suggestions while a question still gets a reply", () => {
  const view = { id: child, project: "app", slug: "app", state: "waiting" as const, sinceMs: 100, resultReported: true as const };
  const { sessions } = buildConciergePayload([{ view }], [], [], 0, "ja");
  expect(dropReason({ line: "app", targetId: child }, "check_result", sessions)).toBe("watched");
  const items = ["check_result", "reply"].map(kind => ({ kind, session_id: child, text: "Please check" }));
  expect(parseConciergeSuggestions(items, sessions).suggestions.map(s => s.kind)).toEqual(["reply"]);
  const fresh = buildConciergePayload([{ view: { ...view, state: "done", resultReported: undefined } }], [], [], 0, "ja");
  expect(parseConciergeSuggestions(items, fresh.sessions).suggestions.map(s => s.kind)).toEqual(["check_result"]);
  expect(suggestionsAt(parseConciergeSuggestions(items, fresh.sessions).suggestions, [view])).toEqual([]);
  expect(suggestionsAt(parseConciergeSuggestions(items, sessions).suggestions, [view])).toHaveLength(1);
});
