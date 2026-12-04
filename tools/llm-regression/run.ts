// LLM regression test: runs the turn verdict and the concierge on the scenes of cases.ts with real models, each scene
// RUNS times per provider, and prints the pass rate per scene and provider (docs/design/turn-verdicts.md "Turn verdicts", "LLM
// regression test"). The requests are the app's own: summarizeTurn / turnPayload (src/lib/summarize.ts) and
// askConcierge / buildConciergePayload (src/lib/concierge.ts), through judgeRunnerFor (src/lib/ai-judge.ts). Only the
// transport differs (fetch with keys from the environment instead of Rust; transport.ts).
//
// usage: bun run test:llm [--providers openai,anthropic,local] [--runs 8] [--cases a,b] [--min-pass 0.75]
//          [--baseline <earlier result json>] [--label <name>] [--dry-run] [--turn-cases <json outside the repo>]
// Env: OPENAI_API_KEY, ANTHROPIC_API_KEY, LOCAL_BASE_URL (default http://localhost:11434/v1), LOCAL_MODEL
// (default qwen2.5:14b-instruct), OUT (default /tmp/tomarigi-desktop/llm). The same options can be given as
// LLM_PROVIDERS, LLM_RUNS, LLM_CASES, LLM_MIN_PASS, LLM_BASELINE, LLM_LABEL.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { z } from "zod";
import { judgeRunnerFor, type JudgeRunner } from "../../src/lib/ai-judge.ts";
import { DEFAULT_LOCAL_BASE_URL, type AiProvider } from "../../src/lib/api-keys.ts";
import { askConcierge, buildConciergePayload, CONCIERGE_TASK, CONCIERGE_TASK_WITH_SUGGESTIONS } from "../../src/lib/concierge.ts";
import { anthropicJudgeBody, type JudgeTaskDefinition } from "../../src/lib/judge.ts";
import { openAiJudgeBody } from "../../src/lib/openai-judge.ts";
import {
  ASKS_PARENT_TASK,
  asksParentPayload,
  judgeAsksParent,
  summarizeTurn,
  TURN_TASKS,
  turnPayload,
} from "../../src/lib/summarize.ts";
import {
  readRequests,
  readSentRequests,
  requestsTaskFor,
  requestsPayload,
  sentRequestsTaskFor,
  sentRequestsPayload,
  type SentRequest,
} from "../../src/lib/requests-judge.ts";
import { CASES, CASE_NOW, missingReply, type Case, type Listed } from "./cases.ts";
import { fetchTransport, localModels } from "./transport.ts";

const { values: args } = parseArgs({
  options: {
    providers: { type: "string" },
    runs: { type: "string" },
    cases: { type: "string" },
    "min-pass": { type: "string" },
    baseline: { type: "string" },
    label: { type: "string" },
    "dry-run": { type: "boolean" },
    "dump-bodies": { type: "string" },
    "turn-cases": { type: "string" },
  },
});

const PROVIDERS = ["openai", "anthropic", "local"] as const;
const list = z
  .string()
  .transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean));
const Options = z.object({
  providers: list.pipe(z.array(z.enum(PROVIDERS))).optional(),
  runs: z.coerce.number().int().min(1).max(50).default(8),
  cases: list.optional(),
  minPass: z.coerce.number().min(0).max(1).default(0.75),
  baseline: z.string().optional(),
  label: z.string().regex(/^[\w.-]+$/).default(new Date().toISOString().replace(/[:.]/g, "-")),
  dryRun: z.boolean().default(false),
  dumpBodies: z.string().optional(),
  turnCases: z.string().optional(),
  openaiKey: z.string().regex(/^sk-/, "OPENAI_API_KEY doesn't start with sk-").optional(),
  anthropicKey: z.string().regex(/^sk-ant-/, "ANTHROPIC_API_KEY doesn't start with sk-ant-").optional(),
  localBaseUrl: z.url().default(DEFAULT_LOCAL_BASE_URL),
  localModel: z.string().min(1).default("qwen2.5:14b-instruct"),
  out: z.string().default("/tmp/tomarigi-desktop/llm"),
});
const env = process.env;
const blank = (v: string | undefined) => (v === undefined || v.trim() === "" ? undefined : v.trim());
const opts = Options.parse({
  providers: args.providers ?? blank(env.LLM_PROVIDERS),
  runs: args.runs ?? blank(env.LLM_RUNS),
  cases: args.cases ?? blank(env.LLM_CASES),
  minPass: args["min-pass"] ?? blank(env.LLM_MIN_PASS),
  baseline: args.baseline ?? blank(env.LLM_BASELINE),
  label: args.label ?? blank(env.LLM_LABEL),
  dryRun: args["dry-run"] ?? false,
  dumpBodies: args["dump-bodies"],
  turnCases: args["turn-cases"],
  openaiKey: blank(env.OPENAI_API_KEY),
  anthropicKey: blank(env.ANTHROPIC_API_KEY),
  localBaseUrl: blank(env.LOCAL_BASE_URL),
  localModel: blank(env.LOCAL_MODEL),
  out: blank(env.OUT),
});

