import { createRoot } from "react-dom/client";
import { useState } from "react";
import { mockIPC } from "@tauri-apps/api/mocks";
import { initI18n } from "../src/lib/i18n";
import { scanState } from "../src/lib/session-store";
import { useCloseRequests } from "../src/perch/use-close-requests";
import { useReportHost } from "../src/perch/use-report-host";
import { ReportLines } from "../src/perch/report-lines";
import { NativeDirectoryHandle } from "../src/lib/native-fs";
import type { SessionView } from "../src/lib/session-types";
import type { RootEntry } from "../src/lib/settings-store";

declare global {
  interface Window {
    poll(): void;
    removals: number;
    presses: number;
    target(): Promise<{ path: string; pid: number; thread: string; root: string; size: number; modified: number; timing: boolean }>;
    verify(args: unknown): Promise<unknown>;
    clicked(args: unknown): Promise<boolean>;
  }
}

async function check() {
  const { path, pid, root, thread, size, modified, timing } = await window.target();
  const now = Date.now();
  const request = {
    v: 1, agent: "codex", sessionId: thread, decider: thread, reportId: "test",
    requestedAt: now - 2000, answeredAt: now - 1000, state: "closable", idleAt: now,
  };
  const id = "root/codex/" + path.slice(root.length + "/sessions/".length);
  const session: SessionView = {
    id, state: "done", slug: "codex:/app", project: "app", sinceMs: 1000,
    transcript: { path, size, modified, writtenAt: modified },
  };
  scanState.jumpPids.set(id, pid);
  const sessions = [session];
  const requests = [request];
  if (timing) {
    const slow = "01a23a6c-a596-7b30-920b-26e3a0807b59";
    sessions.unshift({ ...session, id: id.replace(thread, slow), project: "slow",
      transcript: { ...session.transcript!, path: path.replace(thread, slow) } });
    requests.unshift({ ...request, sessionId: slow, decider: slow });
  }
  window.removals = window.presses = 0;
  mockIPC(async (cmd, args) => {
    if (cmd === "close_requests_remove" && timing && ++window.removals === 1) throw Error("offline");
    if (cmd === "close_requests_list") return requests;
    if (cmd === "close_requests_pane") {
      if (args && "expected" in args && args.expected === null) return window.verify(args);
      window.presses++;
      return window.clicked(args);
    }
  }, { shouldMockEvents: true });
  await initI18n();
  const folder = root + "/sessions";
  const roots: RootEntry[] = [{ id: "root", kind: "codex", path: folder, label: "Codex", builtin: true, handle: new NativeDirectoryHandle(folder) }];
  function Check() {
    const [poll, setPoll] = useState(0);
    window.poll = () => setPoll((n) => n + 1);
    const host = useReportHost({
      views: sessions, roots, poll, sessionsRead: true, voiceEnabledRef: { current: false },
      canFocus: () => true, goToSession: async () => ({ level: "none", detail: "" }),
    });
    const lines = useCloseRequests(undefined, host);
    return <ReportLines reports={[]} more={0} sessions={host.sessions} closeLines={lines} onOpen={() => {}} onJump={() => {}} />;
  }
  createRoot(document.getElementById("root")!).render(<Check />);
}
void check();
