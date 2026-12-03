// The skill's `send` in a checkout rebuilds the report command from the checkout's code before running it
// (docs/design/reports.md "Keeping the dev run's command current"). Run against a checkout of its own whose build script
// writes a stand-in program, so the cases (a new build, no bun, a failed build) don't touch this checkout's build
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const SEND = join(import.meta.dir, "..", "skills", "tomarigi-report", "send");
const BUN_DIR = dirname(process.execPath);

let root: string;
let bin: string;

function program(version: string) {
  return `#!/bin/sh\necho '{"status":"sent","version":"${version}"}'\n`;
}

function writeExe(path: string, body: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
  chmodSync(path, 0o755);
}

// The stand-in build script prints to stdout, as cargo's output would go, to check none of it reaches send's stdout
function buildScript(result: "new" | "fail") {
  const out = join(root, "src-tauri", "target", "debug", "tomarigi-report-send");
  return result === "new"
    ? `import { chmodSync, writeFileSync } from "node:fs";\nconsole.log("Compiling tomarigi-report-send");\n` +
        `writeFileSync(${JSON.stringify(out)}, ${JSON.stringify(program("new"))});\nchmodSync(${JSON.stringify(out)}, 0o755);\n`
    : `console.log("error[E0425]: cannot find value");\nprocess.exit(101);\n`;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "send-checkout-"));
  bin = mkdtempSync(join(tmpdir(), "send-bin-"));
  mkdirSync(join(root, "skills", "tomarigi-report"), { recursive: true });
  copyFileSync(SEND, join(root, "skills", "tomarigi-report", "send"));
  chmodSync(join(root, "skills", "tomarigi-report", "send"), 0o755);
  writeExe(join(root, "src-tauri", "target", "debug", "tomarigi-report-send"), program("old"));
  writeExe(join(bin, "cargo"), "#!/bin/sh\nexit 0\n");
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(bin, { recursive: true, force: true });
});

async function send(path: string) {
  const p = Bun.spawn([join(root, "skills", "tomarigi-report", "send"), "r.md"], {
    cwd: root,
    env: { PATH: path, HOME: root },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, stdout, stderr] = await Promise.all([p.exited, new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { code, stdout, stderr };
}

describe("send in a checkout", () => {
  test("rebuilds first, and runs the new program with only its JSON on stdout", async () => {
    writeExe(join(root, "scripts", "build-report-send.ts"), buildScript("new"));
    const r = await send(`${BUN_DIR}:${bin}:/usr/bin:/bin`);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ status: "sent", version: "new" });
    expect(r.stderr).toContain("Compiling tomarigi-report-send");
  });

  test("a build that fails: says so on stderr and sends with the program built before", async () => {
    writeExe(join(root, "scripts", "build-report-send.ts"), buildScript("fail"));
    const r = await send(`${BUN_DIR}:${bin}:/usr/bin:/bin`);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ status: "sent", version: "old" });
    expect(r.stderr).toContain("could not be rebuilt");
  });

  test("no bun on PATH: says so on stderr and sends with the program built before", async () => {
    writeExe(join(root, "scripts", "build-report-send.ts"), buildScript("new"));
    const r = await send(`${bin}:/usr/bin:/bin`);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ status: "sent", version: "old" });
    expect(r.stderr).toContain("bun or cargo not found");
  });
});
