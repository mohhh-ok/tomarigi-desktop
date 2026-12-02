import type { NativeFile } from "../../src/lib/native-fs.ts";

/** A transcript file of the given lines, read in memory with NativeFile's slice rules */
export function fileOf(lines: object[], { name = "t.jsonl", lastModified = 0 }: { name?: string; lastModified?: number } = {}): NativeFile {
  const bytes = new TextEncoder().encode(lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const norm = (v: number) => Math.min(bytes.length, Math.max(0, v < 0 ? bytes.length + v : v));
  return {
    path: `/tmp/${name}`,
    name,
    size: bytes.length,
    lastModified,
    slice: (start = 0, end = bytes.length) => ({
      text: async () => new TextDecoder().decode(bytes.slice(norm(start), norm(end))),
    }),
    text: async () => new TextDecoder().decode(bytes),
  } as unknown as NativeFile;
}
