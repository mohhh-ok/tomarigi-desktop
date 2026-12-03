// The line above a report about its images, audio and video on the network (docs/design/reports.md "Images on the
// network, fetched by the app on the button (R13)"): what it says, from what reports_remote and the report-fetch events
// tell. Nothing is fetched until the user presses its button. No DOM, no i18n
import type { MediaEntry, MediaFailure } from "./report-media";

// unknown: the name didn't resolve when the line was shown; only public addresses are fetched for it
export type Place = "local" | "network" | "public" | "unknown";

export type RemoteItem = {
  src: string;
  host: string;
  place: Place;
  state: "waiting" | "shown" | "failed";
  failed?: MediaFailure;
  retry: boolean;
};

export type Progress = { done: number; total: number };

export type RemoteLine =
  | { kind: "none" }
  | {
      kind: "before";
      count: number;
      local: string[];
      network: string[];
      unknown: string[];
      addresses: string[];
    }
  | { kind: "fetching"; done: number; total: number; addresses: string[] }
  // Each address not shown with why, of how many on the network, and how many of them can pass when tried again
  | { kind: "failed"; count: number; total: number; retry: number; retryHosts: string[]; failures: { src: string; failed?: MediaFailure; retry: boolean }[] };

function hostsOf(items: RemoteItem[]): string[] {
  return [...new Set(items.map((i) => i.host).filter(Boolean))];
}

/** What the line says: before (some wait for the button), fetching, failed (all ended, some not shown), or nothing */
export function remoteLine(items: RemoteItem[], progress?: Progress): RemoteLine {
  if (progress) return { kind: "fetching", done: progress.done, total: progress.total, addresses: items.filter((i) => i.state !== "shown").map((i) => i.src) };
  const waiting = items.filter((i) => i.state === "waiting");
  if (waiting.length) {
    return {
      kind: "before",
      count: waiting.length,
      local: hostsOf(waiting.filter((i) => i.place === "local")),
      network: hostsOf(waiting.filter((i) => i.place === "network")),
      unknown: hostsOf(waiting.filter((i) => i.place === "unknown")),
      addresses: waiting.map((i) => i.src),
    };
  }
  const failed = items.filter((i) => i.state === "failed");
  if (failed.length)
    return {
      kind: "failed",
      count: failed.length,
      total: items.length,
      retry: failed.filter((i) => i.retry).length,
      retryHosts: hostsOf(failed.filter((i) => i.retry)),
      failures: failed.map((i) => ({ src: i.src, failed: i.failed, retry: i.retry })),
    };
  return { kind: "none" };
}

/** An entry of media.json as a report-fetch event carries it, turned into the item's new state */
export function afterFetch(item: RemoteItem, entry: MediaEntry): RemoteItem {
  if ("file" in entry) return { ...item, state: "shown", failed: undefined, retry: false };
  if ("failed" in entry) return { ...item, state: "failed", failed: entry.failed, retry: !!entry.retry };
  return { ...item, state: "waiting", failed: undefined, retry: false };
}
