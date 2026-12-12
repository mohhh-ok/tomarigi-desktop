// docs/design/reports.md "Keyboard shortcuts (R20)", Searching. Each folded character keeps the span of the text it
// came from, so a match maps back to the text nodes it covers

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
  pieceStarts: number[];
}

export interface Match {
  /** In the folded text */
  start: number;
  end: number;
}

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

/** NFKC only on full-width and half-width forms, so ① or ㌔ stay as they are. Hiragana and katakana are left apart */
function foldChunk(chunk: string): string {
  const s = needsCompat(chunk) ? chunk.normalize("NFKC") : chunk;
  return s.replace(/\s/g, " ").toLowerCase();
}

/** A half-width kana and the voiced mark after it are folded as one: NFKC makes one character of them */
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

export function foldQuery(query: string): string {
  let out = "";
  for (const c of chunks(query))
    for (const ch of foldChunk(c.s)) if (!(ch === " " && out.endsWith(" "))) out += ch;
  return out.trim() ? out : "";
}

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

export function stepMatch(index: number, step: 1 | -1, count: number): number {
  if (count === 0) return -1;
  if (index < 0) return step > 0 ? 0 : count - 1;
  return (index + step + count) % count;
}

export function matchFrom(matches: readonly Match[], at: number): number {
  if (!matches.length) return -1;
  const i = matches.findIndex((m) => m.start >= at);
  return i < 0 ? 0 : i;
}
