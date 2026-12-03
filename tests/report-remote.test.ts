// The line above a report about its images on the network (docs/design/reports.md "Images on the network, fetched by
// the app on the button (R13)"): what it says from the items reports_remote gives and the report-fetch events
import { describe, expect, test } from "bun:test";
import { afterFetch, remoteLine, type RemoteItem } from "../src/lib/report-remote";

const item = (src: string, host: string, over: Partial<RemoteItem> = {}): RemoteItem => ({
  src,
  host,
  place: "public",
  state: "waiting",
  retry: false,
  ...over,
});

describe("remoteLine", () => {
  test("nothing on the network: no line", () => {
    expect(remoteLine([])).toEqual({ kind: "none" });
  });

  test("before the button: the count, up to three hosts in report order, the rest counted, every address", () => {
    const items = [
      item("https://a.example/1.png", "a.example"),
      item("http://localhost:5173/s.png", "localhost", { place: "local" }),
      item("https://a.example/2.png", "a.example"),
      item("http://192.168.1.2/c.jpg", "192.168.1.2", { place: "network" }),
      item("https://b.example/x.png", "b.example"),
      item("https://c.example/y.png", "c.example"),
    ];
    expect(remoteLine(items)).toEqual({
      kind: "before",
      count: 6,
      hosts: ["a.example", "localhost", "192.168.1.2"],
      more: 2,
      local: ["localhost"],
      network: ["192.168.1.2"],
      unknown: [],
      addresses: items.map((i) => i.src),
    });
  });

  test("stopped part way: the line comes back for the ones still waiting only", () => {
    const line = remoteLine([item("https://a.example/1.png", "a.example", { state: "shown" }), item("https://b.example/2.png", "b.example")]);
    expect(line).toMatchObject({ kind: "before", count: 1, hosts: ["b.example"], more: 0, addresses: ["https://b.example/2.png"] });
  });

  test("while fetching: the progress, and the addresses not shown yet", () => {
    const items = [item("https://a.example/1.png", "a.example", { state: "shown" }), item("https://b.example/2.png", "b.example")];
    expect(remoteLine(items, { done: 1, total: 2 })).toEqual({ kind: "fetching", done: 1, total: 2, addresses: ["https://b.example/2.png"] });
  });

  test("all ended, some not shown: how many, and Try again only when one of them can pass, and which", () => {
    const signIn = item("https://a.example/1.png", "a.example", { state: "failed", failed: "sign-in" });
    const slow = item("https://b.example/2.png", "b.example", { state: "failed", failed: "timeout-image", retry: true });
    const shown = item("https://c.example/3.png", "c.example", { state: "shown" });
    expect(remoteLine([signIn, shown])).toEqual({ kind: "failed", count: 1, retry: 0, failures: [{ src: signIn.src, failed: "sign-in", retry: false }] });
    expect(remoteLine([signIn, slow, shown])).toEqual({
      kind: "failed",
      count: 2,
      retry: 1,
      failures: [
        { src: signIn.src, failed: "sign-in", retry: false },
        { src: slow.src, failed: "timeout-image", retry: true },
      ],
    });
  });

  test("a name not resolved when shown: its host is listed as of an unknown place", () => {
    const line = remoteLine([item("https://slow-dns.example/1.png", "slow-dns.example", { place: "unknown" })]);
    expect(line).toMatchObject({ kind: "before", unknown: ["slow-dns.example"], local: [], network: [] });
  });

  test("all shown: no line", () => {
    expect(remoteLine([item("https://a.example/1.png", "a.example", { state: "shown" })])).toEqual({ kind: "none" });
  });
});

describe("afterFetch", () => {
  const waiting = item("https://a.example/1.png", "a.example");
  test("a copy: shown", () => {
    const entry = { src: waiting.src, file: "2.png", kind: "image", type: "image/png", bytes: 12, remote: true } as const;
    expect(afterFetch(waiting, entry).state).toBe("shown");
  });
  test("a failure keeps its reason and whether it can be tried again", () => {
    const src = waiting.src;
    expect(afterFetch(waiting, { src, remote: true, failed: "download-failed", retry: true })).toMatchObject({ state: "failed", failed: "download-failed", retry: true });
    expect(afterFetch(waiting, { src, remote: true, failed: "redirect" })).toMatchObject({ state: "failed", failed: "redirect", retry: false });
  });
});
