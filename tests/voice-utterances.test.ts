// What the voice queues for each readout: the display name, then the body, as two utterances, and no utterance for a
// text that is empty after sanitizing (docs/design/concierge.md "Readout in the Concierge tab")
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { initI18n } from "../src/lib/i18n.ts";
import { closeRequestText } from "../src/lib/close-requests.ts";
import { closeRequestSpeech } from "../src/lib/report-readout.ts";
import { isReadAloudType, speakDoneEvent, speakEvent, speakSuggestions } from "../src/lib/voice.ts";
import type { SessionEvent } from "../src/lib/session-types.ts";

const g = globalThis as Record<string, unknown>;
const spoken: string[] = [];

beforeEach(() => {
  g.location = { search: "" };
  g.speechSynthesis = { speak: (u: { text: string }) => spoken.push(u.text), cancel: () => {} };
  g.SpeechSynthesisUtterance = class {
    lang = "";
    volume = 1;
    constructor(public text: string) {}
  };
});

afterEach(() => {
  spoken.length = 0;
  delete g.location;
  delete g.speechSynthesis;
  delete g.SpeechSynthesisUtterance;
});

function event(over: Partial<SessionEvent>): SessionEvent {
  return { type: "done", project: "app", ...over } as SessionEvent;
}

describe("isReadAloudType", () => {
  test("done and needs reply are read, started and closed are not", () => {
    expect(["done", "waiting", "started", "closed"].map((t) => isReadAloudType(t as SessionEvent["type"]))).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });
});

describe("speakSuggestions", () => {
  test("reads each suggestion as its name, then its text, in the order given", () => {
    speakSuggestions([
      { name: "app", text: "Review the diff" },
      { name: "site", text: "Answer the question" },
    ]);
    expect(spoken).toEqual(["app", "Review the diff", "site", "Answer the question"]);
  });

  test("a text that is empty after sanitizing is not queued", () => {
    speakSuggestions([{ name: "app", text: "``" }]);
    expect(spoken).toEqual(["app"]);
  });
});

describe("speakEvent done", () => {
  test("reads the project name, then the snippet", () => {
    speakEvent(event({ snippet: "fix the bug" }));
    expect(spoken).toEqual(["app", "fix the bug"]);
  });

  test("a project name that is empty after sanitizing is not queued", () => {
    speakEvent(event({ project: "…", snippet: "fix the bug" }));
    expect(spoken).toEqual(["fix the bug"]);
  });
});

describe("speakDoneEvent with the agent's own note (a ChatGPT dot's done)", () => {
  test("reads the name, then the note as it is, without asking any AI provider", async () => {
    await speakDoneEvent(event({ project: "ChatGPT dot", assistantText: "Build fixed and tests pass", replyAsIs: true }), () => true);
    expect(spoken).toEqual(["ChatGPT dot", "Build fixed and tests pass"]);
  });
});

describe("closeRequestSpeech", () => {
  // A dictionary of the one line for this test, then an empty one, as before
  const saved = { fetch: g.fetch, navigator: g.navigator, document: g.document };
  const load = async (dict: object) => {
    g.fetch = async () => ({ ok: true, json: async () => dict });
    await initI18n();
  };
  beforeAll(async () => {
    Object.defineProperty(globalThis, "navigator", { value: { language: "en" }, configurable: true, writable: true });
    g.document = { documentElement: {} };
    const named = (message: string) => ({ message, placeholders: { name: { content: "$1" } } });
    await load({
      closeRequestNotYet: { message: "$NAME$ not yet: $REASON$.", placeholders: { name: { content: "$1" }, reason: { content: "$2" } } },
      closeRequestClosable: named("$NAME$ ok, close it from its pane"),
      closeRequestClosableLink: named("$NAME$ ok, click to go"),
    });
  });
  afterAll(async () => {
    await load({});
    g.fetch = saved.fetch;
    Object.defineProperty(globalThis, "navigator", { value: saved.navigator, configurable: true, writable: true });
    g.document = saved.document;
  });
  test("the session's reason is cleaned as any other text read: no backquotes, emphasis or cut mark", () => {
    const text = closeRequestSpeech({ state: "not-yet", name: "app", reason: "**the `dev` server** runs, tests unfinish…" });
    expect(text).not.toMatch(/[`*…]/);
    expect(text).toContain("the dev server runs, tests");
    expect(text).not.toContain("unfinish");
  });
  test("closable says a click goes to the pane only on a line that is a link; the readout says to close it there", () => {
    expect(closeRequestText({ state: "closable" }, "app", true)).toBe("app ok, click to go");
    expect(closeRequestText({ state: "closable" }, "app", false)).toBe("app ok, close it from its pane");
    expect(closeRequestSpeech({ state: "closable", name: "app" })).toBe("app ok, close it from its pane");
  });
});
