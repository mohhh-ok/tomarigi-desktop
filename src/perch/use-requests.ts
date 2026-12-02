import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { uiLanguage } from "@/lib/i18n";
import { loadActiveAiProvider } from "@/lib/api-keys";
import { appendConciergeLog } from "@/lib/concierge";
import type { ConciergeStatus } from "@/lib/concierge-status";
import { kvGet, kvPut } from "@/lib/settings-store";
import {
  addTypedRows,
  applyAnswer,
  applyProgress,
  applySentAnswer,
  dropChildBriefRows,
  EMPTY_KEPT,
  finishProgressAsk,
  isSentStale,
  keptTranscripts,
  linkCandidatesOf,
  linkFinishes,
  markProgressEvent,
  markDone,
  movedToAnother,
  parseKeptRequests,
  removeRow,
  sentAsk,
  sentRetryAt,
  takeProgressAsk,
  shownRequests,
  turnAsk,
  typedOnlyRows,
  withSessionNames,
  type ProgressState,
  type RequestsKept,
  type ShownRequest,
} from "@/lib/requests";
import { readRequests, readSentRequests, requestsPayload, sentRequestsPayload } from "@/lib/requests-judge";
import type { SessionView } from "@/lib/session-types";
import type { RootEntry } from "@/lib/settings-store";
import { REQUESTS_ENABLED } from "@/lib/requests-enabled";
import { childBriefAt } from "@/lib/typed-messages";
import type { FirstPrompt } from "@/lib/watching";
import { turnKey } from "@/lib/turn-verdict-store";

const KEY_REQUESTS = "requests";
const SAVE_EVERY_MS = 1_000;

/**
 * The Requests tab's list (docs/design/requests.md "Requests"): typed rows from every poll, one request per finished turn
 * that has typed messages or open requests (asked as the turn verdicts are: once per turn, kept, a failure asked again
 * after a reload), and the rows with their state now. sessions are the views with their turn verdicts attached.
 * scanned: a scan has finished, so a row whose session isn't on screen has ended
 */
