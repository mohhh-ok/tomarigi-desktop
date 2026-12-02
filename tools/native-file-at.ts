// A file on disk as the app's NativeFile (src/lib/native-fs.ts), read with node:fs instead of Tauri's fs_read, for the
// tools that run the app's readers on real transcripts
import { closeSync, openSync, readSync, statSync } from "node:fs";
import { basename } from "node:path";
import type { NativeFile } from "../src/lib/native-fs.ts";

/** slice takes Blob.slice's range: a negative edge counts from the end, and the range is held inside the file */
export function fileAt(path: string): NativeFile {
  const st = statSync(path);
  const size = st.size;
  const read = (start: number, end: number) => {
    const fd = openSync(path, "r");
    try {
      const buf = Buffer.alloc(end - start);
      readSync(fd, buf, 0, end - start, start);
      return buf.toString("utf8");
    } finally {
      closeSync(fd);
    }
  };
  const norm = (v: number) => Math.min(size, Math.max(0, v < 0 ? size + v : v));
  const text = (start: number, end: number) => (norm(end) <= norm(start) ? "" : read(norm(start), norm(end)));
  return {
    path,
    name: basename(path),
    size,
    lastModified: st.mtimeMs,
    slice: (start = 0, end = size) => ({ text: async () => text(start, end) }),
    text: async () => text(0, size),
  } as unknown as NativeFile;
}
