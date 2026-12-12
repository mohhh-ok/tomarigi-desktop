// The report window's key table and what each key does with what is open (docs/design/reports.md "Keyboard
// shortcuts (R20)")
import { describe, expect, test } from "bun:test";
import {
  escapeTarget,
  keyEffect,
  keyPlatform,
  reportKey,
  type KeyEventLike,
  type KeyPlatform,
  type OpenParts,
  type ReportKeyAction,
} from "../src/lib/report-keys.ts";

const ev = (key: string, mods: Partial<KeyEventLike> = {}): KeyEventLike => ({
  key,
  code: /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : undefined,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

// ⌘ on a Mac, Ctrl on Windows and Linux
const cmdOf = (p: KeyPlatform) => (p === "mac" ? { metaKey: true } : { ctrlKey: true });

const ROWS: [string, Partial<KeyEventLike>, ReportKeyAction | null, ReportKeyAction | null][] = [
  // key, extra modifiers, on a Mac, elsewhere
  ["f", {}, "find", "find"],
  ["F", {}, "find", "find"],
  ["g", {}, "findNext", "findNext"],
  ["G", { shiftKey: true }, "findPrev", "findPrev"],
  ["+", { shiftKey: true }, "larger", "larger"],
  ["+", {}, "larger", "larger"],
  ["=", {}, "larger", "larger"],
  ["=", { shiftKey: true }, "larger", "larger"],
  ["+", { code: "NumpadAdd" }, "larger", "larger"],
  ["-", {}, "smaller", "smaller"],
  ["_", { shiftKey: true }, "smaller", "smaller"],
  ["-", { code: "NumpadSubtract" }, "smaller", "smaller"],
  ["0", {}, "resetSize", "resetSize"],
  ["0", { code: "Numpad0" }, "resetSize", "resetSize"],
  ["0", { shiftKey: true }, null, null],
  ["w", {}, null, "close"],
  ["a", {}, "selectReport", "selectReport"],
  ["f", { shiftKey: true }, null, null],
  ["x", {}, null, null],
];

describe("the key table", () => {
  for (const platform of ["mac", "other"] as const) {
    for (const [key, extra, mac, other] of ROWS) {
      const want = platform === "mac" ? mac : other;
      test(`${platform}: ${JSON.stringify(extra)} ${key} → ${want}`, () => {
        expect(reportKey(ev(key, { ...cmdOf(platform), ...extra }), platform)).toBe(want);
      });
    }
  }

  test("Esc, with no modifier, on both", () => {
    expect(reportKey(ev("Escape"), "mac")).toBe("escape");
    expect(reportKey(ev("Escape"), "other")).toBe("escape");
    expect(reportKey(ev("Escape", { metaKey: true }), "mac")).toBeNull();
  });

  test("the other platform's command key is no shortcut", () => {
    expect(reportKey(ev("f", { ctrlKey: true }), "mac")).toBeNull();
    expect(reportKey(ev("f", { metaKey: true }), "other")).toBeNull();
    expect(reportKey(ev("f", { metaKey: true, ctrlKey: true }), "mac")).toBeNull();
  });

  test("Alt makes every row no shortcut", () => {
    for (const platform of ["mac", "other"] as const)
      for (const [key, extra] of ROWS) expect(reportKey(ev(key, { ...cmdOf(platform), ...extra, altKey: true }), platform)).toBeNull();
  });

  test("nothing while the IME composes, nor on the key that ends a composition (keyCode 229)", () => {
    for (const platform of ["mac", "other"] as const) {
      for (const [key, extra] of ROWS) {
        expect(reportKey(ev(key, { ...cmdOf(platform), ...extra, isComposing: true }), platform)).toBeNull();
        expect(reportKey(ev(key, { ...cmdOf(platform), ...extra, keyCode: 229 }), platform)).toBeNull();
      }
      expect(reportKey(ev("Escape", { isComposing: true }), platform)).toBeNull();
      expect(reportKey(ev("Escape", { keyCode: 229 }), platform, { composing: true })).toBeNull();
    }
  });

  test("Esc with keyCode 229 and no composition is Esc, as before R20", () => {
    expect(reportKey(ev("Escape", { keyCode: 229 }), "mac")).toBe("escape");
    expect(reportKey(ev("Escape", { keyCode: 229 }), "mac", { inField: true })).toBe("escape");
  });

  test("a letter from the physical key on a layout without Latin letters", () => {
    expect(reportKey(ev("а", { metaKey: true, code: "KeyF" }), "mac")).toBe("find");
    expect(reportKey(ev("п", { ctrlKey: true, code: "KeyG" }), "other")).toBe("findNext");
  });

  test("⌘A in a field is the field's", () => {
    expect(reportKey(ev("a", { metaKey: true }), "mac", { inField: true })).toBeNull();
    expect(reportKey(ev("a", { ctrlKey: true }), "other", { inField: true })).toBeNull();
    expect(reportKey(ev("f", { metaKey: true }), "mac", { inField: true })).toBe("find");
  });

  test("⌘W is the page's on a Mac where no app menu closes the window (the browser mock)", () => {
    expect(reportKey(ev("w", { metaKey: true }), "mac", { menuCloses: false })).toBe("close");
    expect(reportKey(ev("w", { ctrlKey: true }), "other", { menuCloses: true })).toBeNull();
  });

  test("the platform", () => {
    expect(keyPlatform({ userAgentData: { platform: "macOS" } })).toBe("mac");
    expect(keyPlatform({ platform: "MacIntel" })).toBe("mac");
    expect(keyPlatform({ platform: "Win32" })).toBe("other");
    expect(keyPlatform({ platform: "Linux x86_64" })).toBe("other");
    expect(keyPlatform({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" })).toBe("mac");
  });
});

const NONE: OpenParts = { dragging: false, dialog: false, lightbox: false, box: false, search: false };
const ORDER = ["dragging", "dialog", "lightbox", "box", "search"] as const;
const TARGET = { dragging: "drag", dialog: "dialog", lightbox: "lightbox", box: "box", search: "search" } as const;

describe("Esc's order", () => {
  test("every combination of the five closes the first open in R20's order", () => {
    for (let bits = 0; bits < 32; bits++) {
      const open = { ...NONE };
      ORDER.forEach((k, i) => (open[k] = !!(bits & (1 << i))));
      const first = ORDER.find((k) => open[k]);
      expect(escapeTarget(open)).toBe(first ? TARGET[first] : null);
      expect(keyEffect("escape", open)).toBe(!first || first === "dragging" ? "pass" : "run");
    }
  });
});

describe("what a key does with what is open", () => {
  const ALL: ReportKeyAction[] = ["find", "findNext", "findPrev", "larger", "smaller", "resetSize", "close", "selectReport"];

  test("nothing open: every action runs, but ⌘G and ⇧⌘G need the search bar", () => {
    for (const a of ALL) expect(keyEffect(a, NONE)).toBe(a === "findNext" || a === "findPrev" ? "swallow" : "run");
    expect(keyEffect("findNext", { ...NONE, search: true })).toBe("run");
    expect(keyEffect("findPrev", { ...NONE, search: true })).toBe("run");
  });

  test("the close dialog is modal: everything but Esc is swallowed, ⌘W too", () => {
    for (const a of ALL) expect(keyEffect(a, { ...NONE, dialog: true })).toBe("swallow");
    expect(keyEffect("close", { ...NONE, dialog: true, lightbox: true })).toBe("swallow");
  });

  test("the enlarged view: ⌘W closes the window, the rest do nothing", () => {
    for (const a of ALL) expect(keyEffect(a, { ...NONE, lightbox: true, search: true })).toBe(a === "close" ? "run" : "swallow");
  });

  test("the box and the search bar change nothing for the other keys", () => {
    for (const a of ALL) {
      expect(keyEffect(a, { ...NONE, box: true, search: true })).toBe("run");
    }
  });
});
