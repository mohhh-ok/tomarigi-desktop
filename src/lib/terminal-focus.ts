// Clicking a bird or row moves to the terminal pane where that agent is running (not in the tomarigi Chrome
// extension; a feature added in the desktop version. docs/design/jumping-to-terminal.md "Jumping to the terminal pane").
// The mapping is done on the Rust side (src-tauri/src/focus): pid → tty and ancestor processes from ps → the terminal
// app that owns them → that terminal's adapter (Ghostty, iTerm2, Terminal.app, WezTerm, kitty, through tmux).
// The pid comes from sessionId in <config>/sessions/<pid>.json for Claude Code (focus_session), and from the process
// that has thread-writer-locks/<threadId>.lock open for Codex (focus_codex), or the TUI matched to the thread when the
// shared codex app-server holds the lock; other agents pass their pid to focusPid. A Claude Code session of the Claude
// desktop app has no pane: it is opened in that app first (open_desktop_session, src-tauri/src/focus/desktop.rs).
// A ChatGPT dot has no pane either: the ChatGPT app is brought forward (focus_app).
// Anything that can't be mapped (ended sessions, mock) does nothing.
import { invoke } from "@tauri-apps/api/core";
import type { RootEntry } from "./settings-store";
import { codexDirOf, codexThreadIdOf, configDirOf, jumpPidOf, predecessorsOf } from "./sessions";
import { CHATGPT_APP_BUNDLE_ID } from "./chatgpt-dots";

/** How far a jump got, as FocusLevel in src-tauri/src/focus/mod.rs serializes it. pane: the pane was focused. app: only
 * the terminal app was brought to the front. none: nothing was done. permission: macOS refused Tomarigi's control of
 * the terminal app (docs/design/jumping-to-terminal.md) */
export const FOCUS_LEVELS = ["pane", "app", "none", "permission"] as const;
export type FocusLevel = (typeof FOCUS_LEVELS)[number];
export type FocusResult = { level: FocusLevel; detail: string };

/** Jumps to the terminal pane where pid runs. With fallbackToApp, the owning app is still brought to the front when
 * its pane can't be found */
export function focusPid(pid: number, fallbackToApp = true): Promise<FocusResult> {
  return invoke<FocusResult>("focus_pid", { pid, fallbackToApp });
}

type FocusTarget =
  | {
      kind: "claude";
      configDir: string; // ~/.claude etc. (parent of the watched folder <config>/projects)
      sessionId: string;
    }
  | {
      kind: "codex";
      codexDir: string; // ~/.codex (parent of the watched folder ~/.codex/sessions, or the watched folder itself)
      threadId: string;
    }
  | {
      // The other agents (docs/design/agents.md "Agents"): the pid their adapter matched on the last scan
      kind: "pid";
      pid: number;
    }
  | {
      // An app with no terminal pane (ChatGPT dots: the app's main process, docs/design/chatgpt-dots.md)
      kind: "app";
      pid: number;
      bundleId: string;
    };

/**
 * Builds the target from SessionView.id / SessionEvent.sessionId / ChickView.id.
 * Claude Code ids are `<rootId>/<slug>/<sessionId>.jsonl` from lib/sessions.ts (chicks have `/<file name>` after
 * it); chicks move to their parent's session. Codex ids are `<rootId>/codex/YYYY/MM/DD/rollout-<time>-<threadId>.jsonl`.
 */
export function focusTargetOf(id: string, roots: RootEntry[]): FocusTarget | null {
  const parts = id.split("/");
  const root = roots.find((r) => r.id === parts[0]);
  if (!root) return null;
  if (root.kind === "chatgpt-dot") {
    const pid = jumpPidOf(id);
    return pid === undefined ? null : { kind: "app", pid, bundleId: CHATGPT_APP_BUNDLE_ID };
  }
  // When several sessions share a cwd only the one written last has a pid; the others do nothing on click
  if (root.kind !== "claude" && root.kind !== "codex") {
    const pid = jumpPidOf(id);
    return pid === undefined ? null : { kind: "pid", pid };
  }
  if (root.kind === "codex") {
    const threadId = codexThreadIdOf(parts[parts.length - 1]);
    if (parts[1] !== "codex" || !threadId) return null;
    // A thread held by the shared app-server has its TUI's pid; the lock's holder has no terminal
    const pid = jumpPidOf(id);
    if (pid !== undefined) return { kind: "pid", pid };
    return { kind: "codex", codexDir: codexDirOf(root), threadId };
  }
  const file = parts[2];
  if (root.kind !== "claude" || !file?.endsWith(".jsonl")) return null;
  return { kind: "claude", configDir: configDirOf(root), sessionId: file.slice(0, -".jsonl".length) };
}

const NOTHING: FocusResult = { level: "none", detail: "no target" };

/** Goes where a press on the bird goes; what it got, for the report window to say (R22). Invokes that answer nothing
 * (a mock in tests) count as nothing done */
export async function focusSession(id: string, roots: RootEntry[]): Promise<FocusResult> {
  const target = focusTargetOf(id, roots);
  if (!target) return NOTHING;
  const got = (r: FocusResult | undefined) => r ?? NOTHING;
  if (target.kind === "pid") return got(await focusPid(target.pid));
  if (target.kind === "app") return got(await invoke<FocusResult>("focus_app", { pid: target.pid, bundleId: target.bundleId }));
  if (target.kind === "codex") {
    return got(await invoke<FocusResult>("focus_codex", { codexDir: target.codexDir, threadId: target.threadId, fallbackToApp: true }));
  }
  // A session of the Claude desktop app opens there, before any terminal is looked for (a chick's target is its
  // parent's session, so a chick opens its parent's)
  const desktop = got(await invoke<FocusResult>("open_desktop_session", { sessionId: target.sessionId }));
  if (desktop.level !== "none") return desktop;
  // A conversation handed over to another session may run in a Claude Code background process whose tty isn't
  // a terminal pane; the pane showing it is the process of a session it came from, so try those in turn.
  // Only a pane-level focus counts as found; when none is, the app owning the first session is brought to the front
  const sessionIds = [target.sessionId, ...predecessorsOf(target.sessionId)];
  const focus = async (sessionId: string, fallbackToApp: boolean) =>
    got(await invoke<FocusResult>("focus_session", { configDir: target.configDir, sessionId, fallbackToApp }));
  let last = NOTHING;
  for (const sessionId of sessionIds) {
    last = await focus(sessionId, sessionIds.length === 1);
    if (last.level === "pane") return last;
    // macOS refused the control of the terminal app: that is what the user needs to hear, not the sessions before it
    if (last.level === "permission") break;
  }
  return sessionIds.length > 1 ? focus(target.sessionId, true) : last;
}
