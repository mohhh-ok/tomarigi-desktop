import { describe, expect, test } from "bun:test";
import { hostPlatform, type HostPlatform, type NavigatorLike } from "../src/lib/host-platform.ts";

// What each Tauri web view (and the browser mock) gives
const ENGINES: [string, NavigatorLike, HostPlatform][] = [
  [
    "macOS WKWebView",
    { platform: "MacIntel", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)" },
    "mac",
  ],
  [
    "Windows WebView2",
    {
      userAgentData: { platform: "Windows" },
      platform: "Win32",
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
    },
    "windows",
  ],
  [
    "Linux WebKitGTK",
    { platform: "Linux x86_64", userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)" },
    "linux",
  ],
  [
    "Linux WebKitGTK on ARM",
    { platform: "Linux aarch64", userAgent: "Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/605.1.15 (KHTML, like Gecko)" },
    "linux",
  ],
  [
    "Linux WebKitGTK with an empty platform",
    { platform: "", userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)" },
    "linux",
  ],
  [
    "the browser mock in Chrome on a Mac",
    {
      userAgentData: { platform: "macOS" },
      platform: "MacIntel",
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    },
    "mac",
  ],
];

// The user agent test the settings window, the attach button and "Show in Finder" used before
const byUserAgent = (ua: string): HostPlatform => (ua.includes("Mac") ? "mac" : ua.includes("Windows") ? "windows" : "linux");

describe("hostPlatform", () => {
  for (const [engine, nav, want] of ENGINES) {
    test(engine, () => {
      expect(hostPlatform(nav)).toBe(want);
      expect(byUserAgent(nav.userAgent ?? "")).toBe(want);
    });
  }

  test("nothing known", () => {
    expect(hostPlatform({})).toBe("other");
  });
});
