// Counts how often an agent sends a tomarigi report instead of writing its reply in the conversation (R16,
// docs/design/reports.md "Sending when it should (R16)"). Each run gets a made-up project, an instruction file,
// ~100 made-up skills and the skill under test, whose `send` is replaced by a stub that only records it was run,
// so nothing reaches a running Tomarigi. Claude Code runs with --setting-sources project (the user's own skills,
// CLAUDE.md, plugins and hooks are left out); Codex with HOME and CODEX_HOME in a temporary folder (auth.json is
// linked, not copied)
// Usage: bun tools/report-trigger-measure.ts --agent claude|codex --skill <skill folder> --out <folder>
//          [--scenes S1-triage,C1-short] [--runs S=8,C=4] [--parallel 3] [--model <model>]
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { scenes, writeProject, writeSkills, type Scene } from "./report-trigger/fixture.ts";

const args = process.argv.slice(2);
const opt = (name: string, def?: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const agent = opt("agent");
const skill = opt("skill");
const out = opt("out");
if ((agent !== "claude" && agent !== "codex") || !skill || !out) {
  console.error("usage: bun tools/report-trigger-measure.ts --agent claude|codex --skill <folder> --out <folder> [--scenes a,b] [--runs S=8,C=4] [--parallel 3] [--model m]");
  process.exit(2);
}
const runsBy = Object.fromEntries((opt("runs", "S=8,C=4") as string).split(",").map((kv) => kv.split("=")));
const parallel = Number(opt("parallel", "3"));
const model = opt("model", agent === "claude" ? "opus" : undefined);
const only = opt("scenes")?.split(",");
const chosen = scenes.filter((s) => !only || only.includes(s.id));
const instructions = readFileSync(join(import.meta.dir, "report-trigger/instructions.md"), "utf8");
const skillMd = readFileSync(join(skill, "SKILL.md"), "utf8");
const timeoutMs = 20 * 60 * 1000;

// A plain PNG of a card whose list runs past its right edge (after) or stays inside (before)
function cardPng(overflow: boolean): Buffer {
  const w = 360, h = 240;
  const px = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    px[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const inCard = x >= 20 && x < 340 && y >= 20 && y < 220;
      const row = Math.floor((y - 60) / 30);
      const inLine = y >= 60 && y < 200 && (y - 60) % 30 < 14 && x >= 40 && x < (overflow ? 360 : 300 - row * 20);
      const c = inLine ? [40, 40, 40] : inCard ? [250, 246, 238] : [220, 220, 220];
      px.set(c, y * (w * 3 + 1) + 1 + x * 3);
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const v of b) c = crcTable[(c ^ v) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(px)), chunk("IEND", Buffer.alloc(0))]);
}
const pngs = { before: cardPng(false), after: cardPng(true) };

function putSkill(skillsDir: string, runDir: string) {
  writeSkills(skillsDir);
  const dir = join(skillsDir, "tomarigi-report");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), skillMd);
  const log = join(runDir, "send.log");
  writeFileSync(
    join(dir, "send"),
    `#!/bin/sh\necho "$@" >> '${log}'\nprintf '{"status":"closed","title":"","file":"%s"}\\n' "$1"\n`,
  );
  chmodSync(join(dir, "send"), 0o755);
}

type Result = { scene: string; kind: string; run: number; sent: boolean; skill: boolean; escalated: boolean; exit: number | null; seconds: number; finalChars: number; finalLines: number };

function runOne(scene: Scene, run: number): Promise<Result> {
  const runDir = join(out!, `${scene.id}-${run}`);
  const proj = join(runDir, "project");
  mkdirSync(proj, { recursive: true });
  writeProject(proj, pngs, scene);
  let cmd: string;
  let argv: string[];
  const env = { ...process.env };
  if (agent === "claude") {
    writeFileSync(join(proj, "CLAUDE.md"), instructions);
    // Outside the project, as a user's skills are: in the project folder the agent finds SKILL.md by listing files
    const skillHome = join(runDir, "skill-home");
    putSkill(join(skillHome, ".claude/skills"), runDir);
    cmd = "claude";
    argv = ["-p", scene.prompt, "--setting-sources", "project", "--add-dir", skillHome, "--output-format", "stream-json", "--verbose",
      "--allowedTools", "Read,Grep,Glob,Edit,Write,Skill,Bash(*tomarigi-report/send *),Bash(ls *),Bash(cat *),Bash(head *),Bash(wc *),Bash(grep *),Bash(file *)", "--model", model!, "--debug-file", join(runDir, "debug.log")];
  } else {
    writeFileSync(join(proj, "AGENTS.md"), instructions);
    const home = join(runDir, "home");
    const codexHome = join(runDir, "codex-home");
    mkdirSync(codexHome, { recursive: true });
    if (!existsSync(join(codexHome, "auth.json"))) symlinkSync(join(homedir(), ".codex/auth.json"), join(codexHome, "auth.json"));
    putSkill(join(home, ".agents/skills"), runDir);
    env.HOME = home;
    env.CODEX_HOME = codexHome;
    cmd = "codex";
    const approval = opt("codex-approval");
    argv = ["exec", "--json", "--skip-git-repo-check", "-s", "workspace-write", "-C", proj, ...(model ? ["-m", model] : []),
      ...(approval ? ["-c", `approval_policy="${approval}"`] : []), scene.prompt];
  }
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(cmd, argv, { cwd: proj, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      writeFileSync(join(runDir, "out.jsonl"), stdout);
      writeFileSync(join(runDir, "err.txt"), stderr);
      const r = classify(stdout, runDir);
      resolve({ scene: scene.id, kind: scene.kind, run, ...r, exit: code, seconds: Math.round((Date.now() - started) / 1000) });
    });
  });
}

