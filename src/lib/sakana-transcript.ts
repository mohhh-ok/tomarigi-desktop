// Sakana Code transcript adapter. The append-only JSONL records are internally tagged by `type`; message fields are
// flattened onto `type: "message"` records, which carry millisecond `ts` values. This is an implementation detail of
// Sakana Code's session store, so the format-specific parsing stays here and the app consumes the shared TailInfo.
import type { NativeFile } from "./native-fs";
import type { TailEvent, TailInfo } from "./transcript";
import {
  inputText,
  isRecord,
  latest,
  parseTime,
  readJsonlTail,
  replyText,
  str,
  tailFromEvents,
  userText,
  type JsonlLine,
} from "./agent-tail";

export function parseSakanaLines(lines: JsonlLine[], cwd?: string): TailInfo {
  const events: TailEvent[] = [];
  const times: (number | undefined)[] = [];

  for (const { value: record } of lines) {
    const at = parseTime(record.ts);
    times.push(at);
    if (at === undefined) continue;

    if (record.type === "turn_failed") {
      events.push({ at, kind: "closed" });
      continue;
    }
    if (record.type !== "message") continue;

    const role = str(record.role);
    const content = str(record.content);
    if (role === "user") {
      const attachments = Array.isArray(record.attachments) && record.attachments.length > 0;
      if (content || attachments) {
        // A user-role message authored by a sub-agent, or a local slash command, isn't a prompt typed by the person.
        const machine = record.author !== undefined && record.author !== null || record.is_cmd === true;
        events.push({ at, kind: "user", text: content ? userText(content) : undefined, ...(machine && { machine: true }) });
      }
      continue;
    }

    if (role === "assistant") {
      const calls = Array.isArray(record.tool_calls) ? record.tool_calls.filter(isRecord) : [];
      if (calls.length > 0) {
        for (const call of calls) {
          const fn = isRecord(call.function) ? call.function : call;
          events.push({
            at,
            kind: "tool_use",
            toolName: str(fn.name) ?? str(call.name),
            text: inputText(fn.arguments ?? call.arguments),
          });
        }
      } else if (content) {
        events.push({ at, kind: "assistant_text", text: replyText(content) });
      }
    } else if (role === "tool") {
      events.push({ at, kind: "tool_result" });
    }
  }

  return tailFromEvents(events, { cwd, lastEventAt: latest(times) });
}

export async function readSakanaTail(file: NativeFile, cwd?: string): Promise<TailInfo> {
  return parseSakanaLines(await readJsonlTail(file), cwd);
}
