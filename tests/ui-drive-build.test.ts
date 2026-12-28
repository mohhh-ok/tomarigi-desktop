// tools/ui-drive-build.sh sends a press or a key only where ui-target says it is the named process's. ui-target and `open`
// are stand-ins here: what a real window list says is seen on the check machine
import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "../tools/ui-drive-build.sh");
let dir: string;

const put = (file: string, text: string) => {
  writeFileSync(join(dir, file), `#!/bin/sh\n${text}\n`);
  chmodSync(join(dir, file), 0o755);
};
/** What ui-target answers, by its first argument */
const target = (cases: string) => {
  put("ui-target", `echo "$@" >>"${dir}/asked"\ncase "$1" in ${cases} esac`);
  const later = new Date(Date.now() + 60_000);
  utimesSync(join(dir, "ui-target"), later, later);
};
const run = (...args: string[]) => {
  const r = Bun.spawnSync(["sh", SCRIPT, ...args], {
    env: { ...process.env, PATH: `${dir}/bin:${process.env.PATH}`, UI_DRIVE_APP: `${dir}/UIDrive.app`, TMPDIR: dir },
  });
  return { rc: r.exitCode, err: r.stderr.toString() };
};
const lines = (file: string) => (existsSync(join(dir, file)) ? readFileSync(join(dir, file), "utf8").trim().split("\n") : []);
const sent = () => lines("sent").map((l) => l.replace(/^.*--args /, ""));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ui-drive-test-"));
  mkdirSync(join(dir, "bin"));
  put("bin/open", `echo "$@" >>"${dir}/sent"`);
  target("*) exit 0;;");
});
afterEach(() => rmSync(dir, { recursive: true }));

test("a press or a key without the process it is for isn't sent", () => {
  for (const args of [["click", "1", "2"], ["drag", "1", "2", "3", "4"], ["key", "36"], ["--on", "x", "key", "36"]]) {
    expect(run("run", ...args).rc).toBe(2);
  }
  expect(sent()).toEqual([]);
});

test("one that another app would take isn't sent, and says whose it is", () => {
  target('*) echo "a window of Other pid=7" >&2; exit 1;;');
  for (const args of [["click", "1", "2"], ["drag", "1", "2", "3", "4"], ["key", "36"]]) {
    const r = run("run", "--on", "42", ...args);
    expect(r.rc).toBe(1);
    expect(r.err).toContain("Other pid=7");
  }
  expect(sent()).toEqual([]);
  expect(lines("asked")).toEqual(["point 42 1 2", "point 42 1 2 3 4", "key 42"]);
});

test("the named process's own is sent as it was asked", () => {
  expect(run("run", "--on", "42", "drag", "1", "2", "3", "4", "20").rc).toBe(0);
  expect(run("run", "--on", "42", "key", "13", "cmd+shift").rc).toBe(0);
  expect(run("run", "pos").rc).toBe(0);
  expect(sent()).toEqual(["drag 1 2 3 4 20", "key 13 cmd+shift", "key 55", "pos"]);
});

test("one while another is being sent isn't sent; a run that was killed doesn't hold it", () => {
  mkdirSync(join(dir, "ui-drive.lock"));
  writeFileSync(join(dir, "ui-drive.lock/pid"), String(process.pid));
  expect(run("run", "--on", "42", "key", "36").rc).toBe(1);
  expect(sent()).toEqual([]);
  writeFileSync(join(dir, "ui-drive.lock/pid"), String(Bun.spawnSync(["true"]).pid));
  expect(run("run", "--on", "42", "key", "36").rc).toBe(0);
  expect(existsSync(join(dir, "ui-drive.lock"))).toBe(false);
});

const LOG = "1 [menu] icon of 42 at x=900 y=15\n2 [menu] icon of 42 at x=950 y=15\n3 [menu] icon of 41 at x=10 y=15\n";
const menuIcon = () => {
  writeFileSync(join(dir, "log"), LOG);
  return run("menu-icon", "42", join(dir, "log"));
};

test("a menu bar icon is pressed at the last place its own process wrote", () => {
  expect(menuIcon().rc).toBe(0);
  expect(sent()).toEqual(["click 950 15"]);
  expect(run("menu-icon", "43", join(dir, "log")).rc).toBe(1);
  expect(sent()).toHaveLength(1);
});

test("another app's menu opened by that press is named and closed with Esc alone", () => {
  target(`menu) exit 1;; above) echo "the bar"; [ -f "${dir}/sent" ] && [ "$(wc -l <"${dir}/sent")" -eq 1 ] && echo "a menu of Other"; exit 0;;`);
  const r = menuIcon();
  expect(r.rc).toBe(1);
  expect(r.err).toContain("a menu of Other");
  expect(sent()).toEqual(["click 950 15", "key 53"]);
});

test("its own icon's tooltip is nothing another app opened", () => {
  target('menu) exit 1;; above) echo "the bar"; echo "a window of Hatobumi pid=42 (window 9, layer 103)";;');
  expect(menuIcon().rc).toBe(1);
  expect(sent()).toEqual(["click 950 15"]);
});

test("with nothing opened no Esc is sent, which the app in front would take", () => {
  target('menu) exit 1;; above) echo "the bar";;');
  expect(menuIcon().rc).toBe(1);
  expect(sent()).toEqual(["click 950 15"]);
});
