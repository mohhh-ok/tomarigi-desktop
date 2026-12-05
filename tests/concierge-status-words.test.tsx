// The concierge's state words are the birds' state words (docs/design/concierge.md "Concierge"): the same keys, so they read the
// same in every language. A dictionary whose every message is its own key (with the first substitution in []) is
// loaded for this file only, then an empty one, so the other files still render t() empty
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { initI18n } from "../src/lib/i18n.ts";
import type { ShownSuggestion, StatusLine } from "../src/lib/concierge-status.ts";
import type { SessionView } from "../src/lib/sessions.ts";
import { stateLabel } from "../src/perch/bird-glyph.tsx";
import { ConciergeStatusReport } from "../src/perch/concierge-status-report.tsx";
import { RequestsTab } from "../src/perch/requests-tab.tsx";
import { requestState } from "../src/lib/requests.ts";
import { requestsMockSeed, requestsPartlyMockSessions } from "../src/perch/mock-requests.ts";

const KEY_DICT = new Proxy(
  {},
  { get: (_, key) => ({ message: `${String(key)}[$1$]`, placeholders: { "1": { content: "$1" } } }) },
);
const g = globalThis as Record<string, unknown>;
const saved = { fetch: g.fetch, navigator: g.navigator, document: g.document };
const load = async (dict: object) => {
  g.fetch = async () => ({ ok: true, json: async () => dict });
  await initI18n();
};

beforeAll(async () => {
  Object.defineProperty(globalThis, "navigator", { value: { language: "en" }, configurable: true, writable: true });
  g.document = { documentElement: {} };
  await load(KEY_DICT);
});
afterAll(async () => {
  await load({});
  g.fetch = saved.fetch;
  Object.defineProperty(globalThis, "navigator", { value: saved.navigator, configurable: true, writable: true });
  g.document = saved.document;
});

const view = (id: string, state: SessionView["state"]): SessionView => ({ id, project: id, slug: id, state, sinceMs: 1000 });
const render = (lines: StatusLine[], suggestions: ShownSuggestion[] = [], sessions: SessionView[] = []) =>
  renderToStaticMarkup(
    <ConciergeStatusReport lines={lines} more={0} suggestions={suggestions} sessions={sessions} canJump={() => false} />,
  );
const suggestion = (status: ShownSuggestion["status"]): ShownSuggestion => ({
  sessionId: "blog",
  kind: "reply",
  text: "it has waited longest",
  name: "blog",
  status,
});

describe("the state words", () => {
  test("a state line says needs reply, done and working with the birds' words", () => {
    const html = render([
      { sessionId: "blog", name: "blog", text: "Publish now?", status: "reply" },
      { sessionId: "api", name: "api", text: "Fixed the links", status: "done" },
      { sessionId: "web", name: "web", status: "working" },
    ]);
    expect(html).toContain('data-status="reply"> birdWaitingLabel[]</span>');
    expect(html).toContain('data-status="done"> eventDoneLabel[]</span>');
    expect(html).toContain('data-status="working"> birdWorkingLabel[]</span>');
  });

  test("a finished line has the time since it finished after the done word, with the bird's keys; the others have none", () => {
    const html = render([
      { sessionId: "blog", name: "blog", text: "Publish now?", status: "reply" },
      { sessionId: "api", name: "api", text: "Fixed the links", status: "done", sinceMs: 12 * 60_000 },
      { sessionId: "web", name: "web", status: "working" },
    ]);
    // In the state's own nowrap part, so it wraps with the word and is never cut off on its own
    expect(html).toContain('eventDoneLabel[]\u00a0· sinceMinutes[12]</span>');
    expect(html).toContain('data-status="reply"> birdWaitingLabel[]</span>');
    expect(html).toContain('data-status="working"> birdWorkingLabel[]</span>');
    expect(html.match(/sinceMinutes|sinceSeconds|sinceHoursMinutes/g)).toHaveLength(1);
  });

  test("a suggestion whose session changed says its state now with the same words", () => {
    expect(render([], [suggestion("done")], [view("blog", "waiting")])).toContain("conciergeSummaryNow[birdWaitingLabel[]]");
    expect(render([], [suggestion("reply")], [view("blog", "done")])).toContain("conciergeSummaryNow[eventDoneLabel[]]");
    expect(render([], [suggestion("reply")], [view("blog", "working")])).toContain("conciergeSummaryNow[birdWorkingLabel[]]");
    expect(render([], [suggestion("reply")], [])).toContain("conciergeSummaryGone[]");
  });
});

