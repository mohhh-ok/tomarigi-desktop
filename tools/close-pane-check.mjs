import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { statSync } from "node:fs";
import { basename, resolve } from "node:path";
import { build } from "vite";
import { launch, routeMock } from "./mock-browser.mjs";

const path = resolve(process.argv[2]);
const pid = Number(process.argv[3]);
const closeTestPane = process.argv[4] === "--close-test-pane" ? process.argv[5] : undefined;
assert.ok(process.argv.length === 4 || (process.argv.length === 6 && closeTestPane));
const root = path.slice(0, path.lastIndexOf("/sessions/"));
const thread = basename(path, ".jsonl").slice(-36);
assert.ok(root && path.startsWith(root + "/sessions/") && Number.isSafeInteger(pid) && pid > 1);
const { size, mtimeMs } = statSync(path);
const target = { path, pid, root, thread, size, modified: Math.floor(mtimeMs) };
const { output } = await build({
  logLevel: "error",
  build: { write: false, rolldownOptions: { input: "tools/close-pane-check.tsx", output: { codeSplitting: false } } },
});
const js = output.find((entry) => entry.isEntry).code;
const browser = await launch("webkit");
let child;
try {
  const page = await browser.newPage({ locale: "ja" });
  const origin = "http://tomarigi.close-pane";
  await routeMock(page, origin, resolve("public"));
  await page.route(origin + "/", (route) => route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }));
  await page.exposeFunction("target", () => target);
  let checked, clicked, failure, exit;
  await page.exposeFunction("verify", async (args) => {
    try {
      assert.equal(args.request.decider, thread);
      assert.equal(args.jumpPid, pid);
      assert.equal(args.root, root);
      assert.equal(args.transcript.path, path);
      const test = closeTestPane ? "closes_verified_codex_test_pane" : "verifies_codex_pane_without_closing";
      child = spawn("cargo", ["test", "--lib", test, "--", "--ignored", "--nocapture"], {
        cwd: "src-tauri", stdio: ["pipe", "pipe", "inherit"], timeout: 120_000,
      });
      exit = once(child, "exit");
      child.stdin.write(JSON.stringify({ root, pid, thread, path, page: true, closeTestPane }) + "\n");
      for await (const line of createInterface({ input: child.stdout })) {
        if (!line.startsWith("verified-pane ")) continue;
        const expected = JSON.parse(line.slice("verified-pane ".length));
        checked = { ...args, expected };
        return expected;
      }
      throw Error("The live pane was not verified");
    } catch (error) {
      failure = error;
      throw error;
    }
  });
  await page.exposeFunction("clicked", (args) => {
    assert.deepEqual(args, checked);
    clicked = true;
    if (closeTestPane) child.stdin.end(JSON.stringify(args.expected) + "\n");
    return true;
  });
  page.on("pageerror", (error) => console.error(error.message));
  await page.goto(origin);
  await page.addScriptTag({ type: "module", content: js });
  await page.locator(".close-pane").click({ timeout: 120_000 }).catch((err) => { throw failure ?? err; });
  await page.waitForFunction(() => !document.querySelector(".close-pane")?.disabled);
  assert.ok(clicked);
  assert.equal((await exit)[0], 0);
  console.log(closeTestPane ? "Sent the close command from the button." : "Verified the live pane and intercepted the click. No pane closed.");
} finally {
  child?.stdin.end();
  await browser.close();
}
