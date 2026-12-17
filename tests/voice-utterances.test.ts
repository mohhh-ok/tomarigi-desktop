// What the voice queues for each readout: the display name, then the body, as two utterances, and no utterance for a
// text that is empty after sanitizing (docs/design/concierge.md "Readout in the Concierge tab")
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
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
