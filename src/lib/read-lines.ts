import { completeLines } from "./complete-lines";
import type { NativeFile } from "./native-fs";

/**
 * The complete lines of the next chunk bytes from start, read wider when a line is longer than that; end is start only
 * when no complete line is left. Never the rest of the file at once: a transcript can be gigabytes long, and a string
 * that long ends WebKit's page process
 */
export async function readNextLines(
  file: Pick<NativeFile, "size" | "slice">,
  start: number,
  chunk: number,
): Promise<{ lines: string[]; end: number }> {
  for (let bytes = chunk; ; bytes *= 2) {
    const to = Math.min(file.size, start + bytes);
    const read = completeLines(await file.slice(start, to).text(), start);
    if (read.end !== start || to === file.size) return read;
  }
}
