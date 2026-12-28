// The modules of src-tauri/src/ and which of them each names, read from the text, tests in the files included
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const SRC = resolve(import.meta.dir, "..", "..", "src-tauri", "src");

/** A folder is one module, with all its files */
export function rustModules(): string[] {
  return readdirSync(SRC)
    .filter((f) => !["lib.rs", "main.rs"].includes(f) && (f.endsWith(".rs") || statSync(join(SRC, f)).isDirectory()))
    .map((f) => f.replace(/\.rs$/, ""))
    .sort();
}

function textOf(module: string): string {
  const file = join(SRC, `${module}.rs`);
  if (existsSync(file)) return readFileSync(file, "utf8");
  return readdirSync(join(SRC, module), { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".rs"))
    .map((f) => readFileSync(join(SRC, module, f), "utf8"))
    .join("\n");
}

/** What follows `crate::`, also in a `{…}` list */
export function cratePaths(text: string): string[] {
  const code = text.replace(/\/\/.*$/gm, "");
  const lists = [...code.matchAll(/\bcrate::\{((?:[^{}]|\{[^{}]*\})*)\}/g)].flatMap((m) =>
    m[1].replace(/\{[^{}]*\}/g, "").split(",").map((part) => part.trim().split("::")[0]),
  );
  return [...new Set([...[...code.matchAll(/\bcrate::([a-z_]\w*)/g)].map((m) => m[1]), ...lists])].filter(Boolean);
}

export function modulesNamedBy(module: string): string[] {
  const all = new Set(rustModules());
  return cratePaths(textOf(module)).filter((name) => all.has(name) && name !== module);
}