// Scenes kept outside the repo (real replies can't go into a public repo): a JSON array of turn scenes. With it, only
// those scenes run unless --cases names others too
const TurnCaseFile = z.array(
  z.object({
    kind: z.literal("turn"),
    name: z.string().min(1),
    why: z.string(),
    user: z.array(z.string()).optional(),
    reply: z.string().min(1),
    want: z.object({
      asking: z.boolean().optional(),
      continuing: z.boolean().optional(),
      abusive: z.boolean().optional(),
      finishedOwnWork: z.boolean().optional(),
    }),
  }),
);
const extraCases: Case[] = opts.turnCases ? TurnCaseFile.parse(JSON.parse(readFileSync(opts.turnCases, "utf8"))) : [];
const allCases: Case[] = [...CASES, ...extraCases];
const unknownCases = (opts.cases ?? []).filter((n) => !allCases.some((c) => c.name === n));
if (unknownCases.length) throw new Error(`unknown cases: ${unknownCases.join(", ")}`);
const cases = allCases.filter((c) =>
  opts.cases ? opts.cases.includes(c.name) : extraCases.length === 0 || extraCases.includes(c),
);

/** Which providers run, and why the others don't. By default every provider that can run */
async function pickProviders(): Promise<{ run: AiProvider[]; skipped: Record<string, string> }> {
  const asked = opts.providers ?? [...PROVIDERS];
  const run: AiProvider[] = [];
  const skipped: Record<string, string> = {};
  for (const p of asked) {
    if (p === "openai" && !opts.openaiKey) skipped[p] = "no OPENAI_API_KEY";
    else if (p === "anthropic" && !opts.anthropicKey) skipped[p] = "no ANTHROPIC_API_KEY";
    else if (p === "local") {
      const models = await localModels(opts.localBaseUrl);
      if (!models.ok) skipped[p] = models.reason;
      else if (!models.ids.includes(opts.localModel)) skipped[p] = `${opts.localModel} is not on ${opts.localBaseUrl}`;
      else if (memoryPressure() >= 2) skipped[p] = "memory pressure is at warning or above";
      else run.push(p);
    } else run.push(p);
  }
  return { run, skipped };
}

/** kern.memorystatus_vm_pressure_level (1 normal, 2 warning, 4 critical); 1 where it can't be read */
function memoryPressure(): number {
  try {
    return Number(execFileSync("sysctl", ["-n", "kern.memorystatus_vm_pressure_level"], { encoding: "utf8" }).trim()) || 1;
  } catch {
    return 1;
  }
}

/** The request one run of a case makes, and how its answer is judged */
interface Run {
  /** Every request body one run sends to the provider (Anthropic's shape, or OpenAI's for the others), for the dry run's count and size */
  bodies: (provider: AiProvider) => unknown[];
  /** undefined when the answer passes, otherwise why not, and the answer in one line */
  once: (runner: JudgeRunner, provider: AiProvider) => Promise<{ fail?: string; line: string; usage?: { input: number; output: number }; empty?: boolean }>;
}

const bodyFor = (p: AiProvider, task: JudgeTaskDefinition, payload: unknown) =>
  p === "anthropic" ? anthropicJudgeBody(task, payload) : openAiJudgeBody(task, payload);

