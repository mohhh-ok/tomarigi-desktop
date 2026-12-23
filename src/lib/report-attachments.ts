// A report's attachments (docs/design/reports.md "Attachments (R14)"): the pure parts the report window uses
import { MARKED, SECRET_FIELD } from "./report-marks";

/** A file or folder attached to a comment or the note, as the app copied it. `id` is its name in the report's
 * attachments folder; the app turns it into the absolute path when the report is sent */
export interface Attachment {
  id: string;
  name: string;
  bytes: number;
  type?: string;
  dir?: { files: number };
  // One of the report's own media, dragged in (R15): where the report had it, passed on to the agent
  reportMedia?: { src: string } | { embedded: true };
}

export type AttachFailure = "too-large" | "total" | "unreadable";

export type Refused = { name: string; failed: AttachFailure };

/** What the app answers for each thing asked to be attached */
export type Planned = Attachment | Refused;

export const isRefused = (p: Planned): p is Refused => "failed" in p;

/** Where an attachment goes: a comment (by its id) or the note about the whole report */
export type AttachTarget = { comment: string } | "note";

export const targetKey = (t: AttachTarget) => (t === "note" ? "note" : `comment:${t.comment}`);

/** The target an element is in: a comment's mark in the report, else a comment in the side list or the note field
 * (`data-attach-target`); none elsewhere */
export function targetAt(el: Element | null): AttachTarget | undefined {
  const marked = el?.closest<HTMLElement>(MARKED)?.dataset.comment;
  if (marked) return { comment: marked };
  const at = el?.closest<HTMLElement>("[data-attach-target]")?.dataset.attachTarget;
  if (at === "note") return "note";
  if (at?.startsWith("comment:")) return { comment: at.slice("comment:".length) };
  return undefined;
}

/** The target of what is dropped or pasted at an element: a comment in the side list or its marked text in the report
 * gives that comment; the note field, or anywhere else, the note. None in a secret field, its label included (#85): what
 * is attached goes to the agent, and a key file or a picture of a key put there is a secret */
export const dropTarget = (el: Element | null): AttachTarget | null => (el?.closest(SECRET_FIELD) ? null : (targetAt(el) ?? "note"));

/** 512 B, 1.2 KB, 3.4 MB, 1.0 GB */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(1)} ${units[i]}`;
}

const PASTED_EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };

/** The name of a pasted image that has no file behind it (a screenshot): `pasted-<YYYYMMDD-HHMMSS>.<ext>` */
export function pastedName(type: string, now: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  return `pasted-${stamp}.${PASTED_EXT[type] ?? "bin"}`;
}

/** Shown as a thumbnail: the kinds both engines draw in an <img> */
export const hasThumbnail = (a: Attachment) => /^image\/(png|jpeg|gif|webp|svg\+xml)$/.test(a.type ?? "");
