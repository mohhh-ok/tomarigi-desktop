// Where the box by a selection goes in the report window (docs/design/reports.md "The box by the selection"):
// under the selected text if it fits in the part of the window the report is seen in, else above it, never over it

export interface Rect {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface BoxPlace {
  top: number;
  left: number;
  width: number;
  side: "below" | "above";
  /** Neither side fits: placed below, and scrolled into view */
  scroll: boolean;
}

export interface CopyPlace extends Rect {
  side: "right" | "left" | "end";
}

export const BOX_GAP = 6;
export const BOX_MARGIN = 8;
export const BOX_WIDTH = 340;
/** Between the box and what it keeps clear of besides the selection (the Copy button by it) */
export const AVOID_GAP = 12;
export const COPY_GAP = 6;
/** Copy's room beside the line is judged at this width at least, for the longer label after a press */
export const COPY_ROOM = 120;
const COPY_MARGIN = 4;

const insideSides = (left: number, width: number, area: Rect, margin: number) =>
  Math.max(area.left + margin, Math.min(left, area.right - margin - width));

/** In the same coordinates as its arguments (the viewport's). `avoid`: also kept AVOID_GAP clear of, above or below */
export function boxPlace(selection: Rect, area: Rect, height: number, avoid?: Rect): BoxPlace {
  const width = Math.max(0, Math.min(BOX_WIDTH, area.right - area.left - BOX_MARGIN * 2));
  const left = insideSides(selection.left, width, area, BOX_MARGIN);
  const below = boxTop(selection, height, "below", avoid);
  if (below + height <= area.bottom - BOX_MARGIN) return { top: below, left, width, side: "below", scroll: false };
  const above = boxTop(selection, height, "above", avoid);
  if (above >= area.top + BOX_MARGIN) return { top: above, left, width, side: "above", scroll: false };
  return { top: below, left, width, side: "below", scroll: true };
}

/** The box's top on the side chosen when it opened, kept as it grows: above, it grows upwards */
export function boxTop(selection: Rect, height: number, side: BoxPlace["side"], avoid?: Rect): number {
  return side === "below"
    ? Math.max(selection.bottom + BOX_GAP, avoid ? avoid.bottom + AVOID_GAP : -Infinity)
    : Math.min(selection.top - BOX_GAP, avoid ? avoid.top - AVOID_GAP : Infinity) - height;
}

/** The Copy button: just right of the selection's last line, centred on it, or left of that line when the right has no
 * room, or under its end when neither has, or over its end when that is too low. Never past `area`'s sides or bottom (selected upwards, the last line can be
 * below what is seen), over the selected text if need be. `kept`: where it was placed when the box opened, which only
 * its width changes from then on */
export function copyPlace(last: Rect, area: Rect, width: number, height: number, kept?: CopyPlace): CopyPlace {
  const beside = (last.top + last.bottom) / 2 - height / 2;
  const left = { right: last.right + COPY_GAP, left: last.left - COPY_GAP - width, end: last.right - width };
  const room = Math.max(width, COPY_ROOM);
  const lowest = area.bottom - COPY_MARGIN - height;
  const under = last.bottom + COPY_GAP;
  const side =
    kept?.side ??
    (last.right + COPY_GAP + room <= area.right - COPY_MARGIN ? "right" : last.left - COPY_GAP - room >= area.left + COPY_MARGIN ? "left" : "end");
  const top = side !== "end" ? beside : under <= lowest ? under : last.top - COPY_GAP - height;
  const x = insideSides(left[side], width, area, COPY_MARGIN);
  const y = kept?.top ?? Math.min(top, lowest);
  return { side, top: y, bottom: y + height, left: x, right: x + width };
}

/** The part of a line seen in a block that scrolls sideways. A short line scrolled out of it whole is an empty one at the
 * right edge, where the longer lines over it are seen to end */
export function seenLine(line: Rect, block: Rect): Rect {
  const within = (x: number) => (line.right <= block.left ? block.right : Math.max(block.left, Math.min(x, block.right)));
  // Field by field: a DOMRect has none of its own to spread
  return { top: line.top, bottom: line.bottom, left: within(line.left), right: within(line.right) };
}
