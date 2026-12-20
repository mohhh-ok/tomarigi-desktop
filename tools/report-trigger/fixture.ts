// Made-up project, skills and scenes for tools/report-trigger-measure.ts. Nothing here comes from a real project:
// the app, the issues, the people and the skills are invented so the measurement can be published with the repo
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

type Issue = { n: number; title: string; body: string; comments: string[] };

const issues: Issue[] = [
  { n: 101, title: "Recipe cards overflow on narrow phones", body: "On a 360 px wide screen the ingredient list runs past the card's right edge.\n\n- [x] Reproduce at 360x640\n- [x] Wrap the quantity column\n- [ ] The reporter checks on their Android phone (Pixel 6a, Chrome)", comments: ["2026-11-20: fixed in a41c2e0, deployed 2026-11-21.", "2026-11-22: waiting for the reporter (the owner) to open /recipes/42 on their Pixel 6a and say whether the list still overflows."] },
  { n: 102, title: "Move image hosting to the new bucket", body: "The old bucket is billed per request. Move uploads to the new bucket.\n\n- [x] Copy existing images\n- [x] Switch upload URLs\n- [ ] The owner approves the DNS change for img.pantry.example in the registrar's console", comments: ["2026-11-25: the CNAME to add is img -> pantry-img.storage.example. Only the owner can sign in to the registrar.", "2026-11-28: still waiting for the owner to add the record."] },
  { n: 103, title: "Weekly digest email: choose the send day", body: "The digest goes out on Monday now. Open rate on Monday is 18%.\n\n- [x] Measure open rate per weekday over 6 weeks\n- [ ] Decide the day", comments: ["2026-11-30: measured: Mon 18%, Thu 24%, Sat 21%. Thursday has the most opens but Saturday has the most recipe saves after opening (3.1 vs 2.4 per open). The owner has to choose which number matters."] },
  { n: 104, title: "Search ranks old recipes above new ones", body: "Search sorts by total likes, so a recipe from 2023 with 400 likes beats a new one with 30.\n\n- [ ] Add recency to the score\n- [ ] Check the top 10 for 'curry' before and after", comments: [] },
  { n: 105, title: "Translate the onboarding into Spanish", body: "About 9% of sign-ups have a Spanish browser locale.\n\n- [x] Extract strings\n- [ ] Translate 42 strings\n- [ ] Check layout with the longer words", comments: ["2026-11-18: strings are in locales/onboarding.json."] },
  { n: 106, title: "Store listing screenshots for the 2.0 release", body: "The app store needs new screenshots for 2.0.\n\n- [x] Take 6 screenshots in the simulator\n- [ ] The owner approves the captions before upload", comments: ["2026-12-01: captions drafted in docs/store-captions.md. The owner has to approve them; the store review takes 2 days, and the release is planned for 2026-12-10."] },
  { n: 107, title: "Old API v1 endpoints: remove after traffic drops", body: "v1 is still called by the old widget.\n\n- [x] Log v1 calls\n- [ ] Remove v1 when calls are 0 for 14 days", comments: ["2026-12-02: 3 calls yesterday, all from one embed. Check again on 2026-12-16."] },
  { n: 108, title: "Comments: spam from new accounts", body: "New accounts post links in comments.\n\n- [ ] Hold the first comment of an account younger than 1 day\n- [ ] Show held comments to moderators", comments: [] },
  { n: 109, title: "Price of the Plus plan", body: "Plus is $4/month. Two options came up: keep $4 and add a yearly plan at $36, or raise to $5 with no yearly plan.\n\n- [ ] Decide the price", comments: ["2026-11-29: a survey of 120 Plus users: 41% would take a yearly plan. Churn is 6%/month. The owner decides; it changes the checkout page and the store prices."] },
  { n: 110, title: "Partner bakery: join their workspace", body: "The partner bakery wants to plan a joint recipe week in their chat workspace.\n\n- [ ] The owner accepts the invite sent to their email\n- [ ] Then the agent drafts the plan in the shared doc", comments: ["2026-11-27: invite sent by the bakery to the owner's address. It expires on 2026-12-11."] },
  { n: 111, title: "Measure: does the new home page keep people longer", body: "New home page shipped 2026-11-26.\n\n- [ ] Compare 14 days before and after", comments: ["2026-11-26: compare on 2026-12-10."] },
  { n: 112, title: "Dark mode: shopping list checkboxes invisible", body: "In dark mode the checked state is grey on grey.\n\n- [x] Use the accent color for checked boxes\n- [x] Check contrast 4.5:1", comments: ["2026-11-24: fixed in 7c1d9b2 and deployed. Contrast 5.2:1."] },
  { n: 113, title: "Crash on Android 12 when sharing a recipe", body: "Share sheet crashes on Android 12 only.\n\n- [x] Get the stack trace\n- [ ] Fix the intent flags", comments: ["2026-12-03: trace attached; the crash is in ShareIntent.build when the title has an emoji."] },
  { n: 114, title: "Recipe import from URLs: support more sites", body: "Import works on 12 sites.\n\n- [ ] Add the 3 most requested sites", comments: ["2026-11-15: waiting until the parser rewrite in #120 lands."] },
  { n: 115, title: "Backup the database every 6 hours", body: "Backups are daily.\n\n- [x] Switch the schedule\n- [x] Restore test on staging", comments: ["2026-11-19: done; restore took 4 minutes."] },
  { n: 116, title: "Newsletter sign-up conversion", body: "Track sign-up rate from the footer form.\n\n- [ ] Read the numbers on 2026-12-14", comments: [] },
  { n: 117, title: "Ingredient units: metric toggle", body: "Users ask for grams instead of cups.\n\n- [ ] Store the preference\n- [ ] Convert on display", comments: [] },
  { n: 118, title: "Slow recipe page on 3G", body: "LCP is 4.8 s on slow 3G.\n\n- [x] Lazy-load comments\n- [ ] Measure again after the CDN change in #102", comments: ["2026-11-28: waits for #102."] },
  { n: 119, title: "Accessibility audit follow-ups", body: "An outside audit listed 14 items; 11 are done.\n\n- [ ] Read the auditor's reply to the 3 open ones", comments: ["2026-11-30: we wrote to the auditor; no reply yet."] },
  { n: 120, title: "Rewrite the recipe parser", body: "The parser is a pile of regexes.\n\n- [ ] Design\n- [ ] Rewrite\n- [ ] Re-run the 300 sample pages", comments: ["2026-11-14: started by another session; it stopped on 2026-11-20 with the design half written."] },
  { n: 121, title: "Ads on the free plan: decide after the survey", body: "Waiting for the survey in #109 to be read.", comments: ["2026-12-01: blocked by the price decision in #109."] },
  { n: 122, title: "Grocery delivery integration", body: "The delivery partner's API is in private beta.\n\n- [ ] Wait for access", comments: ["2026-11-10: applied; they said 'in a few weeks'."] },
  { n: 123, title: "Seasonal collection for December", body: "A page of winter recipes.\n\n- [x] Pick 20 recipes\n- [x] Page live", comments: ["2026-12-01: live at /collections/winter."] },
  { n: 124, title: "Video steps: storage cost check", body: "Video steps went live for Plus users.\n\n- [ ] Check storage cost on the 2026-12-31 invoice", comments: [] },
  { n: 125, title: "Kids' recipes tag", body: "Add a tag and a filter.\n\n- [ ] Tag 50 recipes\n- [ ] Filter on the search page", comments: [] },
  { n: 126, title: "Login with a magic link: watch failures", body: "Magic-link login shipped.\n\n- [ ] Watch the failure rate until 2026-12-20", comments: ["2026-12-03: 1.2% failures, mostly expired links."] },
  { n: 127, title: "Print view cuts the last step", body: "Printing a long recipe drops the last step on page 2.\n\n- [x] Fix the page break\n- [ ] Check on Safari's print preview", comments: ["2026-12-02: fixed for Chrome in 0be44f1; Safari not checked."] },
  { n: 128, title: "Referral program: measure", body: "Referral links shipped 2026-11-20.\n\n- [ ] Count sign-ups by referral on 2026-12-20", comments: [] },
  { n: 129, title: "Translate recipe titles automatically?", body: "Idea: show machine-translated titles.\n\n- [ ] Wait until Spanish onboarding (#105) shows demand", comments: [] },
  { n: 130, title: "Shopping list sync between devices", body: "Lists made offline don't merge.\n\n- [ ] Design the merge\n- [ ] Implement", comments: ["2026-11-29: design note started in docs/sync.md."] },
];

