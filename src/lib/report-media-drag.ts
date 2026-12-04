// Dragging a media of the report onto a comment or the note (docs/design/reports.md "Dragging the report's media
// (R15)"): the pure parts. The drag is the page's own, made with pointer events, so nothing leaves the window
import { targetAt, type AttachTarget } from "./report-attachments";
import type { ShownMedia } from "./report-markdown";
import type { MediaKind } from "./report-media";
import { PART } from "./report-part";

/** The report has a media whose copy can be dragged: the how-to line says so (R15) */
export const hasDraggableMedia = (media: ShownMedia[] | undefined) => !!media?.some((m) => "url" in m && !!m.file);

/** The handle a drag starts from carries this attribute; its media's copy is on the nearest `[data-media]` */
export const HANDLE = "[data-media-drag]";

// How far the pointer moves before a press becomes a drag; under it, a click is a click
const START_PX = 4;
// The band at a scroller's top and bottom where it scrolls by itself, and its fastest step a frame
const EDGE_PX = 48;
const EDGE_STEP = 24;

export interface DraggedMedia {
  file: string;
  alt: string;
  kind: MediaKind;
}

/** The kind of a media's wrapper (`data-media-kind`); one without it is an image */
export function mediaKindOf(el: HTMLElement): MediaKind {
  const kind = el.dataset.mediaKind;
  return kind === "audio" || kind === "video" ? kind : "image";
}

/** The name a media's tab shows, when it has a tab */
export const mediaNameOf = (el: Element | null | undefined): string | undefined =>
  el?.querySelector<HTMLElement>(".report-media-handle-name")?.dataset.name;

/** The media a press on `el` would drag, the handle it is pressed on and the media's wrapper (`[data-media]`): only
 * from a handle, and only one whose copy the report has */
export function mediaFile(
  el: Element | null,
): { handle: Element; holder: HTMLElement; media: DraggedMedia } | undefined {
  // A press's target may be the document, which has no closest
  const handle = el?.closest?.(HANDLE);
  const holder = handle?.closest<HTMLElement>("[data-media]");
  const file = holder?.dataset.media;
  if (!handle || !holder || !file) return undefined;
  return { handle, holder, media: { file, alt: holder.dataset.alt ?? "", kind: mediaKindOf(holder) } };
}

/** A press becomes a drag once the pointer has moved this far */
export const startsDrag = (dx: number, dy: number) => Math.hypot(dx, dy) >= START_PX;

/** The pointer is outside the window's page (a captured pointer keeps moving there): the drag goes out to the OS */
export const leftWindow = (x: number, y: number, w: number, h: number) => x < 0 || y < 0 || x >= w || y >= h;

/** A part of the report with no comment where the pointer is: a new comment is made on it */
export type NewCommentPart = { part: Element };

export const isPart = (t: AttachTarget | NewCommentPart | undefined): t is NewCommentPart =>
  typeof t === "object" && "part" in t;

/** Where a media dropped at `el` goes: a comment (in the side list, its mark in the report, the box by a selection) or
 * the note; else the part of the report's text it is on, for a new comment. Anywhere else, none: unlike a file from the
 * Finder, it doesn't fall back to the note */
export function mediaDropTarget(el: Element | null): AttachTarget | NewCommentPart | undefined {
  const target = targetAt(el);
  if (target) return target;
  const part = el?.closest(PART);
  return part?.closest(".report-markdown") ? { part } : undefined;
}

/** How far a scroller moves this frame with the pointer at `y`, between its visible `top` and `bottom`: nothing outside
 * the bands at its edges, faster nearer the edge, the fastest at it and past it */
export function edgeScroll(y: number, top: number, bottom: number): number {
  const step = (into: number) => Math.round(EDGE_STEP * Math.min(1, Math.max(0, (EDGE_PX - into) / EDGE_PX)));
  if (y < top + EDGE_PX) return -step(y - top);
  if (y > bottom - EDGE_PX) return step(bottom - y);
  return 0;
}
