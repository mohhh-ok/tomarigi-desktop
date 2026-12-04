// A parent that watches a child still running in the background and ends its own turn with a question to the user:
// the user's turn, whatever the child does (docs/design/concierge.md "Concierge"; docs/design/watching.md "Watching").
// Watching keeps continuing true, but needs a reply comes from the turn verdict asking alone
import { describe, expect, test } from "bun:test";
import {
  buildConciergePayload,
  conciergeTriggerClasses,
  conciergeTriggered,
  conciergeReplyChanged,
  dropReason,
} from "../src/lib/concierge.ts";
import { conciergeStatusOf } from "../src/lib/concierge-status.ts";
import type { SessionView } from "../src/lib/session-types.ts";
import { withTurnVerdict } from "../src/lib/turn-verdict.ts";
import { watchingCount } from "../src/lib/watching.ts";

const NOW = 10_000_000;

// The child (a background command still running: its status is shell, so it moves) keeps the parent watching
const watching = watchingCount(
  "dozing",
  [{ active: true, lastActiveAt: NOW, lastWriteAt: NOW - 600_000 }],
  NOW,
  NOW - 3_000_000,
);

const parentView = (patch: Partial<SessionView> = {}): SessionView => ({
  id: "parent",
  project: "parent",
  slug: "parent",
  state: "dozing",
  sinceMs: 3_000_000,
  reply: { text: "4 commits are not pushed yet. Tell me if I may push them.", at: NOW - 3_000_000 },
  ...(watching !== undefined && { watching }),
  ...patch,
});

const withVerdict = (asking: boolean, patch: Partial<SessionView> = {}) =>
  withTurnVerdict(parentView(patch), {
    ask: { status: asking ? "asking" : "not_asking" },
    line: asking ? "Asks whether to push" : "Removed the notes",
    continuing: false,
    finishedOwnWork: true,
  });

describe("a watching parent that asks the user", () => {
  test("the child moves, so the parent is watching and continuing", () => {
    expect(watching).toBe(1);
    expect(withVerdict(true).continuing).toBe(true);
  });

  test("asking makes it need a reply, ahead of watching", () => {
    const v = withVerdict(true);
    expect(conciergeStatusOf(v)).toBe("reply");
    expect(conciergeTriggerClasses([v]).get("parent")).toBe("reply");
  });

  test("its question asks the concierge, from working or dozing", () => {
    const next = conciergeTriggerClasses([withVerdict(true)]);
    expect(conciergeTriggered(new Map([["parent", "working"]]), next)).toBe(true);
    expect(conciergeTriggered(new Map([["parent", "dozing"]]), next)).toBe(true);
    expect(conciergeReplyChanged(new Map([["parent", "dozing"]]), next)).toBe(true);
  });

  test("the payload says needs_reply from the verdict, and an advice to reply isn't dropped", () => {
    const payload = buildConciergePayload([{ view: withVerdict(true), agent: "claude" }], [], [], NOW, "en");
    const s = payload.sessions[0];
    expect(s.needs_reply).toBe(true);
    expect(s.needs_reply_source).toBe("verdict");
    expect(s.continuing).toBe(true);
    expect(dropReason({ targetId: "parent", line: "parent: say whether to push" }, "reply", payload.sessions)).toBe(
      undefined,
    );
  });

  test("not asking: still working while it watches (no reply needed)", () => {
    const v = withVerdict(false);
    expect(conciergeStatusOf(v)).toBe("working");
    const payload = buildConciergePayload([{ view: v, agent: "claude" }], [], [], NOW, "en");
    expect(payload.sessions[0].needs_reply).toBe(false);
  });
});

describe("the same question without a child", () => {
  test("asking needs a reply; not asking is done", () => {
    const asks = withVerdict(true, { watching: undefined });
    expect(conciergeStatusOf(asks)).toBe("reply");
    const done = withVerdict(false, { watching: undefined });
    expect(done.continuing).toBe(false);
    expect(conciergeStatusOf(done)).toBe("done");
  });
});
