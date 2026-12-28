// Makes Hatobumi's report skill from Tomarigi's (docs/design/reports-app.md "What the agent says (A11)"), into
// skills-hatobumi/tomarigi-report/, which git ignores. The skill keeps its name in both apps
// Usage: bun scripts/build-skill.ts
import { chmodSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Change = [from: string, to: string];

const CHANGES: Record<string, Change[]> = {
  "SKILL.md": [
    [
      "The tomarigi desktop app's concierge tells the user a report has come; the user opens it in a window,",
      "The Hatobumi desktop app tells the user a report has come; the user reads it in a window,",
    ],
    [
      "The concierge says a report has come from this session, so",
      "The app opens the report in a window, or marks its icon, when it comes, so",
    ],
    ["# Sending a report to tomarigi\n", "# Sending a report to Hatobumi\n"],
    ["tomarigi desktop app", "Hatobumi desktop app"],
    ["/.tomarigi/", "/.hatobumi/"],
    ["Tomarigi", "Hatobumi"],
  ],
  send: [
    ["tomarigi-report-send", "hatobumi-report-send"],
    ['build-report-send.ts" --dev', 'build-report-send.ts" --dev --app hatobumi'],
    ["`bun run dev`", "`bun run dev:hatobumi`"],
    ["Tomarigi", "Hatobumi"],
  ],
  "tomarigi-app.json": [['"net.mohtech.tomarigi-desktop"', '"net.mohtech.tomarigi-desktop", "receiver": "hatobumi"']],
};

// What stays Tomarigi's: the skill's name, the switch for both apps, and the mark's `app` ("Which app receives")
const KEPT = /tomarigi-report(?!-send)|TOMARIGI_NO_REPORT|"app": "net\.mohtech\.tomarigi-desktop"/g;

/** One file of the skill as Hatobumi's. Throws when a text it changes is gone, or Tomarigi is still named */
export function hatobumiText(file: string, text: string): string {
  let out = text;
  for (const [from, to] of CHANGES[file] ?? []) {
    if (!out.includes(from)) throw new Error(`skills/tomarigi-report/${file} no longer has: ${from}`);
    out = out.replaceAll(from, to);
  }
  const left = out.split("\n").find((line) => /tomarigi|concierge/i.test(line.replace(KEPT, "")));
  if (left !== undefined) throw new Error(`${file} still names Tomarigi or its concierge: ${left}`);
  return out;
}

if (import.meta.main) {
  const root = join(import.meta.dir, "..");
  const from = join(root, "skills", "tomarigi-report");
  const to = join(root, "skills-hatobumi", "tomarigi-report");
  const files = readdirSync(from);
  const gone = Object.keys(CHANGES).filter((f) => !files.includes(f));
  if (gone.length > 0) throw new Error(`not in skills/tomarigi-report: ${gone.join(", ")}`);
  // Written over in place: a dev run's skill is a link to this folder, which an agent may be reading
  mkdirSync(to, { recursive: true });
  for (const f of readdirSync(to)) if (!files.includes(f)) rmSync(join(to, f), { recursive: true });
  for (const f of files) {
    writeFileSync(join(to, f), hatobumiText(f, readFileSync(join(from, f), "utf8")));
    chmodSync(join(to, f), statSync(join(from, f)).mode & 0o777);
  }
  console.error(`build-skill: Hatobumi's skill in ${to}`);
}
