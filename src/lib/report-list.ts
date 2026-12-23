// One window for every report (docs/design/reports.md "One window for every report (R21)"): the list's rows, their
// order, the time each shows and which row comes next when one ends
import type { MessageName } from "./i18n";
import { MESSAGE_MARK, splitAround } from "./message-mark";
import type { OpenReport } from "./open-reports";
import { reportOrder, type ReportEntry } from "./reports";

export interface ReportRow {
  entry: ReportEntry;
  // The session's name, as the concierge's line and the window's title name it (R3)
  name: string;
  written: Written;
}

/** What a report has that isn't sent yet: something in its draft, a secret entered and not saved, one saved (#85) */
export interface Written {
  draft: boolean;
  entered: boolean;
  saved: boolean;
}

export const NOTHING_WRITTEN: Written = { draft: false, entered: false, saved: false };

/** Closing loses it: its row says so */
export const isUnsent = (w: Written) => w.draft || w.entered;

/** "Send to AI" can be pressed, and closing asks first */
export const anyWritten = (w: Written) => w.draft || w.entered || w.saved;

/** The rows in the concierge's order (newest first) */
export function sortRows<R extends ReportRow>(rows: readonly R[]): R[] {
  return [...rows].sort((a, b) => reportOrder(a.entry, b.entry));
}

/** The list is shown whatever the count of reports (the user: 「左のタブはつねにひょうじしようか」). None only in the
 * mock of one report without `mockList`, which shoots the report alone */
export const showsList = (rows: readonly ReportRow[]) => rows.length >= 1;

/** The report shown after `gone` ends: the row below it, else the one above; none when it was the only one */
export function nextShown(rows: readonly ReportRow[], gone: string): string | undefined {
  const at = rows.findIndex((r) => r.entry.id === gone);
  if (at < 0) return rows[0]?.entry.id;
  return (rows[at + 1] ?? rows[at - 1])?.entry.id;
}

/** What is written in a report's secret fields (#85). `listed`: the app's list says that one was saved, which stays so */
export function secretsWritten(held: Pick<OpenReport, "entered" | "looks"> | undefined, listed: boolean): Pick<Written, "entered" | "saved"> {
  return { entered: !!held?.entered.size, saved: listed || !!held?.looks?.some((l) => l.saved) };
}

/** What a row has written. `drafts`: whether each draft has something, as the window last saw it, which comes before
 * the app's list: the list says so only once the draft left a moment ago has been saved (R24) */
export function rowWritten(entry: ReportEntry, drafts: ReadonlyMap<string, boolean>, held?: OpenReport): Written {
  return { draft: drafts.get(entry.id) ?? !!entry.writing, ...secretsWritten(held, !!entry.secretsSaved) };
}

/** What a row's close button does (R24), waiting or withdrawn alike: with nothing written the report ends at once (by
 * the window when it isn't shown, so the report shown stays as it is; by the report's own close when it is); with
 * something written it is shown and its own close asks first (R8's dialog, or the withdrawn report's) */
export function rowCloseStep({ shown, written }: { shown: boolean; written: boolean }): "endHere" | "endShown" | "ask" {
  if (written) return "ask";
  return shown ? "endShown" : "endHere";
}

export interface CloseAllCounts {
  ids: string[];
  // How many lose something written or entered
  written: number;
  // Whether a secret entered and not saved is among it
  entered: boolean;
  // What each agent is told, and what the user has to tell one that no longer waits (#85). `titles`: the reports it is
  // about, when the two are said together, as one says that the agent is told and the other that it isn't
  told: { say: MessageName; titles: string[] }[];
}

