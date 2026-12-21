// Close requests (docs/design/close-requests.md "The steps the page takes"): the list from the app (close_requests.rs),
// moved on from the birds on every poll, and each answer's line read aloud once
import { useEffect, useRef, useState } from "react";
import { paneCandidate } from "@/lib/close-requests";
import { codexDirOf, configDirOf, jumpPidOf } from "@/lib/sessions";
import type { RootEntry } from "@/lib/settings-store";
import { invoke } from "@tauri-apps/api/core";
import { closeRequestLines, closeRequestStep, missingRemoves, type CloseRequest, type CloseRequestLine, type MissingTrack } from "@/lib/close-requests";
import { codexParentOf } from "@/lib/codex-rollout";
import { sessionOfView } from "@/lib/session-of-view";
import type { SessionView } from "@/lib/sessions";
import { scanState } from "@/lib/session-store";
import { deciderKey } from "@/lib/watched-deciders";
import { speakCloseRequest } from "@/lib/voice";
import { mockCloseRequests } from "./mock-reports";
import { READ_ALOUD_FRESH_MS, useAppList } from "./use-app-list";

export function useCloseRequests(
  mock: number | undefined,
  sessions: SessionView[],
  // A new value on each poll of the sessions (sessions itself also changes when a turn's judgement comes)
  poll: unknown,
  voiceEnabledRef: { current: boolean },
  // The first scan of the sessions has ended, so the birds are known
  sessionsRead: boolean,
  roots: RootEntry[],
): CloseRequestLine[] {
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
    const live = sessions.flatMap((v): [string, string][] => {
      const s = sessionOfView(v);
      return s ? [[s.agent, s.sessionId]] : [];
    });
    void invoke("close_requests_prune", { live });
  }, [mock, sessionsRead, sessions]);

  const missing = useRef<MissingTrack>(new Map());
  const lastPoll = useRef<unknown>(undefined);
  useEffect(() => {
    if (mock !== undefined || !sessionsRead) return;
    const newPoll = poll !== lastPoll.current;
    lastPoll.current = poll;
    const now = Date.now();
    scanState.askedDeciders = new Set(requests.map((r) => deciderKey(r.agent, r.decider)));
    for (const r of requests) {
      const args = { agent: r.agent, sessionId: r.sessionId, request: r };
      const step = closeRequestStep(r, sessions, now, codexParentOf);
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
      const watched = scanState.watchedDeciders.has(deciderKey(r.agent, r.decider));
      if (missingRemoves(missing.current, r, step.kind, newPoll, watched)) void invoke("close_requests_remove", args);
    }
  }, [requests, sessions, poll, mock, sessionsRead]);

  const current = requests.filter((r) => mock !== undefined || closeRequestStep(r, sessions, Date.now(), codexParentOf).kind !== "remove");
  const lines = closeRequestLines(current, sessions);
  const candidates = current.flatMap((r) => {
    const view = mock === undefined && paneCandidate(r, sessions);
    if (!view) return [];
    const root = roots.find((entry) => entry.id === view.id.split("/")[0]);
    if (!root || root.kind !== r.agent) return [];
    const args = {
      request: r,
      root: r.agent === "claude" ? configDirOf(root) : codexDirOf(root),
      transcript: view.transcript,
      jumpPid: r.agent === "codex" ? jumpPidOf(view.id) ?? null : null,
    };
    return [{ key: `${r.agent}-${r.sessionId}`, args }];
  });
  const snapshot = JSON.stringify(candidates);
  const [panes, setPanes] = useState<Record<string, unknown>>({});
  useEffect(() => {
    let cancelled = false;
    async function refresh() {
      const next: Record<string, unknown> = {};
      for (const { args } of JSON.parse(snapshot) as typeof candidates) {
        if (cancelled) return;
        next[JSON.stringify(args)] = await invoke("close_requests_pane", { ...args, expected: null }).catch(() => null);
      }
      if (!cancelled) setPanes(next);
    }
    void refresh();
    return () => { cancelled = true; };
  }, [snapshot, poll]);
  for (const line of lines) {
    if (mock !== undefined && line.state === "closable") line.closePane = async () => true;
    const args = candidates.find((c) => c.key === line.key)?.args;
    if (!args) continue;
    const expected = panes[JSON.stringify(args)];
    if (expected) line.closePane = async () => !!(await invoke("close_requests_pane", { ...args, expected }).catch(() => null));
  }

  // Each answer's line once (C6); checking isn't read, as the user just pressed
  const read = useRef(new Map<string, number>());
  useEffect(() => {
    const now = Date.now();
    for (const l of lines) {
      if (l.state === "checking" || read.current.get(l.key) === l.changedAt) continue;
      read.current.set(l.key, l.changedAt);
      if (mock === undefined && voiceEnabledRef.current && now - l.changedAt < READ_ALOUD_FRESH_MS) speakCloseRequest(l);
    }
  });

  return lines;
}
