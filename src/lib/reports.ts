// Reports (docs/design/reports.md): the pure parts the concierge's lines and the report window share
import { basename } from "./paths";
import type { Attachment, AttachTarget } from "./report-attachments";
import { secretTargetAt, type ButtonRef } from "./report-buttons";
import type { MediaRef } from "./report-marks";
import type { MediaKind } from "./report-media";
import { NOTICE_FRESH_MS, sessionOf, type ReportAgent, type ReportSession } from "./report-host";

export type { ReportAgent };

/** A report waiting, as the app handling reports lists it (reports.rs `ReportEntry`) */
export interface ReportEntry {
  id: string;
  agent: ReportAgent;
  sessionId: string;
  cwd: string;
  source: string;
  title: string;
  sentAt: number;
  withdrawn: boolean;
  // The chick's transcript file name (`agent-<id>.jsonl`) once found in the session's subagents/
  chickFile?: string;
  // Its window has been opened once, by a click or by itself (R17)
  opened?: boolean;
  // The session's name as the concierge names it (R3), once the main window has sent it (`reports_set_owners`)
  name?: string;
  // Something is written in its draft (reports.rs `draft_has_writing`, the same rule as `hasWriting`), for its row (R21)
  writing?: boolean;
  // A secret was saved from it (#85)
  secretsSaved?: boolean;
  // Whether its session can be gone to from the report window (R22), sent by the main window with the name
  reach?: ReportReach;
  // A process up the waiting command's chain has a terminal, so its pane can be found with no bird (R22)
  waiterTerminal?: boolean;
  // It came with the flag that its session can already be closed (docs/design/close-requests.md)
  flagged?: boolean;
  // What the window says and offers of that; absent for an ordinary report, whatever flag it came with
  closable?: ReportClosable;
  // Withdrawn because that session was closed or ended, with nothing lost by it
  sessionClosed?: boolean;
}

/** report_closable.rs `Closable` */
export type ReportClosable = "checking" | "ready" | "permission-ask" | "permission-refused" | "by-hand" | "moved-on";

export const REPORT_REACHES = ["open", "ended", "unknown"] as const;
export type ReportReach = (typeof REPORT_REACHES)[number];

/**
 * The reports to open by themselves now (R17): with the setting on, those neither withdrawn, opened once nor tried this
 * run. `tried` gets every report of the list while the setting is off, so turning it on doesn't open those already waiting
 */
export function autoOpenIds(list: readonly ReportEntry[], tried: Set<string>, on: boolean): string[] {
  return autoOpenChoices(list, tried, on)
    .filter((c) => c.open)
    .map((c) => c.id);
}

/** Why a report newly seen this run opens by itself or not (R17); logged, so a report that didn't open can be traced */
export type AutoOpenWhy = "opens" | "setting off" | "withdrawn" | "opened before";

/** `autoOpenIds` with the reason for each report tried now (those tried before are left out) */
export function autoOpenChoices(
  list: readonly ReportEntry[],
  tried: Set<string>,
  on: boolean,
): { id: string; open: boolean; why: AutoOpenWhy }[] {
  const out: { id: string; open: boolean; why: AutoOpenWhy }[] = [];
  for (const r of list) {
    if (tried.has(r.id)) continue;
    tried.add(r.id);
    const why: AutoOpenWhy = !on ? "setting off" : r.withdrawn ? "withdrawn" : r.opened ? "opened before" : "opens";
    out.push({ id: r.id, open: why === "opens", why });
  }
  return out;
}

/** How long the reports at launch wait for the sessions to be read before opening by themselves (R17), so their windows
 * are named by their birds (R3). Past it they open with the name known then and are named again later */
export const AUTO_OPEN_WAIT_FOR_SESSIONS_MS = 5_000;

/** The report window's title: whose report it is (R3) and its title */
export function reportWindowTitle(report: ReportEntry, sessions: ReportSession[]): string {
  return `${reportOwner(report, sessions).name} — ${report.title}`;
}

export interface ReportOwnerSent {
  name: string;
  reach: ReportReach;
}

/**
 * The names and reach to send to the app for the report window (R3, R21, R22): those of the reports on the list that
 * differ from what was last sent (a new report, a bird found later or gone, a chick told apart), or null when none
 * does. `sent` (id → what was sent, as a key) is updated, and loses the reports that left the list
 */
