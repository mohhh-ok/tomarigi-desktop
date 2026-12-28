// The source files the tests that read the code's text look at
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..", "..");
export const SRC = join(ROOT, "src");
export const TAURI = join(ROOT, "src-tauri");
export const RUST_SRC = join(TAURI, "src");

/** The files under dir whose name matches ext, by their path from dir (`lib/x.ts`, with `/` on every OS), in order.
 * Folders named in skip aren't entered */
export function filesUnder(dir: string, ext: RegExp, skip: ReadonlySet<string> = new Set()): string[] {
  const walk = (at: string): string[] =>
    readdirSync(join(dir, at), { withFileTypes: true }).flatMap((entry) => {
      const path = at ? `${at}/${entry.name}` : entry.name;
      if (entry.isDirectory()) return skip.has(entry.name) ? [] : walk(path);
      return ext.test(entry.name) ? [path] : [];
    });
  return walk("").sort();
}

/** The same files with their text */
export function textsUnder(dir: string, ext: RegExp, skip?: ReadonlySet<string>): { path: string; text: string }[] {
  return filesUnder(dir, ext, skip).map((path) => ({ path, text: readFileSync(join(dir, path), "utf8") }));
}
