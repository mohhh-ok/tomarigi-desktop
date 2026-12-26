// The report command (docs/design/reports.md "The command"), run as an agent runs it, through the skill's `send` script
// with no bun or Node on its PATH, against a reports folder of its own. The program is the dev build of
// src-tauri/report-send (its own unit tests cover which agent sends and the handler's freshness)
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SANDBOXED_ANSWER, writeStubSend } from "../tools/report-trigger/stub-send.ts";

const ROOT = join(import.meta.dir, "..");
const SEND = join(ROOT, "skills", "tomarigi-report", "send");
const PROGRAM = join(ROOT, "src-tauri", "target", "debug", "tomarigi-report-send");

beforeAll(() => {
  const built = spawnSync("bun", [join(ROOT, "scripts", "build-report-send.ts"), "--dev"], { stdio: "inherit" });
  if (built.status !== 0) throw new Error("couldn't build the report command");
}, 300_000);

const processStart = (pid: number) => spawnSync(PROGRAM, ["--start-time", String(pid)], { encoding: "utf8" }).stdout.trim();

let dir: string;
let work: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "reports-dir-"));
  work = mkdtempSync(join(tmpdir(), "reports-work-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
});

function handlerUp(at = Date.now()) {
  writeFileSync(
    join(dir, "handler.json"),
    JSON.stringify({ pid: process.pid, startedAt: processStart(process.pid), checkout: "/x", at }),
  );
}

// No handover folder unless a test gives one, so a send never writes into the machine's own temp folder
function send(file: string, session = "sess-1") {
  return Bun.spawn([SEND, file], {
    cwd: work,
    env: { PATH: "/usr/bin:/bin", HOME: work, TOMARIGI_REPORTS_DIR: dir, TOMARIGI_HANDOVER_DIRS: "", CLAUDE_CODE_SESSION_ID: session },
    stdout: "pipe",
    stderr: "pipe",
  });
}

const reportFolders = () => readdirSync(dir).filter((n) => n !== "handler.json");
const metaOf = (name: string) => JSON.parse(readFileSync(join(dir, name, "meta.json"), "utf8"));

async function waitFor(check: () => boolean, ms = 5000) {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error("timed out");
    await Bun.sleep(50);
  }
}

// R27: what the Codex hook the user pasted runs at every start, with no session of an agent around it
describe("the report command's --print-text", () => {
  const printText = (env: Record<string, string>, ...args: string[]) =>
    spawnSync(SEND, ["--print-text", ...args], { cwd: work, encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: work, ...env } });

  test("prints the skill folder's text in the language asked, and nothing else", () => {
    for (const lang of ["ja", "en"]) {
      const run = printText({}, lang);
      expect(run.status).toBe(0);
      expect(run.stdout).toBe(readFileSync(join(ROOT, "skills", "tomarigi-report", `reply-as-report.${lang}.md`), "utf8"));
    }
  });

  test("prints nothing in a run that must not send reports (R23)", () => {
    const run = printText({ TOMARIGI_NO_REPORT: "1" }, "ja");
    expect(run.status).toBe(0);
    expect(run.stdout).toBe("");
  });

  test("a language it doesn't have fails on stderr, so no JSON reaches the model", () => {
    const run = printText({}, "fr");
    expect(run.status).toBe(2);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("--print-text ja|en");
  });
});