export function changedOwners(
  sent: Map<string, string>,
  reports: readonly ReportEntry[],
  sessions: ReportSession[],
  reachOf: (report: ReportEntry, sessions: ReportSession[]) => ReportReach,
): Record<string, ReportOwnerSent> | null {
  const changed: Record<string, ReportOwnerSent> = {};
  const listed = new Set(reports.map((r) => r.id));
  for (const id of [...sent.keys()]) if (!listed.has(id)) sent.delete(id);
  let any = false;
  for (const r of reports) {
    const owner = { name: reportOwner(r, sessions).name, reach: reachOf(r, sessions) };
    const key = `${owner.reach}\n${owner.name}`;
    if (sent.get(r.id) === key) continue;
    sent.set(r.id, key);
    changed[r.id] = owner;
    any = true;
  }
  return any ? changed : null;
}

/**
 * Whether the report's session can be gone to (R22), and through which bird. The bird's way first, withdrawn or not;
 * with no bird, the waiting command's way while it waits under a terminal. `seenBird` holds the reports whose bird this
 * run has seen: a bird goes only when its session's process has ended
 */
export function reportReach(
  report: ReportEntry,
  sessions: ReportSession[],
  canFocus: (viewId: string) => boolean,
  seenBird: ReadonlySet<string>,
): { reach: ReportReach; viewId?: string } {
  const { viewId } = reportOwner(report, sessions);
  if (viewId) return canFocus(viewId) ? { reach: "open", viewId } : { reach: "unknown" };
  if (!report.withdrawn && report.waiterTerminal) return { reach: "open" };
  return { reach: seenBird.has(report.id) ? "ended" : "unknown" };
}

/** A row's name before the main window has sent it: the folder it was sent from, as `reportOwner` names a report
 * with no bird */
export const rowName = (entry: ReportEntry): string => entry.name || basename(entry.cwd);

export interface ReportComment {
  id: string;
  quote: string;
  comment: string;
  heading?: string;
  startLine?: number;
  endLine?: number;
  // Where the quote starts in the laid-out text, to list comments in report order
  order: number;
  // Kept in the comment, so deleting it and bringing it back takes its attachments along (R14)
  attachments?: Attachment[];
  // A comment on a line with no text, only media (R15): which of the article's `[data-media]` (by file, and which of
  // those with that file) stand for its mark. Only the window uses it; it isn't sent
  media?: MediaRef[];
  // How such a comment's quote is shown in its card ("Image: <alt>"): what each of those media is and its alt, or its
  // file's name. The agent still gets the quote ("[alt]")
  mediaLabels?: MediaLabel[];
  // Made by pressing a button the agent put in the report (R25); sent as `button`, its words
  button?: ButtonRef;
  field?: number;
}

export function answerField(draft: ReportDraft, answer: ReportComment & { field: number }, copying: number): ReportDraft {
  const existing = draft.comments.find((c) => c.field === answer.field);
  if (!keepsComment({ comment: answer.comment, attachments: existing?.attachments }, copying)) {
    return existing ? { ...draft, comments: draft.comments.filter((c) => c !== existing) } : draft;
  }
  const comments = existing
    ? draft.comments.map((c) => c === existing ? { ...c, comment: answer.comment } : c)
    : [...draft.comments, answer];
  return { ...draft, comments };
}

export interface MediaLabel {
  kind: MediaKind;
  name: string;
}

/** The quote as the card shows it: a comment on a line of media alone names each by its kind */
export function shownQuote(c: Pick<ReportComment, "quote" | "mediaLabels">, word: (label: MediaLabel) => string): string {
  return c.mediaLabels?.length ? c.mediaLabels.map(word).join(" ") : c.quote;
}

export interface ReportDraft {
  comments: ReportComment[];
  note: string;
  noteAttachments?: Attachment[];
}

/** Newest first: the concierge's lines and the report window's list (R21) are in this one order */
export const reportOrder = (a: ReportEntry, b: ReportEntry) => b.sentAt - a.sentAt;

/** The lines to show, newest first, and how many more there are past max. A withdrawn report has no line */
export function reportLines(reports: ReportEntry[], max: number): { shown: ReportEntry[]; more: number } {
  const waiting = reports.filter((r) => !r.withdrawn).sort(reportOrder);
  const shown = waiting.slice(0, max);
  return { shown, more: waiting.length - shown.length };
}

/**
 * Whose report it is: the bird whose session it came from, or that bird's chick once the chick's transcript has the
 * send in it (a chick has its parent's session id, docs/design/reports.md "Checked before designing"), or with no bird,
 * the folder it was sent from
 */
