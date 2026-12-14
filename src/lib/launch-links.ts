// Links a session started in a terminal by another session to its parent from its start, before either sends a message
// (docs/design/watching.md "Watching", a session started in a terminal by another): by the parent's Bash command that
// starts it with a name, or by the one running session its first prompt names as where to send its messages

/** A session started by a launch call this long after the call counts as started by it */
export const LAUNCH_WINDOW_MS = 60_000;

/**
 * A process start is in whole seconds, cut down, so a process that started after a moment can read up to a second
 * before it. Same reason as PROC_START_SLACK_MS in src-tauri/src/liveness.rs
 */
export const PROC_START_SLACK_MS = 1_000;
/** The session a child's first prompt names was at work when it had a tool call (a tool_use or tool_result line) from
 * this long before the child's start to AT_WORK_AFTER_MS after it */
export const AT_WORK_BEFORE_MS = 60_000;
export const AT_WORK_AFTER_MS = 10_000;

/** Commands that only read or print: a `claude` in their quoted arguments is text, not a session they start */
const READERS = new Set(["echo", "printf", "grep", "egrep", "fgrep", "rg", "ps", "pgrep", "pkill", "cat", "sed", "awk", "jq", "git", "test", "["]);
/** Words that run the command after them */
const PREFIXES = new Set(["exec", "nohup", "env", "command", "time", "sudo"]);
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const HEREDOC_START = /<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/;

/** The command with each heredoc's body taken out (its lines up to the terminator) */
function withoutHeredocs(command: string): string {
  const out: string[] = [];
  let terminator: string | undefined;
  for (const line of command.split("\n")) {
    if (terminator !== undefined) {
      if (line.trim() === terminator) terminator = undefined;
      continue;
    }
    out.push(line);
    const m = line.match(HEREDOC_START);
    if (m) terminator = m[2];
  }
  return out.join("\n");
}

/** For each position, the index of the quote it is inside (-1 outside any). Backslash escapes count outside single quotes */
function quoteStarts(text: string): number[] {
  const at: number[] = new Array(text.length);
  let open = -1;
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    at[i] = open;
    if (c === "\\" && quote !== "'") {
      if (i + 1 < text.length) at[i + 1] = open;
      i++;
      continue;
    }
    if (open < 0 && (c === "'" || c === '"')) {
      open = i;
      quote = c;
    } else if (open >= 0 && c === quote) {
      open = -1;
      quote = "";
    }
  }
  return at;
}

/** Where the simple command around position i starts: after the last separator outside quotes before i */
function simpleCommandStart(text: string, quotes: number[], i: number): number {
  for (let j = i - 1; j >= 0; j--) {
    if (quotes[j] >= 0) continue;
    const c = text[j];
    if (c === ";" || c === "|" || c === "&" || c === "(" || c === "\n" || c === "{" || c === "`") return j + 1;
  }
  return 0;
}

/** The words of a stretch of text up to i, skipping environment assignments and PREFIXES at the front */
function leadingWords(stretch: string): string[] {
  const words = stretch.trim().split(/\s+/).filter(Boolean);
  let k = 0;
  while (k < words.length && (ENV_ASSIGNMENT.test(words[k]) || PREFIXES.has(words[k]))) k++;
  return words.slice(k);
}

