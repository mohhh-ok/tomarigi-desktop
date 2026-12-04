// Marks each comment's text in the laid-out report (docs/design/reports.md R6), as <mark> elements around the pieces of
// text nodes it covers, so a selection across table cells is marked cell by cell. The article's text stays the same, so
// a comment's `order` (its offset in that text) still points where it did
import { markOrder, piecesOf, quoteSpan } from "@/lib/report-marks";
import type { ReportComment } from "@/lib/reports";

const MARK_CLASS = "report-mark";

export const markSelector = (id: string) => `mark.${MARK_CLASS}[data-comment="${CSS.escape(id)}"]`;

function unmark(article: HTMLElement) {
  for (const m of article.querySelectorAll(`mark.${MARK_CLASS}`)) m.replaceWith(...m.childNodes);
  article.normalize();
}

function textNodes(article: HTMLElement): { node: Text; start: number; text: string }[] {
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
  const out: { node: Text; start: number; text: string }[] = [];
  let start = 0;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = (n as Text).data;
    out.push({ node: n as Text, start, text });
    start += text.length;
  }
  return out;
}

/** Marks every comment's text, the ones marked before taken away first. Later pieces first within a node, so splitting
    doesn't move the offsets of the ones still to wrap */
export function markComments(article: HTMLElement, comments: ReportComment[]) {
  unmark(article);
  for (const c of markOrder(comments)) {
    const nodes = textNodes(article);
    const whole = nodes.map((n) => n.text).join("");
    const span = quoteSpan(whole, c.order, c.quote);
    if (!span) continue;
    for (const [i, from, to] of piecesOf(nodes, span).reverse()) {
      const node = nodes[i].node;
      const piece = node.splitText(from);
      piece.splitText(to - from);
      const mark = document.createElement("mark");
      mark.className = MARK_CLASS;
      mark.dataset.comment = c.id;
      piece.replaceWith(mark);
      mark.append(piece);
    }
  }
}