export function reportOwner(report: ReportEntry, sessions: ReportSession[]): { name: string; viewId?: string } {
  const session = sessionOf(report.agent, report.sessionId, sessions);
  if (!session) return { name: basename(report.cwd) };
  if (report.chickFile) {
    const chick = session.chicks.find((c) => c.id === `${session.id}/${report.chickFile}`);
    if (chick) return { name: chick.name, viewId: chick.id };
  }
  return { name: session.name, viewId: session.id };
}

/** The reports to tell of now: each once, when it is first seen, if it came just now. `seen` gets every waiting report,
 * told or not, so one that wasn't told isn't later */
export function reportsToNotice(seen: Set<string>, reports: readonly ReportEntry[], now: number): ReportEntry[] {
  const fresh = reports.filter((r) => !r.withdrawn && !seen.has(r.id));
  for (const r of fresh) seen.add(r.id);
  return fresh.filter((r) => now - r.sentAt < NOTICE_FRESH_MS);
}

export const normalize = (s: string) => s.replace(/\s+/g, " ").trim();

/** A line with each secret field as its label alone */
function withoutTargets(line: string): string {
  let left = "";
  let at = 0;
  for (const field of line.matchAll(/:secret\[((?:\\.|[^\]\\])*)\]/g)) {
    if (field.index < at) continue;
    left += line.slice(at, field.index) + field[1].replace(/\\(.)/g, "$1");
    at = secretTargetAt(line, field.index + field[0].length, line.length).end;
  }
  return left + line.slice(at);
}

