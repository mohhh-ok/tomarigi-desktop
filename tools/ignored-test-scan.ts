// What the measuring tools share: running one of the app's own ignored Rust tests over a list of transcripts and
// reading the tab-separated lines it prints, and listing the transcripts of a folder
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Runs `cargo test --lib <test> -- --ignored --nocapture` in src-tauri with the paths in `env`, one per line, and
 * collects the lines `<tag>\t<path>\t<json>` it prints into a map by path. `maxBuffer` is the most output taken
 */
export function runIgnoredScan<T>(opts: { test: string; env: string; tag: string; paths: readonly string[]; maxBuffer: number }): Map<string, T> {
  const out = execFileSync("cargo", ["test", "--lib", opts.test, "--", "--ignored", "--nocapture"], {
    cwd: join(import.meta.dir, "../src-tauri"),
    env: { ...process.env, [opts.env]: opts.paths.join("\n") },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: opts.maxBuffer,
  });
  const scans = new Map<string, T>();
  for (const line of out.split("\n")) {
    const [tag, path, json] = line.split("\t");
    if (tag === opts.tag && path && json) scans.set(path, JSON.parse(json));
  }
  return scans;
}

/** The transcripts (`*.jsonl`) directly in a folder; throws when it can't be read */
export function jsonlFilesIn(dir: string): string[] {
  return readdirSync(dir)
    .filter((n) => n.endsWith(".jsonl"))
    .map((n) => join(dir, n));
}