/** What the window's close dialog counts (R24): every row now, and what they have written */
export function closeAllCounts(rows: readonly ReportRow[]): CloseAllCounts {
  const saved = rows.filter((r) => r.written.saved);
  const waiting = saved.filter((r) => !r.entry.withdrawn);
  const gone = saved.filter((r) => r.entry.withdrawn);
  const titles = (of: readonly ReportRow[]) => (waiting.length && gone.length ? of.map((r) => r.entry.title) : []);
  const told: CloseAllCounts["told"] = [];
  if (waiting.length) told.push({ say: "reportSecretCloseSaved", titles: titles(waiting) });
  // Not when all that is said is of an agent that no longer waits, which is told nothing
  else if (!gone.length || rows.some((r) => !r.entry.withdrawn)) told.push({ say: rows.length === 1 ? "reportCloseAllDetailOne" : "reportCloseAllDetail", titles: [] });
  if (gone.length) told.push({ say: "reportSecretWithdrawnSaved", titles: titles(gone) });
  return {
    ids: rows.map((r) => r.entry.id),
    written: rows.filter((r) => isUnsent(r.written)).length,
    entered: rows.some((r) => r.written.entered),
    told,
  };
}

export interface CloseWords {
  ask: MessageName;
  details: MessageName[];
  keep: MessageName;
  end: MessageName;
}

/** The question before a report with something written is closed (R8, R24, #85) */
export function closeWords(w: Written, withdrawn: boolean): CloseWords {
  const words: CloseWords = withdrawn
    ? w.draft
      ? { ask: "reportWithdrawnCloseAsk", details: ["reportWithdrawnCloseAskDetail"], keep: "reportKeepOpen", end: "reportWithdrawnCloseDo" }
      : { ask: "reportSecretCloseAsk", details: [], keep: "reportKeepOpen", end: w.entered ? "reportWithdrawnCloseDo" : "reportClose" }
    : w.draft
      ? { ask: "reportCloseAsk", details: ["reportCloseAskDetail"], keep: "reportKeepWriting", end: "reportDiscard" }
      : { ask: "reportSecretCloseAsk", details: ["reportSecretCloseDetail"], keep: "reportKeepOpen", end: w.entered ? "reportDiscard" : "reportClose" };
  if (w.entered) words.details.push("reportSecretCloseEntered");
  if (w.saved) words.details.push(withdrawn ? "reportSecretWithdrawnSaved" : "reportSecretCloseSaved");
  return words;
}

/** The notice after a report ended in the window (R21): the words before and after the report's title, kept apart so
 * only the title gives way to an ellipsis on a narrow line */
export interface EndedNotice {
  before: string;
  title: string;
  after: string;
  at: number;
}

/** The notice from a message whose one placeholder is the title (`message` puts what it is given where the title goes) */
export function endedNotice(message: (title: string) => string, title: string, at: number): EndedNotice {
  const { before, after, found } = splitAround(message(MESSAGE_MARK), MESSAGE_MARK);
  return { before, title: found ? shortTitle(title) : "", after, at };
}

/** A title cut to `max` characters with an ellipsis, so the notice that names it stays on one line with its verb (the
 * cut is by character, not by UTF-16 unit, so an emoji isn't split) */
export function shortTitle(title: string, max = NOTICE_TITLE_MAX): string {
  const chars = [...title.trim()];
  return chars.length <= max ? chars.join("") : `${chars.slice(0, max - 1).join("").trimEnd()}…`;
}

// The line's own ellipsis cuts a long title to the width there is; this only keeps a very long one from being read
// out whole by a screen reader
export const NOTICE_TITLE_MAX = 60;

const sameDay =(a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** When a report came, as its row shows it: the clock time today, the date and the clock time on another day */
export function rowTime(sentAt: number, now: number, locale: string, timeZone?: string): string {
  const at = new Date(sentAt);
  const clock: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone };
  // The day is compared in the same zone as it is shown
  const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const today = timeZone ? day(at) === day(new Date(now)) : sameDay(at, new Date(now));
  return new Intl.DateTimeFormat(locale, today ? clock : { ...clock, month: "numeric", day: "numeric" }).format(at);
}

/** The full date and time, for the row's tooltip */
export function rowTimeFull(sentAt: number, locale: string, timeZone?: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone }).format(new Date(sentAt));
}
