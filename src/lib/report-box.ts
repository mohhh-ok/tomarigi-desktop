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

export const BOX_GAP = 6;
export const BOX_MARGIN = 8;
export const BOX_WIDTH = 340;

/** In the same coordinates as its arguments (the viewport's) */
export function boxPlace(selection: Rect, area: Rect, height: number): BoxPlace {
  const width = Math.max(0, Math.min(BOX_WIDTH, area.right - area.left - BOX_MARGIN * 2));
  const left = Math.max(area.left + BOX_MARGIN, Math.min(selection.left, area.right - BOX_MARGIN - width));
  const below = selection.bottom + BOX_GAP;
  if (below + height <= area.bottom - BOX_MARGIN) return { top: below, left, width, side: "below", scroll: false };
  const above = selection.top - BOX_GAP - height;
  if (above >= area.top + BOX_MARGIN) return { top: above, left, width, side: "above", scroll: false };
  return { top: below, left, width, side: "below", scroll: true };
}
