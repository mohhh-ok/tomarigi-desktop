/**
 * The complete lines of text read from byte offset start, and the offset just after the last of them. A partial last
 * line is left out, to be read again from end next time; with no newline in text, end is start
 */
export function completeLines(text: string, start: number): { lines: string[]; end: number } {
  const cut = text.lastIndexOf("\n");
  if (cut < 0) return { lines: [], end: start };
  const head = text.slice(0, cut);
  return { lines: head.split("\n"), end: start + new TextEncoder().encode(head).length + 1 };
}
