// Jumping to a session's pane from a row (perch/focus.ts): the Perch rows, event cards and the concierge's line take a
// click only; the Requests tab's rows and their handed-to sessions are also buttons to the keyboard
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { initI18n } from "../src/lib/i18n.ts";
import { focusProps } from "../src/perch/focus.ts";
import { RequestsTab } from "../src/perch/requests-tab.tsx";
import type { ShownRequest } from "../src/lib/requests.ts";

const key = (k: string, onSelf = true) => {
  const el = {};
  let prevented = false;
  return { e: { key: k, target: onSelf ? el : {}, currentTarget: el, preventDefault: () => (prevented = true) }, prevented: () => prevented };
};

describe("focusProps", () => {
  test("a session that can't be jumped to gets nothing", () => {
    expect(focusProps("a", () => {}, () => false)).toEqual({});
    expect(focusProps("a", undefined, () => true)).toEqual({});
    expect(focusProps("a", () => {}, () => false, { keyboard: true })).toEqual({});
  });

  test("a click only, as before, unless asked for the keyboard", () => {
    const jumped: string[] = [];
    const p = focusProps("a", (id) => jumped.push(id), () => true);
    expect(Object.keys(p).sort()).toEqual(["className", "onClick"]);
    expect(p.className).toBe("focusable");
    p.onClick!();
    expect(jumped).toEqual(["a"]);
  });

  test("with the keyboard: a button that jumps on Enter or Space on itself, not on a key in a control inside", () => {
    const jumped: string[] = [];
    const p = focusProps("a", (id) => jumped.push(id), () => true, { keyboard: true });
    expect(p).toMatchObject({ className: "focusable", role: "button", tabIndex: 0 });
    const enter = key("Enter");
    p.onKeyDown!(enter.e);
    expect(enter.prevented()).toBe(true);
    p.onKeyDown!(key(" ").e);
    const inside = key("Enter", false);
    p.onKeyDown!(inside.e);
    expect(inside.prevented()).toBe(false);
    p.onKeyDown!(key("a").e);
    expect(jumped).toEqual(["a", "a"]);
  });
});

// The English dictionary for this file only (the state words, which the dots go with), then an empty one
const EN = JSON.parse(readFileSync(new URL("../public/_locales/en/messages.json", import.meta.url), "utf8"));
const g = globalThis as Record<string, unknown>;
const saved = { fetch: g.fetch, navigator: g.navigator, document: g.document };
const load = async (dict: object) => {
  g.fetch = async () => ({ ok: true, json: async () => dict });
  await initI18n();
};

describe("the Requests tab's rows", () => {
  let html = "";
  beforeAll(async () => {
    Object.defineProperty(globalThis, "navigator", { value: { language: "en" }, configurable: true, writable: true });
    g.document = { documentElement: {} };
    await load(EN);
    html = render();
  });
  afterAll(async () => {
    await load({});
    g.fetch = saved.fetch;
    Object.defineProperty(globalThis, "navigator", { value: saved.navigator, configurable: true, writable: true });
    g.document = saved.document;
  });

  const shown: ShownRequest = {
    row: { id: "r", viewId: "v1", session: "app", text: "fix it", ai: "open", at: 1, links: [] },
    status: "going",
    ended: false,
    links: [
      { viewId: "v2", name: "worker", status: "working" },
      { viewId: "v3", name: "gone", status: "ended" },
    ],
  };
  const render = () => renderToStaticMarkup(
    <RequestsTab
      requests={[shown]}
      hasProvider
      onOpenAiSettings={() => {}}
      onFocus={() => {}}
      canFocus={(id) => id !== "v3"}
      onMarkDone={() => {}}
      onRemove={() => {}}
    />,
  );

  test("a row and a handed-to session that can be jumped to are focusable buttons; an ended one is neither", () => {
    expect(html).toContain('<li class="request focusable" role="button" tabindex="0" data-status="going">');
    expect(html).toContain('<li class="request-link focusable" role="button" tabindex="0">');
    expect(html).toContain('<li class="request-link">');
  });

  test("the working dots are decoration", () => {
    expect(html.match(/<span class="live-dots" aria-hidden="true">/g)?.length).toBe(2);
  });
});
