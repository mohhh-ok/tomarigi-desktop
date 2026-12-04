// Under 720px the side list goes under the report and the note's block is a band at the bottom: the same width as
// report.css's `@media (max-width: 719px)`
import type { Rect } from "@/lib/report-box";

export const isNarrow = () => window.matchMedia("(max-width: 719px)").matches;

/** Narrow, the height of the note's band fixed to the window's bottom; wide, none */
const bandHeight = () => (isNarrow() ? (document.querySelector<HTMLElement>(".report-compose")?.offsetHeight ?? 0) : 0);

/** Where `el` is seen in the window: narrow, its bottom is the band's top when the band covers it (a short report's
    page can end above the band) */
export function seenArea(el: Element | null | undefined): Rect {
  const r = el?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight, left: 0, right: innerWidth };
  return { top: r.top, bottom: Math.min(r.bottom, innerHeight - bandHeight()), left: r.left, right: r.right };
}
