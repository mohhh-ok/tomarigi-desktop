// One window for every report (docs/design/reports.md "One window for every report (R21)"): the list's rows, their
// order, the time each shows and which row comes next when one ends
import { reportOrder, type ReportEntry } from "./reports";

export interface ReportRow {
  entry: ReportEntry;
  // The session's name, as the concierge's line and the window's title name it (R3)
  name: string;
  // Something is written in its draft and not sent yet
  writing: boolean;
}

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

/** Whether a row has something written: what the window last saw of its draft, else what the app's list says (R24:
 * the list's says so only once the draft left a moment ago has been saved) */
export function rowWriting(entry: ReportEntry, seen: ReadonlyMap<string, boolean>): boolean {
  return seen.get(entry.id) ?? !!entry.writing;
}

/** What a row's close button does (R24), waiting or withdrawn alike: with nothing written the report ends at once (by
 * the window when it isn't shown, so the report shown stays as it is; by the report's own close when it is); with
 * something written it is shown and its own close asks first (R8's dialog, or the withdrawn report's) */
export function rowCloseStep({ shown, writing }: { shown: boolean; writing: boolean }): "endHere" | "endShown" | "ask" {
  if (writing) return "ask";
  return shown ? "endShown" : "endHere";
}

/** What the window's close dialog counts (R24): every row now, and how many of them have something written */
export function closeAllCounts(rows: readonly ReportRow[]): { ids: string[]; written: number } {
  return { ids: rows.map((r) => r.entry.id), written: rows.filter((r) => r.writing).length };
}

/** The notice after a report ended in the window (R21): the words before and after the report's title, kept apart so
 * only the title gives way to an ellipsis on a narrow line */
export interface EndedNotice {
  before: string;
  title: string;
  after: string;
  at: number;
}

const TITLE_MARK = "\u0001";

/** The notice from a message whose one placeholder is the title (`message` puts what it is given where the title goes) */
export function endedNotice(message: (title: string) => string, title: string, at: number): EndedNotice {
  const text = message(TITLE_MARK);
  const i = text.indexOf(TITLE_MARK);
  if (i < 0) return { before: text, title: "", after: "", at };
  return { before: text.slice(0, i), title: shortTitle(title), after: text.slice(i + TITLE_MARK.length), at };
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