describe("the report command", () => {
  test("no dev run: fails at once", async () => {
    writeFileSync(join(work, "r.md"), "# R\n");
    const p = send("r.md");
    expect(await p.exited).toBe(1);
    expect(JSON.parse(await new Response(p.stdout).text())).toMatchObject({ status: "error", reason: "not-running" });
  });

  // Codex's sandbox can't write the reports folder. Run there, the command says to run it again outside the sandbox,
  // not that Tomarigi isn't running (R16). The sandbox is stood in for by a folder that can't be written
  function sendInCodex(file: string, sandbox: string | undefined, handover: string[] = []) {
    return Bun.spawn([SEND, file], {
      cwd: work,
      env: {
        PATH: "/usr/bin:/bin",
        HOME: work,
        TOMARIGI_REPORTS_DIR: dir,
        TOMARIGI_HANDOVER_DIRS: handover.join(":"),
        CODEX_THREAD_ID: "thread-1",
        ...(sandbox ? { CODEX_SANDBOX: sandbox } : {}),
      },
      stdout: "pipe",
      stderr: "pipe",
    });
  }

  test("in Codex's sandbox, unable to write: says to run it again outside the sandbox", async () => {
    handlerUp();
    writeFileSync(join(work, "r.md"), "# R\n");
    chmodSync(dir, 0o555);
    try {
      const p = sendInCodex("r.md", "seatbelt");
      expect(await p.exited).toBe(1);
      const out = JSON.parse(await new Response(p.stdout).text());
      expect(out).toMatchObject({ status: "error", reason: "sandboxed" });
      expect(out.message).toContain('sandbox_permissions: "require_escalated"');
      expect(out.message).toContain("Nothing is sent over the network and nothing leaves this computer");
      // SKILL.md gives the same reason for the first try on Linux and Windows, where the command has no handover folder
      const justification = /justification: "(.*)"$/.exec(out.message)![1];
      const skill = readFileSync(join(ROOT, "skills", "tomarigi-report", "SKILL.md"), "utf8");
      expect(skill).toMatch(/On Linux and Windows, run it outside the sandbox from the first try: `exec_command\(\{[^`]*justification: "([^"]*)" \}\)`/);
      expect(/On Linux and Windows, run it outside the sandbox from the first try: `exec_command\(\{[^`]*justification: "([^"]*)" \}\)`/.exec(skill)![1]).toBe(justification);
      // And the measuring runs' stub `send` (tools/report-trigger-measure.ts) answers as this
      expect(out).toEqual(SANDBOXED_ANSWER);
      writeStubSend(work, work);
      const stub = spawnSync(join(work, "send"), ["r.md"], { encoding: "utf8", env: { ...process.env, CODEX_SANDBOX: "seatbelt", TMPDIR: join(work, "none") } });
      expect(stub.status).toBe(1);
      expect(JSON.parse(stub.stdout)).toEqual(out);
    } finally {
      chmodSync(dir, 0o755);
    }
  });

  // The handover folder (docs/design/reports.md "Sending from inside Codex's sandbox (the handover folder)"): the reports folder can't be
  // written, a folder the sandbox may write takes the report, and the result still comes through the reports folder
  test("unable to write the reports folder: hands it over, waits in the reports folder, cleans up its own", async () => {
    handlerUp();
    const top = join(work, "handover");
    writeFileSync(join(work, "r.md"), "# Handed\n");
    chmodSync(dir, 0o555);
    const p = sendInCodex("r.md", "seatbelt", [top]);
    const ids = () => (existsSync(join(top, "net.mohtech.tomarigi-desktop.dev")) ? readdirSync(join(top, "net.mohtech.tomarigi-desktop.dev")) : []);
    const handed = () => join(top, "net.mohtech.tomarigi-desktop.dev", ids()[0]);
    try {
      await waitFor(() => ids().length === 1 && existsSync(join(handed(), "meta.json")));
      expect(statSync(top).mode & 0o777).toBe(0o700);
      const meta = JSON.parse(readFileSync(join(handed(), "meta.json"), "utf8"));
      expect(meta).toMatchObject({ v: 1, agent: "codex", sessionId: "thread-1", title: "Handed", handover: true });
      expect(readFileSync(join(handed(), "report.md"), "utf8")).toBe("# Handed\n");
    } finally {
      chmodSync(dir, 0o755);
    }
    // What the app does: takes it in and later answers in the reports folder
    const id = ids()[0];
    const folder = handed();
    mkdirSync(join(dir, id));
    rmSync(folder, { recursive: true });
    writeFileSync(join(dir, id, "result.json"), JSON.stringify({ status: "closed" }));
    expect(await p.exited).toBe(0);
    expect(JSON.parse(await new Response(p.stdout).text())).toEqual({ status: "closed" });
  });

  test("a handover folder cleared before the app took it in is written again", async () => {
    handlerUp();
    const top = join(work, "handover");
    writeFileSync(join(work, "r.md"), "# Again\n\n![gone](gone.png)\n");
    chmodSync(dir, 0o555);
    const p = sendInCodex("r.md", "seatbelt", [top]);
    const build = join(top, "net.mohtech.tomarigi-desktop.dev");
    try {
      await waitFor(() => existsSync(build) && readdirSync(build).length === 1 && existsSync(join(build, readdirSync(build)[0], "meta.json")));
      const id = readdirSync(build)[0];
      rmSync(top, { recursive: true });
      await waitFor(() => existsSync(join(build, id, "meta.json")));
      expect(readFileSync(join(build, id, "report.md"), "utf8")).toBe("# Again\n\n![gone](gone.png)\n");
    } finally {
      chmodSync(dir, 0o755);
      p.kill();
      await p.exited;
    }
    // Taken again without saying again which files weren't taken
    const stderr = await new Response(p.stderr).text();
    expect(stderr.split("\n").filter((l) => l.startsWith("Not taken"))).toEqual(['Not taken (missing): "gone.png"']);
  });

  test("written again into another handover folder, Ctrl-C deletes that one", async () => {
    handlerUp();
    const first = join(work, "first");
    const second = join(work, "second");
    writeFileSync(join(work, "r.md"), "# Moved\n");
    chmodSync(dir, 0o555);
    const p = sendInCodex("r.md", "seatbelt", [first, second]);
    const build = (top: string) => join(top, "net.mohtech.tomarigi-desktop.dev");
    try {
      await waitFor(() => existsSync(build(first)) && readdirSync(build(first)).length === 1 && existsSync(join(build(first), readdirSync(build(first))[0], "meta.json")));
      const id = readdirSync(build(first))[0];
      rmSync(first, { recursive: true });
      writeFileSync(first, "not a folder");
      await waitFor(() => existsSync(join(build(second), id, "meta.json")));
      p.kill("SIGINT");
      expect(await p.exited).toBe(130);
      expect(existsSync(join(build(second), id))).toBe(false);
    } finally {
      chmodSync(dir, 0o755);
      p.kill();
      await p.exited;
    }
  });

  test("a handover folder others can read isn't used; the next one is", async () => {
    handlerUp();
    const shared = join(work, "shared");
    mkdirSync(shared, { mode: 0o755 });
    chmodSync(shared, 0o755);
    const own = join(work, "own");
    writeFileSync(join(work, "r.md"), "# R\n");
    chmodSync(dir, 0o555);
    const p = sendInCodex("r.md", "seatbelt", [shared, own]);
    try {
      await waitFor(() => existsSync(join(own, "net.mohtech.tomarigi-desktop.dev")) && readdirSync(join(own, "net.mohtech.tomarigi-desktop.dev")).length === 1);
      expect(readdirSync(shared)).toEqual([]);
      expect(statSync(shared).mode & 0o777).toBe(0o755);
    } finally {
      chmodSync(dir, 0o755);
      p.kill();
      await p.exited;
    }
  });

  test("no usable handover folder in the sandbox: sandboxed", async () => {
    handlerUp();
    const link = join(work, "link");
    mkdirSync(join(work, "real"), { mode: 0o700 });
    symlinkSync(join(work, "real"), link);
    writeFileSync(join(work, "r.md"), "# R\n");
    chmodSync(dir, 0o555);
    try {
      const p = sendInCodex("r.md", "seatbelt", [link]);
      expect(await p.exited).toBe(1);
      expect(JSON.parse(await new Response(p.stdout).text())).toMatchObject({ reason: "sandboxed" });
      expect(readdirSync(join(work, "real"))).toEqual([]);
    } finally {
      chmodSync(dir, 0o755);
    }
  });

  test("Codex gets the wait instruction before the reply and receives the user's note on the same command", async () => {
    handlerUp();
    writeFileSync(join(work, "r.md"), "# R\n");
    const p = sendInCodex("r.md", "seatbelt");
    try {
      let diagnostic = "";
      for await (const chunk of p.stderr) {
        diagnostic += new TextDecoder().decode(chunk);
        if (diagnostic.includes("write_stdin")) break;
      }
      expect(diagnostic).toContain("keep this turn open");
      expect(p.exitCode).toBeNull();
      const [name] = reportFolders();
      expect(metaOf(name)).toMatchObject({ agent: "codex", sessionId: "thread-1" });
      const result = { status: "sent", title: "R", file: "r.md", comments: [], note: "続けてください" };
      writeFileSync(join(dir, name, "result.json"), JSON.stringify(result));
      expect(await p.exited).toBe(0);
      expect(JSON.parse(await new Response(p.stdout).text())).toEqual(result);
    } finally {
      if (p.exitCode === null) p.kill();
    }
  });

  // #82: Claude Code's notice that the command ended has its exit code, not its output
  test("an empty close request ends with its own exit code in Claude Code, and says what to do next", async () => {
    handlerUp();
    writeFileSync(join(work, "r.md"), "# R\n");
    const result = { status: "sent", title: "R", file: "r.md", comments: [], note: "", closeRequest: true };
    for (const [run, code] of [[() => send("r.md"), 10], [() => sendInCodex("r.md", undefined), 0]] as const) {
      const p = run();
      try {
        const sent = () => reportFolders().find((n) => existsSync(join(dir, n, "meta.json")));
        await waitFor(() => sent() !== undefined);
        writeFileSync(join(dir, sent() ?? "", "result.json"), JSON.stringify(result));
        expect(await p.exited).toBe(code);
        const out = JSON.parse(await new Response(p.stdout).text());
        expect(out).toMatchObject(result);
        expect(out.next).toContain("send --closable");
      } finally {
        if (p.exitCode === null) p.kill();
      }
    }
  });

  // docs/design/close-requests.md "The command and the reply"
  describe("--closable with a report", () => {
    const closable = (file: string, session = "sess-1") =>
      Bun.spawn([SEND, "--closable", file], {
        cwd: work,
        env: { PATH: "/usr/bin:/bin", HOME: work, TOMARIGI_REPORTS_DIR: dir, TOMARIGI_HANDOVER_DIRS: "", CLAUDE_CODE_SESSION_ID: session },
        stdout: "pipe",
        stderr: "pipe",
      });
    const sentTitled = (title: string) => () =>
      reportFolders().find((n) => existsSync(join(dir, n, "meta.json")) && !existsSync(join(dir, n, "result.json")) && metaOf(n).title === title);
    async function refused(p: ReturnType<typeof closable>, why: string) {
      expect(await p.exited).toBe(1);
      const out = JSON.parse(await new Response(p.stdout).text());
      expect(out).toMatchObject({ status: "error", reason: "not-closable" });
      expect(out.message).toContain(why);
      expect(out.message).toContain("Send it again without --closable");
    }

    test("the flag is kept with the report, and a closed session's reply says to start nothing", async () => {
      handlerUp();
      writeFileSync(join(work, "r.md"), "# Last\n");
      const p = closable("r.md");
      try {
        await waitFor(() => sentTitled("Last")() !== undefined);
        const name = sentTitled("Last")()!;
        expect(metaOf(name)).toMatchObject({ closable: true, source: "r.md" });
        writeFileSync(join(dir, name, "result.json"), JSON.stringify({ status: "sent", read: true, sessionClosed: true, comments: [], note: "" }));
        expect(await p.exited).toBe(0);
        expect(JSON.parse(await new Response(p.stdout).text()).next).toContain("Start nothing");
      } finally {
        if (p.exitCode === null) p.kill();
      }
    });

    test("refused for a control in it and for a file it can't take, leaving nothing", async () => {
      handlerUp();
      writeFileSync(join(work, "ask.md"), "# Ask\n\nGo on? :button[Yes]\n");
      await refused(closable("ask.md"), "a button");
      writeFileSync(join(work, "gone.md"), "# Gone\n\n![gone](gone.png)\n");
      await refused(closable("gone.md"), '"gone.png" (missing)');
      expect(reportFolders()).toEqual([]);
    });

    test("refused while another report of the session waits, but not for the same file or another session", async () => {
      handlerUp();
      writeFileSync(join(work, "a.md"), "# First\n");
      writeFileSync(join(work, "b.md"), "# Second\n");
      const running = [send("a.md")];
      try {
        await waitFor(() => sentTitled("First")() !== undefined);
        const first = sentTitled("First")()!;
        await refused(closable("b.md"), "another report");
        running.push(closable("b.md", "sess-2"));
        await waitFor(() => sentTitled("Second")() !== undefined);
        running.push(closable("a.md"));
        await waitFor(() => reportFolders().some((n) => n !== first && existsSync(join(dir, n, "meta.json")) && metaOf(n).title === "First"));
      } finally {
        for (const p of running) p.kill();
        await Promise.all(running.map((p) => p.exited));
      }
    });
  });

  // R23: the one that started the run set TOMARIGI_NO_REPORT, so its reply goes back to it, not to the user
  describe("started with TOMARIGI_NO_REPORT", () => {
    function sendWith(value: string, extra: Record<string, string>) {
      return Bun.spawn([SEND, "r.md"], {
        cwd: work,
        env: { PATH: "/usr/bin:/bin", HOME: work, TOMARIGI_REPORTS_DIR: dir, TOMARIGI_HANDOVER_DIRS: "", TOMARIGI_NO_REPORT: value, ...extra },
        stdout: "pipe",
        stderr: "pipe",
      });
    }

    test("refused before anything is written, with the app up", async () => {
      handlerUp();
      writeFileSync(join(work, "r.md"), "# R\n");
      const p = sendWith("1", { CLAUDE_CODE_SESSION_ID: "sess-1" });
      expect(await p.exited).toBe(1);
      const out = JSON.parse(await new Response(p.stdout).text());
      expect(out).toMatchObject({ status: "error", reason: "no-report" });
      expect(out.message).toContain("Write your whole reply as your final message");
      expect(reportFolders()).toEqual([]);
    });

    test("in Codex's sandbox: no-report, not sandboxed, so it isn't run again outside", async () => {
      handlerUp();
      writeFileSync(join(work, "r.md"), "# R\n");
      chmodSync(dir, 0o555);
      try {
        const p = sendWith("1", { CODEX_THREAD_ID: "thread-1", CODEX_SANDBOX: "seatbelt" });
        expect(await p.exited).toBe(1);
        expect(JSON.parse(await new Response(p.stdout).text())).toMatchObject({ reason: "no-report" });
      } finally {
        chmodSync(dir, 0o755);
      }
    });

    test("with Tomarigi not running: no-report too", async () => {
      writeFileSync(join(work, "r.md"), "# R\n");
      const p = sendWith("1", { CLAUDE_CODE_SESSION_ID: "sess-1" });
      expect(await p.exited).toBe(1);
      expect(JSON.parse(await new Response(p.stdout).text())).toMatchObject({ reason: "no-report" });
    });

    test("empty is as unset: the report is sent", async () => {
      handlerUp();
      writeFileSync(join(work, "r.md"), "# R\n");
      const p = sendWith("", { CLAUDE_CODE_SESSION_ID: "sess-1" });
      try {
        await waitFor(() => reportFolders().some((n) => existsSync(join(dir, n, "meta.json"))));
      } finally {
        p.kill();
        await p.exited;
      }
    });

    test("an answer to a close request still goes", async () => {
      handlerUp();
      const p = Bun.spawn([SEND, "--closable"], {
        cwd: work,
        env: { PATH: "/usr/bin:/bin", HOME: work, TOMARIGI_REPORTS_DIR: dir, TOMARIGI_HANDOVER_DIRS: "", TOMARIGI_NO_REPORT: "1", CLAUDE_CODE_SESSION_ID: "sess-1" },
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(await p.exited).toBe(0);
      expect(JSON.parse(await new Response(p.stdout).text())).toEqual({ status: "answered" });
    });
  });

  test("unable to write anywhere outside a sandbox: cant-write, not not-running", async () => {
    handlerUp();
    writeFileSync(join(work, "r.md"), "# R\n");
    chmodSync(dir, 0o555);
    try {
      const p = send("r.md");
      expect(await p.exited).toBe(1);
      const out = JSON.parse(await new Response(p.stdout).text());
      expect(out).toMatchObject({ status: "error", reason: "cant-write" });
      expect(out.message).toContain("write the reply in the conversation");
    } finally {
      chmodSync(dir, 0o755);
    }
  });

  // Codex without CODEX_SANDBOX is outside its sandbox only on macOS; on Linux (until its sandbox is checked) and Windows
  // the command counts any Codex run as inside it (docs/design/reports.md "The command", step 5)
  test("Codex without CODEX_SANDBOX, unable to write: cant-write on macOS, sandboxed elsewhere", async () => {
    handlerUp();
    writeFileSync(join(work, "r.md"), "# R\n");
    chmodSync(dir, 0o555);
    try {
      const p = sendInCodex("r.md", undefined);
      expect(await p.exited).toBe(1);
      const out = JSON.parse(await new Response(p.stdout).text());
      expect(out).toMatchObject({ status: "error", reason: process.platform === "darwin" ? "cant-write" : "sandboxed" });
    } finally {
      chmodSync(dir, 0o755);
    }
  });

  // Without HOME the app's reports folder can't be found; the command says so instead of looking under `/`
  test("no HOME: fails at once, saying why", async () => {
    handlerUp();
    writeFileSync(join(work, "r.md"), "# R\n");
    const p = Bun.spawn([SEND, "r.md"], {
      cwd: work,
      env: { PATH: "/usr/bin:/bin", TOMARIGI_REPORTS_DIR: dir, CLAUDE_CODE_SESSION_ID: "sess-1" },
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(await p.exited).toBe(1);
    const out = JSON.parse(await new Response(p.stdout).text());
    expect(out).toMatchObject({ status: "error", reason: "not-running" });
    expect(out.message).toContain("HOME");
    expect(reportFolders()).toEqual([]);
  });

  // With bun and cargo on PATH `send` rebuilds the program first; cargo's lock makes the second wait, not fail
  test("two sends at once, each rebuilding first: both finish with one JSON", async () => {
    writeFileSync(join(work, "r.md"), "# R\n");
    const run = () =>
      Bun.spawn([SEND, "r.md"], {
        cwd: work,
        env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? work, TOMARIGI_REPORTS_DIR: dir, CLAUDE_CODE_SESSION_ID: "sess-1" },
        stdout: "pipe",
        stderr: "pipe",
      });
    const results = await Promise.all(
      [run(), run()].map(async (p) => ({ code: await p.exited, out: await new Response(p.stdout).text() })),
    );
    for (const r of results) {
      expect(r.code).toBe(1);
      expect(JSON.parse(r.out).reason).toBe("not-running");
    }
  }, 120_000);

  test("a stale dev run is no dev run", async () => {
    handlerUp(Date.now() - 20_000);
    writeFileSync(join(work, "r.md"), "# R\n");
    const p = send("r.md");
    expect(await p.exited).toBe(1);
    expect(JSON.parse(await new Response(p.stdout).text()).reason).toBe("not-running");
  });

  test("over 1 MB is refused", async () => {
    handlerUp();
    writeFileSync(join(work, "big.md"), "#".repeat(1024 * 1024 + 1));
    const p = send("big.md");
    expect(await p.exited).toBe(1);
    expect(JSON.parse(await new Response(p.stdout).text()).reason).toBe("too-large");
  });

  test("prints the result once it is written, and deletes the folder", async () => {
    handlerUp();
    writeFileSync(join(work, "r.md"), "intro\n# Speed of the scan\n\nbody\n");
    const p = send("r.md");
    await waitFor(() => reportFolders().length === 1 && existsSync(join(dir, reportFolders()[0], "meta.json")));
    const name = reportFolders()[0];
    expect(metaOf(name)).toMatchObject({ v: 1, agent: "claude", sessionId: "sess-1", source: "r.md", title: "Speed of the scan" });
    expect(readFileSync(join(dir, name, "report.md"), "utf8")).toBe("intro\n# Speed of the scan\n\nbody\n");
    const result = { status: "sent", title: "Speed of the scan", file: "r.md", comments: [], note: "ok" };
    writeFileSync(join(dir, name, "result.json"), JSON.stringify(result));
    expect(await p.exited).toBe(0);
    expect(JSON.parse(await new Response(p.stdout).text())).toEqual(result);
    expect(existsSync(join(dir, name))).toBe(false);
  });

  test("the read button's result reaches the agent with read: true (R26)", async () => {
    handlerUp();
    writeFileSync(join(work, "r.md"), "# Read me\n\nbody\n");
    const p = send("r.md");
    await waitFor(() => reportFolders().length === 1 && existsSync(join(dir, reportFolders()[0], "meta.json")));
    const result = { status: "sent", title: "Read me", file: "r.md", comments: [], note: "", read: true };
    writeFileSync(join(dir, reportFolders()[0], "result.json"), JSON.stringify(result));
    expect(await p.exited).toBe(0);
    expect(JSON.parse(await new Response(p.stdout).text())).toEqual(result);
  });

  test("the files are taken beside the report, private, before meta.json", async () => {
    handlerUp();
    mkdirSync(join(work, "img"));
    writeFileSync(join(work, "img", "a.png"), new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]));
    writeFileSync(join(work, "r.md"), "# R\n\n![chart](img/a.png)\n\n![gone](gone.png)\n");
    const p = send("r.md");
    await waitFor(() => reportFolders().length === 1 && existsSync(join(dir, reportFolders()[0], "meta.json")));
    const folder = join(dir, reportFolders()[0]);
    expect(JSON.parse(readFileSync(join(folder, "media.json"), "utf8"))).toEqual({
      v: 1,
      media: [
        { src: "img/a.png", file: "1.png", kind: "image", type: "image/png", bytes: 9 },
        { src: "gone.png", failed: "missing" },
      ],
    });
    expect(statSync(join(folder, "media", "1.png")).mode & 0o777).toBe(0o600);
    expect(statSync(join(folder, "media")).mode & 0o777).toBe(0o700);
    expect(statSync(join(folder, "media.json")).mode & 0o777).toBe(0o600);
    p.kill();
  });

  test("an image on the network isn't fetched: left for the app's button (R13)", async () => {
    handlerUp();
    let requests = 0;
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        requests += 1;
        return new Response("no");
      },
    });
    const src = `http://127.0.0.1:${server.port}/a.png`;
    writeFileSync(join(work, "r.md"), `# R\n\n![net](${src})\n`);
    const p = send("r.md");
    await waitFor(() => reportFolders().length === 1 && existsSync(join(dir, reportFolders()[0], "meta.json")));
    const media = JSON.parse(readFileSync(join(dir, reportFolders()[0], "media.json"), "utf8"));
    expect(media.media).toEqual([{ src, remote: true }]);
    expect(requests).toBe(0);
    p.kill();
    server.stop(true);
  });

  test("the same file again from the session replaces it; another file waits beside it", async () => {
    handlerUp();
    writeFileSync(join(work, "a.md"), "# A\n");
    writeFileSync(join(work, "b.md"), "# B\n");
    const first = send("a.md");
    await waitFor(() => reportFolders().length === 1 && existsSync(join(dir, reportFolders()[0], "meta.json")));
    const other = send("b.md");
    await waitFor(() => reportFolders().filter((n) => existsSync(join(dir, n, "meta.json"))).length === 2);
    const again = send("./a.md");
    expect(await first.exited).toBe(0);
    expect(JSON.parse(await new Response(first.stdout).text())).toEqual({ status: "replaced" });
    await waitFor(() => reportFolders().filter((n) => existsSync(join(dir, n, "meta.json"))).length === 2);
    const titles = reportFolders().map((n) => metaOf(n).title).sort();
    expect(titles).toEqual(["A", "B"]);
    other.kill();
    again.kill();
  });

  test("a local file outside the home, the report's folder and the temporary folders isn't taken (RB13)", async () => {
    handlerUp();
    writeFileSync(join(work, "r.md"), "# R\n\n![hosts](/etc/hosts)\n");
    const p = send("r.md");
    await waitFor(() => reportFolders().length === 1 && existsSync(join(dir, reportFolders()[0], "meta.json")));
    const folder = join(dir, reportFolders()[0]);
    expect(JSON.parse(readFileSync(join(folder, "media.json"), "utf8")).media).toEqual([{ src: "/etc/hosts", failed: "outside" }]);
    p.kill();
  });

  // The agent learns which files weren't taken and why, so it doesn't say they were sent (RB13 "External disks")
  test("the files not taken are in the result and on stderr once", async () => {
    handlerUp();
    writeFileSync(join(work, "r.md"), "# R\n\n![hosts](/etc/hosts)\n\n![gone](gone.png)\n");
    const p = send("r.md");
    await waitFor(() => reportFolders().length === 1 && existsSync(join(dir, reportFolders()[0], "meta.json")));
    writeFileSync(join(dir, reportFolders()[0], "result.json"), JSON.stringify({ status: "closed" }));
    expect(await p.exited).toBe(0);
    expect(JSON.parse(await new Response(p.stdout).text())).toEqual({
      status: "closed",
      notTaken: [
        { src: "/etc/hosts", reason: "outside" },
        { src: "gone.png", reason: "missing" },
      ],
    });
    const stderr = await new Response(p.stderr).text();
    expect(stderr.split("\n").filter((l) => l.startsWith("Not taken"))).toEqual([
      'Not taken (outside): "/etc/hosts"',
      'Not taken (missing): "gone.png"',
    ]);
  });
});

