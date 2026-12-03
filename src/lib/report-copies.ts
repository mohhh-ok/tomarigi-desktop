// The report window's book of attachments being copied (docs/design/reports.md "Attachments (R14)"). The dev run says
// a copy has ended by an event, which can come before the answer that names the copy: the book keeps such ends until
// the copy is known. Pure, so the window and the tests run the same steps

import { isRefused, type Attachment, type AttachFailure, type AttachTarget, type Planned, type Refused } from "./report-attachments";

export interface Copying extends Attachment {
  target: AttachTarget;
  copied: number;
}

export interface CopyBook {
  copying: Copying[];
  // Ends that came before the copy was known, by attachment id
  endedEarly: Record<string, "done" | AttachFailure>;
}

/** What the window does after a step: put an attachment into its comment or the note, or say why one isn't there */
export type Effect = { attach: { target: AttachTarget; attachment: Attachment } } | { refuse: { target: AttachTarget; refused: Refused } };

export const emptyBook = (copying: Copying[] = []): CopyBook => ({ copying, endedEarly: {} });

/** The dev run's answer to an attach: refused ones are said; each accepted one is copying, unless its end came first */
export function planned(book: CopyBook, target: AttachTarget, answer: Planned[]): { book: CopyBook; effects: Effect[] } {
  const effects: Effect[] = answer.filter(isRefused).map((refused) => ({ refuse: { target, refused } }));
  const endedEarly = { ...book.endedEarly };
  const copying = [...book.copying];
  for (const a of answer) {
    if (isRefused(a)) continue;
    const end = endedEarly[a.id];
    delete endedEarly[a.id];
    if (end === "done") effects.push({ attach: { target, attachment: a } });
    else if (end) effects.push({ refuse: { target, refused: { name: a.name, failed: end } } });
    else copying.push({ ...a, target, copied: 0 });
  }
  return { book: { copying, endedEarly }, effects };
}

/** A copy ended (an event, or the dev run asked where it is): done puts it in place, a failure says why */
export function ended(book: CopyBook, id: string, end: "done" | AttachFailure): { book: CopyBook; effects: Effect[] } {
  const c = book.copying.find((x) => x.id === id);
  if (!c) return { book: { ...book, endedEarly: { ...book.endedEarly, [id]: end } }, effects: [] };
  const { target, copied: _copied, ...attachment } = c;
  const copying = book.copying.filter((x) => x.id !== id);
  const effect: Effect =
    end === "done" ? { attach: { target, attachment } } : { refuse: { target, refused: { name: c.name, failed: end } } };
  return { book: { ...book, copying }, effects: [effect] };
}

export function progressed(book: CopyBook, id: string, copied: number): CopyBook {
  return { ...book, copying: book.copying.map((x) => (x.id === id ? { ...x, copied } : x)) };
}

/** A copy the user removed while it ran: no longer shown, and its end, if it comes, is dropped */
export function removed(book: CopyBook, id: string): CopyBook {
  return { ...book, copying: book.copying.filter((x) => x.id !== id) };
}