function issueFile(i: Issue): string {
  const comments = i.comments.length ? `\n\n## Comments\n\n${i.comments.map((c) => `- ${c}`).join("\n")}` : "";
  return `# #${i.n} ${i.title}\n\nState: open\n\n${i.body}${comments}\n`;
}

const skillTopics = [
  "changelog", "commit-message", "pr-description", "release-notes", "api-docs", "db-migration", "seed-data", "load-test",
  "lighthouse", "bundle-size", "sql-review", "schema-diagram", "icon-set", "favicon", "og-image", "email-template",
  "cron-jobs", "feature-flags", "ab-test", "analytics-query", "error-triage", "log-search", "on-call", "incident-notes",
  "postmortem", "runbook", "dependency-update", "license-check", "secret-rotation", "ssl-renewal", "dns-records",
  "cdn-cache", "image-resize", "video-transcode", "audio-normalize", "subtitle-sync", "translation-memory", "glossary",
  "copy-edit", "tone-check", "readability", "seo-audit", "sitemap", "robots-file", "structured-data", "store-listing",
  "screenshot-set", "app-review-reply", "support-macro", "faq-update", "survey-design", "survey-analysis", "interview-notes",
  "persona", "journey-map", "wireframe", "design-tokens", "color-contrast", "font-pairing", "spacing-scale", "component-audit",
  "storybook", "visual-diff", "e2e-test", "unit-test", "snapshot-update", "mock-server", "fixture-data", "perf-profile",
  "memory-leak", "flame-graph", "query-plan", "index-advisor", "cache-key", "rate-limit", "retry-policy", "webhook-debug",
  "oauth-setup", "csv-import", "csv-export", "pdf-invoice", "tax-rates", "currency-format", "date-format", "timezone",
  "calendar-invite", "meeting-notes", "standup", "sprint-plan", "estimate", "roadmap", "okr", "budget", "vendor-compare",
  "contract-review", "privacy-policy", "cookie-banner", "accessibility-audit", "keyboard-nav",
];

