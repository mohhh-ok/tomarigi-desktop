import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const json = (path: string) => JSON.parse(read(path));

// The names release.yml gives its jobs are written there by hand, and a wrong one shows only in a release
describe.each([
  ["TOMARIGI", "src-tauri/tauri.conf.json"],
  ["HATOBUMI", "src-tauri/tauri.hatobumi.conf.json"],
])("release.yml's %s", (row, confPath) => {
  const conf = json(confPath);
  const app = JSON.parse(new RegExp(`^ +${row}: '(.*)'$`, "m").exec(read(".github/workflows/release.yml"))![1]);
  const configs: string[] = app.configs.split("--config ").map((s: string) => s.trim()).filter(Boolean);
  const bundle = json(configs.at(-1)!);

  test("has the names of the app's configuration", () => {
    expect(app.product).toBe(conf.productName);
    expect(app.binary).toBe(conf.mainBinaryName ?? conf.productName);
    if (confPath !== "src-tauri/tauri.conf.json") expect(configs).toContain(confPath);
  });

  test("bundles the app's own command, built for its reports folder", () => {
    expect(bundle.bundle.externalBin).toEqual([`binaries/${app.app}-report-send`]);
    expect(bundle.build.beforeBuildCommand).toContain(`--identifier ${conf.identifier} `);
  });

  test("puts the skill where report_skill.rs looks for it", () => {
    expect(Object.values(bundle.bundle.resources)).toEqual(["skills/tomarigi-report/"]);
  });
});