function runOf(c: Case): Run {
  if (c.kind === "turn") {
    const payload = turnPayload("ja", c.reply, c.user ?? []);
    return {
      bodies: (p) => TURN_TASKS.map((task) => bodyFor(p, task, payload)),
      async once(runner, provider) {
        // Each request's own asking, to tell which of the two said no (they are put together by checkedVerdict)
        const own: Record<string, unknown> = {};
        const recording: JudgeRunner = async <V>(task: JudgeTaskDefinition, body: unknown) => {
          const res = await runner<V>(task, body);
          if (res.ok) own[task.name] = (res.verdict as { asking?: unknown } | undefined)?.asking;
          return res;
        };
        const r = await summarizeTurn(provider, payload, recording);
        if (!r.ok) return { fail: `error ${r.kind} ${r.status ?? ""} ${r.message ?? ""}`.trim(), line: "ERR" };
        const v = r.verdict;
        const each = TURN_TASKS.map((t) => `${t.name}.asking=${own[t.name] ?? "-"}`).join(" ");
        const line = `asking=${v.asking} continuing=${v.continuing} abusive=${v.abusive} finished_own_work=${v.finishedOwnWork ?? "-"} [${each}] ${v.line}`;
        const wrong = (Object.keys(c.want) as (keyof typeof c.want)[]).filter((k) => v[k] !== c.want[k]).map((k) => `${k}=${v[k]}`);
        if (c.lineMustNot?.test(v.line)) wrong.push("line");
        return { ...(wrong.length && { fail: wrong.join(" ") }), line, usage: r.usage };
      },
    };
  }
  if (c.kind === "asks_parent") {
    const payload = asksParentPayload(c.reply, c.parentMessages);
    return {
      bodies: (p) => [bodyFor(p, ASKS_PARENT_TASK, payload)],
      async once(runner, provider) {
        const r = await judgeAsksParent(provider, payload, runner);
        if (!r.ok) return { fail: `error ${r.kind} ${r.status ?? ""} ${r.message ?? ""}`.trim(), line: "ERR" };
        const line = `asks_parent=${r.verdict}`;
        return { ...(r.verdict !== c.want && { fail: line }), line, usage: r.usage };
      },
    };
  }
  if (c.kind === "requests") {
    const payload = requestsPayload({
      language: "ja",
      backlog: c.backlog ?? false,
      userMessages: c.user,
      assistantText: c.reply,
      requests: listedOf(c),
      links: (c.links ?? []).map((first_message, i) => ({ id: `s${i + 1}`, first_message })),
    });
    return {
      bodies: (p) => [bodyFor(p, requestsTaskFor(payload), payload)],
      async once(runner, provider) {
        const r = await readRequests(provider, payload, runner);
        if (!r.ok) return { fail: `error ${r.kind} ${r.status ?? ""} ${r.message ?? ""}`.trim(), line: "ERR" };
        const a = r.verdict;
        const line = [
          `added=[${a.added.map((x) => `${x.state}:${x.text}「${x.reply}」`).join(" / ")}]`,
          `updates=[${a.updates.map((u) => `${u.id}:${u.state}${u.workedOn ? "*" : ""}${u.text ? `:${u.text}` : ""}「${u.reply}」`).join(" / ")}]`,
          `links=[${a.links.map((l) => `${l.link}->${l.request}`).join(" ")}]`,
          `follows=${a.folded}`,
        ].join(" ");
        const fail = c.check(a) ?? missingReply(a);
        return { ...(fail && { fail }), line, usage: r.usage };
      },
    };
  }
  if (c.kind === "requests_sent") {
    const payload = sentRequestsPayload({
      language: "ja",
      earlierMessages: c.earlier ?? [],
      userMessages: c.user,
      requests: listedOf(c),
    });
    return {
      bodies: (p) => [bodyFor(p, sentRequestsTaskFor(payload), payload)],
      async once(runner, provider) {
        const r = await readSentRequests(provider, payload, runner);
        if (!r.ok) return { fail: `error ${r.kind} ${r.status ?? ""} ${r.message ?? ""}`.trim(), line: "ERR" };
        const a = r.verdict;
        const line = [
          `added=[${a.added.map((x) => x.text).join(" / ")}]`,
          `updates=[${a.updates.map((u) => `${u.id}:${u.state}${u.text ? `:${u.text}` : ""}`).join(" / ")}]`,
          `follows=${a.folded}`,
        ].join(" ");
        const fail = c.check(a);
        return { ...(fail && { fail }), line, usage: r.usage };
      },
    };
  }
  const payload = buildConciergePayload(c.sessions, c.events ?? [], [], CASE_NOW, "ja");
  const task = c.withSuggestions ? CONCIERGE_TASK_WITH_SUGGESTIONS : CONCIERGE_TASK;
  return {
    bodies: (p) => [bodyFor(p, task, payload)],
    async once(runner, provider) {
      const r = await askConcierge(provider, payload, runner, c.withSuggestions);
      if (!r.ok) return { fail: `error ${r.kind} ${r.status ?? ""} ${r.message ?? ""}`.trim(), line: "ERR" };
      const shown = (r.suggestions ?? []).map((s) => `${s.kind}:${s.sessionId} ${s.text}`);
      const line = `advice=${r.verdict ? `${r.action}:${r.verdict.targetId ?? "?"} ${r.verdict.line}` : "-"} | ${shown.join(" | ")}`;
      const fail = c.check(r);
      // Measured against the run before a prompt change, since a prompt change once tripled these (docs/design/concierge.md "No reasons in the text")
      const empty = !r.verdict && (r.suggestions ?? []).length === 0;
      return { ...(fail && { fail }), line, usage: r.usage, empty };
    },
  };
}

