import { uiIsJapanese } from "@/lib/i18n";
import type { SessionEvent, SessionView } from "@/lib/sessions";
import { displayNamesOf } from "@/lib/display-names";
import { requestsMockSessions, requestsPartlyMockSessions } from "./mock-requests";

// Mock data presets for ?mock=1 (MockPanel in mock.tsx switches between them)

// Base time for mock. Elapsed time ("15s ago" etc.) is the difference from now, so a fixed date would give hundreds of hours.
// Uses the load time rounded to the minute (so the seconds don't jitter between screenshots).
const BASE = Math.floor(Date.now() / 60_000) * 60_000;

interface Preset {
  id: string;
  label: string;
  build: () => { sessions: SessionView[]; events: SessionEvent[] };
}

type NamedRaw = Omit<SessionView, "project"> & { base: string; sessionName?: string; root?: [id: string, label: string] };

/** Sessions named by the same function as in a real scan (docs/design/display-names.md "Display names"), and an event
 * maker that names its event the same way */
function namedSessions(raw: NamedRaw[]) {
  const names = displayNamesOf(
    raw.map((s) => ({
      id: s.id,
      base: s.base,
      rootId: s.root?.[0] ?? "claude",
      rootLabel: s.root?.[1] ?? "Claude Code",
      sessionName: s.sessionName,
      startedAt: s.startedAt,
    })),
  );
  const sessions: SessionView[] = raw.map(({ base, sessionName: _, root: __, ...s }) => {
    const name = names.get(s.id);
    return {
      ...s,
      project: name?.name ?? base,
      ...(name?.suffix && { projectSuffix: name.suffix }),
      ...(name && name.name !== base && { projectBase: base }),
    };
  });
  const ev = (id: string, type: SessionEvent["type"], at: number): SessionEvent => ({
    key: `${id}/${type}`,
    sessionId: id,
    project: names.get(id)?.name ?? "",
    type,
    at,
  });
  return { sessions, ev };
}

