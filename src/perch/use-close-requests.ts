// Close requests (docs/design/close-requests.md "The steps the page takes"): the list from the app (close_requests.rs),
// moved on from the birds on every poll, and each answer's line read aloud once
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listenAll } from "@/lib/window-events";
import { closeRequestLines, closeRequestStep, type CloseRequest, type CloseRequestLine } from "@/lib/close-requests";
import { codexParentOf, codexThreadIdOf } from "@/lib/codex-rollout";
import { basename } from "@/lib/paths";
import { sessionIdOfViewId } from "@/lib/session-liveness";
import type { SessionView } from "@/lib/sessions";
import { speakCloseRequest } from "@/lib/voice";
import { mockCloseRequests } from "./mock-reports";

// An answer that changed longer ago than this when first seen (one from before a restart) isn't read aloud
const READ_ALOUD_FRESH_MS = 60_000;
// The deciding session's bird missing from this many polls in a row: the session was closed (C7)
const MISSING_POLLS = 2;

export function useCloseRequests(
  mock: number | undefined,
  sessions: SessionView[],
  voiceEnabledRef: { current: boolean },
  // The first scan of the sessions has ended, so the birds are known
  sessionsRead: boolean,
): CloseRequestLine[] {
  const [requests, setRequests] = useState<CloseRequest[]>([]);
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;

  useEffect(() => {
    if (mock !== undefined) {
      setRequests(mock > 0 ? mockCloseRequests(sessionsRef.current) : []);
      return;
    }
    let off: (() => void) | undefined;
    let stopped = false;
    void invoke<CloseRequest[]>("close_requests_list").then((list) => !stopped && setRequests(list));
    void listenAll<CloseRequest[]>("close-requests-changed", (e) => setRequests(e.payload)).then((unlisten) => {
      if (stopped) unlisten();
      else off = unlisten;
    });
    return () => {
      stopped = true;
      off?.();
    };
  }, [mock, mock === undefined ? 0 : sessions.length]);

  // At start, the requests of sessions with no bird go, once the birds are known
  const pruned = useRef(false);
  useEffect(() => {
    if (mock !== undefined || !sessionsRead || pruned.current) return;
    pruned.current = true;
    const live = sessions.flatMap((v): [string, string][] => {
      if (v.slug.startsWith("codex:")) {
        const thread = codexThreadIdOf(basename(v.id));
        return thread ? [["codex", thread]] : [];
      }
      const id = sessionIdOfViewId(v.id);
      return id ? [["claude", id]] : [];
    });
    void invoke("close_requests_prune", { live });
  }, [mock, sessionsRead, sessions]);

  const missing = useRef(new Map<string, number>());
  useEffect(() => {
    if (mock !== undefined || !sessionsRead) return;
    const now = Date.now();
    for (const r of requests) {
      const args = { agent: r.agent, sessionId: r.sessionId };
      const key = `${r.agent}-${r.sessionId}`;
      const step = closeRequestStep(r, sessions, now, codexParentOf);
      if (step.kind !== "missing") missing.current.delete(key);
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
        case "missing": {
          const n = (missing.current.get(key) ?? 0) + 1;
          missing.current.set(key, n);
          if (n >= MISSING_POLLS) void invoke("close_requests_remove", args);
          break;
        }
      }
    }
  }, [requests, sessions, mock, sessionsRead]);

  const lines = closeRequestLines(requests, sessions);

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
