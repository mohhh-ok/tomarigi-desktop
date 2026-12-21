import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { statSync } from "node:fs";
import { basename, resolve } from "node:path";
import { build } from "vite";
import { launch, routeMock } from "./mock-browser.mjs";

const timing = process.argv[2] === "--timing";
const path = timing ? "/test/sessions/2026/01/01/rollout-01a23a6c-a596-7b30-920b-26e3a0807b58.jsonl" : resolve(process.argv[2]);
const pid = Number(process.argv[3]);
const closeTestPane = process.argv[4] === "--close-test-pane" ? process.argv[5] : undefined;
assert.ok(timing || process.argv.length === 4 || (process.argv.length === 6 && closeTestPane));
const root = path.slice(0, path.lastIndexOf("/sessions/"));
const thread = basename(path, ".jsonl").slice(-36);
assert.ok(timing || (root && path.startsWith(root + "/sessions/") && Number.isSafeInteger(pid) && pid > 1));
const { size, mtimeMs } = timing ? { size: 1, mtimeMs: Date.now() - 3000 } : statSync(path);
const target = { path, pid: timing ? 123 : pid, root, thread, size, modified: Math.floor(mtimeMs) };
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
  await page.exposeFunction("target", () => ({ ...target, timing }));
  let checked, clicked, failure, exit;
  let checks = 0;
  const lookup = Promise.withResolvers();
  const close = Promise.withResolvers();
  await page.exposeFunction("verify", async (args) => {
    if (timing) {
      if (args.request.decider !== thread) return new Promise(() => {});
      checks++;
      return lookup.promise;
    }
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
    if (timing) {
      if (clicked) return true;
      clicked = true;
      return close.promise;
    }
    assert.deepEqual(args, checked);
    clicked = true;
    if (closeTestPane) child.stdin.end(JSON.stringify(args.expected) + "\n");
    return true;
  });
  page.on("pageerror", (error) => console.error(error.message));
  await page.goto(origin);
  await page.addScriptTag({ type: "module", content: js });
  if (timing) {
    await page.locator(".close-request-line").nth(1).waitFor({ timeout: 2000 });
    await page.evaluate(() => window.poll());
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(checks, 1);
    lookup.resolve({ id: "test" });
    await page.locator(".close-pane").click({ timeout: 1500 });
    assert.equal(await page.locator(".close-request-line").count(), 1);
    assert.equal(await page.locator(".close-pane").count(), 0);
    close.resolve(false);
    await page.locator('[role="status"]').waitFor({ timeout: 1500 });
    console.log("Poll during verification, immediate dismissal and failure recovery passed.");
  }
  await page.locator(".close-pane").click({ timeout: timing ? 1500 : 120_000 }).catch((err) => { throw failure ?? err; });
  assert.equal(await page.locator(".close-request-line").count(), timing ? 1 : 0);
  assert.equal(await page.locator(".close-pane").count(), 0);
  assert.ok(clicked);
  if (timing) {
    await page.waitForFunction(() => window.removals === 1, null, { timeout: 1500 });
    await page.evaluate(() => window.poll());
    await page.waitForFunction(() => window.removals === 2, null, { timeout: 1500 });
    assert.equal(await page.evaluate(() => window.presses), 2);
    assert.equal(await page.locator(".close-pane").count(), 0);
  }
  if (!timing) assert.equal((await exit)[0], 0);
  console.log(timing ? "Retry dismissed the line." : closeTestPane ? "Sent the close command from the button." : "Verified the live pane and intercepted the click. No pane closed.");
} finally {
  child?.stdin.end();
  await browser.close();
}
