// Close requests (docs/design/close-requests.md "The steps the page takes"): the list from the app (close_requests.rs),
// moved on from the sessions on every poll, and each answer told once
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  answersToNotice,
  closeRequestLines,
  closeRequestStep,
  missingRemoves,
  paneChecks,
  type CloseRequest,
  type CloseRequestLine,
  type MissingTrack,
} from "@/lib/close-requests";
import type { ReportHost } from "@/lib/report-host";
import { mockCloseRequests } from "./mock-reports";
import { useAppList } from "./use-app-list";

export function useCloseRequests(mock: number | undefined, host: ReportHost): CloseRequestLine[] {
  const { sessions, sessionsRead, poll } = host;
  const hostRef = useRef(host);
  hostRef.current = host;
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const requests = useAppList<CloseRequest>(
    "close_requests_list",
    "close-requests-changed",
    true,
    mock === undefined ? undefined : () => (mock > 0 ? mockCloseRequests(sessionsRef.current) : []),
    `${mock}:${sessions.length}`,
  );

  // At start, the requests of sessions with no bird go, once the birds are known
  const pruned = useRef(false);
  useEffect(() => {
    if (mock !== undefined || !sessionsRead || pruned.current) return;
    pruned.current = true;
    const live = sessions.map((s): [string, string] => [s.agent, s.sessionId]);
    void invoke("close_requests_prune", { live });
  }, [mock, sessionsRead, sessions]);

  const missing = useRef<MissingTrack>(new Map());
  const lastPoll = useRef<unknown>(undefined);
  useEffect(() => {
    if (mock !== undefined || !sessionsRead) return;
    const newPoll = poll !== lastPoll.current;
    lastPoll.current = poll;
    const now = Date.now();
    const { askAbout, isWatched, parentOf } = hostRef.current;
    askAbout(requests.map((r) => ({ agent: r.agent, sessionId: r.decider })));
    for (const r of requests) {
      const args = { agent: r.agent, sessionId: r.sessionId, request: r };
      const step = closeRequestStep(r, sessions, now, parentOf);
      switch (step.kind) {
        case "set-decider":
          void invoke("close_requests_set_decider", { ...args, decider: step.decider });
          break;
        case "no-answer":
          void invoke("close_requests_no_answer", args);
          break;
        case "idle":
          void invoke("close_requests_mark_idle", args);
          break;
        case "remove":
          void invoke("close_requests_remove", args);
          break;
      }
      const watched = isWatched({ agent: r.agent, sessionId: r.decider });
      if (missingRemoves(missing.current, r, step.kind, newPoll, watched)) void invoke("close_requests_remove", args);
    }
  }, [requests, sessions, poll, mock, sessionsRead]);

  const current = requests.filter((r) => mock !== undefined || closeRequestStep(r, sessions, Date.now(), host.parentOf).kind !== "remove");
  const lines = closeRequestLines(current, sessions);
  const candidates = mock === undefined ? paneChecks(current, sessions) : [];
  const snapshot = JSON.stringify(candidates);
  const checks = useRef(new Map<string, Promise<unknown>>());
  const [panes, setPanes] = useState<Record<string, unknown>>({});
  useEffect(() => {
    const targets = JSON.parse(snapshot) as typeof candidates;
    const keys = new Set(targets.map(({ args }) => JSON.stringify(args)));
    const pending = checks.current;
    for (const key of pending.keys()) if (!keys.has(key)) pending.delete(key);
    setPanes((old) => Object.keys(old).every((key) => keys.has(key))
      ? old : Object.fromEntries(Object.entries(old).filter(([key]) => keys.has(key))));
    for (const { args } of targets) {
      const key = JSON.stringify(args);
      if (pending.has(key)) continue;
      const check = invoke("close_requests_pane", { ...args, expected: null }).catch(() => null);
      pending.set(key, check);
      void check.then((pane) => {
        if (pending.get(key) !== check) return;
        pending.delete(key);
        setPanes((old) => ({ ...old, [key]: pane }));
      });
    }
  }, [snapshot, poll]);

  const [actions, setActions] = useState<Record<string, "closing" | "sent" | "failed">>({});
  const removing = useRef(new Set<string>());
  useEffect(() => {
    // The app acknowledges deletion with a new list. Until then retry only the guarded removal.
    if (mock !== undefined) return;
    for (const request of requests) {
      const key = JSON.stringify(request);
      if (actions[key] !== "sent" || removing.current.has(key)) continue;
      removing.current.add(key);
      const { agent, sessionId } = request;
      void invoke("close_requests_remove", { agent, sessionId, request })
        .catch(() => null)
        .finally(() => removing.current.delete(key));
    }
  }, [actions, requests, poll, mock]);
  useEffect(() => {
    const live = new Set(requests.map((r) => JSON.stringify(r)));
    setActions((old) => Object.fromEntries(Object.entries(old).filter(([key]) => live.has(key))));
  }, [requests]);
  const visible = lines.filter((line) => {
    if (line.state !== "closable") return true;
    const args = candidates.find((c) => c.key === line.key)?.args;
    const request = args?.request ?? current.find((r) => r.state === "closable" && `${r.agent}-${r.sessionId}` === line.key);
    if (!request) return true;
    const key = JSON.stringify(request);
    if (actions[key] === "closing" || actions[key] === "sent") return false;
    line.closeFailed = actions[key] === "failed";
    const expected = args && panes[JSON.stringify(args)];
    if (mock === undefined && !expected) return true;
    line.closePane = async () => {
      setActions((old) => ({ ...old, [key]: "closing" }));
      if (mock !== undefined) return;
      const sent = await invoke("close_requests_pane", { ...args, expected }).catch(() => null);
      setActions((old) => ({ ...old, [key]: sent ? "sent" : "failed" }));
    };
    return true;
  });

  const told = useRef(new Map<string, number>());
  useEffect(() => {
    for (const l of answersToNotice(told.current, lines, Date.now())) {
      if (mock === undefined) host.notice.closeAnswered(l);
    }
  });

  return visible;
}
