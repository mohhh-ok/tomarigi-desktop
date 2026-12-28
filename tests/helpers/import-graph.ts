// The files of src/ and what each imports, type-only imports too, read from the text: a bundler's graph drops the types,
// and a type of another part ties a file to that part as much as a value does
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

export const SRC = resolve(import.meta.dir, "..", "..", "src");

const IMPORTS = [
  /^\s*(?:import|export)\b[^;"'`]*?\bfrom\s*["']([^"']+)["']/gm,
  /^\s*import\s*["']([^"']+)["']/gm,
  /\bimport\(\s*["']([^"']+)["']\s*\)/g,
];

export function importsIn(text: string): string[] {
  return IMPORTS.flatMap((re) => [...text.matchAll(re)].map((m) => m[1]));
}

/** The file of src/ (as `lib/x.ts`) an import names, or undefined for a package or an asset. Throws for one of src/ that
 * isn't found, so a wrong resolution can't pass as an import of nothing */
export function resolveImport(from: string, spec: string): string | undefined {
  const base = spec.startsWith("@/") ? join(SRC, spec.slice(2)) : spec.startsWith(".") ? resolve(SRC, dirname(from), spec) : undefined;
  if (!base) return undefined;
  const path = base.split("?")[0];
  const found = [path, `${path}.ts`, `${path}.tsx`].find((p) => existsSync(p) && statSync(p).isFile());
  if (!found) throw new Error(`${from} imports ${spec}, which isn't in src/`);
  return /\.tsx?$/.test(found) ? relative(SRC, found).replaceAll("\\", "/") : undefined;
}

export function sourceFiles(): string[] {
  return readdirSync(SRC, { recursive: true, encoding: "utf8" })
    .map((f) => f.replaceAll("\\", "/"))
    .filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".d.ts"))
    .sort();
}

export function importsOf(file: string): string[] {
  const specs = importsIn(readFileSync(join(SRC, file), "utf8"));
  return [...new Set(specs.flatMap((s) => resolveImport(file, s) ?? []))];
}

/** Every file reached from `start`, each with the file that brought it in first */
export function reachedFrom(start: Iterable<string>, imports: (file: string) => string[] = importsOf): Map<string, string> {
  const by = new Map<string, string>();
  const queue = [...start];
  for (const f of queue) by.set(f, "");
  for (let f = queue.shift(); f !== undefined; f = queue.shift()) {
    for (const next of imports(f)) {
      if (by.has(next)) continue;
      by.set(next, f);
      queue.push(next);
    }
  }
  return by;
}
