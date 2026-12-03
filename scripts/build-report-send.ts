// Builds the report command (src-tauri/report-send) for one Tomarigi build, with that build's identifier built in, so it
// writes to that build's reports folder (docs/design/reports.md "In every build").
//   --dev                 a debug build for the dev run, found by the skill's `send` script in this checkout
//   --identifier <id>     a release build for bundling: written as src-tauri/binaries/tomarigi-report-send-<triple>[.exe]
//                         (Tauri's externalBin) for the target Tauri builds (TAURI_ENV_TARGET_TRIPLE, else the host);
//                         for universal-apple-darwin both architectures and their lipo
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..", "src-tauri");
const args = process.argv.slice(2);
const dev = args.includes("--dev");
const identifier = dev ? "net.mohtech.tomarigi-desktop.dev" : args[args.indexOf("--identifier") + 1];
if (!dev && (!args.includes("--identifier") || !identifier)) {
  console.error("Usage: bun scripts/build-report-send.ts --dev | --identifier <app identifier>");
  process.exit(2);
}

function run(cmd: string, argv: string[]) {
  const r = spawnSync(cmd, argv, { cwd: root, stdio: "inherit", env: { ...process.env, TOMARIGI_IDENTIFIER: identifier } });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

function hostTriple(): string {
  const r = spawnSync("rustc", ["--print", "host-tuple"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`rustc --print host-tuple failed: ${r.stderr}`);
  return r.stdout.trim();
}

if (dev) {
  run("cargo", ["build", "-p", "tomarigi-report-send"]);
  process.exit(0);
}

const triple = process.env.TAURI_ENV_TARGET_TRIPLE || hostTriple();
const exe = triple.includes("windows") ? ".exe" : "";
const out = join(root, "binaries");
mkdirSync(out, { recursive: true });
const built = (t: string) => join(root, "target", t, "release", `tomarigi-report-send${exe}`);
const named = (t: string) => join(out, `tomarigi-report-send-${t}${exe}`);

const targets = triple === "universal-apple-darwin" ? ["aarch64-apple-darwin", "x86_64-apple-darwin"] : [triple];
for (const t of targets) {
  run("cargo", ["build", "--release", "-p", "tomarigi-report-send", "--target", t]);
  copyFileSync(built(t), named(t));
}
if (triple === "universal-apple-darwin") run("lipo", ["-create", ...targets.map(named), "-output", named(triple)]);
console.error(`build-report-send: ${identifier} for ${triple} in ${out}`);
