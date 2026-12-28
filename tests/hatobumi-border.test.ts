// The app with reports only has no bird, concierge or AI in it (docs/design/reports-app.md "The files", "Languages (A14)")
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HATOBUMI_FILE, HATOBUMI_SETTINGS } from "../src/hatobumi/settings-file-hatobumi";
import { AGENTS } from "../src/lib/agents";
import { AUTO_OPEN_WAIT_FOR_SESSIONS_MS } from "../src/lib/reports";
import { SRC } from "./helpers/files";
import { reachedFrom } from "./helpers/import-graph";

// JavaScript without types
type Messages = Record<string, { message: string }>;
const script = (name: string) => import(join(import.meta.dir, "../scripts", name));
const { buildHatobumiMessagesJson, buildMessagesJson, KEYS, LOCALES }: {
  buildHatobumiMessagesJson: (locale: string) => Messages;
  buildMessagesJson: (locale: string) => Messages;
  KEYS: string[];
  LOCALES: string[];
} = await script("gen-locales.mjs");
const hatobumi: Record<string, Record<string, string>> = (await script("locales-hatobumi.mjs")).default;

const reached = reachedFrom(["hatobumi/boot.tsx"]);

/** Tomarigi's own: what shows birds, the garden, the concierge, summaries, and the keys and calls of the AI */
const TOMARIGIS =
  /(^|[/-])(birds?|garden|bubbles?|tabs?|concierge|chirp|judge|summary|icon-sets?|api-keys?|ai|perch-store|typesafe|openai|tomarigi)([-.]|$)/;

describe("Hatobumi's page", () => {
  test("reaches no file of Tomarigi's own", () => {
    // The states of a session, which the scan works out
    const shared = ["lib/bird-state.ts"];
    const others = ["perch/App.tsx", "perch/boot.tsx", "perch/mock.tsx"];
    const wrong = [...reached].filter(([file]) => (TOMARIGIS.test(file) && !shared.includes(file)) || others.includes(file));
    expect(wrong.map(([file, by]) => `${file} (from ${by})`)).toEqual([]);
  });

  test("the pattern finds Tomarigi's files, so a rename can't empty the test above", () => {
    const tomarigis = [...reachedFrom(["perch/boot.tsx"]).keys()].filter((f) => TOMARIGIS.test(f));
    expect(tomarigis.length).toBeGreaterThan(20);
  });
});

describe("Hatobumi's words", () => {
  const text = [...reached.keys()].map((f) => readFileSync(join(SRC, f), "utf8")).join("\n");
  const used = KEYS.filter((k) => text.includes(`"${k}"`));
  const OWN: Record<string, RegExp> = { en: /concierge|\bbirds?\b|perch|garden|\bchicks?\b/i, ja: /コンシェルジュ|鳥|止まり木|ひな/ };

  test("a message its pages use that names the concierge, a bird or the perch is written for it", () => {
    expect(used.length).toBeGreaterThan(50);
    for (const [locale, named] of Object.entries(OWN)) {
      const messages = buildHatobumiMessagesJson(locale);
      expect(used.filter((k) => named.test(messages[k].message))).toEqual([]);
    }
  });

  test.each(LOCALES)("%s: Tomarigi is named only in the skill's name, with the same placeholders", (locale) => {
    const [own, theirs] = [buildHatobumiMessagesJson(locale), buildMessagesJson(locale)];
    const tokens = (s: string) => (s.match(/\$[A-Z][A-Z0-9_]*\$/g) ?? []).sort();
    for (const k of KEYS) expect(own[k].message.replaceAll("tomarigi-report", "")).not.toMatch(/tomarigi/i);
    for (const k of Object.keys(hatobumi)) expect(tokens(own[k].message)).toEqual(tokens(theirs[k].message));
  });
});

