// A report's attachments (docs/design/reports.md "Attachments (R14)"): the pure parts the report window uses. Behind
// REPORTS_ENABLED with the rest of the reports

/** A file or folder attached to a comment or the note, as the dev run copied it. `id` is its name in the report's
 * attachments folder; the dev run turns it into the absolute path when the report is sent */
export interface Attachment {
  id: string;
  name: string;
  bytes: number;
  type?: string;
  dir?: { files: number };
}

export type AttachFailure = "too-large" | "total" | "unreadable";

export type Refused = { name: string; failed: AttachFailure };

/** What the dev run answers for each thing asked to be attached */
export type Planned = Attachment | Refused;

export const isRefused = (p: Planned): p is Refused => "failed" in p;

/** Where an attachment goes: a comment (by its id) or the note about the whole report */
export type AttachTarget = { comment: string } | "note";

export const targetKey = (t: AttachTarget) => (t === "note" ? "note" : `comment:${t.comment}`);

/** The target of what is dropped or pasted at an element: a comment in the side list or its marked text in the report
 * gives that comment; the note field, or anywhere else, the note */
export function dropTarget(el: Element | null): AttachTarget {
  const marked = el?.closest<HTMLElement>("mark.report-mark[data-comment]")?.dataset.comment;
  if (marked) return { comment: marked };
  const at = el?.closest<HTMLElement>("[data-attach-target]")?.dataset.attachTarget;
  return at?.startsWith("comment:") ? { comment: at.slice("comment:".length) } : "note";
}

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

/** A name and its extension (`.png`), so a long name can be cut before the extension; a dotfile is all name */
export function splitExtension(name: string): [string, string] {
  const dot = name.lastIndexOf(".");
  return dot > 0 && name.length - dot <= 8 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
}