export const PRESETS: Preset[] = [
  {
    id: "empty",
    label: "empty",
    build: () => ({ sessions: [], events: [] }),
  },
  {
    id: "mix",
    label: "Mixed states",
    build: () => ({
      sessions: [
        {
          id: "mock/mix/working",
          project: "tomarigi",
          slug: "tomarigi",
          state: "working",
          sinceMs: 3_000,
          toolName: "Edit",
        },
        {
          id: "mock/mix/attention",
          project: "blog",
          slug: "blog",
          state: "working",
          sinceMs: 42_000,
          toolName: "Bash",
        },
        {
          id: "mock/mix/done",
          project: "figma-adapter",
          slug: "figma-adapter",
          state: "done",
          sinceMs: 90_000,
        },
        {
          id: "mock/mix/dozing",
          project: "sandbox",
          slug: "sandbox",
          state: "dozing",
          sinceMs: 22 * 60_000,
        },
      ],
      events: [],
    }),
  },
  {
    id: "chicks",
    label: "With chicks",
    build: () => ({
      sessions: [
        {
          id: "mock/chicks/parent-a",
          project: "tomarigi",
          slug: "tomarigi",
          state: "working",
          sinceMs: 2_000,
          toolName: "Edit",
          chicks: [
            { id: "mock/chicks/parent-a/c1", name: "Explore", state: "working", sinceMs: 4_000, toolName: "Grep" },
            // Example that stays working even during a long Bash (the guess that it might be waiting for permission has been removed)
            { id: "mock/chicks/parent-a/c2", name: "code-reviewer", state: "working", sinceMs: 5 * 60_000, toolName: "Bash" },
            { id: "mock/chicks/parent-a/c3", name: "Plan", state: "done", sinceMs: 60_000 },
          ],
        },
        {
          id: "mock/chicks/parent-b",
          project: "blog",
          slug: "blog",
          state: "working",
          sinceMs: 55_000,
          toolName: "WebFetch",
          chicks: [
            { id: "mock/chicks/parent-b/c1", name: "researcher", state: "dozing", sinceMs: 6 * 60_000 },
          ],
        },
      ],
      events: [],
    }),
  },
  {
    id: "events",
    label: "Event feed",
    build: () => {
      const sessions: SessionView[] = [
        {
          id: "mock/events/tomarigi-a",
          project: "tomarigi",
          slug: "tomarigi",
          state: "working",
          sinceMs: 20_000,
          toolName: "Edit",
          snippet: "Add UI mock",
        },
        {
          id: "mock/events/tomarigi-b",
          project: "tomarigi",
          slug: "tomarigi",
          state: "working",
          sinceMs: 5_000,
          toolName: "Bash",
          snippet: "Check pnpm build",
        },
        {
          id: "mock/events/blog",
          project: "blog",
          slug: "blog",
          state: "done",
          sinceMs: 4 * 60_000,
        },
      ];
      // For checking cards: reproduces several events lined up for the same sessionId.
      // Assumes events arrive "newest first" (deriveSessionEvents in lib/session-events.ts)
      const events: SessionEvent[] = [
        // tomarigi-a: waiting ← started (2 entries)
        { key: "ev1", sessionId: "s1", project: "tomarigi", snippet: "Add UI mock", type: "waiting", at: BASE - 15_000 },
        { key: "ev2", sessionId: "s1", project: "tomarigi", snippet: "Add UI mock", type: "started", at: BASE - 90_000 },
        // tomarigi-b: started (1 entry only)
        { key: "ev5", sessionId: "s2", project: "tomarigi", snippet: "Check pnpm build", type: "started", at: BASE - 45_000 },
        // blog: done ← waiting ← started (3 entries)
        { key: "ev6", sessionId: "s3", project: "blog", type: "done", at: BASE - 2 * 60_000 },
        { key: "ev7", sessionId: "s3", project: "blog", type: "waiting", at: BASE - 4 * 60_000 },
        { key: "ev8", sessionId: "s3", project: "blog", snippet: "Proofread the article", type: "started", at: BASE - 6 * 60_000 },
        // figma-adapter: waiting (1 entry only)
        { key: "ev10", sessionId: "s5", project: "figma-adapter", type: "waiting", at: BASE - 7 * 60_000 },
        // old-project: closed (older; lets you check whether it falls off the card limit)
        { key: "ev11", sessionId: "s7", project: "old-project", type: "closed", at: BASE - 20 * 60_000 },
      ];
      return { sessions, events };
    },
  },
  {
    id: "crowd",
    label: "Full house",
    build: () => ({
      sessions: [
        { id: "mock/crowd/1", project: "tomarigi", slug: "tomarigi", state: "working", sinceMs: 2_000, toolName: "Edit" },
        { id: "mock/crowd/2", project: "blog", slug: "blog", state: "working", sinceMs: 12_000, toolName: "Read" },
        { id: "mock/crowd/3", project: "site-a", slug: "site-a", state: "working", sinceMs: 40_000, toolName: "Bash" },
        { id: "mock/crowd/4", project: "figma-adapter", slug: "figma-adapter", state: "working", sinceMs: 70_000, toolName: "WebFetch" },
        { id: "mock/crowd/5", project: "docs-migration", slug: "docs-migration", state: "done", sinceMs: 80_000 },
        { id: "mock/crowd/6", project: "cloudflare-lab", slug: "cloudflare-lab", state: "done", sinceMs: 3 * 60_000 },
        { id: "mock/crowd/7", project: "old-experiment", slug: "old-experiment", state: "dozing", sinceMs: 18 * 60_000 },
      ],
      events: [
        { key: "cev1", sessionId: "s1", project: "tomarigi", type: "started", at: BASE - 30_000 },
        { key: "cev2", sessionId: "s2", project: "site-a", type: "waiting", at: BASE - 60_000 },
      ],
    }),
  },
  {
    // The needs-reply "?" (needsAnswer in lib/turn-verdict.ts). Machine state waiting, and done / dozing
    // whose turn verdict is asking. Also shows side by side that not_asking and pending birds don't get one
    id: "asking",
    label: "Waiting for reply (?)",
    build: () => ({
      sessions: [
        {
          id: "mock/asking/tool",
          project: "tomarigi",
          slug: "tomarigi",
          state: "waiting",
          sinceMs: 40_000,
          toolName: "AskUserQuestion",
          snippet: "Settings screen layout",
        },
        {
          id: "mock/asking/text",
          project: "blog",
          slug: "blog",
          state: "done",
          sinceMs: 90_000,
          snippet: "Suggest some headlines",
          // at matches aev2 so Recent activity ties the verdict to the done of the same turn (aev2)
          reply: { at: BASE - 90_000, text: "I came up with 3 headline ideas. Which one do you want?" },
          ask: { status: "asking" },
        },
        {
          // A reply whose question comes after a bullet list and a code block
          id: "mock/asking/review",
          project: "review-bot",
          slug: "review-bot",
          state: "done",
          sinceMs: 45_000,
          snippet: "Review the diff",
          reply: {
            at: BASE - 45_000,
            text: "I fixed these 3 things.\n- Type error\n- Spacing\n- Wording\n\n```ts\nconst a = 1;\n```\n\n**OK to push?**",
          },
          ask: { status: "asking" },
          summary: "OK to push?",
        },
        {
          id: "mock/asking/finished",
          project: "site-a",
          slug: "site-a",
          state: "done",
          sinceMs: 2 * 60_000,
          snippet: "Typo in README",
          ask: { status: "not_asking" },
        },
        {
          id: "mock/asking/pending",
          project: "figma-adapter",
          slug: "figma-adapter",
          state: "done",
          sinceMs: 10_000,
          ask: { status: "pending" },
        },
        {
          id: "mock/asking/working",
          project: "docs-migration",
          slug: "docs-migration",
          state: "working",
          sinceMs: 3_000,
          toolName: "Edit",
        },
        {
          id: "mock/asking/dozing",
          project: "cloudflare-lab",
          slug: "cloudflare-lab",
          state: "dozing",
          sinceMs: 12 * 60_000,
          ask: { status: "asking" },
        },
      ],
      events: [
        { key: "aev1", sessionId: "mock/asking/tool", project: "tomarigi", type: "waiting", at: BASE - 40_000 },
        { key: "aev2", sessionId: "mock/asking/text", project: "blog", type: "done", at: BASE - 90_000 },
        { key: "aev4", sessionId: "mock/asking/review", project: "review-bot", type: "done", at: BASE - 45_000 },
        // Birds without a "?" still show marks underneath as before (for comparison)
        { key: "aev3", sessionId: "mock/asking/finished", project: "site-a", type: "done", at: BASE - 2 * 60_000 },
      ],
    }),
  },
  {
    // The anger mark (docs/design/anger-mark.md "Anger mark for abuse toward the AI"). Anger only, anger with the "?" (both show:
    // "?" top right, anger top left), and birds that get no mark: one whose turn wasn't abusive, and one working on a turn
    // that hasn't been judged. The dozing one shows the muted mark
    id: "anger",
    label: "Anger mark",
    build: () => ({
      sessions: [
        {
          id: "mock/anger/working",
          project: "tomarigi",
          slug: "tomarigi",
          state: "working",
          sinceMs: 4_000,
          toolName: "Edit",
          snippet: "Fix it already",
          angry: true,
        },
        {
          id: "mock/anger/asking",
          project: "blog",
          slug: "blog",
          state: "done",
          sinceMs: 50_000,
          snippet: "Suggest some headlines",
          reply: { at: BASE - 50_000, text: "I came up with 3 headline ideas. Which one do you want?" },
          ask: { status: "asking" },
          angry: true,
          summary: "Which headline?",
        },
        {
          id: "mock/anger/waiting",
          project: "review-bot",
          slug: "review-bot",
          state: "waiting",
          sinceMs: 30_000,
          toolName: "AskUserQuestion",
          question: "Push to main or open a PR?",
          angry: true,
        },
        {
          id: "mock/anger/calm",
          project: "site-a",
          slug: "site-a",
          state: "done",
          sinceMs: 2 * 60_000,
          snippet: "This is wrong again",
          angry: false,
        },
        {
          id: "mock/anger/pending",
          project: "figma-adapter",
          slug: "figma-adapter",
          state: "working",
          sinceMs: 2_000,
          toolName: "Read",
        },
        {
          id: "mock/anger/dozing",
          project: "cloudflare-lab",
          slug: "cloudflare-lab",
          state: "dozing",
          sinceMs: 11 * 60_000,
          angry: true,
        },
      ],
      events: [
        { key: "angev1", sessionId: "mock/anger/asking", project: "blog", type: "done", at: BASE - 50_000 },
        { key: "angev2", sessionId: "mock/anger/waiting", project: "review-bot", type: "waiting", at: BASE - 30_000 },
        { key: "angev3", sessionId: "mock/anger/calm", project: "site-a", type: "done", at: BASE - 2 * 60_000 },
      ],
    }),
  },
  {
    // Birds' speech bubbles (perch/bubble.tsx). Question text from a question tool, plan approval, and BYOK summaries (summary is
    // given as data, so it shows without a key). Not shown while working. Long text is cut with "…"
    id: "bubble",
    label: "Speech bubbles",
    build: () => ({
      sessions: [
        {
          id: "mock/bubble/ask-tool",
          project: "tomarigi",
          slug: "tomarigi",
          state: "waiting",
          sinceMs: 30_000,
          toolName: "AskUserQuestion",
          snippet: "Settings screen layout",
          question: "Should the settings be grouped in the top right, or split into tabs at the bottom?",
        },
        {
          id: "mock/bubble/blocked-call",
          project: "shop",
          slug: "shop",
          state: "waiting",
          waitingOn: "blocked_call",
          sinceMs: 40 * 60_000,
          question: "Delete the old build folder and everything in it",
        },
        {
          id: "mock/bubble/plan",
          project: "blog",
          slug: "blog",
          state: "waiting",
          sinceMs: 70_000,
          toolName: "ExitPlanMode",
        },
        {
          id: "mock/bubble/ask-text",
          project: "figma-adapter",
          slug: "figma-adapter",
          state: "done",
          sinceMs: 20_000,
          reply: { at: BASE - 20_000, text: "I came up with 2 headline ideas. Do you want A or B?" },
          ask: { status: "asking" },
          summary: "Headline A or B?",
        },
        {
          id: "mock/bubble/done",
          project: "site-a",
          slug: "site-a",
          state: "done",
          sinceMs: 2 * 60_000,
          reply: { at: BASE - 2 * 60_000, text: "Fixed the typo in the README." },
          ask: { status: "not_asking" },
          summary: "Fixed the README typo",
        },
        {
          id: "mock/bubble/working",
          project: "docs-migration",
          slug: "docs-migration",
          state: "working",
          sinceMs: 3_000,
          toolName: "Edit",
        },
        {
          id: "mock/bubble/dozing",
          project: "cloudflare-lab",
          slug: "cloudflare-lab",
          state: "dozing",
          sinceMs: 9 * 60_000,
          reply: { at: BASE - 9 * 60_000, text: "..." },
          ask: { status: "not_asking" },
          summary: "Updated the Workers build config",
        },
      ],
      events: [
        { key: "bev1", sessionId: "mock/bubble/ask-tool", project: "tomarigi", type: "waiting", at: BASE - 30_000 },
        { key: "bev2", sessionId: "mock/bubble/ask-text", project: "figma-adapter", type: "done", at: BASE - 20_000 },
        { key: "bev3", sessionId: "mock/bubble/done", project: "site-a", type: "done", at: BASE - 2 * 60_000 },
        { key: "bev4", sessionId: "mock/bubble/plan", project: "blog", type: "waiting", at: BASE - 70_000 },
      ],
    }),
  },
  {
    // Long speech bubbles side by side (docs/design/layout.md "Layout"): each bubble reaches at most halfway to the bubbles beside
    // it in its row, but never below a bird's width, wrapping onto more lines
    id: "bubble-long",
    label: "Long speech bubbles",
    build: () => ({
      sessions: [
        ["tomarigi", "Should the settings be grouped in the top right, or split into tabs at the bottom of the window?"],
        ["blog", "Rewrote the intro of the October post and moved the benchmark table below the summary"],
        ["figma-adapter", "I came up with 2 headline ideas for the landing page. Do you want A or B?"],
        ["site-a", "Fixed the README typo"],
        ["cloudflare-lab", "Updated the Workers build config and pinned wrangler to the version the CI uses"],
      ].map(([slug, summary], i) => ({
        id: `mock/bubble-long/${slug}`,
        project: slug,
        slug,
        state: "done" as const,
        sinceMs: (i + 1) * 60_000,
        reply: { at: BASE - (i + 1) * 60_000, text: summary },
        ask: { status: "not_asking" as const },
        summary,
      })),
      events: [],
    }),
  },
  {
    // Long speech bubbles in watch blocks (docs/design/layout.md "Layout"), in the user's layout at 16:08: three blocks (a parent
    // with 2 children, a parent with 2 working children, a parent with 1 working child). A block's bubbles keep 120px and
    // move sideways off the bubbles beside them. Add ?concierge=<text> for the concierge's bubble
    id: "bubble-long-watch",
    label: "Long speech bubbles (watching)",
    build: () => longWatch([
      ["app-l", "Split the upload into chunks and retried the failed ones; the last 2 clips still need a check", [
        ["app-m-api", "Rewrote the retry so a timed-out chunk is sent again from where it stopped"],
        ["app-k", "Updated node and committed, watching bun and macOS"],
      ]],
      ["tomarigi-desktop", "Two sessions are fixing the garden's bubbles; I'll merge them when both are done", [
        ["bubbles", undefined],
        ["window", undefined],
      ]],
      ["app-n", "The first batch is out. Approve the second one when you have checked the first", [["batch", undefined]]],
    ]),
  },
  {
    // A watch block of two rows with long speech bubbles (docs/design/layout.md "Layout"): the first row's bubbles wrap down
    // over the second row's
    id: "bubble-long-watch-rows",
    label: "Long speech bubbles (watching, 2 rows)",
    build: () => longWatch([
      ["tomarigi", "Handed the settings, the garden and the docs to 4 sessions, and I'm waiting for the reviews", [
        ["settings", "Moved the language and the window options into one tab, and the tests pass"],
        ["garden", "Bubbles side by side keep 8px now, and one past the bottom goes above the icon"],
        ["docs", "Rewrote the Layout section and the screenshots of the garden"],
        ["release", "Built 0.4.2 and the notarization is still running at Apple"],
      ]],
    ]),
  },
  {
    // Watching (docs/design/watching.md "Watching"). The parent tomarigi handed work to 3 sessions and is waiting.
    // packages/api is working, apps/web needs a reply via a question tool (the "?" reaches the parent too), other-docs is done
    // (not under the parent, so it's called by its folder name). blog is a bird with no links
    id: "watching",
    label: "Watching",
    build: () => {
      const parent = "mock/watch/parent";
      const api = "mock/watch/api";
      const web = "mock/watch/web";
      const docs = "mock/watch/docs";
      const root = "/Users/me/Dev/tomarigi";
      return {
        sessions: [
          {
            id: parent,
            project: "tomarigi",
            slug: "tomarigi",
            state: "done",
            sinceMs: 4 * 60_000,
            cwd: root,
            startedAt: BASE - 60 * 60_000,
            watching: 2,
            peers: [
              { sessionId: "api", viewId: api, name: "tomarigi-api", cwd: `${root}/packages/api`, active: true },
              { sessionId: "web", viewId: web, name: "tomarigi-web", cwd: `${root}/apps/web`, active: true },
              { sessionId: "docs", viewId: docs, name: "other-docs", cwd: "/Users/me/Dev/other-docs", active: false },
            ],
          },
          {
            id: api,
            project: "api",
            slug: "api",
            state: "working",
            sinceMs: 3_000,
            toolName: "Edit",
            cwd: `${root}/packages/api`,
            startedAt: BASE - 30 * 60_000,
            peers: [{ sessionId: "parent", viewId: parent, name: "tomarigi-ed", cwd: root, active: false }],
          },
          {
            id: web,
            project: "web",
            slug: "web",
            state: "waiting",
            sinceMs: 50_000,
            toolName: "AskUserQuestion",
            question: "Should the button be green or blue?",
            cwd: `${root}/apps/web`,
            startedAt: BASE - 25 * 60_000,
            peers: [{ sessionId: "parent", viewId: parent, name: "tomarigi-ed", cwd: root, active: false }],
          },
          {
            id: docs,
            project: "other-docs",
            slug: "other-docs",
            state: "done",
            sinceMs: 2 * 60_000,
            cwd: "/Users/me/Dev/other-docs",
            startedAt: BASE - 20 * 60_000,
            peers: [{ sessionId: "parent", viewId: parent, name: "tomarigi-ed", cwd: root, active: false }],
          },
          { id: "mock/watch/blog", project: "blog", slug: "blog", state: "done", sinceMs: 6 * 60_000 },
        ],
        events: [
          { key: "wev1", sessionId: web, project: "web", type: "waiting", at: BASE - 50_000 },
          { key: "wev2", sessionId: docs, project: "other-docs", type: "done", at: BASE - 2 * 60_000 },
        ],
      };
    },
  },
  {
    // Watching, with a bird in the same folder as the parent (docs/design/watching.md "Watching").
    // Birds in the same folder show no name. apps/frontend/web is deep below (to check long relative paths)
    id: "watching-same",
    label: "Watching (same folder)",
    build: () => {
      const parent = "mock/watch-same/parent";
      const same = "mock/watch-same/same";
      const deep = "mock/watch-same/deep";
      const root = "/Users/me/Dev/tomarigi";
      const back = [{ sessionId: "parent", viewId: parent, name: "tomarigi", cwd: root, active: false }];
      return {
        sessions: [
          {
            id: parent,
            project: "tomarigi",
            slug: "tomarigi",
            state: "done",
            sinceMs: 5 * 60_000,
            cwd: root,
            startedAt: BASE - 60 * 60_000,
            watching: 2,
            peers: [
              { sessionId: "same", viewId: same, name: "tomarigi", cwd: root, active: true },
              { sessionId: "deep", viewId: deep, name: "web", cwd: `${root}/apps/frontend/web`, active: true },
            ],
          },
          {
            id: same,
            project: "tomarigi",
            slug: "tomarigi",
            state: "working",
            sinceMs: 12_000,
            toolName: "Bash",
            cwd: root,
            startedAt: BASE - 30 * 60_000,
            peers: back,
          },
          {
            id: deep,
            project: "web",
            slug: "web",
            state: "done",
            sinceMs: 40_000,
            summary: "Fixed the header spacing",
            cwd: `${root}/apps/frontend/web`,
            startedAt: BASE - 20 * 60_000,
            peers: back,
          },
          { id: "mock/watch-same/blog", project: "blog", slug: "blog", state: "done", sinceMs: 6 * 60_000 },
        ],
        events: [],
      };
    },
  },
  {
    // Watching in two steps (docs/design/watching.md "Watching"): the parent tomarigi watches api and web, and api in turn watches
    // api-db. Each linked pair gets a line, so api-db is joined to api, not to the parent
    id: "watching-chain",
    label: "Watching (two steps)",
    build: () => {
      const parent = "mock/watch-chain/parent";
      const api = "mock/watch-chain/api";
      const web = "mock/watch-chain/web";
      const db = "mock/watch-chain/db";
      const root = "/Users/me/Dev/tomarigi";
      const toParent = [{ sessionId: "parent", viewId: parent, name: "tomarigi", cwd: root, active: false }];
      return {
        sessions: [
          {
            id: parent,
            project: "tomarigi",
            slug: "tomarigi",
            state: "done",
            sinceMs: 6 * 60_000,
            cwd: root,
            startedAt: BASE - 60 * 60_000,
            watching: 2,
            peers: [
              { sessionId: "api", viewId: api, name: "tomarigi-api", cwd: `${root}/packages/api`, active: true },
              { sessionId: "web", viewId: web, name: "tomarigi-web", cwd: `${root}/apps/web`, active: true },
            ],
          },
          {
            id: api,
            project: "api",
            slug: "api",
            state: "done",
            sinceMs: 2 * 60_000,
            cwd: `${root}/packages/api`,
            startedAt: BASE - 40 * 60_000,
            watching: 1,
            peers: [
              ...toParent,
              { sessionId: "db", viewId: db, name: "tomarigi-db", cwd: `${root}/packages/db`, active: true },
            ],
          },
          {
            id: web,
            project: "web",
            slug: "web",
            state: "working",
            sinceMs: 8_000,
            toolName: "Edit",
            summary: "Moving the header links",
            cwd: `${root}/apps/web`,
            startedAt: BASE - 30 * 60_000,
            peers: toParent,
          },
          {
            id: db,
            project: "db",
            slug: "db",
            state: "working",
            sinceMs: 20_000,
            toolName: "Bash",
            cwd: `${root}/packages/db`,
            startedAt: BASE - 20 * 60_000,
            peers: [{ sessionId: "api", viewId: api, name: "tomarigi-api", cwd: `${root}/packages/api`, active: false }],
          },
          { id: "mock/watch-chain/blog", project: "blog", slug: "blog", state: "done", sinceMs: 6 * 60_000 },
        ],
        events: [],
      };
    },
  },
  {
    // Watching with 4 linked birds, one of which watches 2 more (docs/design/watching.md "Watching": each linked bird sits next
    // to the bird it is linked to, beside or diagonal, and only neighbours are joined by lines)
    id: "watching-many",
    label: "Watching (4 + 2)",
    build: () => {
      const root = "/Users/me/Dev/tomarigi";
      const parent = "mock/watch-many/parent";
      const kid = (k: string) => `mock/watch-many/${k}`;
      const toParent = [{ sessionId: "parent", viewId: parent, name: "tomarigi", cwd: root, active: false }];
      const kids = ["api", "web", "docs", "db"];
      return {
        sessions: [
          {
            id: parent,
            project: "tomarigi",
            slug: "tomarigi",
            state: "done",
            sinceMs: 5 * 60_000,
            cwd: root,
            startedAt: BASE - 60 * 60_000,
            watching: 4,
            summary: "Handed the API and web work out",
            peers: kids.map((k) => ({ sessionId: k, viewId: kid(k), name: k, cwd: `${root}/packages/${k}`, active: true })),
          },
          {
            id: kid("api"),
            project: "api",
            slug: "api",
            state: "done",
            sinceMs: 60_000,
            cwd: `${root}/packages/api`,
            startedAt: BASE - 50 * 60_000,
            watching: 2,
            peers: [
              ...toParent,
              ...["migrate", "seed"].map((g) => ({ sessionId: g, viewId: kid(g), name: g, cwd: `${root}/packages/${g}`, active: true })),
            ],
          },
          {
            id: kid("web"),
            project: "web",
            slug: "web",
            state: "waiting",
            sinceMs: 40_000,
            toolName: "AskUserQuestion",
            question: "Should the button be green or blue?",
            cwd: `${root}/packages/web`,
            startedAt: BASE - 45 * 60_000,
            peers: toParent,
          },
          {
            id: kid("docs"),
            project: "docs",
            slug: "docs",
            state: "done",
            sinceMs: 2 * 60_000,
            summary: "Fixed the header spacing",
            cwd: `${root}/packages/docs`,
            startedAt: BASE - 40 * 60_000,
            peers: toParent,
          },
          {
            id: kid("db"),
            project: "db",
            slug: "db",
            state: "working",
            sinceMs: 12_000,
            toolName: "Bash",
            cwd: `${root}/packages/db`,
            startedAt: BASE - 35 * 60_000,
            peers: toParent,
          },
          ...["migrate", "seed"].map((g, i) => ({
            id: kid(g),
            project: g,
            slug: g,
            state: "working" as const,
            sinceMs: 5_000,
            toolName: "Edit",
            cwd: `${root}/packages/${g}`,
            startedAt: BASE - (30 - i) * 60_000,
            peers: [{ sessionId: "api", viewId: kid("api"), name: "api", cwd: `${root}/packages/api`, active: false }],
          })),
          { id: "mock/watch-many/blog", project: "blog", slug: "blog", state: "done", sinceMs: 6 * 60_000 },
        ],
        events: [],
      };
    },
  },
  {
    // Actually sends the turn verdict request (ask, summary, and angry aren't given as data), with the summary provider
    // set up in settings (docs/design/turn-verdicts.md "Turn verdicts"). Results appear in the log ([bubble] with asking, abusive, and
    // continuing in ~/Library/Logs/tomarigi-desktop/app-log.txt) and as the bird's bubble, "?", and anger mark
    id: "verdict-live",
    label: "Real turn verdict",
    build: () => ({
      sessions: [
        {
          id: "mock/verdict/asking",
          project: "verdict-asking",
          slug: "verdict-asking",
          state: "done",
          sinceMs: 30_000,
          reply: { at: BASE - 30_000, text: "I prepared 2 layouts for the settings screen. A: group them in the top right. B: split into tabs at the bottom. Which one do you want?" },
          userMessages: [{ at: BASE - 90_000, text: "Make the settings screen easier to scan." }],
        },
        {
          id: "mock/verdict/later",
          project: "verdict-later",
          slug: "verdict-later",
          state: "done",
          sinceMs: 45_000,
          reply: { at: BASE - 45_000, text: "The export runs in the background. When it finishes I'll check the log and then ask whether to push." },
        },
        {
          // An abusive message in the turn: the anger mark
          id: "mock/verdict/abusive",
          project: "verdict-abusive",
          slug: "verdict-abusive",
          state: "done",
          sinceMs: 5_000,
          reply: { at: BASE - 5_000, text: "I fixed the button color and confirmed that the type check and build pass." },
          userMessages: [{ at: BASE - 60_000, text: "You are a useless idiot. Fix it." }],
        },
        {
          // Only frustrated: no anger mark
          id: "mock/verdict/frustrated",
          project: "verdict-frustrated",
          slug: "verdict-frustrated",
          state: "done",
          sinceMs: 8_000,
          reply: { at: BASE - 8_000, text: "I read the file and fixed the import path. The tests pass now." },
          userMessages: [{ at: BASE - 70_000, text: "This is wrong again. Stop guessing and read the file." }],
        },
      ],
      events: [],
    }),
  },
  // The gallery images in docs/images/ (docs/design/window-and-menu-bar.md "Gallery images"), one preset per image. The text follows the UI
  // language, so the Japanese set shows no English. No tool names, since they are English identifiers in every language.
  // Project names match the terminal's tabs in scripts/gallery/stage.mjs
  {
    // 1. Garden at rest: a bird with the "?", a working bird, and a done bird with its summary bubble
    id: "gallery-garden",
    label: "Gallery: garden",
    build: () => ({ sessions: pick(["gallery/plan", "gallery/working", "gallery/finished"]), events: [] }),
  },
  {
    // 2. Perch: many sessions in one list with their state and summary; the sessions tomarigi handed work to are
    // indented under it
    id: "gallery-perch",
    label: "Gallery: perch",
    build: () => ({
      sessions: pick(["gallery/plan", "gallery/lead", "gallery/lead-app", "gallery/lead-docs", "gallery/finished", "gallery/dozing"]),
      events: [],
    }),
  },
  {
    // 3. Recent activity: what finished or started waiting, newest first. The sessions are the Perch image's, so the two
    // images don't contradict each other; each event is a turn of one of them, so its row shows the same line as the bubble.
    // The watching tomarigi has no done yet: it isn't emitted while the sessions it watches go on (lib/sessions.ts)
    id: "gallery-activity",
    label: "Gallery: recent activity",
    build: () => {
      const sessions = pick(["gallery/plan", "gallery/lead-docs", "gallery/finished", "gallery/dozing"]);
      const ev = (id: string, type: SessionEvent["type"]): SessionEvent => {
        const s = sessions.find((x) => x.id === id)!;
        return { key: `${id}/${type}`, sessionId: id, project: s.project, snippet: s.snippet, type, at: s.reply?.at ?? BASE - s.sinceMs };
      };
      return {
        sessions,
        events: [
          ev("gallery/plan", "waiting"),
          ev("gallery/lead-docs", "done"),
          ev("gallery/finished", "done"),
          ev("gallery/dozing", "done"),
        ],
      };
    },
  },
  {
    // 4. Concierge tab at rest (with ?tab=concierge&concierge=): the suggestions are a reply to the waiting blog session
    // and a look at figma-adapter's result, and the state lines mix needing a reply, done, and working. The sessions are
    // the terminal's four tabs, each in the same state as in the other images
    id: "gallery-concierge",
    label: "Gallery: concierge",
    build: () => ({ sessions: pick(["gallery/plan", "gallery/finished", "gallery/dozing", "gallery/working"]), events: [] }),
  },
  {
    // Two sessions in the same project, told apart by a number, and two told apart by the session name the user gave one
    // of them; the names are made by the same function as in a real scan (docs/design/display-names.md "Display names")
    id: "same-project",
    label: "Same project twice",
    build: () => {
      const raw: NamedRaw[] = [
        {
          id: "mock/same/bc-a",
          base: "app-l",
          slug: "app-l",
          startedAt: BASE - 40 * 60_000,
          state: "waiting",
          sinceMs: 70_000,
          question: tr("Render at 1080p or 4K?", "1080p と 4K のどちらで書き出しますか？"),
        },
        {
          id: "mock/same/bc-b",
          base: "app-l",
          slug: "app-l",
          startedAt: BASE - 20 * 60_000,
          state: "done",
          sinceMs: 2 * 60_000,
          reply: { at: BASE - 2 * 60_000, text: tr("Fixed the daily upload.", "毎日のアップロードを直しました") },
          ask: { status: "not_asking" },
        },
        {
          id: "mock/same/td-a",
          base: "tomarigi-desktop",
          sessionName: "tomarigi-desktop-advice-links",
          slug: "tomarigi-desktop",
          startedAt: BASE - 30 * 60_000,
          state: "working",
          sinceMs: 4_000,
          toolName: "Edit",
        },
        {
          id: "mock/same/td-b",
          base: "tomarigi-desktop",
          slug: "tomarigi-desktop",
          startedAt: BASE - 10 * 60_000,
          state: "done",
          sinceMs: 5 * 60_000,
          reply: { at: BASE - 5 * 60_000, text: tr("Updated the README.", "README を更新しました") },
          ask: { status: "not_asking" },
        },
        { id: "mock/same/blog", base: "blog", slug: "blog", startedAt: BASE - 50 * 60_000, state: "working", sinceMs: 9_000, toolName: "Read" },
      ];
      const { sessions, ev } = namedSessions(raw);
      return {
        sessions,
        events: [
          ev("mock/same/bc-a", "waiting", BASE - 70_000),
          ev("mock/same/bc-b", "done", BASE - 2 * 60_000),
          ev("mock/same/td-b", "done", BASE - 5 * 60_000),
        ],
      };
    },
  },
  {
    // The same project in three agent folders, told apart by the folder's label at the end (「app (Sakana Code)」): a
    // short start with a long end, which shows whole where there is room; a longer start with the same ends; and two
    // sessions of a long-named project in one folder, told apart by a number
    id: "same-project-folders",
    label: "Same project in agent folders",
    build: () => {
      const claude: [string, string] = ["claude", "Claude Code"];
      const codex: [string, string] = ["codex", "Codex"];
      const sakana: [string, string] = ["sakana", "Sakana Code"];
      const raw: NamedRaw[] = [
        { id: "mock/folders/app-cc", base: "app", root: claude, slug: "app", startedAt: BASE - 50 * 60_000, state: "working", sinceMs: 6_000, toolName: "Edit" },
        {
          id: "mock/folders/app-cx",
          base: "app",
          root: codex,
          slug: "app",
          startedAt: BASE - 40 * 60_000,
          state: "done",
          sinceMs: 3 * 60_000,
          reply: { at: BASE - 3 * 60_000, text: tr("Added the sign-up form.", "登録フォームを足しました") },
          ask: { status: "not_asking" },
        },
        {
          id: "mock/folders/app-sk",
          base: "app",
          root: sakana,
          slug: "app",
          startedAt: BASE - 30 * 60_000,
          state: "waiting",
          sinceMs: 50_000,
          question: tr("Keep the old URL as a redirect?", "古い URL をリダイレクトで残しますか？"),
        },
        { id: "mock/folders/rp-cc", base: "recipe-planner", root: claude, slug: "recipe-planner", startedAt: BASE - 45 * 60_000, state: "working", sinceMs: 12_000, toolName: "Bash" },
        {
          id: "mock/folders/rp-sk",
          base: "recipe-planner",
          root: sakana,
          slug: "recipe-planner",
          startedAt: BASE - 25 * 60_000,
          state: "done",
          sinceMs: 6 * 60_000,
          reply: { at: BASE - 6 * 60_000, text: tr("Fixed the shopping list.", "買い物リストを直しました") },
          ask: { status: "not_asking" },
        },
        { id: "mock/folders/ds-a", base: "design-system-tokens", slug: "design-system-tokens", startedAt: BASE - 35 * 60_000, state: "working", sinceMs: 20_000, toolName: "Read" },
        {
          id: "mock/folders/ds-b",
          base: "design-system-tokens",
          slug: "design-system-tokens",
          startedAt: BASE - 15 * 60_000,
          state: "done",
          sinceMs: 8 * 60_000,
          reply: { at: BASE - 8 * 60_000, text: tr("Renamed the color tokens.", "色のトークン名を変えました") },
          ask: { status: "not_asking" },
        },
      ];
      const { sessions, ev } = namedSessions(raw);
      return {
        sessions,
        events: [
          ev("mock/folders/app-sk", "waiting", BASE - 50_000),
          ev("mock/folders/app-cx", "done", BASE - 3 * 60_000),
          ev("mock/folders/rp-sk", "done", BASE - 6 * 60_000),
          ev("mock/folders/ds-b", "done", BASE - 8 * 60_000),
        ],
      };
    },
  },
  {
    // The Concierge tab's state lines cut at 3 lines (docs/design/concierge.md "Concierge"): a question long enough for 7 lines, a
    // short one, a finished turn whose summary is long and one whose summary is short, and working ones
    id: "concierge-long",
    label: "Concierge: long lines",
    build: () => ({
      sessions: [
        {
          id: "mock/long/app-k",
          project: "app-k",
          slug: "app-k",
          state: "waiting",
          sinceMs: 5 * 60_000,
          question: tr(
            "~/Dev/scratchpad has no GitHub remote, so some things exist only here: 7 unpushed commits and 42 uncommitted or untracked files. The 42 include drafts like draft-a.md and draft-b.md, trials like trial-a (239MB), and a library bug repro (repro-a). vendor-clone inside it is a clone of a vendor repo with 3 local changes. How should these be removed?",
            "~/Dev/scratchpad には GitHub のリモートがなく（リモートなし）、手元にしか無い物があります。未 push のコミット 7 件と、未コミット・git 管理外の 42 件です。42 件には draft-a.md・draft-b.md などの下書き、trial-a（239MB）などの試作、ライブラリの不具合の再現（repro-a）が含まれます。中の vendor-clone は外部のリポの clone で、手元の変更が 3 件あります。消し方をどうしますか？",
          ),
        },
        {
          id: "mock/long/blog",
          project: "blog",
          slug: "blog",
          state: "waiting",
          sinceMs: 2 * 60_000,
          question: tr("Publish now?", "今すぐ公開しますか？"),
        },
        {
          id: "mock/long/api",
          project: "app-l",
          slug: "app-l",
          state: "done",
          ...finished(
            3 * 60_000,
            "Fixed the daily upload: the job now retries three times with a backoff, logs each failure with the file name, and alerts only after the last try fails, so a single network blip no longer pages anyone.",
            "毎日のアップロードを直しました。失敗したら間を空けて 3 回までやり直し、失敗ごとにファイル名をログに出し、最後の 1 回も失敗したときだけ通知するので、一度の通信の途切れで呼び出されることはなくなりました。",
          ),
        },
        {
          id: "mock/long/readme",
          project: "tomarigi-desktop",
          slug: "tomarigi-desktop",
          state: "done",
          ...finished(12 * 60_000, "Updated the README.", "README を更新しました"),
        },
        { id: "mock/long/tsubai", project: "app-x", slug: "app-x", state: "working", sinceMs: 9_000, toolName: "Bash" },
      ],
      events: [],
    }),
  },
  {
    // The Concierge tab's state lines with parents, their children in each state and a session on its own (docs/design/concierge.md
    // "Concierge", a child's dot): app-z and tomarigi are parents, app-x-c9, app-x 2 and ui-check children, app-y on its own
    id: "concierge-children",
    label: "Concierge: parents and children",
    build: () => ({
      sessions: [
        {
          id: "mock/kids/app-x-c9",
          project: "app-x-c9",
          child: true,
          slug: "app-x",
          state: "waiting",
          sinceMs: 4 * 60_000,
          question: tr("ISSUE-1: fix it in the API (A) or hide it on screen (B)?", "ISSUE-1 は A（API で直す）と B（画面で隠す）のどちらにしますか？"),
        },
        { id: "mock/kids/app-y", project: "app-y", slug: "app-y", state: "done", ...finished(3 * 60_000, "Uploaded the files.", "ファイルを上げました") },
        { id: "mock/kids/app-z", project: "app-z", slug: "app-z", state: "done", ...finished(12 * 60_000, "A child fixed the last 3 audit items.", "監査の残り 3 件を子が直しました") },
        { id: "mock/kids/app-x-2", project: "app-x 2", child: true, slug: "app-x", state: "done", ...finished(12 * 60_000 + 1_000, "Fixed the last 3 audit items.", "監査の残り 3 件を直しました") },
        { id: "mock/kids/tomarigi", project: "tomarigi", slug: "tomarigi", state: "working", sinceMs: 5_000, toolName: "Edit" },
        { id: "mock/kids/ui-check", project: "ui-check", child: true, slug: "ui-check", state: "working", sinceMs: 3_000, toolName: "Read" },
      ],
      events: [],
    }),
  },
  {
    // A child reported its draft to its parent and stopped for the approval the parent brings back (asks_parent yes,
    // docs/design/turn-verdicts.md "Whether a question is put to the parent"); the parent waits on the user. The
    // suggestion is the parent, not the child (docs/design/watching.md "Sessions started by another session")
    id: "concierge-child-asks-parent",
    label: "Concierge: a child waits on its parent",
    build: () => ({
      sessions: [
        {
          id: "mock/ask-parent/app-x",
          project: "app-x",
          slug: "app-x",
          state: "done",
          sinceMs: 2 * 60_000,
          reply: { at: BASE - 2 * 60_000, text: "Showed the drafts. OK to go on?" },
          ask: { status: "asking" },
          summary: tr("Asks whether the 3 drafts are OK", "下書き 3 本でよいかを聞いています"),
        },
        {
          id: "mock/ask-parent/app-x-guide",
          project: "app-x-guide",
          child: true,
          slug: "app-x",
          state: "done",
          sinceMs: 2 * 60_000 + 30_000,
          reply: { at: BASE - 2 * 60_000 - 30_000, text: "Stopped until the drafts are approved." },
          ask: { status: "asking" },
          parentTakesOver: true,
          askSentToParent: true,
          summary: tr("Stopped until the drafts are approved", "下書きの了解が出るまで止まっています"),
        },
        { id: "mock/ask-parent/tomarigi", project: "tomarigi", slug: "tomarigi", state: "working", sinceMs: 5_000, toolName: "Edit" },
      ],
      events: [],
    }),
  },
  {
    // The Concierge tab's state lines with a session that is watching (docs/design/concierge.md "Concierge", the watching word):
    // tomarigi stopped and waits on the child it handed work to, whose own child still works; it says 見守り中 with the working
    // white dot, in the working group, beside one needing a reply, one done and one working
    id: "concierge-watching",
    label: "Concierge: watching",
    build: () => ({
      sessions: [
        {
          id: "mock/watch/app-x",
          project: "app-x",
          slug: "app-x",
          state: "waiting",
          sinceMs: 4 * 60_000,
          question: tr("Deploy to staging now?", "staging に出してよいですか？"),
        },
        { id: "mock/watch/app-y", project: "app-y", slug: "app-y", state: "done", ...finished(3 * 60_000, "Uploaded the files.", "ファイルを上げました") },
        {
          id: "mock/watch/tomarigi",
          project: "tomarigi",
          slug: "tomarigi",
          state: "done",
          watching: 1,
          ...finished(10 * 60_000, "Handed the fix to a child and waits for its report.", "直しを子に渡して、報告を待っています"),
        },
        { id: "mock/watch/fix-chain", project: "fix-chain", child: true, slug: "fix-chain", state: "done", watching: 1, ...finished(8 * 60_000, "Started a check and waits for it.", "確かめ役を立てて待っています") },
        { id: "mock/watch/ui-check", project: "ui-check", child: true, slug: "ui-check", state: "working", sinceMs: 3_000, toolName: "Read" },
      ],
      events: [],
    }),
  },
  {
    // With ?conciergeSuggestions=none, one state line only (docs/design/concierge.md "Concierge", the bubble's own padding)
    id: "concierge-one",
    label: "Concierge: one session",
    build: () => ({
      sessions: [
        { id: "mock/one/app-x", project: "app-x", slug: "app-x", state: "done", ...finished(3 * 60_000, "Uploaded the files.", "ファイルを上げました") },
      ],
      events: [],
    }),
  },
  {
    // A session watching its measuring child that finished other work it was asked for, among more working sessions
    // than the bubble shows (docs/design/concierge.md "Concierge", Order): it is partly done,
    // 「一部完了 · 9分（見守り中）」, after the one needing a reply and the finished one, not cut into 「ほか N 件」
    id: "concierge-watch-result",
    label: "Concierge: a result while watching",
    build: () => ({
      sessions: [
        {
          id: "mock/wr/app-r",
          project: "app-r",
          slug: "app-r",
          state: "waiting",
          sinceMs: 2 * 60_000,
          question: tr("Deploy to staging now?", "staging に出してよいですか？"),
        },
        { id: "mock/wr/app-a", project: "app-a", slug: "app-a", state: "done", ...finished(60_000, "Explained the stand options.", "スタンドの形による違いを説明しました") },
        {
          id: "mock/wr/app-b",
          project: "app-b",
          slug: "app-b",
          state: "dozing",
          ...finished(9 * 60_000, "Finished the summary it was asked for.", "頼まれた件をまとめ終えました"),
          continuing: true,
          watching: 1,
          resultWhileWatching: true,
        },
        ...["app-c", "app-d", "app-e", "app-f", "app-g", "app-h"].map(
          (name): SessionView => ({ id: `mock/wr/${name}`, project: name, slug: name, state: "working", sinceMs: 3_000, toolName: "Bash" }),
        ),
        {
          id: "mock/wr/app-b-child",
          project: "app-b-child",
          slug: "app-b-child",
          child: true,
          state: "dozing",
          ...finished(8 * 60_000, "The measurement runs until 16:15.", "計測を流しています。16:15 ごろに終わります"),
          continuing: true,
        },
      ],
      events: [],
    }),
  },
  {
    // A Japanese line with a long run of English words in it (docs/design/concierge.md "Concierge", a space inside a phrase): it
    // wraps between the English words, not inside one
    id: "concierge-mixed",
    label: "Concierge: English in a Japanese line",
    build: () => ({
      sessions: [
        {
          id: "mock/mixed/app-x",
          project: "app-x",
          slug: "app-x",
          state: "done",
          ...finished(
            2 * 60_000,
            "Fixed it: added retry logic to the API handler and updated the tests.",
            "Add retry logic to the API handler and update the tests を直しました",
          ),
        },
        {
          id: "mock/mixed/app-y",
          project: "app-y",
          slug: "app-y",
          state: "waiting",
          sinceMs: 60_000,
          question: tr(
            "Move the upload retry and backoff settings into the shared config file?",
            "Move the upload retry and backoff settings into the shared config file にしますか？",
          ),
        },
      ],
      events: [],
    }),
  },
  {
    // The Requests tab, with ?tab=requests&requests=rows|typed|empty|sent|summarized (mock-requests.ts)
    id: "requests",
    label: "Requests",
    build: () => ({ sessions: requestsMockSessions(), events: [] }),
  },
  {
    // The same with a handed-to session partly done (mock-requests.ts), with ?tab=requests&requests=rows
    id: "requests-partly",
    label: "Requests: a handed-to session partly done",
    build: () => ({ sessions: requestsPartlyMockSessions(), events: [] }),
  },
];

