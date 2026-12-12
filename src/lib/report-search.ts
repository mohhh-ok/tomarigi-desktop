// Searching the report's text (docs/design/reports.md "Keyboard shortcuts (R20)", Searching): the text is folded so
// upper and lower case, full-width and half-width count as the same, each folded character keeping the span of the
// text it came from, so a match maps back to the text nodes it covers

/** A run of the article's text (one text node), with the block it is in: a match never runs from one block into the next */
export interface SearchPiece {
  text: string;
  block: number;
}

export interface SearchIndex {
  /** The folded text */
  text: string;
  /** Per folded character, where its text starts and ends in the pieces joined */
  starts: number[];
  ends: number[];
  /** Where each piece starts in the pieces joined */
  pieceStarts: number[];
}

export interface Match {
  /** In the folded text */
  start: number;
  end: number;
}

/** Where a match is in the pieces: from a piece's offset to a piece's offset */
export interface PieceSpan {
  startPiece: number;
  startOffset: number;
  endPiece: number;
  endOffset: number;
}

/** Between two blocks: no query has it, so no match crosses */
const BLOCK_STOP = "\u0000";

const isHalfKana = (c: number) => c >= 0xff61 && c <= 0xff9f;
const isVoicedMark = (c: number) => c === 0xff9e || c === 0xff9f;
const needsCompat = (s: string) => /[　＀-￯]/.test(s);

/**
 * A character (or a half-width kana with its voiced mark) folded: full-width ASCII and half-width katakana to their
 * usual forms (NFKC, only on those, so ① or ㌔ stay as they are), any whitespace to a space, then lower case.
 * Hiragana and katakana are left apart
 */
function foldChunk(chunk: string): string {
  const s = needsCompat(chunk) ? chunk.normalize("NFKC") : chunk;
  return s.replace(/\s/g, " ").toLowerCase();
}

/** The text cut into what is folded as one: a code point, or a half-width kana and the voiced mark after it */
function chunks(text: string): { s: string; at: number }[] {
  const out: { s: string; at: number }[] = [];
  let i = 0;
  while (i < text.length) {
    const cp = text.codePointAt(i)!;
    let len = cp > 0xffff ? 2 : 1;
    if (isHalfKana(cp) && !isVoicedMark(cp) && i + len < text.length && isVoicedMark(text.charCodeAt(i + len))) len += 1;
    out.push({ s: text.slice(i, i + len), at: i });
    i += len;
  }
  return out;
}

export function searchIndex(pieces: readonly SearchPiece[]): SearchIndex {
  let text = "";
  const starts: number[] = [];
  const ends: number[] = [];
  const pieceStarts: number[] = [];
  let base = 0;
  let block: number | undefined;
  for (const piece of pieces) {
    pieceStarts.push(base);
    if (block !== undefined && piece.block !== block) {
      text += BLOCK_STOP;
      starts.push(base);
      ends.push(base);
    }
    block = piece.block;
    for (const c of chunks(piece.text)) {
      const from = base + c.at;
      const to = from + c.s.length;
      // By code unit, so the folded text and its spans stay one to one for a character outside the BMP too
      for (const ch of foldChunk(c.s).split("")) {
        // A run of spaces counts as one: the first stands for the whole run
        if (ch === " " && text.endsWith(" ")) {
          ends[ends.length - 1] = to;
          continue;
        }
        text += ch;
        starts.push(from);
        ends.push(to);
      }
    }
    base += piece.text.length;
  }
  return { text, starts, ends, pieceStarts };
}

/** The query folded as the text is; a query of spaces only is empty */
export function foldQuery(query: string): string {
  let out = "";
  for (const c of chunks(query))
    for (const ch of foldChunk(c.s)) if (!(ch === " " && out.endsWith(" "))) out += ch;
  return out.trim() ? out : "";
}

/** Every match of the query, from the start, not overlapping */
export function findAll(index: SearchIndex, query: string): Match[] {
  const q = foldQuery(query);
  if (!q) return [];
  const out: Match[] = [];
  let at = index.text.indexOf(q);
  while (at >= 0) {
    out.push({ start: at, end: at + q.length });
    at = index.text.indexOf(q, at + q.length);
  }
  return out;
}

/** The piece a place in the pieces joined is in; `end` takes the piece it ends, not the one it starts */
function pieceAt(index: SearchIndex, pos: number, end: boolean): number {
  const ps = index.pieceStarts;
  let lo = 0;
  let hi = ps.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (end ? ps[mid] < pos : ps[mid] <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Where a match is in the pieces */
export function matchSpan(index: SearchIndex, m: Match): PieceSpan {
  const from = index.starts[m.start];
  const to = index.ends[m.end - 1];
  const startPiece = pieceAt(index, from, false);
  const endPiece = pieceAt(index, to, true);
  return {
    startPiece,
    startOffset: from - index.pieceStarts[startPiece],
    endPiece,
    endOffset: to - index.pieceStarts[endPiece],
  };
}

/** The next or previous match, wrapping round at the ends; -1 with none. From none, forward is the first */
export function stepMatch(index: number, step: 1 | -1, count: number): number {
  if (count === 0) return -1;
  if (index < 0) return step > 0 ? 0 : count - 1;
  return (index + step + count) % count;
}

/** The first match starting at or after a place in the folded text, else the first; -1 with none */
export function matchFrom(matches: readonly Match[], at: number): number {
  if (!matches.length) return -1;
  const i = matches.findIndex((m) => m.start >= at);
  return i < 0 ? 0 : i;
}
