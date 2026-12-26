// docs/design/reports.md "Keyboard shortcuts (R20)"
import { describe, expect, test } from "bun:test";
import type { HostPlatform } from "../src/lib/host-platform.ts";
import { escapeTarget, goesInHistory, keyEffect, reportKey, type KeyEventLike, type OpenParts, type ReportKeyAction } from "../src/lib/report-keys.ts";

const PLATFORMS = ["mac", "windows", "linux"] as const;

const ev = (key: string, mods: Partial<KeyEventLike> = {}): KeyEventLike => ({
  key,
  code: /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : undefined,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

const cmdOf = (p: HostPlatform) => (p === "mac" ? { metaKey: true } : { ctrlKey: true });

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
  ["w", {}, "close", "close"],
  ["W", { shiftKey: true }, "closeAll", "closeAll"],
  ["a", {}, "selectReport", "selectReport"],
  ["f", { shiftKey: true }, null, null],
  ["x", {}, null, null],
];

describe("the key table", () => {
  for (const platform of PLATFORMS) {
    for (const [key, extra, mac, other] of ROWS) {
      const want = platform === "mac" ? mac : other;
      test(`${platform}: ${JSON.stringify(extra)} ${key} → ${want}`, () => {
        expect(reportKey(ev(key, { ...cmdOf(platform), ...extra }), platform)).toBe(want);
      });
    }
  }

  test("Esc, with no modifier, on both", () => {
    expect(reportKey(ev("Escape"), "mac")).toBe("escape");
    expect(reportKey(ev("Escape"), "windows")).toBe("escape");
    expect(reportKey(ev("Escape", { metaKey: true }), "mac")).toBeNull();
  });

  test("the other platform's command key is no shortcut", () => {
    expect(reportKey(ev("f", { ctrlKey: true }), "mac")).toBeNull();
    expect(reportKey(ev("f", { metaKey: true }), "windows")).toBeNull();
    expect(reportKey(ev("f", { metaKey: true, ctrlKey: true }), "mac")).toBeNull();
  });

  test("Alt makes every row no shortcut", () => {
    for (const platform of PLATFORMS)
      for (const [key, extra] of ROWS) expect(reportKey(ev(key, { ...cmdOf(platform), ...extra, altKey: true }), platform)).toBeNull();
  });

  test("nothing while the IME composes, nor on the key that ends a composition (keyCode 229)", () => {
    for (const platform of PLATFORMS) {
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
    expect(reportKey(ev("п", { ctrlKey: true, code: "KeyG" }), "windows")).toBe("findNext");
  });

  test("⌘A in a field is the field's", () => {
    expect(reportKey(ev("a", { metaKey: true }), "mac", { inField: true })).toBeNull();
    expect(reportKey(ev("a", { ctrlKey: true }), "linux", { inField: true })).toBeNull();
    expect(reportKey(ev("f", { metaKey: true }), "mac", { inField: true })).toBe("find");
  });

  test("⌘W and ⇧⌘W with the other platform's command key are no shortcut (R24)", () => {
    expect(reportKey(ev("W", { ctrlKey: true, shiftKey: true }), "mac")).toBeNull();
    expect(reportKey(ev("W", { metaKey: true, shiftKey: true }), "windows")).toBeNull();
    expect(reportKey(ev("w", { ctrlKey: true }), "mac")).toBeNull();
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
  const ALL: ReportKeyAction[] = ["find", "findNext", "findPrev", "larger", "smaller", "resetSize", "close", "closeAll", "selectReport"];

  test("nothing open: every action runs, but ⌘G and ⇧⌘G need the search bar", () => {
    for (const a of ALL) expect(keyEffect(a, NONE)).toBe(a === "findNext" || a === "findPrev" ? "swallow" : "run");
    expect(keyEffect("findNext", { ...NONE, search: true })).toBe("run");
    expect(keyEffect("findPrev", { ...NONE, search: true })).toBe("run");
  });

  test("the close dialog is modal: everything but Esc is swallowed, ⌘W too", () => {
    for (const a of ALL) expect(keyEffect(a, { ...NONE, dialog: true })).toBe("swallow");
    expect(keyEffect("close", { ...NONE, dialog: true, lightbox: true })).toBe("swallow");
    expect(keyEffect("closeAll", { ...NONE, dialog: true, lightbox: true })).toBe("swallow");
  });

  test("the enlarged view: ⌘W and ⇧⌘W close, the rest do nothing", () => {
    for (const a of ALL)
      expect(keyEffect(a, { ...NONE, lightbox: true, search: true })).toBe(a === "close" || a === "closeAll" ? "run" : "swallow");
  });

  test("the box and the search bar change nothing for the other keys", () => {
    for (const a of ALL) {
      expect(keyEffect(a, { ...NONE, box: true, search: true })).toBe("run");
    }
  });
});

describe("goesInHistory: keys that would take the window back to a page it showed before", () => {
  test("Backspace outside a field, with Shift too; it erases in a field and ends a composition", () => {
    for (const p of PLATFORMS) {
      expect(goesInHistory(ev("Backspace"), p, false)).toBe(true);
      expect(goesInHistory(ev("Backspace", { shiftKey: true }), p, false)).toBe(true);
      expect(goesInHistory(ev("Backspace"), p, true)).toBe(false);
      expect(goesInHistory(ev("Backspace", { isComposing: true }), p, false)).toBe(false);
      expect(goesInHistory(ev("Backspace", { keyCode: 229 }), p, false)).toBe(false);
    }
  });
  test("Alt with an arrow is history elsewhere, and moves by words on a Mac", () => {
    for (const key of ["ArrowLeft", "ArrowRight"]) {
      expect(goesInHistory(ev(key, { altKey: true }), "mac", false)).toBe(false);
      expect(goesInHistory(ev(key, { altKey: true }), "windows", true)).toBe(true);
      expect(goesInHistory(ev(key, { altKey: true }), "linux", false)).toBe(true);
      expect(goesInHistory(ev(key), "windows", false)).toBe(false);
    }
  });
  test("the keyboard's own back and forward keys, also while typing", () => {
    for (const p of PLATFORMS) expect(goesInHistory(ev("BrowserBack"), p, true)).toBe(true);
  });
});