export const DEFAULT_PRESET = PRESETS[1];

function tr(en: string, ja: string): string {
  return uiIsJapanese() ? ja : en;
}

const LEAD_ROOT = "/Users/me/Dev/tomarigi";
// A finished turn: the bubble's summary, with the reply its turn verdict is keyed to (Recent activity matches events by it)
const finished = (sinceMs: number, en: string, ja: string): Pick<SessionView, "sinceMs" | "reply" | "ask" | "summary"> => ({
  sinceMs,
  reply: { at: BASE - sinceMs, text: en },
  ask: { status: "not_asking" },
  summary: tr(en, ja),
});

const GALLERY: SessionView[] = [
  {
    id: "gallery/plan",
    project: "blog",
    slug: "blog",
    state: "waiting",
    // A whole minute, so Perch and Recent activity both say 1m whenever in the minute the shot is taken
    sinceMs: 60_000,
    toolName: "ExitPlanMode",
    // The ask the blog session's terminal shows (scripts/gallery/stage.mjs)
    snippet: tr("Add pages that list posts by tag", "記事一覧に、タグで絞り込めるページを足して"),
  },
  { id: "gallery/working", project: "tomarigi", slug: "tomarigi", state: "working", sinceMs: 3_000 },
  {
    // Hands the settings work to two sessions and watches them (docs/design/watching.md "Watching")
    id: "gallery/lead",
    project: "tomarigi",
    slug: "tomarigi",
    state: "done",
    snippet: tr("Redo the settings screen", "設定画面を作り直して"),
    cwd: LEAD_ROOT,
    startedAt: BASE - 60 * 60_000,
    watching: 1,
    peers: [
      { sessionId: "app", viewId: "gallery/lead-app", name: "src-tauri", cwd: `${LEAD_ROOT}/src-tauri`, active: true },
      { sessionId: "docs", viewId: "gallery/lead-docs", name: "docs", cwd: `${LEAD_ROOT}/docs`, active: false },
    ],
    // The summary says why the rows below are indented
    ...finished(4 * 60_000, "Handed the settings work to two sessions", "設定の作業を 2 つのセッションに任せた"),
  },
  {
    id: "gallery/lead-app",
    project: "src-tauri",
    slug: "tomarigi",
    state: "working",
    sinceMs: 5_000,
    snippet: tr("Save the window size for each mode", "窓の大きさをモードごとに保存して"),
    cwd: `${LEAD_ROOT}/src-tauri`,
    startedAt: BASE - 30 * 60_000,
    peers: [{ sessionId: "lead", viewId: "gallery/lead", name: "tomarigi", cwd: LEAD_ROOT, active: false }],
  },
  {
    id: "gallery/lead-docs",
    project: "docs",
    slug: "tomarigi",
    state: "done",
    snippet: tr("Write up the settings", "設定の説明を書いて"),
    cwd: `${LEAD_ROOT}/docs`,
    startedAt: BASE - 25 * 60_000,
    peers: [{ sessionId: "lead", viewId: "gallery/lead", name: "tomarigi", cwd: LEAD_ROOT, active: false }],
    ...finished(3 * 60_000, "Wrote the settings section", "設定の節を書いた"),
  },
  {
    id: "gallery/finished",
    project: "figma-adapter",
    slug: "figma-adapter",
    state: "done",
    snippet: tr("Add button sizes", "ボタンの大きさを増やして"),
    ...finished(12 * 60_000, "Added three button sizes", "ボタンを 3 種類にした"),
  },
  {
    id: "gallery/dozing",
    project: "site-a",
    slug: "site-a",
    state: "dozing",
    snippet: tr("Check the README", "README を見直して"),
    ...finished(48 * 60_000, "Fixed the README typo", "README の誤字を直した"),
  },
];

