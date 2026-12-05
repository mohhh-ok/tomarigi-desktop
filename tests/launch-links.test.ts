// A session started in a terminal by another is linked to its parent from its start (docs/design/watching.md "Watching")
import { describe, expect, test } from "bun:test";
import {
  AT_WORK_AFTER_MS,
  AT_WORK_BEFORE_MS,
  LAUNCH_WINDOW_MS,
  launchedNames,
  launchLinks,
  promptRecipients,
  type LaunchSession,
} from "../src/lib/launch-links";

describe("launchedNames", () => {
  const scenes: [string, string, string[]][] = [
    ["a direct start", `claude --name kid "do it"`, ["kid"]],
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
    expect(pairs([parent({ toolMarks: [], launches: [{ names: ["proj-kid"], at: T + 1 }] }), child()])).toEqual([]);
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
