import { afterEach, describe, expect, mock, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { APP_WIDE_EVENTS, listenAll, listenHere } from "../src/lib/window-events.ts";

const ROOT = join(import.meta.dir, "..");

function files(dir: string, ext: RegExp): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path, ext);
    return ext.test(name) ? [path] : [];
  });
}

const pages = files(join(ROOT, "src"), /\.(ts|tsx)$/).map((path) => ({
  path: relative(ROOT, path),
  text: readFileSync(path, "utf8"),
}));
const rust = files(join(ROOT, "src-tauri", "src"), /\.rs$/).map((path) => readFileSync(path, "utf8")).join("\n");

/** A name given as a "literal", or as an UPPER_CASE constant declared with a literal in the same file */
function nameIn(arg: string, text: string): string | undefined {
  const literal = /^"([^"]+)"$/.exec(arg);
  if (literal) return literal[1];
  return new RegExp(`const ${arg} = "([^"]+)"`).exec(text)?.[1];
}

const matches = (text: string, re: RegExp) => [...text.matchAll(re)].map((m) => m[1]);

/** Sent to one window by its label: Rust emit_to and on_file_drag, the page's emitTo */
const sentToAWindow = new Set([
  ...matches(rust, /emit_to\([^,]+,\s*"([^"]+)"/g),
  ...matches(rust, /on_file_drag\([^,]+,[^,]+,\s*"([^"]+)"/g),
  ...pages.flatMap(({ text }) => matches(text, /\bemitTo\([^,]+,\s*("[^"]+"|[A-Z_]+)/g).map((a) => nameIn(a, text))),
]);

/** Sent to every window: Rust emit, the page's emit */
const sentToAll = new Set([
  ...matches(rust, /\.emit\(\s*"([^"]+)"/g),
  ...pages.flatMap(({ text }) => matches(text, /(?<![.\w])emit\(("[^"]+"|[A-Z_]+)/g).map((a) => nameIn(a, text))),
]);

describe("each window gets only the events sent to it (two report windows: closing one closed the other)", () => {
  test("no page listens with @tauri-apps/api/event's listen or once, which hand it every window's events", () => {
    const offenders = pages
      .filter(({ path }) => path !== join("src", "lib", "window-events.ts"))
      .filter(({ text }) => /\{[^}]*\b(listen|once)\b[^}]*\}\s*(from\s*"@tauri-apps\/api\/event"|=\s*await import\("@tauri-apps\/api\/event"\))/.test(text)
        || /import\("@tauri-apps\/api\/event"\)[\s\S]{0,80}\{[^}]*\b(listen|once)\b/.test(text))
      .map(({ path }) => path);
    expect(offenders).toEqual([]);
  });

  test("the events listened to by every window are the ones sent to every window, never ones sent to one", () => {
    expect(sentToAWindow.size).toBeGreaterThan(0);
    for (const name of APP_WIDE_EVENTS) {
      expect({ name, sentToAll: sentToAll.has(name) }).toEqual({ name, sentToAll: true });
      expect({ name, sentToAWindow: sentToAWindow.has(name) }).toEqual({ name, sentToAWindow: false });
    }
  });

  test("an event sent to one window is listened to with listenHere", () => {
    const listenedToAll = pages.flatMap(({ text }) =>
      matches(text, /\blistenAll(?:<[^(]*>)?\(\s*("[^"]+"|[A-Z_]+)/g).map((a) => nameIn(a, text) ?? a),
    );
    expect(listenedToAll.length).toBeGreaterThan(0);
    for (const name of listenedToAll) {
      expect({ name, sentToAWindow: sentToAWindow.has(name) }).toEqual({ name, sentToAWindow: false });
    }
    for (const name of ["report-close-requested", "report-drag", "report-fetch", "settings-drag", "settings-section"]) {
      expect(sentToAWindow.has(name)).toBe(true);
    }
  });
});

describe("listenHere and listenAll register with the target Tauri matches the event to", () => {
  type Listen = { event: string; target: unknown };
  const calls: Listen[] = [];
  let label = "";
  mock.module("@tauri-apps/api/event", () => ({
    listen: async (event: string, _handler: unknown, options?: { target?: unknown }) => {
      calls.push({ event, target: options?.target ?? { kind: "Any" } });
      return () => {};
    },
  }));
  mock.module("@tauri-apps/api/webviewWindow", () => ({ getCurrentWebviewWindow: () => ({ label }) }));

  function inWindow(name: string) {
    label = name;
  }

  afterEach(() => {
    calls.length = 0;
  });

  test("two report windows each listen for their own close only", async () => {
    inWindow("report-a");
    await listenHere("report-close-requested", () => {});
    inWindow("report-b");
    await listenHere("report-close-requested", () => {});
    // tauri manager/mod.rs emit_to: emit_to("report-b") reaches a WebviewWindow target only with the label report-b;
    // an Any target (plain listen) is handed every event (event/listener.rs match_any_or_filter)
    expect(calls).toEqual([
      { event: "report-close-requested", target: { kind: "WebviewWindow", label: "report-a" } },
      { event: "report-close-requested", target: { kind: "WebviewWindow", label: "report-b" } },
    ]);
  });

  test("an event for every window is listened to by any target", async () => {
    inWindow("report-a");
    await listenAll("reports-changed", () => {});
    expect(calls).toEqual([{ event: "reports-changed", target: { kind: "Any" } }]);
  });
});