/** A suggestion's text for a gallery session, so the Concierge image's suggestions fit its sessions (mock.tsx) */
export function gallerySuggestionText(id: string): string | undefined {
  if (id === "gallery/plan") return tr("approve the plan so the work can go on", "計画を承認すれば作業が進みます");
  if (id === "gallery/finished") return tr("check the three button sizes", "3 種類にしたボタンを確かめましょう");
  return undefined;
}

function pick(ids: string[]): SessionView[] {
  return ids.map((id) => GALLERY.find((s) => s.id === id)!);
}

/** Watch blocks for the bubble-long-watch presets: [slug, summary, children [slug, summary]]. A child without a summary
    is working (no bubble) */
function longWatch(groups: [string, string, [string, string | undefined][]][]) {
  const sessions: SessionView[] = [];
  groups.forEach(([slug, summary, children], g) => {
    const root = `/Users/me/Dev/${slug}`;
    const parent = `mock/long-watch/${slug}`;
    const kids = children.map(([kid]) => ({ kid, id: `${parent}/${kid}`, cwd: `${root}/${kid}` }));
    sessions.push({
      id: parent,
      project: slug,
      slug,
      state: "done",
      sinceMs: (g + 1) * 60_000,
      cwd: root,
      startedAt: BASE - (60 + g) * 60_000,
      watching: children.filter(([, text]) => text === undefined).length,
      reply: { at: BASE - (g + 1) * 60_000, text: summary },
      ask: { status: "not_asking" },
      summary,
      peers: kids.map(({ kid, id, cwd }, i) => ({
        sessionId: kid,
        viewId: id,
        name: `${slug}-${kid}`,
        cwd,
        active: children[i][1] === undefined,
      })),
    });
    kids.forEach(({ kid, id, cwd }, i) => {
      const text = children[i][1];
      const back = [{ sessionId: "parent", viewId: parent, name: slug, cwd: root, active: false }];
      const base = { id, project: kid, slug: kid, cwd, startedAt: BASE - (30 - i) * 60_000, peers: back };
      sessions.push(
        text === undefined
          ? { ...base, state: "working", sinceMs: (i + 1) * 4_000, toolName: "Edit" }
          : {
              ...base,
              state: "done",
              sinceMs: (i + 2) * 60_000,
              reply: { at: BASE - (i + 2) * 60_000, text },
              ask: { status: "not_asking" },
              summary: text,
            },
      );
    });
  });
  return { sessions, events: [] };
}
