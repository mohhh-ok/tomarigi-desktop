// The report code knows nothing of birds or the concierge, so a second app can be built with the reports alone
// (docs/design/reports-app.md "The test that keeps the border")
import { describe, expect, test } from "bun:test";
import { importsIn, importsOf, reachedFrom, sourceFiles } from "./helpers/import-graph";
import { cratePaths, modulesNamedBy, rustModules } from "./helpers/rust-graph";

/** report-lines.tsx is the concierge's lines: Tomarigi's side */
const isReportFile = (file: string) =>
  file !== "perch/report-lines.tsx" &&
  (/^(lib|perch)\/(use-)?reports?(-[a-z-]+)?\.tsx?$/.test(file) ||
    /^(lib|perch)\/(open-reports|(use-)?close-requests|mock-(reports|secrets|attachments))\.tsx?$/.test(file) ||
    file === "perch/settings/report-settings.tsx") &&
  file !== "perch/use-report-host.ts";

/** Files outside the report code that it may reach. Only what knows nothing of birds, the concierge or the sessions'
 * scan: what a report needs of a session comes through lib/report-host.ts */
const SHARED = [
  "lib/agent-names.ts",
  "lib/app-list.ts",
  "lib/clamp-text.ts",
  "lib/clipboard.ts",
  "lib/copy-status.ts",
  "lib/focus-result.ts",
  "lib/host-platform.ts",
  "lib/i18n.ts",
  "lib/keep-listening.ts",
  "lib/kv.ts",
  "lib/language.ts",
  "lib/message-mark.ts",
  "lib/paths.ts",
  "lib/phrase-break.ts",
  "lib/settings-file-fields.ts",
  "lib/settings-sync.ts",
  "lib/window-events.ts",
  "perch/phrase.tsx",
  "perch/settings/copy-button.tsx",
  "perch/settings/reveal.ts",
  "perch/use-app-list.ts",
  "perch/use-copy-status.ts",
];

/** Not followed. The settings file's fields are one table that lib/kv.ts reads for every setting, those of the concierge,
 * the window mode and the readout too. The reports app's own settings (step 2) decide which fields it has */
const LEFT: Record<string, string[]> = {
  "lib/settings-file-fields.ts": ["lib/concierge-look.ts", "lib/readout-voice.ts", "lib/window-mode.ts"],
};

describe("the page", () => {
  const files = sourceFiles();
  const reports = files.filter(isReportFile);
  const imports = (file: string) => importsOf(file).filter((to) => !LEFT[file]?.includes(to));
  const outside = [...reachedFrom(reports, imports)].filter(([file]) => !isReportFile(file));

  test("the report code reaches only itself and the shared files", () => {
    expect(outside.filter(([file]) => !SHARED.includes(file)).map(([file, by]) => `${file} (from ${by})`)).toEqual([]);
  });

  test("every shared file is still reached", () => {
    const reached = new Set(outside.map(([file]) => file));
    expect(SHARED.filter((file) => !reached.has(file))).toEqual([]);
  });

  test("every import left on purpose is still there", () => {
    for (const [file, left] of Object.entries(LEFT)) expect(importsOf(file), file).toEqual(expect.arrayContaining(left));
  });

  test("the report code is found by its names", () => {
    expect(reports).toContain("lib/report-host.ts");
    expect(reports).toContain("perch/use-reports.ts");
    expect(reports).toContain("perch/use-close-requests.ts");
    expect(reports).toContain("perch/report-window.tsx");
  });
});

const isReportModule = (name: string) => /^(reports|report_\w+|close_requests|secret_write\w*)$/.test(name);

/** Modules outside the report code that it may reach: the agents' processes and terminals, and what any window or file
 * of the app uses */
const SHARED_MODULES = [
  "blocked_calls",
  "env_file",
  "focus",
  "fs",
  "git_ignored",
  "keys",
  "liveness",
  "mime",
  "mouse",
  "native_window",
  "private_fs",
  "session_db",
  "settings_file",
  "window_front",
  "window_store",
  "xconn",
];

/** Not followed. An edit of the settings file's window mode is applied from there; the reports app's own settings
 * (step 2) decide what a settings file without one is */
const LEFT_MODULES: Record<string, string[]> = { settings_file: ["window"] };

describe("the app's side", () => {
  const reports = rustModules().filter(isReportModule);
  const named = (name: string) => modulesNamedBy(name).filter((to) => !LEFT_MODULES[name]?.includes(to));
  const outside = [...reachedFrom(reports, named)].filter(([name]) => !isReportModule(name));

  test("the report code reaches only itself and the shared modules", () => {
    expect(outside.filter(([name]) => !SHARED_MODULES.includes(name)).map(([name, by]) => `${name} (from ${by})`)).toEqual([]);
  });

  test("every shared module is still reached, and every tie left on purpose still there", () => {
    const reached = new Set(outside.map(([name]) => name));
    expect(SHARED_MODULES.filter((name) => !reached.has(name))).toEqual([]);
    for (const [name, left] of Object.entries(LEFT_MODULES)) expect(modulesNamedBy(name), name).toEqual(expect.arrayContaining(left));
  });

  test("the report code is found by its names", () => {
    for (const name of ["reports", "report_host", "report_closable", "close_requests"]) expect(reports).toContain(name);
  });

  test("the names are read from paths and lists, not from comments", () => {
    const text = "use crate::{append_log, window::{a, b}, fade};\nlet m = crate::tray::x();\n// crate::garden_grow";
    expect(cratePaths(text).sort()).toEqual(["append_log", "fade", "tray", "window"]);
    expect(modulesNamedBy("fade")).toContain("window");
  });
});

describe("reading the imports", () => {
  test("type-only, re-exported, on several lines, for effect and dynamic ones", () => {
    const text = [
      'import type { A } from "./a";',
      'export { b } from "@/lib/b";',
      "import {\n  c,\n  type D,\n} from './c';",
      'import "./d.css";',
      'const e = () => import("./e");',
      '// a word from "nowhere"',
    ].join("\n");
    expect(importsIn(text).sort()).toEqual(["./a", "./c", "./d.css", "./e", "@/lib/b"]);
  });

  test("the graph follows them: the app's page reaches the birds", () => {
    const reached = reachedFrom(["perch/App.tsx"]);
    expect(reached.has("perch/bird-glyph.tsx")).toBe(true);
    expect(reached.has("lib/session-types.ts")).toBe(true);
  });
});
