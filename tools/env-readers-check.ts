// Whether what a secret field writes is read back by the real readers as the window says (docs/design/reports.md
// "Quoting"): sh, dash and zsh's `source`, dotenv, Bun and python-dotenv. The values of
// tests/fixtures/reports/secret-values.json and random ones, written by the app's Rust code, all in one file; then each
// file of env-files.json after a save. Made-up values only. Exits 1 when a reader reads one wrongly and isn't named; a
// reader named though it reads it rightly is only printed.
//   bun tools/env-readers-check.ts [how many random values, default 4000] [seed, default 85]
// dotenv and python-dotenv are installed into WORK (default a folder in the user's temporary folder), kept for the next run
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { judgeSecret } from "../src/lib/report-secrets";
import files from "../tests/fixtures/reports/env-files.json";
import table from "../tests/fixtures/reports/secret-values.json";

const ROOT = resolve(import.meta.dir, "..");
const WORK = process.env.WORK ?? join(tmpdir(), "tomarigi-env-readers-check");
const COUNT = Number(process.argv[2] ?? 4000);
const SEED = Number(process.argv[3] ?? 85);
const PYTHON = join(WORK, "venv/bin/python");
const AT_ONCE = 6;

async function run(args: string[], options: { cwd?: string; env?: Record<string, string | undefined> } = {}): Promise<string> {
  const p = Bun.spawn(args, { cwd: WORK, stdout: "pipe", stderr: "pipe", ...options });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (code) throw new Error(`${args[0]} ended with ${code}: ${err.slice(-600)}`);
  return out;
}

mkdirSync(WORK, { recursive: true, mode: 0o700 });
// What is in it is run, so nobody else may have made it or be able to write there
const work = lstatSync(WORK);
if (!work.isDirectory() || work.uid !== process.getuid?.() || work.mode & 0o022) throw new Error(`${WORK} isn't a folder only you can write to`);
if (!existsSync(join(WORK, "node_modules/dotenv"))) {
  writeFileSync(join(WORK, "package.json"), "{}");
  await run(["bun", "add", "dotenv"]);
}
if (!existsSync(PYTHON)) await run(["python3", "-m", "venv", "venv"]);
if (!(await run([PYTHON, "-m", "pip", "list"])).includes("python-dotenv")) await run([PYTHON, "-m", "pip", "install", "python-dotenv"]);

const dir = mkdtempSync(join(WORK, "run-"));
// What `$FOO` and `$a` would expand to
const ENV = { PATH: process.env.PATH, HOME: "/nobody-here", FOO: "EXPANDED", a: "EXPANDED2" };
type Read = Record<string, string | undefined>;

/** Every key of an env file as each reader gives it, by the name the window calls the reader */
async function readAll(file: string): Promise<[string, Read][]> {
  const own = { cwd: dir, env: ENV };
  const dump = `import os, json; print(json.dumps(dict(os.environ)))`;
  const shell = (path: string) => run([path, "-c", `set -a; . "${file}"; exec "${PYTHON}" -c '${dump}'`], own);
  const dotenv = `process.stdout.write(JSON.stringify(require("${WORK}/node_modules/dotenv").parse(require("fs").readFileSync("${file}"))))`;
  const python = `import dotenv, json; print(json.dumps(dotenv.dotenv_values("${file}")))`;
  const readers: [string, Promise<string>][] = [
    ...["/bin/sh", "/bin/dash", "/bin/zsh"].filter((s) => existsSync(s)).map((s): [string, Promise<string>] => ["sh", shell(s)]),
    ["dotenv", run(["node", "-e", dotenv], own)],
    ["bun", run(["bun", `--env-file=${file}`, "-e", "process.stdout.write(JSON.stringify(process.env))"], own)],
    ["python-dotenv", run([PYTHON, "-c", python], own)],
  ];
  return Promise.all(readers.map(async ([name, out]): Promise<[string, Read]> => [name, JSON.parse(await out)]));
}

const wrong = (reads: [string, Read][], key: string, value: string) => new Set(reads.filter(([, r]) => r[key] !== value).map(([name]) => name));

let missed = 0;
let needless = 0;
function compare(what: string, real: Set<string>, said: Set<string>) {
  const unsaid = [...real].filter((r) => !said.has(r));
  const extra = [...said].filter((r) => !real.has(r));
  if (unsaid.length) {
    missed++;
    console.log(`NG ${what}: read wrongly by ${unsaid.join(", ")}, not named`);
  }
  if (extra.length) {
    needless++;
    console.log(`-- ${what}: ${extra.join(", ")} named, but right`);
  }
}

// A fixed sequence for a seed (mulberry32), so a value found once can be found again
let state = SEED;
const random = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
const BITS = ["a", "FOO", "x", "1", " ", "#", "$", "'", '"', "\\", "=", "`", "{", "}", "(", ")", "!", "~", "*", "日", "\t", ";", "&", "%", "n", "t", "b", "v", "r", ":", "-", "?", "@", "${FOO}", "$FOO", "\\'", "\\n"];
const pick = () => BITS[Math.floor(random() * BITS.length)];
const values = [...table.map((row) => row.value), ...Array.from({ length: COUNT }, () => Array.from({ length: 1 + Math.floor(random() * 7) }, pick).join(""))];

const [input, output] = [join(dir, "values.json"), join(dir, "written.json")];
writeFileSync(input, JSON.stringify(values));
await run(["cargo", "test", "--lib", "env_file::tests::values_for_the_real_readers", "--", "--ignored", "--exact"], {
  cwd: join(ROOT, "src-tauri"),
  env: { ...process.env, ENV_READERS_IN: input, ENV_READERS_OUT: output },
});
const written: (string | null)[] = JSON.parse(readFileSync(output, "utf8"));

const all = join(dir, "all.env");
writeFileSync(all, written.map((w, i) => (w === null ? "" : `K${i}=${w}\n`)).join(""));
const reads = await readAll(all);
let refused = 0;
values.forEach((value, i) => {
  const judged = judgeSecret(value);
  if (("refused" in judged) !== (written[i] === null)) {
    missed++;
    console.log(`NG ${JSON.stringify(value)}: the window and the app don't agree on whether it can be written`);
  }
  if ("refused" in judged) refused++;
  else compare(JSON.stringify(value), wrong(reads, `K${i}`, value), new Set<string>(judged.differs));
});

const saved = files.filter((row): row is typeof row & { after: string } => "after" in row && typeof row.after === "string");
for (let from = 0; from < saved.length; from += AT_ONCE) {
  const checked = saved.slice(from, from + AT_ONCE).map(async (row, i) => {
    const file = join(dir, `file-${from + i}.env`);
    writeFileSync(file, row.after);
    compare(`file "${row.name}"`, wrong(await readAll(file), "KEY", "n w"), new Set("shMisreads" in row && row.shMisreads ? ["sh"] : []));
  });
  await Promise.all(checked);
}

rmSync(dir, { recursive: true });
console.log(`${values.length} values (${refused} refused) and ${saved.length} files; read wrongly without being named: ${missed}; named but right: ${needless}`);
process.exit(missed ? 1 : 0);
