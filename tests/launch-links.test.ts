// A session started in a terminal by another is linked to its parent from its start (docs/design/watching.md "Watching")
import { describe, expect, test } from "bun:test";
import {
  AT_WORK_AFTER_MS,
  AT_WORK_BEFORE_MS,
  LAUNCH_WINDOW_MS,
  PROC_START_SLACK_MS,
  codexLaunchCount,
  launchedNames,
  launchLinks,
  promptRecipients,
  sessionsByWord,
  type LaunchSession,
} from "../src/lib/launch-links";
import { sessionStartOf, turnAfterWatch } from "../src/lib/watching";

describe("codexLaunchCount", () => {
  const zsh = (command: string) => ["/bin/zsh", "-lc", command];
  const scenes: [string, string, number][] = [
    ["a direct start", `codex "do it"`, 1],
    ["a launcher with --codex and a tty", `sh spawn.sh --codex /dev/ttys001 "$PWD" /tmp/p.md`, 1],
    ["a terminal helper given a quoted codex command",
      `sh load-check.sh && ghostty split-exec /dev/ttys011 down "$PWD" "codex --sandbox read-only '親 x に返信'"`, 1],
    ["tmux with a quoted command", `tmux new-window 'codex "task"'`, 1],
    ["after -- or -e", `wezterm cli spawn -- codex "task"; kitty -e codex`, 2],
    ["codex exec and resume aren't new sessions", `codex exec "x"; tmux new-window "codex resume abc"`, 0],
    ["printed, searched or named only", `echo "codex task"; ps aux | grep codex; which codex; npm i -g @openai/codex`, 0],
    ["a quoted string that only mentions codex", `tmux new-window "vim codex.md"`, 0],
    ["text that starts with codex, given to other commands",
      `gh issue comment 5 --body "codex fix"; bun run t.ts "codex children"; curl -d "codex x" http://a`, 0],
    ["a reader inside a subshell", `(echo "codex task")`, 0],
    ["a direct start inside a subshell", `(codex "task")`, 1],
    ["a direct start right before a separator", `cd x; codex; (codex)`, 2],
    ["a search pattern after -e", `grep -e codex; rg -e codex`, 0],
    ["after -- in a command that isn't the last", `wezterm cli spawn -- codex; ls`, 1],
  ];
  for (const [name, command, count] of scenes) test(name, () => expect(codexLaunchCount(zsh(command))).toBe(count));
  test("a long word doesn't slow it", () => {
    const started = performance.now();
    expect(codexLaunchCount(zsh("a".repeat(200_000) + "codex"))).toBe(0);
    expect(launchedNames("a".repeat(200_000) + "claude")).toEqual([]);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe("launchedNames", () => {
  const scenes: [string, string, string[]][] = [
    ["a direct start", `claude --name kid "do it"`, ["kid"]],
    ["claude right before a separator gives no name, even in a quoted command",
      `sh -c "claude; tail -n 5 x"; ssh h "claude; echo -n x"; (claude) -n y`, []],
    ["-n and --name=", `claude -n kid; claude --name=kid2 "x"`, ["kid", "kid2"]],
    ["after environment assignments and a path", `CLAUDE_CONFIG_DIR=/x /usr/local/bin/claude --model sonnet --name kid "x"`, ["kid"]],
    ["a quoted string a terminal helper runs", `ghostty split /dev/ttys002 down /w "claude --resume abc --name kid --effort high \\"$(cat /tmp/p.md)\\""`, ["kid"]],
    ["a quoted name", `claude --name 'kid' "x"`, ["kid"]],
    ["inside echo", `echo "claude --name kid"`, []],
    ["a check of a running one", `sleep 6; ps -t ttys002 -o command | grep -c "claude --name kid"`, []],
    ["a regex is not a name", `ps -t ttys013 -o command | grep -o "claude --name [^ ]*"`, []],
    ["a variable is not a name", `claude --name $NAME "x"`, []],
    ["in a heredoc's body", `cat > /tmp/run.sh <<'EOF'\nclaude --name kid "x"\nEOF\nls`, []],
    ["after a heredoc", `cat > /tmp/a <<EOF\nx\nEOF\nclaude --name kid "x"`, ["kid"]],
    ["a word in a commit message", `git commit -m "claude --name kid"`, []],
    ["not the quoted string's command", `osascript -e "tell app to run claude --name kid"`, []],
    ["claude in another word", `myclaude --name kid; claude-code --name kid2`, []],
    ["no name", `claude "x"`, []],
    ["another command's -n", `head -n 5 claude.txt`, []],
  ];
  for (const [scene, command, want] of scenes) test(scene, () => expect(launchedNames(command)).toEqual(want));
});

test("promptRecipients takes the words of the send lines", () => {
  expect(promptRecipients(["- 区切りごとに SendMessage で `tomarigi-desktop-45` に報告する。", "親は p-1. SendMessage で親に"])).toEqual(
    expect.arrayContaining(["SendMessage", "tomarigi-desktop-45", "p-1"]),
  );
  expect(promptRecipients(["send_message to local_0a1b-2c3d."])).toContain("local_0a1b-2c3d");
});

const T = Date.parse("2026-12-05T14:28:40.556Z");
const parent = (over: Partial<LaunchSession> = {}): LaunchSession => ({
  sessionId: "p",
  name: "proj-45",
  startedAt: T - 3_600_000,
  isChild: false,
  launches: [],
  recipients: [],
  toolMarks: [T - 2_000],
  ...over,
});
const child = (over: Partial<LaunchSession> = {}): LaunchSession => ({
  sessionId: "c",
  name: "proj-kid",
  startedAt: T,
  isChild: true,
  launches: [],
  recipients: [],
  toolMarks: [],
  ...over,
});
const pairs = (sessions: LaunchSession[]) => launchLinks(sessions).map((l) => `${l.parent}->${l.child} ${l.by}`);

describe("launchLinks", () => {
  test("a direct start links by command", () => {
    const p = parent({ launches: [{ names: ["proj-kid"], at: T - 500, failed: false }] });
    expect(launchLinks([p, child()])).toEqual([{ parent: "p", child: "c", at: T, by: "command" }]);
  });

  test("a pending call counts; a failed one doesn't", () => {
    expect(pairs([parent({ launches: [{ names: ["proj-kid"], at: T - 500 }] }), child()])).toEqual(["p->c command"]);
    expect(pairs([parent({ toolMarks: [], launches: [{ names: ["proj-kid"], at: T - 500, failed: true }] }), child()])).toEqual([]);
  });

  test("a session of that name started outside the call's window isn't linked", () => {
    const p = parent({ toolMarks: [], launches: [{ names: ["proj-kid"], at: T - LAUNCH_WINDOW_MS - 1 }] });
    expect(pairs([p, child()])).toEqual([]);
    expect(pairs([parent({ toolMarks: [], launches: [{ names: ["proj-kid"], at: T + PROC_START_SLACK_MS + 1 }] }), child()])).toEqual([]);
  });

  test("starts cut down to the second: a call in the child's second links, but a parent that started in the child's second isn't before it", () => {
    const second = Math.floor(T / 1000) * 1000;
    const call = second + 400;
    const p = parent({ startedAt: second - 1_000, toolMarks: [], launches: [{ names: ["proj-kid"], at: call }] });
    expect(launchLinks([p, child({ startedAt: second })])).toEqual([{ parent: "p", child: "c", at: second, by: "command" }]);
    expect(pairs([parent({ startedAt: second, toolMarks: [], launches: [{ names: ["proj-kid"], at: call }] }), child({ startedAt: second })])).toEqual([]);
    expect(pairs([parent({ startedAt: second, toolMarks: [], launches: [{ names: ["proj-kid"], at: second + PROC_START_SLACK_MS + 1 }] }), child({ startedAt: second })])).toEqual([]);
  });

  test("two sessions of that name started in the window: none", () => {
    const p = parent({ toolMarks: [], launches: [{ names: ["proj-kid"], at: T - 500 }] });
    expect(pairs([p, child(), child({ sessionId: "c2", startedAt: T + 1_000 })])).toEqual([]);
  });

  test("two calls naming the child: none", () => {
    const a = parent({ toolMarks: [], launches: [{ names: ["proj-kid"], at: T - 500 }] });
    const b = parent({ sessionId: "q", name: "other", toolMarks: [], launches: [{ names: ["proj-kid"], at: T - 800 }] });
    expect(pairs([a, b, child()])).toEqual([]);
  });

  test("a start through a script links by the one session the prompt names", () => {
    expect(pairs([parent(), child({ recipients: ["SendMessage", "proj-45"] })])).toEqual(["p->c prompt"]);
  });

  test("by a desktop app parent's id", () => {
    const p = parent({ name: undefined, hostSessionId: "local_0a1b" });
    expect(pairs([p, child({ recipients: ["local_0a1b"] })])).toEqual(["p->c prompt"]);
  });

  test("two running sessions named in the prompt: none", () => {
    const other = parent({ sessionId: "q", name: "proj-46" });
    expect(pairs([parent(), other, child({ recipients: ["proj-45", "proj-46"] })])).toEqual([]);
  });

  test("two running sessions with the parent's name: none", () => {
    const twin = parent({ sessionId: "q" });
    expect(pairs([parent(), twin, child({ recipients: ["proj-45"] })])).toEqual([]);
  });

  test("the session named started after the child: none", () => {
    expect(pairs([parent({ startedAt: T + 1 }), child({ recipients: ["proj-45"] })])).toEqual([]);
  });

  test("the session named wasn't at work at the child's start: none", () => {
    const recipients = ["proj-45"];
    expect(pairs([parent({ toolMarks: [T - AT_WORK_BEFORE_MS - 1] }), child({ recipients })])).toEqual([]);
    expect(pairs([parent({ toolMarks: [T + AT_WORK_AFTER_MS + 1] }), child({ recipients })])).toEqual([]);
    expect(pairs([parent({ toolMarks: [T + AT_WORK_AFTER_MS] }), child({ recipients })])).toEqual(["p->c prompt"]);
  });

  test("a session not started by another isn't linked either way", () => {
    const p = parent({ launches: [{ names: ["proj-kid"], at: T - 500 }] });
    expect(pairs([p, child({ isChild: false, recipients: ["proj-45"] })])).toEqual([]);
  });

  test("the child itself and unnamed sessions don't count", () => {
    expect(pairs([parent(), child({ recipients: ["proj-kid", "proj-45"] })])).toEqual(["p->c prompt"]);
  });

  test("linked both ways to different parents: the command's", () => {
    const starter = parent({ sessionId: "s", name: "starter", toolMarks: [], launches: [{ names: ["proj-kid"], at: T - 500 }] });
    expect(pairs([starter, parent(), child({ recipients: ["proj-45"] })])).toEqual(["s->c command"]);
  });
});

describe("sessionsByWord", () => {
  test("gives the sessions a word names by name and by host id, in the order given", () => {
    const a = { name: "x", hostSessionId: "local_1" };
    const b = { name: "x" };
    const c = { name: "y", hostSessionId: "x" };
    const of = sessionsByWord([a, b, c]);
    expect(of("x")).toEqual({ byName: [a, b], byHostId: [c] });
    expect(of("local_1")).toEqual({ byName: [], byHostId: [a] });
    expect(of("none")).toEqual({ byName: [], byHostId: [] });
  });
});

describe("a session's start", () => {
  test("is the process's start when it is known, else startedAt", () => {
    expect(sessionStartOf({ startedAt: 1_000, procStartedAt: 400 })).toBe(400);
    expect(sessionStartOf({ startedAt: 1_000 })).toBe(1_000);
    expect(sessionStartOf({})).toBeUndefined();
  });

  test("a child that waited at the trust dialog is watched through a turn its parent started while it waited", () => {
    // The process started at 0, the parent's turn at 120 s, and the child got past the dialog (startedAt) at 300 s
    const child = { startedAt: 300_000, procStartedAt: 0 };
    const ledger = [{ startAt: 120_000, sentTo: new Set<string>(), messages: [], starter: { kind: "typed" as const } }];
    const world = { sessionOf: () => undefined, senderIs: () => "other" as const };
    const watched = (start: number | undefined) => [{ sessionId: "c", startedAt: start }];
    expect(turnAfterWatch(130_000, ledger, watched(sessionStartOf(child)), world)).toBe(true);
    expect(turnAfterWatch(130_000, ledger, watched(child.startedAt), world)).toBe(false);
  });
});