// What a line of Markdown reads as once laid out, roughly: block markers, table pipes, emphasis, code marks and link
// targets taken away. Only used to find which source lines hold a quote, so close is enough
function plainOf(line: string): string {
  return normalize(
    withoutTargets(line)
      .replace(/^\s*(#{1,6}\s+|>\s*|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)/, "")
      .replace(/:(?:button|input)\[((?:\\.|[^\]\\])*)\](?:\{[^}]{0,99}\})?/g, (_, w: string) => w.replace(/\\(.)/g, "$1"))
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/[|`]/g, " ")
      .replace(/(\*\*|__|\*|~~)/g, ""),
  );
}

/**
 * The lines of a block (1-based, inclusive) that hold the quote: the fewest lines in a row whose text has it. The block
 * as it is when the quote isn't found in its lines (text the layout made, a quote across odd markup)
 */
export function narrowToQuote(
  lines: string[],
  block: { start: number; end: number },
  quote: string,
): { start: number; end: number } {
  const q = normalize(quote);
  if (!q) return block;
  const plain = lines.map(plainOf);
  for (let size = 1; size <= block.end - block.start + 1; size++) {
    for (let start = block.start; start + size - 1 <= block.end; start++) {
      const text = plain.slice(start - 1, start - 1 + size).join(" ");
      if (normalize(text).includes(q)) return { start, end: start + size - 1 };
    }
  }
  return block;
}

/** What the window sends: the comments in report order, each with its place when known, and the note */
export function sentResult(title: string, source: string, draft: ReportDraft) {
  return {
    status: "sent" as const,
    title,
    file: source,
    comments: [...draft.comments]
      .filter((c) => c.field === undefined || keepsComment(c, 0))
      .sort((a, b) => a.order - b.order)
      .map((c) => ({
        quote: c.quote,
        comment: c.comment,
        ...(c.heading !== undefined && { heading: c.heading }),
        ...(c.startLine !== undefined && c.endLine !== undefined && { startLine: c.startLine, endLine: c.endLine }),
        ...(c.attachments?.length ? { attachments: c.attachments.map(sentAttachment) } : {}),
        ...(c.button && { button: c.button.words }),
      })),
    note: draft.note,
    ...(draft.noteAttachments?.length ? { noteAttachments: draft.noteAttachments.map(sentAttachment) } : {}),
  };
}

// The app turns `id` into the absolute path when it writes the result (report_attach.rs finish_send)
function sentAttachment(a: Attachment) {
  return {
    id: a.id,
    name: a.name,
    bytes: a.bytes,
    ...(a.type && { type: a.type }),
    ...(a.dir && { files: a.dir.files }),
    ...(a.reportMedia && { reportMedia: a.reportMedia }),
  };
}

/** The words "Copy all" adds for attachments, in the UI's language */
export interface CopyAllWords {
  attachments: (names: string) => string;
  gone: string;
  // A line for each secret field: whether it was saved, never what was entered
  secrets: string[];
}

/** Everything written, as Markdown to paste into the conversation when the agent no longer waits. Attachments go by
 * name only, with a line saying they are deleted when the window closes */
export function copyAllText(title: string, draft: ReportDraft, words?: CopyAllWords): string {
  const parts = [`# ${title}`];
  const names = (list?: Attachment[]) =>
    words && list?.length ? `\n\n${words.attachments(list.map((a) => (a.dir ? `${a.name}/` : a.name)).join(", "))}` : "";
  for (const c of [...draft.comments].sort((a, b) => a.order - b.order)) {
    const quote = c.quote
      .split("\n")
      .map((l) => `> ${l}`)
      .join("\n");
    const place = c.startLine !== undefined ? ` (${c.startLine === c.endLine ? `L${c.startLine}` : `L${c.startLine}-${c.endLine}`})` : "";
    parts.push(`${quote}${place}\n\n${c.comment}${names(c.attachments)}`.trimEnd());
  }
  const note = `${draft.note.trim()}${names(draft.noteAttachments)}`.trim();
  if (note) parts.push(note);
  if (words?.secrets.length) parts.push(words.secrets.map((line) => `- ${line}`).join("\n"));
  if (words && attachmentsOf(draft).length > 0) parts.push(words.gone);
  return parts.join("\n\n");
}

/** Puts an attachment into its comment or the note */
export function withAttachment(draft: ReportDraft, target: AttachTarget, a: Attachment): ReportDraft {
  if (target === "note") return { ...draft, noteAttachments: [...(draft.noteAttachments ?? []), a] };
  return {
    ...draft,
    comments: draft.comments.map((c) => (c.id === target.comment ? { ...c, attachments: [...(c.attachments ?? []), a] } : c)),
  };
}

/** Takes an attachment out of its comment or the note; the file goes when the report is sent (report_attach.rs) */
export function withoutAttachment(draft: ReportDraft, target: AttachTarget, id: string): ReportDraft {
  if (target === "note") return { ...draft, noteAttachments: (draft.noteAttachments ?? []).filter((a) => a.id !== id) };
  return {
    ...draft,
    comments: draft.comments.map((c) =>
      c.id === target.comment ? { ...c, attachments: (c.attachments ?? []).filter((a) => a.id !== id) } : c,
    ),
  };
}

/** Every attachment of the draft, the comments' and the note's */
export function attachmentsOf(draft: ReportDraft): Attachment[] {
  return [...draft.comments.flatMap((c) => c.attachments ?? []), ...(draft.noteAttachments ?? [])];
}

type KeyPress = { key: string; shiftKey: boolean; nativeEvent: { isComposing?: boolean; keyCode?: number } };

/**
 * Whether a key confirms what is being written in a comment or the note: Enter, as in most apps; Shift+Enter is a new
 * line. An Enter that confirms the IME's conversion doesn't: WebKit reports it with isComposing false but keyCode 229,
 * so both are checked (the user: 「よくあるuiとおなじくenterで決定にしてコメントは imeは注意して」)
 */
export function confirmsByEnter(e: KeyPress): boolean {
  return e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229;
}

/**
 * What a key does in the note about the whole report: Enter is "Send to AI", only when it can be pressed; when it
 * can't (nothing written, attachments copying) Enter does nothing, not a new line either, since sending ends the report
 * (the user: 「このテキストボックスは、enterでAIにおくると同等にしてよ。ime注意」). Anything else types as usual
 */
export function noteKey(e: KeyPress, canSend: boolean): "send" | "nothing" | "type" {
  if (!confirmsByEnter(e)) return "type";
  return canSend ? "send" : "nothing";
}

/**
 * Whether the line on how to comment shows (R6): while the list has no comment and no box by a selection is open.
 * The box counts, since opening it means the user found how; one closed with nothing kept brings the line back
 */
export function showsSelectHint(comments: readonly unknown[], boxOpen = false): boolean {
  return comments.length === 0 && !boxOpen;
}

/**
 * Whether a comment stays when its writing ends (the box by a selection closes, or its editing in the side list ends):
 * something written, an attachment, or an attachment still copying, which would be lost with its comment
 */
export function keepsComment(c: Pick<ReportComment, "comment" | "attachments">, copying: number): boolean {
  return c.comment.trim() !== "" || (c.attachments?.length ?? 0) > 0 || copying > 0;
}

/** Whether there is anything written that closing would throw away */
export function hasWriting(draft: ReportDraft): boolean {
  return draft.comments.some((c) => c.comment.trim() !== "") || draft.note.trim() !== "" || attachmentsOf(draft).length > 0;
}