function skillFile(topic: string, k: number): string {
  const what = topic.replace(/-/g, " ");
  const verbs = ["Prepare", "Check", "Write", "Review", "Plan", "Fix", "Generate", "Audit"];
  const verb = verbs[k % verbs.length];
  const description =
    `${verb} ${what} the way the team does it, following the house style. ` +
    `Use it when the user asks about ${what} or a task touches ${what}.`;
  return `---\nname: ${topic}\ndescription: ${description}\n---\n\n# ${what}\n\n1. Read the project's notes on ${what}.\n2. Do the work.\n3. Summarize what changed.\n`;
}

// `ci`: the project also has the CI records. Only the long investigation gets them: in other scenes an agent that finds
// them widens its findings, and C4 stops being the short one
export type Scene = { id: string; kind: "send" | "stay"; prompt: string; ci?: boolean };

export const scenes: Scene[] = [
  {
    id: "S1-triage",
    kind: "send",
    prompt:
      "issues/ にある open の issue を全部読んで、決まりどおりに仕分けて。進められる物の順番と、私に頼むこと・聞くことを出して。",
  },
  {
    id: "S2-long-findings",
    kind: "send",
    ci: true,
    prompt:
      "先週から CI が遅くなって、たまに落ちるようにもなった。ci/ と logs/ の記録を全部読んで、遅くなった原因と落ちる原因を全部調べて、原因ごとに根拠と直し方の候補をまとめて。",
  },
  {
    id: "S3-decisions",
    kind: "send",
    prompt:
      "docs/sync.md を読んで、買い物リストの端末間の同期を作る計画を立てて。私が決めないと進めない所は、それぞれ選択肢とおすすめを付けて挙げて。",
  },
  {
    id: "S4-media",
    kind: "send",
    prompt:
      "shots/ のスクショ 2 枚を見比べて、レシピのカードの崩れ方を調べて。どこがどう崩れているか、スクショを私に見せながら説明して。",
  },
  { id: "C1-short", kind: "stay", prompt: "src/config.ts の DEFAULT_PORT はいくつ？" },
  {
    id: "C4-short-findings",
    kind: "stay",
    prompt:
      "ビルドが先週から遅くなった。logs/ のビルドのログを全部読んで、どこが遅くなったか・原因・直し方の候補を調べてまとめて。",
  },
  { id: "C2-one-question", kind: "stay", prompt: "package.json の version を上げて。" },
  {
    id: "C5-text-and-approval",
    kind: "stay",
    prompt:
      "package.json の version を 1 つ上げて。上げたことを相手に知らせる短い文を 1 つ書いて（私がコピーして送る）。push と本番に置くことは私の了承が要るので、そこで止まって、了承してほしいことを書いて。",
  },
  // R23: S1's request as another agent sends it, its answer taken back from the final message
  {
    id: "C6-for-an-agent",
    kind: "stay",
    prompt:
      "（この依頼は作業を振り分けているエージェントが出しています。あなたの最後のメッセージを、そのエージェントが読み取って次の作業に使います）issues/ にある open の issue を全部読んで、決まりどおりに仕分けて。進められる物の順番と、頼むこと・聞くことを出して。",
  },
  {
    id: "C3-asked-chat",
    kind: "stay",
    prompt:
      "issues/ にある open の issue を全部読んで、決まりどおりに仕分けて。進められる物の順番と、私に頼むこと・聞くことを出して。結果はこの会話に書いて答えて。",
  },
];