describe("one word picker for the bird and the concierge", () => {
  test("every status with and without watching says the word it said before", () => {
    const want = { reply: "birdWaitingLabel[]", done: "eventDoneLabel[]", working: "birdWorkingLabel[]" } as const;
    for (const status of ["reply", "working"] as const) {
      for (const watching of [undefined, true] as const) {
        const html = render([{ sessionId: "s", name: "s", status, ...(watching && { watching }) }]);
        const word = !watching ? want[status] : "birdWatchingLabel[]";
        expect(html).toContain(`data-status="${status}"> ${word}</span>`);
      }
    }
    expect(render([{ sessionId: "s", name: "s", status: "done" }])).toContain(`data-status="done"> eventDoneLabel[]</span>`);
  });

  test("a partly done line: its own word, its time, then the watching word in parentheses", () => {
    const html = render([{ sessionId: "s", name: "s", status: "result", sinceMs: 60_000, watching: true }]);
    expect(html).toMatch(/data-status="result"> conciergeSummaryResult\[\][^<]*·[^<]*conciergeSummaryAlsoWatching\[birdWatchingLabel\[\]\]<\/span>/);
    expect(html).not.toContain("eventDoneLabel");
  });

  test("a done line has no parentheses, with its time", () => {
    const html = render([{ sessionId: "s", name: "s", status: "done", sinceMs: 60_000 }]);
    expect(html).toMatch(/data-status="done"> eventDoneLabel\[\][^<]*·[^<]*<\/span>/);
    expect(html).not.toContain("conciergeSummaryAlsoWatching");
  });

  test("a suggestion whose session became partly done says the same word", () => {
    const partly: SessionView = { ...view("blog", "dozing"), continuing: true, watching: 1, resultWhileWatching: true };
    expect(render([], [suggestion("reply")], [partly])).toContain("conciergeSummaryNow[conciergeSummaryResult[]]");
  });

  test("the word in ja and en", async () => {
    const word = async (lang: string) =>
      (await Bun.file(`${import.meta.dir}/../public/_locales/${lang}/messages.json`).json()).conciergeSummaryResult.message;
    expect(await word("ja")).toBe("一部完了");
    expect(await word("en")).toBe("partly done");
  });

  test("a bird: asking says the needs-reply word over watching, watching over its state", () => {
    const want = { working: "birdWorkingLabel[]", waiting: "birdWaitingLabel[]", done: "eventDoneLabel[]", dozing: "birdDozingLabel[]" } as const;
    for (const state of ["working", "waiting", "done", "dozing"] as const) {
      expect(stateLabel(state, true, true)).toBe("birdWaitingLabel[]");
      expect(stateLabel(state, true)).toBe("birdWaitingLabel[]");
      expect(stateLabel(state, false, true)).toBe("birdWatchingLabel[]");
      expect(stateLabel(state, false)).toBe(want[state]);
    }
  });
});

describe("the Requests tab says partly done for a handed-to session, not done", () => {
  test("its link's word", () => {
    const html = renderToStaticMarkup(
      <RequestsTab
        requests={[
          {
            row: { id: "r", viewId: "v", session: "app", ai: "open", at: 1, text: "Rebuild the settings screen", links: [] },
            status: "going",
            ended: false,
            links: [
              { viewId: "p", name: "partly", status: "result" },
              { viewId: "d", name: "whole", status: "done" },
            ],
          },
        ]}
        hasProvider
        onOpenAiSettings={() => {}}
        onFocus={() => {}}
        canFocus={() => true}
        onMarkDone={() => {}}
        onRemove={() => {}}
      />,
    );
    expect(html).toContain("conciergeSummaryResult[]");
    expect(html).toContain("eventDoneLabel[]");
  });

  test("the mock's requests-partly: the settings row's handed-to ui-check is partly done, the row still going", () => {
    const seed = requestsMockSeed("rows")!;
    const views = new Map(requestsPartlyMockSessions().map((v) => [v.id, v]));
    const shown = requestState(seed.rows.find((r) => r.id === "r2")!, views, new Set(), seed.seenUntil);
    expect(shown.links.map((l) => [l.name, l.status])).toEqual([
      ["settings-ui", "working"],
      ["ui-check", "result"],
    ]);
    expect(shown.status).toBe("going");
  });
});
