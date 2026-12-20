// A part of the laid-out report, as a new comment is made on it when one of the report's media is dropped where no
// comment is (docs/design/reports.md "Dragging the report's media (R15)", "A new comment where none is"), and where a
// selection's or a part's text is in the Markdown (R7)
import { boxPlace, type Rect } from "./report-box";
import { headingText } from "./report-buttons";
import { narrowToQuote, normalize } from "./reports";

/** What a click selects a word, a line or a cell in; the nearest going up from the pointer is the part */
export const PART = "td, th, li, p, h1, h2, h3, h4, h5, h6, pre, blockquote";

const elementOf = (node: Node) => (node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement);

/** Where a range is in the Markdown: the lines of the blocks it starts and ends in, narrowed to the quote; none across a
 * table's cells (R7). The heading is the last one before it */
export function locate(article: HTMLElement, range: Range, quote: string, lines: string[]) {
  const blockOf = (node: Node) => elementOf(node)?.closest<HTMLElement>("[data-lines]");
  const cellOf = (node: Node) => elementOf(node)?.closest("td, th");
  const start = blockOf(range.startContainer);
  const end = blockOf(range.endContainer);
  let heading: string | undefined;
  for (const h of article.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")) {
    const before = h.compareDocumentPosition(range.startContainer) & Node.DOCUMENT_POSITION_FOLLOWING;
    if (before || h.contains(range.startContainer)) heading = `${"#".repeat(Number(h.tagName[1]))} ${headingText(h)}`;
  }
  const startCell = cellOf(range.startContainer);
  const endCell = cellOf(range.endContainer);
  if (!start || !end || ((startCell || endCell) && startCell !== endCell)) return { heading };
  const [a] = (start.dataset.lines ?? "").split(" ").map(Number);
  const [, b] = (end.dataset.lines ?? "").split(" ").map(Number);
  if (!a || !b) return { heading };
  const block = { start: Math.min(a, b), end: Math.max(a, b) };
  const at = narrowToQuote(lines, block, quote);
  return { heading, startLine: at.start, endLine: at.end };
}

/** The part's own content: a list item without its nested lists (their items are parts of their own), a code block's
 * `<code>` (where its lines are) */
export function partRange(part: Element): Range {
  const range = document.createRange();
  const code = part.tagName === "PRE" ? part.querySelector(":scope > code") : null;
  const holder = code ?? part;
  range.selectNodeContents(holder);
  if (part.tagName === "LI") {
    const nested = [...part.children].find((c) => c.tagName === "UL" || c.tagName === "OL");
    if (nested) range.setEndBefore(nested);
  }
  return range;
}

/** What a media of the report is called on a comment's card and in its quote: its alt text, else its file's name. The
 * card and the quote show the words the AI is sent; a media's tab shows its file's name first */
export function mediaLabel(m: { alt: string; name: string }, shown: (alt: string) => string = (alt) => alt): string {
  const alt = m.alt.trim();
  return alt ? shown(alt) : m.name;
}

/** The quote of a new comment on a part: its text as a selection's is made; a part with no text (an image alone in its
 * line) is named by its media's alt texts as the window shows them, else by their files' names */
export function partQuote(text: string, media: { alt: string; name: string }[], shown: (alt: string) => string): string {
  const quote = normalize(text);
  if (quote) return quote;
  return media
    .map((m) => mediaLabel(m, shown))
    .filter(Boolean)
    .join(" ");
}

/** The line of a part the pointer is on: the rect that holds `y`, else a line's height at the pointer (an image) */
export function lineAt(rects: Rect[], x: number, y: number, lineHeight = 20): Rect {
  const hit = rects.find((r) => y >= r.top && y <= r.bottom);
  if (hit) return hit;
  return { top: y - lineHeight / 2, bottom: y + lineHeight / 2, left: x, right: x };
}

/** What the box of a new comment is placed by: the whole part when the box fits above or below it in the area, else the
 * line where the media was dropped, so the box opens there rather than scrolling away from it */
export function anchorRect(part: Rect, line: Rect, area: Rect, height: number): Rect {
  return boxPlace(part, area, height).scroll ? line : part;
}
