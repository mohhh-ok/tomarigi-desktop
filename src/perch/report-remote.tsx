// The line above a report about its images, audio and video on the network, with the one button that fetches them
// (docs/design/reports.md "Images on the network, fetched by the app on the button (R13)"). The app (Rust) fetches;
// the page never loads from the network, and nothing is fetched before the button is pressed
import { useCallback, useEffect, useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { t } from "@/lib/i18n";
import { bareWhyText, type ShownMedia } from "@/lib/report-markdown";
import type { MediaEntry } from "@/lib/report-media";
import { afterFetch, remoteLine, type Progress, type RemoteItem, type RemoteLine } from "@/lib/report-remote";

type FetchEvent = { id: string; done?: number; total?: number; entry?: MediaEntry; finished?: true };

export type RemoteMock = { items: RemoteItem[]; progress?: Progress };

/** What the window shows for an entry of media.json: its copy, why it failed, or the host it waits for */
export function shownOf(id: string, e: MediaEntry): ShownMedia {
  if ("file" in e) return { src: e.src, kind: e.kind ?? "image", url: convertFileSrc(`${id}/${e.file}`, "tomarigi-report") };
  if ("failed" in e) return { src: e.src, failed: e.failed };
  let host = "";
  try {
    host = new URL(e.src).hostname;
  } catch {
    /* an address the app couldn't read stays as its alt text */
  }
  return { src: e.src, waiting: host };
}

/** The line's state and its buttons. `onEntry` is told each entry as it is fetched, to show it in its place */
export function useReportRemote(id: string, mock: RemoteMock | undefined, onEntry: (shown: ShownMedia) => void) {
  const [items, setItems] = useState<RemoteItem[]>(mock?.items ?? []);
  const [progress, setProgress] = useState<Progress | undefined>(mock?.progress);

  const reload = useCallback(async () => {
    const got = await invoke<{ items: RemoteItem[]; fetching: boolean } | null>("reports_remote", { id });
    if (!got) return;
    setItems(got.items);
    if (!got.fetching) setProgress(undefined);
  }, [id]);

  useEffect(() => {
    if (mock) return;
    void reload();
    const off = listen<FetchEvent>("report-fetch", (e) => {
      const p = e.payload;
      if (p.id !== id) return;
      if (p.finished) return void reload();
      const entry = p.entry;
      if (!entry || p.done === undefined || p.total === undefined) return;
      setProgress({ done: p.done, total: p.total });
      setItems((now) => now.map((i) => (i.src === entry.src ? afterFetch(i, entry) : i)));
      onEntry(shownOf(id, entry));
    });
    return () => void off.then((f) => f());
  }, [id, mock, reload, onEntry]);

  const start = (retry: boolean) => {
    if (mock) return console.info(`[mock] fetch${retry ? " again" : ""}`);
    const waiting = items.filter((i) => i.state === "waiting" || (retry && i.retry)).length;
    void invoke<string>("reports_fetch", { id, retry }).then((r) => {
      if (r === "started") setProgress({ done: 0, total: waiting });
    });
  };
  const stop = () => {
    if (mock) return console.info("[mock] stop fetching");
    void invoke("reports_fetch_stop", { id });
  };
  return { line: remoteLine(items, progress), show: () => start(false), retry: () => start(true), stop };
}

const joinHosts = (hosts: string[]) => hosts.join(t("reportRemoteHostSep"));

// The retry button and each address it tries again carry the same mark, so which ones it tries is seen
const RETRY_MARK = "↻";

function Button({ onClick, children, mark }: { onClick: () => void; children: string; mark?: string }) {
  return (
    <button type="button" className="report-secondary report-small" onClick={onClick}>
      {mark && (
        <span className="report-remote-mark" aria-hidden="true">
          {mark}
        </span>
      )}
      {children}
    </button>
  );
}

/** Before the button the line says that nothing loads until it is pressed, what pressing does and where it goes (every
 * whole address, and which hosts are this computer, the local network or of an unknown place); while fetching, what
 * stopping keeps; after, each address not shown with why. Only the heading shares its row with the button */
export function RemoteBar({ line, onShow, onStop, onRetry }: { line: RemoteLine; onShow: () => void; onStop: () => void; onRetry: () => void }) {
  if (line.kind === "none") return null;
  const places: [string[], "reportRemoteLocal" | "reportRemoteNetwork" | "reportRemoteUnknown"][] =
    line.kind === "before"
      ? [
          [line.local, "reportRemoteLocal"],
          [line.network, "reportRemoteNetwork"],
          [line.unknown, "reportRemoteUnknown"],
        ]
      : [];
  return (
    <section className="report-remote" aria-label={t("reportRemoteLabel")}>
      <div className="report-remote-line">
        <p className="report-remote-title" role="status">
          {line.kind === "before" && t("reportRemoteCount", String(line.count))}
          {line.kind === "fetching" && t("reportRemoteFetching", [String(line.done), String(line.total)])}
          {line.kind === "failed" && t("reportRemoteFailed", [String(line.count), String(line.total)])}
        </p>
        {line.kind === "before" && <Button onClick={onShow}>{t("reportRemoteShow", String(line.count))}</Button>}
        {line.kind === "fetching" && <Button onClick={onStop}>{t("reportRemoteStop")}</Button>}
        {line.kind === "failed" && line.retry > 0 && (
          <Button onClick={onRetry} mark={RETRY_MARK}>
            {t("reportRemoteRetry", String(line.retry))}
          </Button>
        )}
      </div>
      {line.kind === "before" && (
        <div className="report-remote-text">
          <p>{t("reportRemoteExplain")}</p>
          {places.map(([hosts, key]) =>
            hosts.length ? (
              <p key={key} className="report-remote-place">
                {t(key)} <span className="report-remote-host">{joinHosts(hosts)}</span>
              </p>
            ) : null,
          )}
        </div>
      )}
      {line.kind === "fetching" && <p className="report-remote-text">{t("reportRemoteStopNote")}</p>}
      {line.kind !== "failed" && line.addresses.length > 0 && (
        <ul className="report-remote-addresses" aria-label={t("reportRemoteAddresses")}>
          {line.addresses.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      )}
      {line.kind === "failed" && (
        <ul className="report-remote-addresses report-remote-failures" aria-label={t("reportRemoteAddresses")}>
          {line.failures.map((f) => (
            <li key={f.src}>
              {f.src}
              {f.failed && <span className="report-remote-why">{bareWhyText(f.failed)}</span>}
              {f.retry && (
                <span className="report-remote-retryable">
                  <span className="report-remote-mark" aria-hidden="true">
                    {RETRY_MARK}
                  </span>
                  {t("reportRemoteRetryable")}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