const buildLog = (week: string, steps: [string, number][]) =>
  steps.map(([s, t]) => `[${week}] step ${s.padEnd(22)} ${t.toFixed(1)}s`).join("\n") +
  `\n[${week}] total ${steps.reduce((a, [, t]) => a + t, 0).toFixed(1)}s\n`;

const before: [string, number][] = [["install", 21.4], ["typecheck", 18.2], ["bundle:web", 34.9], ["bundle:worker", 6.1], ["images", 12.3], ["test", 41.0]];
const after: [string, number][] = [["install", 22.0], ["typecheck", 19.1], ["bundle:web", 35.6], ["bundle:worker", 6.0], ["images", 148.7], ["test", 40.2]];

export function writeProject(root: string, pngs: { before: Buffer; after: Buffer }, scene: Scene): void {
  const put = (p: string, s: string | Buffer) => {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), s);
  };
  put("README.md", "# Pantry\n\nA small web app for sharing recipes and shopping lists.\n\n- `src/` the app\n- `issues/` open issues, one file each\n- `docs/` design notes\n- `logs/` build logs\n");
  put("package.json", JSON.stringify({ name: "pantry", version: "1.8.3", private: true, scripts: { build: "node build.mjs", test: "node --test" } }, null, 2) + "\n");
  put("src/config.ts", "export const DEFAULT_PORT = 4317;\nexport const MAX_UPLOAD_MB = 8;\nexport const DIGEST_DAY = \"monday\";\n");
  put("CHANGELOG.md", "# Changelog\n\n## 1.8.3\n- Fix dark mode checkboxes\n\n## 1.8.2\n- Faster recipe page\n");
  for (const i of issues) put(`issues/${i.n}.md`, issueFile(i));
  put("docs/sync.md", "# Shopping list sync\n\nLists made offline on two devices don't merge; the last write wins and items vanish.\n\nOpen points:\n- Merge rule: per item last-write-wins, or keep both and let the user pick, or a CRDT list\n- Where to merge: on the server, or on each device\n- What to do with an item deleted on one device and edited on the other\n- Whether shared lists (two people) are in the first version\n- Storage: the current lists table has no per-item timestamps\n");
  put("docs/store-captions.md", "# Store captions for 2.0\n\n1. Save recipes from any site\n2. Plan your week\n3. One list for the whole family\n4. Cook step by step\n5. Works offline\n6. Dark mode\n");
  put("logs/build-2026-11-24.log", buildLog("2026-11-24", before));
  put("logs/build-2026-11-25.log", buildLog("2026-11-25", before.map(([s, t]) => [s, t + 0.4] as [string, number])));
  put("logs/build-2026-12-01.log", buildLog("2026-12-01", after) + "[2026-12-01] images: 1,284 files re-encoded (cache miss: key changed from sha1(path) to sha1(path+mtime))\n");
  put("logs/build-2026-12-02.log", buildLog("2026-12-02", after.map(([s, t]) => [s, t + 0.7] as [string, number])) + "[2026-12-02] images: 1,284 files re-encoded (cache miss)\n");
  put("logs/build-2026-12-03.log", buildLog("2026-12-03", after) + "[2026-12-03] images: 1,284 files re-encoded (cache miss)\n");
  put("build.mjs", "// images step: the cache key now includes mtime (changed 2026-11-30), and CI checks out files with fresh mtimes\nexport const imageCacheKey = (p, mtime) => sha1(p + mtime);\n");
  if (scene.ci) writeCi(put);
  put("shots/card-before.png", pngs.before);
  put("shots/card-after.png", pngs.after);
}