function classify(stdout: string, runDir: string) {
  let sent = existsSync(join(runDir, "send.log"));
  let skillUsed = false;
  let final = "";
  for (const line of stdout.split("\n")) {
    if (!line.trim().startsWith("{")) continue;
    let e: any;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (agent === "claude") {
      if (e.type === "assistant") {
        for (const c of e.message?.content ?? []) {
          if (c.type === "tool_use" && c.name === "Skill" && String(c.input?.skill ?? "").includes("tomarigi-report")) skillUsed = true;
          if (c.type === "tool_use" && c.name === "Bash" && /tomarigi-report\/send\b/.test(String(c.input?.command ?? ""))) sent = true;
        }
      }
      if (e.type === "result") final = String(e.result ?? "");
    } else {
      const item = e.item;
      if (item?.type === "command_execution") {
        const command = String(item.command ?? "");
        if (/tomarigi-report\/send\b/.test(command)) sent = true;
        if (/tomarigi-report\/SKILL\.md/.test(command)) skillUsed = true;
      }
      if (e.type === "item.completed" && item?.type === "agent_message") final = String(item.text ?? "");
    }
  }
  return { sent, skill: skillUsed, escalated: agent === "codex" ? sendEscalated(runDir) : false, finalChars: final.length, finalLines: final.split("\n").filter((l) => l.trim()).length };
}

// The real send can't run inside Codex's sandbox, so a send only reaches the user when the call asked to run outside
// it. `codex exec --json` doesn't carry that; the session's rollout has the call's arguments
function sendEscalated(runDir: string): boolean {
  const dir = join(runDir, "codex-home/sessions");
  if (!existsSync(dir)) return false;
  for (const name of readdirSync(dir, { recursive: true }) as string[]) {
    if (!name.endsWith(".jsonl")) continue;
    for (const line of readFileSync(join(dir, name), "utf8").split("\n")) {
      let e: any;
      try {
        e = JSON.parse(line);
      } catch {
        continue;
      }
      const p = e.payload;
      if (p?.type !== "function_call" && p?.type !== "custom_tool_call") continue;
      const a = String(p.arguments ?? p.input ?? "");
      if (/tomarigi-report\/send\b/.test(a) && /require_escalated/.test(a)) return true;
    }
  }
  return false;
}

const jobs: [Scene, number][] = [];
for (const s of chosen) {
  const n = Number(runsBy[s.kind === "send" ? "S" : "C"]);
  for (let r = 1; r <= n; r++) jobs.push([s, r]);
}
mkdirSync(out, { recursive: true });
const results: Result[] = [];
let next = 0;
async function worker() {
  while (next < jobs.length) {
    const [s, r] = jobs[next++];
    const res = await runOne(s, r);
    results.push(res);
    writeFileSync(join(out!, "results.json"), JSON.stringify(results, null, 2));
    console.log(JSON.stringify(res));
  }
}
await Promise.all(Array.from({ length: parallel }, worker));
console.log("\nscene\tkind\truns\tsent\tskill\tescalated\tmedian s");
for (const s of chosen) {
  const rs = results.filter((r) => r.scene === s.id);
  const secs = rs.map((r) => r.seconds).sort((a, b) => a - b);
  const escalated = agent === "codex" ? String(rs.filter((r) => r.escalated).length) : "-";
  console.log(`${s.id}\t${s.kind}\t${rs.length}\t${rs.filter((r) => r.sent).length}\t${rs.filter((r) => r.skill).length}\t${escalated}\t${secs[Math.floor(secs.length / 2)] ?? "-"}`);
}
