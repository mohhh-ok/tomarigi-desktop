// The lines the user pastes for R27 (docs/design/reports.md "What the user pastes (R27)")
import { describe, expect, test } from "bun:test";
import { claudeLine, codexCommand, codexHook } from "../src/lib/report-paste-lines";
import { registerButton } from "../src/lib/report-skill";
import { pasteLines, mockSkillRows, stateLines } from "../src/perch/settings/report-settings";

describe("claudeLine", () => {
  test("names the text's file in the root's own skill folder", () => {
    expect(claudeLine("/Users/me/.claude/skills/tomarigi-report", "ja")).toBe("@/Users/me/.claude/skills/tomarigi-report/reply-as-report.ja.md");
    expect(claudeLine("/Users/me/.claude2/skills/tomarigi-report/", "en")).toBe("@/Users/me/.claude2/skills/tomarigi-report/reply-as-report.en.md");
  });

  test("forward slashes for Windows, and a backslash before each space, as Claude Code's docs say", () => {
    expect(claudeLine("C:\\Users\\a b\\.claude\\skills\\tomarigi-report", "ja")).toBe("@C:/Users/a\\ b/.claude/skills/tomarigi-report/reply-as-report.ja.md");
  });
});

describe("codexHook", () => {
  const parse = (toml: string) => Bun.TOML.parse(toml) as { hooks: { SessionStart: { matcher: string; hooks: { type: string; command: string; statusMessage?: string }[] }[] } };

  test("pasted after other keys and tables, it is one SessionStart hook running the skill's command", () => {
    const existing = 'model = "gpt"\n\n[features]\nshell_snapshot = true\n\n[[hooks.SessionStart]]\n[[hooks.SessionStart.hooks]]\ntype = "command"\ncommand = "echo mine"\n';
    const toml = parse(`${existing}\n${codexHook("/Users/me/.agents/skills/tomarigi-report", "ja", false)}\n`);
    const ours = toml.hooks.SessionStart[1];
    expect(ours.matcher).toBe("startup|clear|compact");
    expect(ours.hooks).toEqual([{ type: "command", command: '"/Users/me/.agents/skills/tomarigi-report/send" --print-text ja', statusMessage: "Tomarigi: 報告の送り方を読み込む" }]);
    expect(toml.hooks.SessionStart[0].hooks[0].command).toBe("echo mine");
  });

  test("a Windows path, a space and a quote survive TOML", () => {
    for (const [folder, windows] of [
      ["C:\\Users\\a b\\.agents\\skills\\tomarigi-report", true],
      ['/Users/o"neil/.agents/skills/tomarigi-report', false],
    ] as const) {
      const command = parse(codexHook(folder, "en", windows)).hooks.SessionStart[0].hooks[0].command;
      expect(command).toBe(codexCommand(folder, "en", windows));
    }
    expect(codexCommand("C:\\Users\\a b\\.agents\\skills\\tomarigi-report\\", "en", true)).toBe('"C:\\Users\\a b\\.agents\\skills\\tomarigi-report\\send.exe" --print-text en');
  });
});

describe("pasteLines", () => {
  test("one per row, Claude Code roots to their CLAUDE.md and Codex to config.toml, in the UI language", () => {
    const lines = pasteLines(mockSkillRows("ours,none,ours"), "ja-JP");
    expect(lines.map((l) => l.file)).toEqual(["~/.claude/CLAUDE.md", "~/.claude2/CLAUDE.md", "~/.codex/config.toml"]);
    expect(lines[1].text).toBe("@/Users/you/.claude2/skills/tomarigi-report/reply-as-report.ja.md");
    expect(lines[2].text).toContain('"/Users/you/.agents/skills/tomarigi-report/send\\" --print-text ja');
    expect(lines[2].installed).toBe(false);
    expect(pasteLines(mockSkillRows("ours,ours"), "fr")[0].text).toEndWith("reply-as-report.en.md");
  });

  // Every SkillStateName, and `none` for an agent not installed
  const firstRowOf = (state: string) => pasteLines(mockSkillRows(`${state},none`), "en")[0];
  const STATES = ["ours", "missing", "other-build", "other-checkout", "broken", "foreign", "none", "other-app"];

  test("registered only where this build's skill is (a line pasted before Turn on points at nothing)", () => {
    expect(STATES.map((s) => firstRowOf(s).registered)).toEqual([true, false, false, false, false, false, false, false]);
  });

  test("the note names the button the row shows, and is left out where the row has none", () => {
    expect(STATES.map((s) => firstRowOf(s).button)).toEqual([null, "reportsSkillRegister", "reportsSkillReplace", "reportsSkillReplace", "reportsSkillRegister", null, null, "reportsSkillReceive"]);
  });
});

// Whether the other app is known to be on this computer changes every row, not only the one it was seen on
describe("a row's words and button", () => {
  const rowOf = (state: string) => mockSkillRows(state)[0];
  const OFF = ["reportsSkillOffNote", "reportsSkillUnregister"];
  const TABLE: [state: string, otherApp: string | undefined, pressed: { takenFrom?: string; justRegistered?: boolean }, lines: string[][], button: string | null][] = [
    ["ours", undefined, {}, [["reportsSkillOurs"]], null],
    ["ours", undefined, { justRegistered: true }, [["reportsSkillJustRegistered"]], null],
    ["ours", "Hatobumi", {}, [["reportsSkillComesHere"], OFF], null],
    ["ours", "Hatobumi", { justRegistered: true }, [["reportsSkillFromNewConversations"], OFF], null],
    ["ours", "Hatobumi", { justRegistered: true, takenFrom: "Hatobumi" }, [["reportsSkillJustReceived", "Hatobumi"], OFF], null],
    ["missing", undefined, {}, [["reportsSkillMissing"]], "reportsSkillRegister"],
    ["missing", "Hatobumi", {}, [["reportsSkillNeither", "Hatobumi"]], "reportsSkillReceive"],
    // Seeing this row is what makes the other app known, so there is no case without it
    ["other-app", "Hatobumi", {}, [["reportsSkillOtherApp", "Hatobumi", "reportsSkillReceive"]], "reportsSkillReceive"],
    ["other-build", "Hatobumi", {}, [["reportsSkillOtherBuild"]], "reportsSkillReplace"],
    ["broken", "Hatobumi", {}, [["reportsSkillBroken"]], "reportsSkillRegister"],
    ["foreign", "Hatobumi", {}, [["reportsSkillForeign"]], null],
    ["none", "Hatobumi", {}, [["reportsSkillNotInstalled"]], null],
  ];
  test.each(TABLE)("%s, the other app %p, %p", (state, otherApp, pressed, lines, button) => {
    expect<unknown>(stateLines(rowOf(state), { otherApp, ...pressed })).toEqual(lines);
    expect<unknown>(registerButton(rowOf(state), otherApp)).toBe(button);
    expect<unknown>(pasteLines([rowOf(state)], "en", otherApp)[0].button).toBe(button);
  });
});