const baseName = (word: string) => word.replace(/^.*\//, "");

/** Count actual commands, ignoring quoted examples and shell input. */
export function codexLaunchCount(argv: string[]): number {
  const shell = /^(?:ba|z)?sh$/.test(baseName(argv[0] ?? "")) && /^-[a-z]*c$/.test(argv[1] ?? "");
  const text = withoutHeredocs(shell ? argv[2] ?? "" : argv.join(" "));
  if (!text.includes("codex")) return 0;
  const quotes = quoteStarts(text);
  let count = 0;
  let start = 0;
  for (let i = 0; i <= text.length; i++) {
    if (i < text.length && (quotes[i] >= 0 || !";&|\n".includes(text[i]))) continue;
    const segment = text.slice(start, i);
    const segmentQuotes = quotes.slice(start, i).map((q) => (q >= 0 ? q - start : q));
    const words = leadingWords(segment);
    start = i + 1;
    const program = baseName(words[0] ?? "");
    if (program === "codex" && startsSession(words[1])) count++;
    if (!program || READERS.has(program)) continue;
    const mode = words.indexOf("--codex");
    if (mode > 0 && /^\/dev\/(?:tty|pts\/)/.test(words[mode + 1] ?? "") && words.length >= mode + 4) count++;
    if (program !== "codex") count += handedToTerminal(segment, segmentQuotes);
  }
  return count;
}

const startsSession = (word: string | undefined) => !/^(exec|resume|app-server|fork|--help|--version)$/.test(word ?? "");

/** Codex sessions a command that opens a terminal is given to run: a quoted argument that starts with `codex`
 * (`ghostty split-exec … "codex '…'"`, `tmux new-window "codex …"`), or `codex` right after `--` or `-e`
 * (`wezterm cli spawn -- codex`, `kitty -e codex`). Other unquoted `codex` words (`which codex`, a package name) aren't */
function handedToTerminal(segment: string, quotes: number[]): number {
  let count = 0;
  for (const m of segment.matchAll(/(?:[\w./~-]*\/)?codex(?=[\s"'\\]|$)/g)) {
    const at = m.index ?? 0;
    if (at > 0 && /[\w.@-]/.test(segment[at - 1])) continue;
    const q = quotes[at];
    const after = segment.slice(at + m[0].length).trim().split(/[\s"']+/)[0];
    if (q >= 0) {
      if (leadingWords(segment.slice(q + 1, at)).length === 0 && startsSession(after)) count++;
    } else if (/(?:^|\s)(?:--|-e)\s+$/.test(segment.slice(0, at)) && startsSession(after)) count++;
  }
  return count;
}

/**
 * The names a Bash command starts Claude Code sessions with (docs/design/watching.md "Watching", by command). A `claude`
 * word counts where a command starts (after environment assignments), outside quotes or at the start of a quoted string
 * a command is given to run, unless the command around that string only reads or prints (READERS). Not inside a
 * heredoc's body. The name is the value of `--name <v>`, `--name=<v>` or `-n <v>` in that invocation, when it is a plain
 * name
 */
export function launchedNames(command: string): string[] {
  const text = withoutHeredocs(command);
  const quotes = quoteStarts(text);
  const names: string[] = [];
  for (const m of text.matchAll(/(?:[\w./~-]*\/)?claude(?=[\s"'\\]|$)/g)) {
    const i = m.index ?? 0;
    if (i > 0 && /[\w.-]/.test(text[i - 1])) continue;
    const q = quotes[i];
    let end: number;
    if (q >= 0) {
      // In a quoted string: it has to be the string's command
      if (leadingWords(text.slice(q + 1, i)).length > 0) continue;
      const head = leadingWords(text.slice(simpleCommandStart(text, quotes, q), q))[0];
      if (head === undefined || READERS.has(baseName(head))) continue;
      // To the end of the quoted string (its closing quote is the last position marked inside it)
      end = i;
      while (end < text.length && quotes[end] === q) end++;
    } else {
      if (leadingWords(text.slice(simpleCommandStart(text, quotes, i), i)).length > 0) continue;
      end = i;
      while (end < text.length && !(quotes[end] < 0 && /[;|&\n)]/.test(text[end]))) end++;
    }
    const invocation = text.slice(i + m[0].length, end).replace(/\\(["'])/g, "$1");
    const flag = invocation.match(/(?:^|\s)(?:--name(?:=|\s+)|-n\s+)(["']?)([^\s"']+)\1/);
    if (flag && NAME.test(flag[2])) names.push(flag[2]);
  }
  return [...new Set(names)];
}

/** The words of a first prompt's send lines that could name a session (a name or a desktop app `local_…` id) */
export function promptRecipients(sendLines: readonly string[]): string[] {
  const words = new Set<string>();
  for (const line of sendLines) {
    for (const m of line.matchAll(/[A-Za-z0-9_][A-Za-z0-9._-]*/g)) {
      const word = m[0].replace(/[.-]+$/, "");
      if (word) words.add(word);
    }
  }
  return [...words];
}

/** A running session as launchLinks reads it */
export interface LaunchSession {
  sessionId: string;
  name?: string;
  hostSessionId?: string;
  startedAt?: number;
  /** Started by another session, by its first prompt (isChildSession in lib/watching.ts) */
  isChild: boolean;
  /** Its launch calls: the names each starts (launchedNames), when it was made, and whether its result failed
   * (undefined while the result isn't read) */
  launches: readonly { names: readonly string[]; at: number; failed?: boolean }[];
  /** The words its first prompt's send lines give (promptRecipients) */
  recipients: readonly string[];
  /** The times of its tool calls and tool results */
  toolMarks: readonly number[];
}

export interface LaunchLink {
  parent: string;
  child: string;
  /** The child's start */
  at: number;
  by: "command" | "prompt";
}

/** What a word names among sessions: those with that `name`, and those with that `hostSessionId`, in the order given */
export function sessionsByWord<T extends { name?: string; hostSessionId?: string }>(
  sessions: readonly T[],
): (word: string) => { byName: readonly T[]; byHostId: readonly T[] } {
  const byName = new Map<string, T[]>();
  const byHostId = new Map<string, T[]>();
  const push = (index: Map<string, T[]>, key: string | undefined, s: T) => {
    if (!key) return;
    const list = index.get(key);
    if (list) list.push(s);
    else index.set(key, [s]);
  };
  for (const s of sessions) {
    push(byName, s.name, s);
    push(byHostId, s.hostSessionId, s);
  }
  return (word) => ({ byName: byName.get(word) ?? [], byHostId: byHostId.get(word) ?? [] });
}

/**
 * The running session a child's first prompt names as where to send its messages: "none" when its recipients name no
 * running session other than itself, "ambiguous" when they name two or more, or a word is the name of two or more
 */
export function promptNamed(child: LaunchSession, sessions: readonly LaunchSession[]): { session: LaunchSession } | "none" | "ambiguous" {
  const named = new Map<string, LaunchSession>();
  const lookup = sessionsByWord(sessions);
  for (const word of child.recipients) {
    const { byName, byHostId } = lookup(word);
    const matches = new Map<string, LaunchSession>();
    for (const s of [...byName, ...byHostId]) if (s.sessionId !== child.sessionId) matches.set(s.sessionId, s);
    if (matches.size > 1) return "ambiguous";
    for (const s of matches.values()) named.set(s.sessionId, s);
  }
  if (named.size > 1) return "ambiguous";
  const [session] = named.values();
  return session ? { session } : "none";
}

/** Whether the session had a tool call or result from AT_WORK_BEFORE_MS before t to AT_WORK_AFTER_MS after it */
export function atWorkAt(session: LaunchSession, t: number): boolean {
  return session.toolMarks.some((m) => m >= t - AT_WORK_BEFORE_MS && m <= t + AT_WORK_AFTER_MS);
}

/**
 * The parent and child pairs started in a terminal (docs/design/watching.md "Watching", detailed design): by command (a
 * launch call naming exactly one session that started within LAUNCH_WINDOW_MS after it, and no other call naming it
 * then) or by prompt (the child's recipients name exactly one running session, which was at work at the child's start).
 * Both need the child to be a child by its first prompt and the parent to have started before it (startedBefore in watching.ts). A child linked both
 * ways to different parents keeps the command's
 */
export function launchLinks(sessions: readonly LaunchSession[]): LaunchLink[] {
  const byCommand = new Map<string, LaunchLink>();
  const byPrompt = new Map<string, LaunchLink>();
  const isChildOf = (parent: LaunchSession, child: LaunchSession) =>
    child.isChild &&
    child.sessionId !== parent.sessionId &&
    child.startedAt !== undefined &&
    parent.startedAt !== undefined &&
    parent.startedAt < child.startedAt;

  const calls = sessions.flatMap((s) =>
    s.launches.filter((l) => l.failed !== true).flatMap((l) => l.names.map((name) => ({ from: s, name, at: l.at }))),
  );
  const inWindow = (at: number, startedAt: number | undefined) =>
    startedAt !== undefined && startedAt >= at - PROC_START_SLACK_MS && startedAt <= at + LAUNCH_WINDOW_MS;
  for (const call of calls) {
    const started = sessions.filter((s) => s.name === call.name && s.sessionId !== call.from.sessionId && inWindow(call.at, s.startedAt));
    if (started.length !== 1) continue;
    const child = started[0];
    if (!isChildOf(call.from, child)) continue;
    const naming = calls.filter((c) => c.name === call.name && inWindow(c.at, child.startedAt));
    if (naming.length !== 1) continue;
    byCommand.set(child.sessionId, { parent: call.from.sessionId, child: child.sessionId, at: child.startedAt as number, by: "command" });
  }

  for (const child of sessions) {
    if (!child.isChild || child.startedAt === undefined) continue;
    const named = promptNamed(child, sessions);
    if (typeof named !== "object") continue;
    const parent = named.session;
    if (!isChildOf(parent, child) || !atWorkAt(parent, child.startedAt)) continue;
    byPrompt.set(child.sessionId, { parent: parent.sessionId, child: child.sessionId, at: child.startedAt, by: "prompt" });
  }

  const links = [...byCommand.values()];
  for (const [child, link] of byPrompt) if (!byCommand.has(child)) links.push(link);
  return links;
}
