// Which Garden birds have a speech bubble (birdBubble): the order of the bubbles, the room kept for them and the
// drawing all go by it, so they agree on every bird
import { expect, test } from "bun:test";
import { birdBubble } from "../src/perch/bubble.tsx";
import type { SessionView } from "../src/lib/sessions.ts";

const bird = (fields: Partial<SessionView>) => ({ id: "a", project: "p", slug: "a", sinceMs: 0, ...fields }) as SessionView;

test.each([
  ["a stopped bird's summary", bird({ state: "done", summary: "Done" }), undefined, { text: "Done" }],
  ["a waiting bird's question", bird({ state: "waiting", question: "Publish?" }), undefined, { text: "Publish?" }],
  ["a working bird", bird({ state: "working", summary: "Done" }), undefined, undefined],
  ["a stopped bird without a summary provider", bird({ state: "done" }), undefined, undefined],
  // It would draw an empty box
  ["an empty summary", bird({ state: "done", summary: "" }), undefined, undefined],
] as const)("%s", (_, session, content, want) => {
  expect(birdBubble(session, content)).toEqual(want);
});

test("the concierge's report lines are a bubble without a text", () => {
  const lines = <b>lines</b>;
  expect(birdBubble(bird({ state: "done" }), lines)).toEqual({ text: "", content: lines });
  expect(birdBubble(bird({ state: "done", summary: "" }), lines)).toEqual({ text: "", content: lines });
});