/** A scene's listed requests as sent: open ones r1…, then done ones, each with the line of its latest reply when given */
function listedOf(c: { open?: Listed[]; done?: Listed[] }): SentRequest[] {
  const one = (l: Listed, i: number, state: "open" | "done"): SentRequest => ({
    id: `r${i + 1}`,
    text: typeof l === "string" ? l : l.text,
    state,
    closed_by_user: false,
    reply: typeof l === "string" ? "" : l.reply,
  });
  const open = (c.open ?? []).map((l, i) => one(l, i, "open"));
  return [...open, ...(c.done ?? []).map((l, i) => one(l, open.length + i, "done"))];
}

/** A scene's own runs and pass rate win over the options when stricter (a misjudgment that comes now and then) */
const runsOf = (c: Case) => Math.max(c.runs ?? 0, opts.runs);
const minPassOf = (c: Case) => Math.max(c.minPass ?? 0, opts.minPass);

/** A rough token count: about 4 Latin characters or 1 Japanese character per token */
function roughTokens(body: unknown): number {
  const s = JSON.stringify(body);
  let ascii = 0;
  for (const ch of s) if (ch.charCodeAt(0) < 128) ascii++;
  return Math.round(ascii / 4 + (s.length - ascii));
}

// Every request body of every scene, per provider, without keys or an API call: diff two of these to see whether a
// change can change the test's results at all (the bodies are all the provider gets)
if (opts.dumpBodies) {
  const dump = Object.fromEntries(
    (opts.providers ?? PROVIDERS).map((p) => [p, Object.fromEntries(cases.map((c) => [c.name, runOf(c).bodies(p)]))]),
  );
  writeFileSync(opts.dumpBodies, JSON.stringify(dump, null, 2));
  console.log(`wrote ${opts.dumpBodies}`);
  process.exit(0);
}

const { run: providers, skipped } = await pickProviders();
for (const [p, why] of Object.entries(skipped)) console.log(`${p}: not run (${why})`);

if (opts.dryRun) {
  for (const p of providers) {
    let input = 0;
    let requests = 0;
    for (const c of cases) {
      const bodies = runOf(c).bodies(p);
      input += bodies.reduce<number>((sum, b) => sum + roughTokens(b), 0) * runsOf(c);
      requests += bodies.length * runsOf(c);
    }
    console.log(
      `${p}: ${cases.length} cases, ${requests} requests, about ${input} input tokens ` +
        `(rough; output is at most 256-512 tokens a request)`,
    );
  }
  process.exit(0);
}

interface Row {
  case: string;
  provider: AiProvider;
  passed: number;
  runs: number;
  lines: string[];
  usage: { input: number; output: number };
  /** Concierge answers with no advice and no suggestions */
  empty: number;
}

