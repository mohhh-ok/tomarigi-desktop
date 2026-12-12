// Searching the report (docs/design/reports.md "Keyboard shortcuts (R20)", Searching): the bar ⌘F opens over the
// report, every match drawn as a highlight (nothing is added to the article), the current one apart and scrolled to
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { MdClose, MdKeyboardArrowDown, MdKeyboardArrowUp } from "react-icons/md";
import { t } from "@/lib/i18n";
import { confirmsByEnter } from "@/lib/reports";
import { findAll, matchFrom, matchSpan, searchIndex, stepMatch, type Match, type SearchPiece } from "@/lib/report-search";
import type { Rect } from "@/lib/report-box";
import { isNarrow } from "./report-narrow";

const SKIPPED = "button, .report-media-handle, audio, video, style, script";
const BLOCKS = "[data-lines], li, td, th";

/** The article's text nodes in order, each with the block it is in */
function searchPieces(article: HTMLElement): { pieces: SearchPiece[]; nodes: Text[] } {
  const blocks = new Map<Element, number>();
  const pieces: SearchPiece[] = [];
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest(SKIPPED) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n as Text;
    if (!text.data) continue;
    const block = text.parentElement?.closest(BLOCKS) ?? article;
    if (!blocks.has(block)) blocks.set(block, blocks.size);
    pieces.push({ text: text.data, block: blocks.get(block)! });
    nodes.push(text);
  }
  return { pieces, nodes };
}

const highlights = () => (typeof CSS !== "undefined" && "highlights" in CSS ? CSS.highlights : undefined);

/**
 * Has the blocks the marks were in drawn again. WKWebView, unlike the WebKit Playwright runs, leaves a mark drawn in a
 * list item, a table cell or code after its highlight goes, until something lays the report out again: changing each
 * block's outline (transparent, so nothing is seen) makes WebKit repaint the whole block
 */
function repaintBlocksOf(hs: HighlightRegistry) {
  const blocks = new Set<HTMLElement>();
  for (const name of ["report-search", "report-search-current"])
    for (const r of hs.get(name) ?? []) {
      const el = r instanceof Range ? r.commonAncestorContainer : null;
      const block = (el instanceof HTMLElement ? el : el?.parentElement)?.closest<HTMLElement>(BLOCKS);
      if (block) blocks.add(block);
    }
  if (!blocks.size) return;
  for (const b of blocks) b.style.setProperty("outline", "1px solid transparent");
  requestAnimationFrame(() => requestAnimationFrame(() => blocks.forEach((b) => b.style.removeProperty("outline"))));
}

function clearHighlights() {
  const hs = highlights();
  if (!hs) return;
  repaintBlocksOf(hs);
  hs.delete("report-search");
  hs.delete("report-search-current");
}

export interface ReportSearchState {
  open: boolean;
  query: string;
  setQuery: (q: string) => void;
  total: number;
  current: number;
  /** ⌘F: opens the bar, or brings the caret back to it with its text selected */
  find: () => void;
  step: (by: 1 | -1) => void;
  close: () => void;
  inputRef: React.RefObject<HTMLInputElement | null>;
  barRef: React.RefObject<HTMLDivElement | null>;
}

