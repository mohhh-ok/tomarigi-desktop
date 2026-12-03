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
      hosts: string[];
      more: number;
      local: string[];
      network: string[];
      unknown: string[];
      addresses: string[];
    }
  | { kind: "fetching"; done: number; total: number; addresses: string[] }
  // Each address not shown with why, and how many of them can pass when tried again
  | { kind: "failed"; count: number; retry: number; failures: { src: string; failed?: MediaFailure; retry: boolean }[] };

const SHOWN_HOSTS = 3;

function hostsOf(items: RemoteItem[]): string[] {
  return [...new Set(items.map((i) => i.host).filter(Boolean))];
}

/** What the line says: before (some wait for the button), fetching, failed (all ended, some not shown), or nothing */
export function remoteLine(items: RemoteItem[], progress?: Progress): RemoteLine {
  if (progress) return { kind: "fetching", done: progress.done, total: progress.total, addresses: items.filter((i) => i.state !== "shown").map((i) => i.src) };
  const waiting = items.filter((i) => i.state === "waiting");
  if (waiting.length) {
    const hosts = hostsOf(waiting);
    return {
      kind: "before",
      count: waiting.length,
      hosts: hosts.slice(0, SHOWN_HOSTS),
      more: Math.max(0, hosts.length - SHOWN_HOSTS),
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
      retry: failed.filter((i) => i.retry).length,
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
