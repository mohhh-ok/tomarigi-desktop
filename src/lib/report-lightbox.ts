// An image or a video of the report shown enlarged over the window (docs/design/reports.md "Enlarging a media (R18)"):
// the pure parts. No DOM

export interface Size {
  w: number;
  h: number;
}

// How far past its own size a small media grows when fitted, so a 16 px badge isn't blown up into a blur
export const ZOOM_CAP = 4;

/** The size a media of its own size `natural` is shown at in `area`: as large as fits, keeping its proportions, never
 * more than `cap` times its own size */
export function fitSize(natural: Size, area: Size, cap = ZOOM_CAP): Size {
  if (natural.w <= 0 || natural.h <= 0 || area.w <= 0 || area.h <= 0) return { w: 0, h: 0 };
  const s = Math.min(area.w / natural.w, area.h / natural.h, cap);
  return { w: Math.max(1, Math.round(natural.w * s)), h: Math.max(1, Math.round(natural.h * s)) };
}

/** An image shown smaller than its own size on either side can be shown at its own size */
export const canZoom = (natural: Size, fitted: Size): boolean =>
  fitted.w > 0 && (natural.w > fitted.w + 0.5 || natural.h > fitted.h + 0.5);

/** Where an area of `area` scrolls to show an image at its own size `natural` with the point clicked on it (at `at`,
 * in the fitted image's own coordinates, `fitted` large) in the middle; as far as it can go at the edges */
export function zoomScroll(at: { x: number; y: number }, fitted: Size, natural: Size, area: Size): { left: number; top: number } {
  const axis = (p: number, f: number, n: number, a: number) => {
    const max = Math.max(0, n - a);
    const want = (f > 0 ? (p / f) * n : n / 2) - a / 2;
    return Math.round(Math.min(max, Math.max(0, want)));
  };
  return { left: axis(at.x, fitted.w, natural.w, area.w), top: axis(at.y, fitted.h, natural.h, area.h) };
}

/** The next index going `by` (-1, +1) from `at` among `count`, or `at` at either end: the view doesn't go round */
export const stepIndex = (at: number, by: number, count: number): number => Math.min(count - 1, Math.max(0, at + by));