export function useReportSearch({
  articleRef,
  html,
  areaOf,
}: {
  articleRef: React.RefObject<HTMLElement | null>;
  html: string;
  /** Where the report is seen in the window (the band at the bottom left out) */
  areaOf: () => Rect;
}): ReportSearchState {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [version, setVersion] = useState(0);
  const [found, setFound] = useState<{ matches: Match[]; ranges: Range[] }>({ matches: [], ranges: [] });
  const [current, setCurrent] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const focusBefore = useRef<Element | null>(null);
  // What the next index is for: a new query (the first match from the top in view), the text made again (the same
  // match), or nothing to pick
  const lastQuery = useRef<string | null>(null);
  const currentAt = useRef(-1);
  // Scrolled to only when the user moved to it (typing, Enter, ⌘G), not when the marks are made again
  const scrollNext = useRef(false);

  // While the bar is open the index follows the article: marks made again split its text nodes, a media turns into its
  // alt text, remote images come
  useEffect(() => {
    const article = articleRef.current;
    if (!open || !article) return;
    let frame = 0;
    const seen = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setVersion((v) => v + 1));
    });
    seen.observe(article, { childList: true, characterData: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      seen.disconnect();
    };
  }, [open, articleRef, html]);

  const seenTop = useCallback(() => {
    const area = areaOf();
    const bar = barRef.current?.getBoundingClientRect();
    return { top: Math.max(area.top, bar ? bar.bottom : area.top), bottom: area.bottom };
  }, [areaOf]);

  useLayoutEffect(() => {
    const article = articleRef.current;
    if (!open || !article) {
      setFound({ matches: [], ranges: [] });
      setCurrent(-1);
      lastQuery.current = null;
      return;
    }
    const { pieces, nodes } = searchPieces(article);
    const index = searchIndex(pieces);
    const matches = findAll(index, query);
    const ranges = matches.map((m) => {
      const s = matchSpan(index, m);
      const r = document.createRange();
      r.setStart(nodes[s.startPiece], s.startOffset);
      r.setEnd(nodes[s.endPiece], s.endOffset);
      return r;
    });
    let next: number;
    if (lastQuery.current === query) next = matchFrom(matches, currentAt.current);
    else {
      const top = seenTop().top;
      const i = ranges.findIndex((r) => r.getBoundingClientRect().bottom >= top);
      next = ranges.length ? (i < 0 ? 0 : i) : -1;
      scrollNext.current = true;
    }
    lastQuery.current = query;
    setFound({ matches, ranges });
    setCurrent(next);
    // `html` too: the article laid out again has new text nodes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, query, version, html, articleRef]);

  useLayoutEffect(() => {
    currentAt.current = found.matches[current]?.start ?? -1;
    const hs = highlights();
    if (!hs || !open) return;
    repaintBlocksOf(hs);
    const others = found.ranges.filter((_, i) => i !== current);
    hs.set("report-search", new Highlight(...others));
    if (found.ranges[current]) hs.set("report-search-current", new Highlight(found.ranges[current]));
    else hs.delete("report-search-current");
  }, [found, current, open]);

  // The current match into the middle of what is seen under the bar, when it isn't wholly seen
  useLayoutEffect(() => {
    if (!scrollNext.current) return;
    scrollNext.current = false;
    const range = found.ranges[current];
    if (!range) return;
    const r = range.getBoundingClientRect();
    const { top, bottom } = seenTop();
    if (r.top >= top && r.bottom <= bottom) return;
    const scroller = document.querySelector<HTMLElement>(isNarrow() ? ".report-columns" : ".report-body");
    if (scroller) scroller.scrollTop += (r.top + r.bottom) / 2 - (top + bottom) / 2;
  }, [found, current, seenTop]);

  useEffect(() => () => clearHighlights(), []);

  const find = useCallback(() => {
    if (!open) {
      const active = document.activeElement;
      focusBefore.current = active && active !== document.body ? active : null;
      setOpen(true);
    }
    // Once it is drawn: the caret in the field with its text selected
    requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true });
      inputRef.current?.select();
    });
  }, [open]);

  const step = useCallback(
    (by: 1 | -1) => {
      scrollNext.current = true;
      setCurrent((c) => stepMatch(c, by, found.ranges.length));
    },
    [found],
  );

  const close = useCallback(() => {
    setOpen(false);
    clearHighlights();
    const back = focusBefore.current;
    focusBefore.current = null;
    if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
    else (document.activeElement as HTMLElement | null)?.blur?.();
  }, []);

  return { open, query, setQuery, total: found.ranges.length, current, find, step, close, inputRef, barRef };
}

/** The bar over the top right of the report's area; it floats, so nothing in the report moves when it opens or closes */
export function ReportSearch({ search, placeOf }: { search: ReportSearchState; placeOf: () => Rect }) {
  const { inputRef, barRef } = search;
  useLayoutEffect(() => {
    const place = () => {
      const bar = barRef.current;
      if (!bar) return;
      const area = placeOf();
      const width = Math.max(0, Math.min(360, area.right - area.left - 16));
      bar.style.top = `${area.top + 8}px`;
      bar.style.left = `${area.right - 8 - width}px`;
      bar.style.width = `${width}px`;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [barRef, placeOf]);

  const counted = search.query.trim()
    ? search.total
      ? t("reportSearchCount", [String(search.current + 1), String(search.total)])
      : t("reportSearchNone")
    : "";
  return (
    <div ref={barRef} className="report-search" role="search">
      <input
        ref={inputRef}
        className="report-search-field"
        type="search"
        role="searchbox"
        placeholder={t("reportSearchLabel")}
        aria-label={t("reportSearchLabel")}
        value={search.query}
        spellCheck={false}
        onChange={(e) => search.setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          // Shift+Enter is checked as Enter, so the IME's Enter doesn't move either way
          if (!confirmsByEnter({ key: e.key, shiftKey: false, nativeEvent: e.nativeEvent })) return;
          e.preventDefault();
          search.step(e.shiftKey ? -1 : 1);
        }}
      />
      <span className={`report-search-count${search.query.trim() && !search.total ? " report-search-none" : ""}`} aria-live="polite">
        {counted}
      </span>
      <button
        type="button"
        className="report-search-button"
        aria-label={t("reportSearchPrev")}
        title={t("reportSearchPrev")}
        disabled={!search.total}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => search.step(-1)}
      >
        <MdKeyboardArrowUp aria-hidden="true" />
      </button>
      <button
        type="button"
        className="report-search-button"
        aria-label={t("reportSearchNext")}
        title={t("reportSearchNext")}
        disabled={!search.total}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => search.step(1)}
      >
        <MdKeyboardArrowDown aria-hidden="true" />
      </button>
      <button
        type="button"
        className="report-search-button"
        aria-label={t("reportSearchClose")}
        title={t("reportSearchClose")}
        onClick={search.close}
      >
        <MdClose aria-hidden="true" />
      </button>
    </div>
  );
}