export function useRequests(
  sessions: SessionView[],
  summarySetUp: boolean,
  scanned: boolean,
  roots: readonly RootEntry[],
  seed?: RequestsKept,
) {
  const keptRef = useRef<RequestsKept | null>(seed ?? null);
  const [kept, setKept] = useState<RequestsKept>(seed ?? EMPTY_KEPT);
  const requestedRef = useRef(new Set<string>());
  const firstSeenRef = useRef(new Map<string, number>());
  /** Sessions whose request right after a message was sent is out (one at a time per session) */
  const sentOutRef = useRef(new Set<string>());
  /** Sessions whose turn end's request is out */
  const turnOutRef = useRef(new Set<string>());
  /** Per session: the newest message of the last failed request right after sending, its failures, and when to try again */
  const sentFailedRef = useRef(new Map<string, { newest: number; failures: number; retryAt?: number }>());
  /** Per session: the request in the middle of a turn (docs/design/requests.md "One session's requests told apart" (c)) */
  const progressRef = useRef(new Map<string, ProgressState>());
  /** The handed-to sessions' states on the last poll, by `<session>><linked session>` */
  const linkStatusRef = useRef(new Map<string, ConciergeStatus | "ended">());
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const update = useCallback((change: (k: RequestsKept) => RequestsKept) => {
    const before = keptRef.current;
    if (!before) return;
    const after = change(before);
    if (after === before) return;
    keptRef.current = after;
    setKept(after);
    if (seed || saveTimer.current) return;
    saveTimer.current = setTimeout(() => {
      saveTimer.current = undefined;
      if (keptRef.current) void kvPut(KEY_REQUESTS, keptRef.current).catch((e) => console.warn("[tomarigi] failed to save requests", e));
    }, SAVE_EVERY_MS);
  }, []);

  useEffect(() => {
    if (seed) return;
    void kvGet(KEY_REQUESTS)
      .catch(() => undefined)
      .then((saved) => {
        keptRef.current = parseKeptRequests(saved);
        setKept(keptRef.current);
      });
  }, []);
  const loaded = keptRef.current !== null;

  // Rows kept from a child's first prompt before it was left out (docs/design/requests.md "Kept"): each session the
  // rows name is read once per run, also one that has ended
  const briefCheckedRef = useRef(new Set<string>());
  useEffect(() => {
    if (!REQUESTS_ENABLED || seed || !keptRef.current) return;
    const targets = keptTranscripts(keptRef.current, roots).filter((t) => !briefCheckedRef.current.has(t.viewId));
    for (const { viewId, path } of targets) {
      briefCheckedRef.current.add(viewId);
      void invoke<FirstPrompt | null>("read_first_prompt", { path })
        .then((first) => {
          const at = childBriefAt(first);
          if (at !== undefined) update((k) => dropChildBriefRows(k, viewId, at));
        })
        .catch(() => {});
    }
  }, [roots, loaded, update]);

  useEffect(() => {
    if (!keptRef.current) return;
    const now = Date.now();
    for (const view of sessions) {
      for (const p of view.peers ?? []) if (!firstSeenRef.current.has(p.sessionId)) firstSeenRef.current.set(p.sessionId, now);
    }
    update((k) => withSessionNames(k, new Map(sessions.map((s) => [s.id, s.project]))));
    for (const view of sessions) {
      if (REQUESTS_ENABLED && view.childBriefAt !== undefined) update((k) => dropChildBriefRows(k, view.id, view.childBriefAt!));
    }
    for (const view of sessions) {
      // A session its parent takes over adds no requests of its own: its turns are its parent's work
      if (view.parentTakesOver || !view.typedMessages) continue;
      update((k) => addTypedRows(k, view.id, view.project, view.typedMessages!));
    }
    if (!summarySetUp || seed) return;
    for (const view of sessions) {
      if (view.parentTakesOver || !view.typedMessages || sentOutRef.current.has(view.id)) continue;
      // While its turn end's request is out, those messages may be the ones it answers: they would be added twice
      if (turnOutRef.current.has(view.id)) continue;
      const ask = sentAsk(keptRef.current, view.id, view.typedMessages, view);
      if (!ask) continue;
      // Counted by the session's newest message, not the ask's: the ask before the running turn goes first, and a new
      // message starts the count again for it too
      const newest = Math.max(...view.typedMessages.map((m) => m.at));
      const failed = sentFailedRef.current.get(view.id);
      if (failed && failed.newest === newest && (failed.retryAt === undefined || Date.now() < failed.retryAt)) continue;
      sentOutRef.current.add(view.id);
      const { id, project } = view;
      void (async () => {
        try {
          const provider = await loadActiveAiProvider();
          if (!provider) return;
          const result = await readSentRequests(
            provider,
            sentRequestsPayload({
              language: uiLanguage(),
              earlierMessages: ask.earlier.map((m) => m.text),
              userMessages: ask.messages.map((m) => m.text),
              requests: ask.requests,
            }),
          );
          const stale = result.ok && !!keptRef.current && isSentStale(keptRef.current, id, ask);
          const head = !result.ok
            ? `error=${result.kind}`
            : stale
              ? "stale"
              : `ok added=${result.verdict.added.length} updates=${result.verdict.updates.length} follows=${result.verdict.folded}`;
          void invoke("log", {
            line: `[requests] sent ${head} messages=${ask.messages.length}${ask.backlog ? " backlog" : ""} listed=${ask.requests.length} ${project}`,
          }).catch(() => {});
          appendConciergeLog({ at: Date.now(), kind: "none", source: "bubble", text: `requests sent: ${head} ${project}` });
          if (!result.ok) {
            // The same messages again after 30 s and 2 min, then left to the next message or the turn end
            const failures = failed?.newest === newest ? failed.failures + 1 : 1;
            sentFailedRef.current.set(id, { newest, failures, retryAt: sentRetryAt(failures, Date.now()) });
            return;
          }
          sentFailedRef.current.delete(id);
          const before = keptRef.current;
          update((k) => applySentAnswer(k, { viewId: id, session: project, ask, answer: result.verdict }));
          if (before && keptRef.current && movedToAnother(before, keptRef.current, id)) {
            markProgressEvent(progressRef.current, id);
            void invoke("log", { line: `[requests] progress event=moved ${project}` }).catch(() => {});
          }
        } finally {
          sentOutRef.current.delete(id);
        }
      })();
    }
    for (const view of sessions) {
      if (!view.reply || view.parentTakesOver || (view.state !== "done" && view.state !== "dozing")) continue;
      // Waits for the request right after a message was sent, so the same message isn't summarized by both
      if (sentOutRef.current.has(view.id)) continue;
      const key = turnKey(view.id, view.reply.at);
      if (requestedRef.current.has(key) || keptRef.current.answered.includes(key)) continue;
      const ask = turnAsk(
        keptRef.current,
        view.id,
        view.reply.at,
        view.typedMessages ?? [],
        view.userMessages ?? [],
        linkCandidatesOf(view, firstSeenRef.current),
      );
      if (!ask) continue;
      requestedRef.current.add(key);
      const { id, project, reply } = view;
      turnOutRef.current.add(id);
      const askTurn = async () => {
        const provider = await loadActiveAiProvider();
        if (!provider) {
          requestedRef.current.delete(key);
          return;
        }
        const payload = requestsPayload({
          language: uiLanguage(),
          backlog: ask.backlog,
          userMessages: ask.messages.map((m) => m.text),
          assistantText: reply.text,
          requests: ask.requests,
          links: ask.links,
        });
        const result = await readRequests(provider, payload);
        const head = result.ok
          ? `ok added=${result.verdict.added.length} updates=${result.verdict.updates.length} links=${result.verdict.links.length} follows=${result.verdict.folded}`
          : `error=${result.kind}`;
        void invoke("log", { line: `[requests] ${head} messages=${ask.messages.length} listed=${ask.requests.length} ${project}` }).catch(
          () => {},
        );
        appendConciergeLog({ at: Date.now(), kind: "none", source: "bubble", text: `requests: ${head} ${project}` });
        // A failed turn isn't kept, so it is asked again after a reload or a restart
        if (!result.ok) return;
        update((k) => applyAnswer(k, { viewId: id, session: project, replyAt: reply.at, turnKey: key, ask, answer: result.verdict }));
      };
      void askTurn().finally(() => turnOutRef.current.delete(id));
    }
    const views = new Map(sessions.map((s) => [s.id, s]));
    const finished = linkFinishes(keptRef.current, views, linkStatusRef.current);
    linkStatusRef.current = finished.now;
    for (const id of finished.sessions) {
      markProgressEvent(progressRef.current, id);
      void invoke("log", { line: `[requests] progress event=link ${views.get(id)?.project ?? ""}` }).catch(() => {});
    }
    for (const view of sessions) {
      const state = progressRef.current.get(view.id);
      // The turn end reads what is left
      if (view.reply && state?.pending) progressRef.current.set(view.id, { ...state, pending: false });
      if (view.parentTakesOver) continue;
      const busy = sentOutRef.current.has(view.id) || turnOutRef.current.has(view.id);
      const ask = takeProgressAsk(progressRef.current, keptRef.current, view, busy);
      if (!ask) continue;
      const { id, project } = view;
      void (async () => {
        try {
          const provider = await loadActiveAiProvider();
          if (!provider) return;
          const result = await readRequests(
            provider,
            requestsPayload({ language: uiLanguage(), backlog: false, userMessages: [], assistantText: ask.text, requests: ask.requests, links: [] }),
          );
          const closed = result.ok ? result.verdict.updates.filter((u) => u.state !== "open").length : 0;
          const head = result.ok ? `ok closed=${closed}` : `error=${result.kind}`;
          void invoke("log", { line: `[requests] progress ${head} listed=${ask.requests.length} ${project}` }).catch(() => {});
          appendConciergeLog({ at: Date.now(), kind: "none", source: "bubble", text: `requests progress: ${head} ${project}` });
          if (result.ok) update((k) => applyProgress(k, { viewId: id, ask, answer: result.verdict }));
        } finally {
          finishProgressAsk(progressRef.current, id);
        }
      })();
    }
  }, [sessions, summarySetUp, loaded, update]);

  useEffect(
    () => () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (keptRef.current && !seed) void kvPut(KEY_REQUESTS, keptRef.current).catch(() => {});
    },
    [],
  );

  const shown: ShownRequest[] = useMemo(() => {
    const views = new Map(sessions.map((s) => [s.id, s]));
    const ended = new Set(scanned ? kept.rows.map((r) => r.viewId).filter((id) => !views.has(id)) : []);
    return summarySetUp ? shownRequests(kept, views, ended) : typedOnlyRows(kept, views, ended);
  }, [kept, sessions, summarySetUp, scanned]);

  const markRowDone = useCallback((id: string) => update((k) => markDone(k, id)), [update]);
  const removeRequest = useCallback((id: string) => update((k) => removeRow(k, id)), [update]);
  return { requests: shown, markRowDone, removeRequest };
}