describe("Hatobumi's settings file", () => {
  test("has the keys every app has, each with its check", () => {
    const keys = ["readAloud", "readAloudVolume", "readoutVoice", "watchedFolders", "defaultFolderLabels", "openReportsOnArrival", "reportTextSize", "automaticUpdateChecks"];
    expect(Object.keys(HATOBUMI_SETTINGS).sort()).toEqual([...keys].sort());
    expect(Object.keys(HATOBUMI_FILE.checks).sort()).toEqual([...keys].sort());
  });

  test("Rust and the schema have the same ones", () => {
    const rust = readFileSync(join(SRC, "../src-tauri/src/settings_hatobumi.rs"), "utf8").match(/FIELDS: \[&str; \d+\] = \[([^\]]*)\]/)![1];
    const schema = JSON.parse(readFileSync(join(SRC, "../src-tauri/settings-file/hatobumi/settings.schema.json"), "utf8"));
    const keys = Object.keys(HATOBUMI_SETTINGS).sort();
    expect([...rust.matchAll(/"(\w+)"/g)].map((m) => m[1]).sort()).toEqual(keys);
    expect(Object.keys(schema.properties).filter((k) => k !== "$schema").sort()).toEqual(keys);
  });

  test("a setting both apps have is described the same", () => {
    const read = (path: string) => JSON.parse(readFileSync(join(SRC, "../src-tauri/settings-file", path), "utf8").replaceAll("Tomarigi", "Hatobumi")).properties;
    const [own, theirs] = [read("hatobumi/settings.schema.json"), read("settings.schema.json")];
    for (const k of ["readAloudVolume", "readoutVoice", "openReportsOnArrival", "reportTextSize", "automaticUpdateChecks"]) expect(own[k]).toEqual(theirs[k]);
    const agents = AGENTS.map((a) => a.kind).filter((k) => ["claude", "codex"].includes(k));
    expect(own.watchedFolders.items.properties.agent.enum).toEqual(agents);
    expect(own.defaultFolderLabels.propertyNames.enum).toEqual(agents);
  });
});

describe("Hatobumi's build", () => {
  const tauri = (file: string) => readFileSync(join(SRC, "../src-tauri", file), "utf8");
  const listOf = (name: string) =>
    [...tauri("app-commands.rs").split(`pub const ${name}: &[&str] = &[`)[1].split("];")[0].matchAll(/^ {4}"(\w+)",$/gm)].map((m) => m[1]);

  test("each command its pages call is allowed to one of its windows", () => {
    const text = [...reached.keys()].map((f) => readFileSync(join(SRC, f), "utf8")).join("\n");
    const allowed = [...listOf("HATOBUMI_COMMANDS"), ...listOf("REPORT_WINDOW_COMMANDS"), ...listOf("HATOBUMI_REPORT_WINDOW_COMMANDS")];
    // The scan has the code of every agent; Hatobumi watches none of these
    const otherAgents = /^(opencode|sakana)_/;
    const called = listOf("APP_COMMANDS").filter((c) => text.includes(`"${c}"`));
    expect(called.length).toBeGreaterThan(50);
    expect(called.filter((c) => !allowed.includes(c) && !otherAgents.test(c))).toEqual([]);
  });

  test("the app waits for the page as long as the page waits for a session's name", () => {
    const ms = tauri("src/hatobumi/answers.rs").match(/PAGE_FIRST_MS: u64 = ([\d_]+);/)![1];
    expect(Number(ms.replaceAll("_", ""))).toBe(AUTO_OPEN_WAIT_FOR_SESSIONS_MS);
  });

  test("the configuration builds Hatobumi's page and command, for its own update file", () => {
    const conf = JSON.parse(tauri("tauri.hatobumi.conf.json"));
    const scripts = JSON.parse(readFileSync(join(SRC, "../package.json"), "utf8")).scripts;
    expect(scripts[conf.build.beforeBuildCommand.replace("bun run ", "")]).toContain("VITE_APP=hatobumi vite build");
    expect(scripts[conf.build.beforeDevCommand.replace("bun run ", "")]).toContain("VITE_APP=hatobumi vite");
    expect(conf.plugins.updater.endpoints[0]).toEndWith("/latest-hatobumi.json");
    for (const build of ["dev", "verify"]) expect(JSON.parse(tauri(`tauri.hatobumi.${build}.conf.json`)).identifier).toBe(`${conf.identifier}.${build}`);
    const send = readFileSync(join(SRC, "../scripts/build-report-send.ts"), "utf8");
    const app = tauri("report-core/src/apps.rs").split(`identifier: "${conf.identifier}"`)[1];
    expect(send).toContain(`const HATOBUMI = "${conf.identifier}";`);
    expect(send).toContain(`"${app.match(/program: "([^"]+)"/)![1]}"`);
  });
});
