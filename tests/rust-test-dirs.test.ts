import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

// A Rust test's temp folder is made with test_dir::TestDir (README "Development"): a folder of its own each run, deleted
// when the test ends. A folder made under std::env::temp_dir() by hand stays behind and is shared by runs

const TAURI = join(import.meta.dir, "..", "src-tauri");
const SKIP = new Set(["target", "vendor", "test-dir", "node_modules"]);

function rustFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return SKIP.has(name) ? [] : rustFiles(path);
    return name.endsWith(".rs") ? [path] : [];
  });
}

/** Where the block that starts at or after `from` ends (past its closing brace), skipping strings, chars and comments */
function blockEnd(text: string, from: number): number {
  let depth = 0;
  let opened = false;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === "/" && text[i + 1] === "/") {
      i = text.indexOf("\n", i);
      if (i < 0) return text.length;
    } else if (c === "/" && text[i + 1] === "*") {
      i = text.indexOf("*/", i + 2) + 1;
      if (i <= 0) return text.length;
    } else if (c === '"') {
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === "\\") i++;
    } else if (c === "'" && (text[i + 2] === "'" || text[i + 1] === "\\")) {
      i = text.indexOf("'", i + 2);
    } else if (c === "{") {
      depth++;
      opened = true;
    } else if (c === "}") {
      depth--;
      if (opened && depth === 0) return i + 1;
    } else if (c === ";" && !opened) {
      return i + 1;
    }
  }
  return text.length;
}

/** The parts of a Rust file that only tests build: the whole of a `*_tests.rs` file, else each `#[cfg(test)]` item */
export function testCode(name: string, text: string): string[] {
  if (/_tests?\.rs$/.test(name) || name.split("/").includes("tests")) return [text];
  const parts: string[] = [];
  for (const m of text.matchAll(/#\[cfg\(test\)\]/g)) {
    const start = m.index ?? 0;
    parts.push(text.slice(start, blockEnd(text, start + m[0].length)));
  }
  return parts;
}

const usesTempDir = (code: string) => /\btemp_dir\s*\(\s*\)/.test(code);

// Uses that make no folder, each with why
const ALLOWED: Record<string, string> = {
  "report-send/src/take_tests.rs": "checks that the temp folder is among the roots the command takes files from",
};

describe("Rust tests make their temp folders with test_dir::TestDir", () => {
  const files = rustFiles(TAURI).map((path) => ({ name: relative(TAURI, path), text: readFileSync(path, "utf8") }));

  test("no test code calls std::env::temp_dir()", () => {
    const offenders = files
      .filter(({ name, text }) => !(name in ALLOWED) && testCode(name, text).some(usesTempDir))
      .map(({ name }) => name);
    expect(offenders).toEqual([]);
  });

  test("each allowed file still has its use", () => {
    for (const name of Object.keys(ALLOWED)) {
      const file = files.find((f) => f.name === name);
      expect(file && testCode(name, file.text).some(usesTempDir)).toBe(true);
    }
  });

  test("the check finds a test module's own temp folder, and leaves the app's code alone", () => {
    const source = `
pub(crate) fn log_dir() -> PathBuf {
    std::env::temp_dir().join("app")
}

#[cfg(test)]
mod tests {
    fn temp(name: &str) -> PathBuf {
        let s = "}"; let c = '}';
        std::env::temp_dir().join(format!("x-{name}"))
    }
}
`;
    const parts = testCode("src/x.rs", source);
    expect(parts.length).toBe(1);
    expect(parts.some(usesTempDir)).toBe(true);
    expect(testCode("src/x.rs", source.replace(/#\[cfg\(test\)\][\s\S]*/, "")).some(usesTempDir)).toBe(false);
    expect(testCode("src/x.rs", "#[cfg(test)]\nuse std::env::temp_dir;\nfn f() { temp_dir(); }").some(usesTempDir)).toBe(false);
  });
});
