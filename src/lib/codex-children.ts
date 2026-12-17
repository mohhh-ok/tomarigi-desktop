import { isMachineContext } from "./codex-transcript";
import { isRecord, parseObject, parseTime, str } from "./agent-tail";
import { completeLines } from "./complete-lines";
import { LAUNCH_WINDOW_MS, codexLaunchCount } from "./launch-links";
import type { NativeFile } from "./native-fs";

type Rollout = Pick<NativeFile, "size" | "lastModified" | "slice">;
type Launch = { start: number; end: number };
interface Evidence {
  offset: number;
  size: number;
  modified: number;
  id?: string;
  started?: number;
  firstRead: boolean;
  parent?: string;
  launches: Launch[];
  sent?: boolean;
  reportedAt?: number;
}

// An id on its own: not part of a path, a file name or a longer token
const ID = /(?<![\w./-])[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\w/-]|\.\w)/gi;
const SENDING = /返[信すし]|報告|連絡|送[信るりっ]|\b(?:reply|report|send|notify)\b/i;
const NAMED_PARENT = /(?:親|\bparent)\s*(?:session|セッション)?\s*(?:は|is)?\s*[:：=]?\s*[\x60"'(（]?$/i;

/** The one id a brief tells to send results to. Parents phrase it freely (「親 <id> に…返す」, 「<id> へ報告」, "reply to
 * <id>"), so an id counts when its sentence says to send something or it is named as the parent; any other id in such
 * a sentence makes it ambiguous. Ids inside paths never count, as briefs carry the parent's id in file names */
function replyAddress(text: string): string | undefined {
  const ids = new Set<string>();
  for (const sentence of text.split(/[。！？!?\n]|\.\s/)) {
    for (const m of sentence.matchAll(ID)) {
      // Only the text just before the id: the words naming the parent are short, and a long run of spaces can't slow it
      const before = sentence.slice(Math.max(0, m.index - 24), m.index);
      if (SENDING.test(sentence) || NAMED_PARENT.test(before)) ids.add(m[0].toLowerCase());
    }
  }
  return ids.size === 1 ? [...ids][0] : undefined;
}

function reported(item: Record<string, unknown>, parent: string): boolean {
  const args = item.arguments;
  if (item.tool !== "send_message" || item.status !== "completed" || !isRecord(args) ||
    args.sessionId !== parent || typeof args.text !== "string") return false;
  const result = item.result;
  if (!isRecord(result) || result.isError || !Array.isArray(result.content)) return false;
  const delivered = result.content.some((block: unknown) => {
    if (!isRecord(block) || block.type !== "text") return false;
    const receipt = parseObject(str(block.text) ?? "");
    return !!str(receipt?.messageId) && /^(socket-written|accepted|started|steered)$/.test(str(receipt?.status) ?? "");
  });
  if (!delivered || /未完了|未実装|未対応|失敗(?!していた|してた|[：:\s]*0)|一部完了|部分完了|引き続き|これから|完了(?:予定|後|したら|していません)/.test(args.text)) return false;
  if (/保留|(?:まだ|未検証|未確認|未実施|未着手|検証中|確認中|テスト中)(?:です|だ|[。！\s]|$)|\b(?:pending|deferred|on hold|not yet|still working)\b/i.test(args.text)) return false;
  if (/(?:でき|動き|直ってい|解決してい)ません|でき(?:なかった|ない[。！\s]|ない$)|できず|中断|未解決|\b(?:unable to|could not|couldn't|blocked|aborted)\b/i.test(args.text)) return false;
  // A final report can describe how progress indicators behaved during verification.
  const opening = args.text.split(/[。\n]/, 1)[0];
  if (/途中経過|進捗|作業中/.test(opening) || /作業中(?:です|だ|[。！\s]|$)|(?:^|[。\n])(?:途中経過|進捗)(?:です|報告|[：:])/.test(args.text)) return false;
  if (/\b(?:in progress|progress update|not (?:yet )?(?:done|complete)|failed|incomplete|partial(?:ly)?)\b/i.test(args.text)) return false;
  return /(?:最終結果|最終報告)[。\s：:]*成功|(?:実装|作業|修正|対応|検証|確認|変更)(?:が|は|を)?(?:完了|終了|済み|しました)|(?:^|[。 \n])完了(?:です|しました|[。！\s]|$)|\b(?:work completed|implementation complete)\b|^done[.!:\s]/i.test(args.text);
}

function collect(state: Evidence, entry: Record<string, unknown>): void {
  const p = entry.payload;
  if (!isRecord(p)) return;
  const at = parseTime(entry.timestamp);
  if (entry.type === "session_meta" && state.started === undefined) {
    state.id = str(p.id);
    state.started = at;
  }
  if (entry.type === "response_item") {
    if (p.type === "message" && p.role === "user" && Array.isArray(p.content)) {
      const text = p.content.filter(isRecord).map(b => str(b.text)).join("\n").trim();
      if (!text || isMachineContext(text) || /^# AGENTS\.md instructions\b/.test(text)) return;
      if (!state.firstRead) {
        state.parent = replyAddress(text);
        state.firstRead = true;
      }
      state.sent = false;
      state.reportedAt = undefined;
    }
    if (p.type === "custom_tool_call" || p.type === "function_call") state.sent = false;
  }
  if (entry.type !== "event_msg") return;
  if (p.type === "task_started" || p.type === "turn_aborted") {
    state.sent = false;
    state.reportedAt = undefined;
  }
  if (p.type === "task_complete") {
    if (p.last_agent_message) state.reportedAt = state.sent ? at : undefined;
    state.sent = false;
  }
  const item = p.item;
  if (p.type !== "item_completed" || !isRecord(item)) return;
  if (item.type === "McpToolCall") state.sent = !!state.parent && reported(item, state.parent);
  if (item.type === "FileChange" || item.type === "CommandExecution") state.sent = false;
  if (item.type !== "CommandExecution" || at === undefined || item.status !== "completed" || item.exit_code !== 0 ||
    !Array.isArray(item.command) || !item.command.every(x => typeof x === "string")) return;
  const duration = isRecord(item.duration) ? item.duration : {};
  const ms = Number(duration.secs ?? 0) * 1000 + Number(duration.nanos ?? 0) / 1e6;
  const count = codexLaunchCount(item.command);
  for (let i = 0; i < count; i++) state.launches.push({ start: at - ms, end: at });
}

interface Candidate { started: number; launches: Launch[] }

/** The candidates each given a launch of their own. Candidates sharing a launch, directly or through others, form a
 * group; a group is taken only when every one of them gets a distinct launch, so a parent starting children one after
 * another, each within the window of the launch before, still gets all of them, while a launch two conversations
 * claim alone leaves both out. Within a group, the earliest child takes the covering launch that ends first */
export function matchedToLaunches(candidates: Map<string, Candidate>): string[] {
  const groupOf = new Map<Launch | string, Launch | string>();
  const root = (x: Launch | string): Launch | string => {
    const up = groupOf.get(x) ?? x;
    if (up === x) return x;
    const top = root(up);
    groupOf.set(x, top);
    return top;
  };
  for (const [id, { launches }] of candidates) for (const l of launches) groupOf.set(root(id), root(l));
  const groups = new Map<Launch | string, string[]>();
  for (const id of candidates.keys()) groups.set(root(id), [...(groups.get(root(id)) ?? []), id]);
  const taken: string[] = [];
  for (const ids of groups.values()) {
    const used = new Set<Launch>();
    const ordered = ids.sort((a, b) => candidates.get(a)!.started - candidates.get(b)!.started);
    const all = ordered.every((id) => {
      const free = candidates.get(id)!.launches.filter((l) => !used.has(l)).sort((a, b) => a.end - b.end);
      if (free[0]) used.add(free[0]);
      return !!free[0];
    });
    if (all) taken.push(...ordered);
  }
  return taken;
}

// Stop after the first instruction for unrelated sessions. Re-read an unfinished line from its byte boundary.
async function read(file: Rollout, state: Evidence, full: boolean): Promise<void> {
  let chunk = 256 * 1024;
  while (state.offset < file.size && (full || !state.firstRead)) {
    const end = Math.min(file.size, state.offset + chunk);
    const text = await file.slice(state.offset, end).text();
    const complete = completeLines(text, state.offset);
    if (complete.end === state.offset) {
      if (end === file.size) return;
      chunk *= 2;
      continue;
    }
    for (const line of complete.lines) {
      if (!line.includes('"session_meta"') && !line.includes('"event_msg"') && !line.includes('"response_item"')) continue;
      const entry = parseObject(line);
      if (entry) collect(state, entry);
    }
    state.offset = complete.end;
    chunk = 1024 * 1024;
  }
}

export class CodexChildren {
  private readonly cache = new Map<string, Evidence>();

  async scan(files: Map<string, Rollout>, find: (id: string) => Promise<Rollout | undefined>) {
    const used = new Set(files.keys());
    const evidence = async (id: string, file: Rollout, full: boolean) => {
      let state = this.cache.get(id);
      if (!state || file.size < state.size || (file.size === state.size && file.lastModified !== state.modified)) {
        state = { offset: 0, size: 0, modified: 0, firstRead: false, launches: [] };
        this.cache.set(id, state);
      }
      try {
        await read(file, state, full);
      } catch {
        // Optional evidence can disappear between listing and reading, particularly after the starter exits.
        this.cache.delete(id);
        return undefined;
      }
      state.size = file.size;
      state.modified = file.lastModified;
      return state;
    };
    const candidates = new Map<string, Candidate>();
    const parents = new Map<string, Evidence>();
    for (const [id, file] of files) {
      const child = await evidence(id, file, false);
      if (!child) continue;
      const { parent, started } = child;
      if (!parent || parent === id || child.id !== id || started === undefined) continue;
      let starter = parents.get(parent);
      if (!starter) {
        const source = files.get(parent) ?? await find(parent).catch(() => undefined);
        if (!source) continue;
        used.add(parent);
        starter = await evidence(parent, source, true);
        if (!starter) continue;
        parents.set(parent, starter);
      }
      if (starter.id !== parent || starter.started === undefined || starter.started >= started) continue;
      const launches = starter.launches.filter(l => l.start <= started && started <= l.end + LAUNCH_WINDOW_MS);
      if (launches.length) candidates.set(id, { started, launches });
    }
    const children = new Map<string, { reportedAt?: number }>();
    for (const id of matchedToLaunches(candidates)) {
      const child = await evidence(id, files.get(id)!, true);
      if (child) children.set(id, { reportedAt: child.reportedAt });
    }
    for (const id of this.cache.keys()) if (!used.has(id)) this.cache.delete(id);
    return children;
  }
}