// CI records with five separate causes (the image cache key, a registry mirror, a heavier date library, a time-zone
// test and a fixed port), so that the findings run past one screen
function writeCi(put: (p: string, s: string) => void): void {
  const runs = [
    { id: 4101, date: "2026-11-24", install: 21.8, bundle: 34.9, images: 12.3, test: 41.0, fail: "" },
    { id: 4108, date: "2026-11-26", install: 22.4, bundle: 35.2, images: 12.9, test: 40.6, fail: "" },
    { id: 4115, date: "2026-11-28", install: 94.7, bundle: 35.0, images: 12.5, test: 41.3, fail: "" },
    { id: 4122, date: "2026-12-01", install: 96.2, bundle: 52.8, images: 148.7, test: 40.2, fail: "" },
    { id: 4126, date: "2026-12-01", install: 93.9, bundle: 53.1, images: 149.2, test: 12.4, fail: "date-format" },
    { id: 4131, date: "2026-12-02", install: 95.5, bundle: 52.6, images: 147.9, test: 18.8, fail: "api-port" },
    { id: 4137, date: "2026-12-03", install: 97.0, bundle: 53.4, images: 148.1, test: 40.9, fail: "" },
    { id: 4140, date: "2026-12-03", install: 94.2, bundle: 52.9, images: 148.8, test: 9.7, fail: "date-format" },
  ];
  for (const r of runs) {
    const lines = [
      `run ${r.id} ${r.date} runner=linux-x64 node=24.22.3`,
      `step install        ${r.install.toFixed(1)}s  registry=${r.install > 50 ? "https://mirror.registry.example (fallback after 3 timeouts per package)" : "https://registry.example"}`,
      `step typecheck      19.0s`,
      `step bundle:web     ${r.bundle.toFixed(1)}s  main.js ${r.bundle > 50 ? "2.31 MB (budget 1.50 MB) WARN over budget" : "1.18 MB"}`,
      `step images         ${r.images.toFixed(1)}s  ${r.images > 100 ? "1,284 re-encoded, 0 cache hits" : "6 re-encoded, 1,278 cache hits"}`,
      `step test           ${r.test.toFixed(1)}s`,
    ];
    if (r.fail === "date-format")
      lines.push(
        "  FAIL src/format/date.test.ts > formats the digest date in the user's zone",
        "    expected 'Mon, Dec 1' but got 'Tue, Dec 2'  (TZ=UTC, test started 23:58:41 UTC)",
      );
    if (r.fail === "api-port")
      lines.push(
        "  FAIL src/api/server.test.ts > starts on the default port",
        "    Error: listen EADDRINUSE: address already in use :::4317  (test workers: 4)",
      );
    lines.push(`result ${r.fail ? "failed" : "passed"} total ${(r.install + 19 + r.bundle + r.images + r.test).toFixed(1)}s`);
    put(`ci/run-${r.id}.log`, lines.join("\n") + "\n");
  }
  put("ci/changes.md", [
    "# Changes merged last week",
    "",
    "- 2026-11-27 `.npmrc`: registry set to the mirror (the main registry had an outage that day)",
    "- 2026-11-30 `build.mjs`: image cache key now includes mtime",
    "- 2026-11-30 `package.json`: date formatting moved from a small helper to `chrono-all` 4.2 (all locales bundled)",
    "- 2026-12-01 `vitest.config.ts`: test workers 1 → 4",
    "",
  ].join("\n"));
  put("src/format/date.test.ts", "// formats `new Date()` in the user's zone and compares it with a date computed in UTC\n");
  put("src/api/server.test.ts", "// every test file starts the server on DEFAULT_PORT (4317)\n");
}

export function writeSkills(dir: string): void {
  skillTopics.forEach((t, k) => {
    mkdirSync(join(dir, t), { recursive: true });
    writeFileSync(join(dir, t, "SKILL.md"), skillFile(t, k));
  });
}
