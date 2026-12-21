import { createRoot } from "react-dom/client";
import { mockIPC } from "@tauri-apps/api/mocks";
import { initI18n } from "../src/lib/i18n";
import { scanState } from "../src/lib/session-store";
import { useCloseRequests } from "../src/perch/use-close-requests";
import { ReportLines } from "../src/perch/report-lines";
import { NativeDirectoryHandle } from "../src/lib/native-fs";
import type { SessionView } from "../src/lib/session-types";
import type { RootEntry } from "../src/lib/settings-store";

declare global {
  interface Window {
    target(): Promise<{ path: string; pid: number; thread: string; root: string; size: number; modified: number }>;
    verify(args: unknown): Promise<unknown>;
    clicked(args: unknown): Promise<boolean>;
  }
}

async function check() {
  const { path, pid, root, thread, size, modified } = await window.target();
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
  mockIPC(async (cmd, args) => {
    if (cmd === "close_requests_list") return [request];
    if (cmd === "close_requests_pane") {
      return args && "expected" in args && args.expected === null ? window.verify(args) : window.clicked(args);
    }
  }, { shouldMockEvents: true });
  await initI18n();
  const sessions = [session];
  const folder = root + "/sessions";
  const roots: RootEntry[] = [{ id: "root", kind: "codex", path: folder, label: "Codex", builtin: true, handle: new NativeDirectoryHandle(folder) }];
  function Check() {
    const lines = useCloseRequests(undefined, sessions, sessions, { current: false }, true, roots);
    return <ReportLines reports={[]} more={0} sessions={sessions} closeLines={lines} onOpen={() => {}} onJump={() => {}} />;
  }
  createRoot(document.getElementById("root")!).render(<Check />);
}
void check();