async function runProvider(provider: AiProvider): Promise<Row[]> {
  const runner = judgeRunnerFor(
    provider,
    fetchTransport({ openai: opts.openaiKey, anthropic: opts.anthropicKey }),
    { baseUrl: opts.localBaseUrl, model: opts.localModel },
  );
  const rows: Row[] = [];
  for (const c of cases) {
    const run = runOf(c);
    const runs = runsOf(c);
    const row: Row = { case: c.name, provider, passed: 0, runs, lines: [], usage: { input: 0, output: 0 }, empty: 0 };
    for (let i = 0; i < runs; i++) {
      try {
        const r = await run.once(runner, provider);
        if (!r.fail) row.passed++;
        if (r.empty) row.empty++;
        row.lines.push(`${r.fail ? `NG(${r.fail})` : "OK"} ${r.line}`);
        if (r.usage) {
          row.usage.input += r.usage.input;
          row.usage.output += r.usage.output;
        }
      } catch (e) {
        row.lines.push(`NG(thrown ${(e as Error).message.slice(0, 120)})`);
      }
    }
    const firstNg = row.lines.find((l) => l.startsWith("NG"));
    console.log(`${new Date().toISOString()} ${provider} ${c.name} ${row.passed}/${row.runs}${firstNg ? ` first: ${firstNg.slice(0, 160)}` : ""}`);
    rows.push(row);
  }
  return rows;
}

const rows = (await Promise.all(providers.map(runProvider))).flat();

type Saved = { label: string; skipped: Record<string, string>; rows: Row[] };
const baseline: Saved | undefined = opts.baseline ? JSON.parse(readFileSync(opts.baseline, "utf8")) : undefined;
const before = (c: string, p: string) => baseline?.rows.find((r) => r.case === c && r.provider === p);

// The table: one row per case, one column per provider asked for, "passed/runs" (and the baseline's before it)
const columns = opts.providers ?? [...PROVIDERS];
const lines = [`| case | ${columns.join(" | ")} |`, `|---|${columns.map(() => "---").join("|")}|`];
const problems: string[] = [];
if (providers.length === 0) problems.push("no provider ran");
// A provider the baseline has but this run doesn't: the change isn't checked on it
for (const p of new Set(baseline?.rows.map((r) => r.provider) ?? [])) {
  if (!providers.includes(p)) problems.push(`${p}: in the baseline but not run (${skipped[p] ?? "not asked for"})`);
}
for (const c of cases) {
  const cells = columns.map((p) => {
    const r = rows.find((x) => x.case === c.name && x.provider === p);
    if (!r) return "not run";
    const b = before(c.name, p);
    const rate = r.passed / r.runs;
    if (rate < minPassOf(c)) problems.push(`${p} ${c.name}: ${r.passed}/${r.runs} is under ${minPassOf(c)}`);
    if (b && rate < b.passed / b.runs) problems.push(`${p} ${c.name}: fell from ${b.passed}/${b.runs} to ${r.passed}/${r.runs}`);
    return b ? `${b.passed}/${b.runs} → ${r.passed}/${r.runs}` : `${r.passed}/${r.runs}`;
  });
  lines.push(`| ${c.name} | ${cells.join(" | ")} |`);
}
console.log(`\n${lines.join("\n")}\n`);
for (const p of providers) {
  const u = rows.filter((r) => r.provider === p).reduce((a, r) => ({ input: a.input + r.usage.input, output: a.output + r.usage.output }), { input: 0, output: 0 });
  console.log(`${p}: ${u.input} input tokens, ${u.output} output tokens`);
  const own = rows.filter((r) => r.provider === p && cases.find((c) => c.name === r.case)?.kind === "concierge");
  if (own.length) {
    const empty = own.reduce((n, r) => n + r.empty, 0);
    const all = own.reduce((n, r) => n + r.runs, 0);
    const was = baseline?.rows.filter((r) => r.provider === p && own.some((o) => o.case === r.case));
    const wasText = was?.length && was.every((r) => r.empty !== undefined)
      ? ` (baseline ${was.reduce((n, r) => n + r.empty, 0)}/${was.reduce((n, r) => n + r.runs, 0)})`
      : "";
    console.log(`${p}: ${empty}/${all} concierge answers with no advice and no suggestions${wasText}`);
  }
}
for (const p of problems) console.log(`NG ${p}`);

mkdirSync(opts.out, { recursive: true });
const file = `${opts.out}/llm-regression-${opts.label}.json`;
writeFileSync(file, JSON.stringify({ label: opts.label, skipped, rows } satisfies Saved, null, 1));
console.log(`every answer: ${file}`);
process.exit(problems.length ? 1 : 0);