// docs/design/close-requests.md "The answer command"
describe("the answer to a close request", () => {
  function answer(args: string[]) {
    return Bun.spawn([SEND, ...args], {
      cwd: work,
      env: { PATH: "/usr/bin:/bin", HOME: work, TOMARIGI_REPORTS_DIR: dir, TOMARIGI_HANDOVER_DIRS: "", CLAUDE_CODE_SESSION_ID: "sess-1" },
      stdout: "pipe",
      stderr: "pipe",
    });
  }
  const answerOf = (name: string) => JSON.parse(readFileSync(join(dir, name, "answer.json"), "utf8"));

  test("closable: one folder holding only answer.json, and it returns at once", async () => {
    handlerUp();
    const p = answer(["--closable"]);
    expect(await p.exited).toBe(0);
    expect(JSON.parse(await new Response(p.stdout).text())).toEqual({ status: "answered" });
    const [name] = reportFolders();
    expect(readdirSync(join(dir, name))).toEqual(["answer.json"]);
    expect(answerOf(name)).toMatchObject({ v: 1, agent: "claude", sessionId: "sess-1", closable: true });
  });

  test("not closable: the reason goes with it", async () => {
    handlerUp();
    const p = answer(["--not-closable", "2 commits not pushed"]);
    expect(await p.exited).toBe(0);
    const [name] = reportFolders();
    expect(answerOf(name)).toMatchObject({ closable: false, reason: "2 commits not pushed" });
  });

  test("no reason: usage, and nothing written", async () => {
    handlerUp();
    const p = answer(["--not-closable", " "]);
    expect(await p.exited).toBe(1);
    expect(JSON.parse(await new Response(p.stdout).text())).toMatchObject({ status: "error", reason: "usage" });
    expect(reportFolders()).toEqual([]);
  });

  test("no app: not-running, saying the answer in the conversation stands", async () => {
    const p = answer(["--closable"]);
    expect(await p.exited).toBe(1);
    const out = JSON.parse(await new Response(p.stdout).text());
    expect(out).toMatchObject({ status: "error", reason: "not-running" });
    expect(out.message).toContain("didn't get the answer");
  });
});
