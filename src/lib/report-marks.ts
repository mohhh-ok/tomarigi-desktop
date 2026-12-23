// Where a comment's text is in the report as laid out (docs/design/reports.md R6: the commented text stays marked). A
// comment keeps its quote with each run of whitespace made one space and trimmed, and `order`, the length of the text
// before where the selection started; the window's text is the article's text nodes joined (what Range.toString gives)

const isSpace = (c: string) => /\s/.test(c);

/** The quote matched at `from`, whitespace leading the selection skipped, a space in the quote taking one or more
    whitespace characters of the text. The end is exclusive */
function matchAt(text: string, from: number, quote: string): { start: number; end: number } | undefined {
  let i = from;
  while (i < text.length && isSpace(text[i]) && !isSpace(quote[0] ?? "")) i++;
  const start = i;
  for (const q of quote) {
    if (q === " ") {
      if (!isSpace(text[i] ?? "")) return undefined;
      while (i < text.length && isSpace(text[i])) i++;
    } else {
      if (text[i] !== q) return undefined;
      i++;
    }
  }
  return { start, end: i };
}

/** The span of `quote` in `text`: at `order` when it is still there, else its first place anywhere (the text being the
    same report, this is only when `order` is off), else none */
export function quoteSpan(text: string, order: number, quote: string): { start: number; end: number } | undefined {
  if (!quote) return undefined;
  const at = matchAt(text, order, quote);
  if (at) return at;
  for (let from = 0; from < text.length; from++) {
    if (text[from] !== quote[0]) continue;
    const found = matchAt(text, from, quote);
    if (found) return found;
  }
  return undefined;
}

/** A secret field whole (#85): its label, which is the report's text, and what it draws beside it */
export const SECRET_FIELD = ".report-secret";

/** What a secret field draws beside its label (#85): in the article, but no text of the report */
export const SECRET_UI = ".report-secret-ui";

/** The text nodes under `root` that are the report's own */
export function reportText(root: Node): TreeWalker {
  return document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (n) => {
    if (n.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
    return (n as Element).matches(SECRET_UI) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
  });
}

/** `range.toString()` without what secret fields draw */
export function rangeText(range: Range): string {
  const root = range.commonAncestorContainer;
  if (!(root instanceof Element) || !root.querySelector(SECRET_UI)) return range.toString();
  const walker = reportText(root);
  let text = "";
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!range.intersectsNode(n)) continue;
    const { data } = n as Text;
    const from = n === range.startContainer ? range.startOffset : 0;
    text += data.slice(from, n === range.endContainer ? range.endOffset : data.length);
  }
  return text;
}

/** The class of a `<mark>` around a comment's text, and of a media's wrapper marked for a comment on a line of media
    alone (R15); report.css styles them by these names */
export const MARK_CLASS = "report-mark";
export const MEDIA_MARK_CLASS = "report-mark-media";

const marks = (is: string) => `mark.${MARK_CLASS}${is}, .${MEDIA_MARK_CLASS}${is}`;

/** A comment's mark in the report: the text it is on, or the media standing alone on a line it was made on (R15) */
export const MARKED = marks("[data-comment]");

/** The marks of the comment shown */
export const ACTIVE_MARKS = marks(".active");

/** The marks of comment `id` */
export const marksOf = (id: string) => marks(`[data-comment="${CSS.escape(id)}"]`);

/** The order comments are marked in: a later mark goes inside the ones already made where they overlap, so the longer
    quotes first leave the shorter one inside, and a click on its words takes its own comment (R15's new comment on a
    whole part over a few words already commented on) */
export const markOrder = <T extends { quote: string }>(comments: T[]): T[] =>
  [...comments].sort((a, b) => b.quote.length - a.quote.length);

/** The pieces of each text node (by its start in the whole text and its length) a span covers, as [node index, from,
    to] within that node; a piece of only whitespace is left out, as wrapping it could put an element between table
    rows */
export function piecesOf(
  nodes: { start: number; text: string }[],
  span: { start: number; end: number },
): [number, number, number][] {
  const out: [number, number, number][] = [];
  nodes.forEach((n, i) => {
    const from = Math.max(span.start, n.start) - n.start;
    const to = Math.min(span.end, n.start + n.text.length) - n.start;
    if (to <= from) return;
    if (!n.text.slice(from, to).trim()) return;
    out.push([i, from, to]);
  });
  return out;
}

/** A media a comment on a line of media alone is marked on (R15): its copy's file, and which of the report's media with
    that file it is (a file can be in the report more than once). Not its place among all of them: a media fetched from
    the network later gets a `[data-media]` of its own, which would move every place after it */
export interface MediaRef {
  file: string;
  nth: number;
}

/** The article's media wrappers in order, and their copies' files (what a MediaRef is found by) */
export function mediaFilesOf(article: ParentNode): { els: HTMLElement[]; files: string[] } {
  const els = [...article.querySelectorAll<HTMLElement>("[data-media]")];
  return { els, files: els.map((m) => m.dataset.media ?? "") };
}

/** The refs of `picked` (indexes into `files`, the article's `[data-media]` values in order) */
export function mediaRefsOf(files: string[], picked: number[]): MediaRef[] {
  return picked.map((i) => ({ file: files[i], nth: files.slice(0, i).filter((f) => f === files[i]).length }));
}

/** Where a ref is among `files` now, or -1 */
export function mediaIndexOf(files: string[], ref: MediaRef): number {
  let seen = 0;
  for (let i = 0; i < files.length; i++) {
    if (files[i] !== ref.file) continue;
    if (seen === ref.nth) return i;
    seen++;
  }
  return -1;
}

/** A comment's media refs as read from a draft. A draft saved when they were places (numbers) has those dropped, so
    its media aren't marked, rather than marking whatever media is at that place now */
export const savedMediaRefs = (media: unknown): MediaRef[] =>
  Array.isArray(media)
    ? media.filter(
        (m): m is MediaRef =>
          typeof m === "object" && m !== null && typeof m.file === "string" && Number.isInteger(m.nth) && m.nth >= 0,
      )
    : [];
