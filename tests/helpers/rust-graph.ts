// The modules of src-tauri/src/ and which of them each names, read from the text, tests in the files included
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { filesUnder, RUST_SRC, textsUnder } from "./files";

/** A folder is one module, with all its files */
export function rustModules(): string[] {
  const names = filesUnder(RUST_SRC, /\.rs$/).map((f) => f.split("/")[0].replace(/\.rs$/, ""));
  return [...new Set(names)].filter((name) => !["lib", "main"].includes(name)).sort();
}

function textOf(module: string): string {
  const file = join(RUST_SRC, `${module}.rs`);
  if (existsSync(file)) return readFileSync(file, "utf8");
  return textsUnder(join(RUST_SRC, module), /\.rs$/).map((f) => f.text).join("\n");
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
