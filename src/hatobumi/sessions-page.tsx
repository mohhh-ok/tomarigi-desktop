// The page whose window is never shown (docs/design/reports-app.md "The page that isn't shown"): it reads the sessions the
// reports come from, for their names, going to them and closing them. The app sets each scan off, as nobody would see a
// page that stopped (src-tauri/src/hatobumi/sessions_page.rs)
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { primeAudio } from "@/lib/audio-context";
import type { FocusResult } from "@/lib/focus-result";
import { scanLogger } from "@/lib/scan-log";
import { scanSessions, type SessionView } from "@/lib/sessions";
import { focusSession, focusTargetOf } from "@/lib/terminal-focus";
import { listenHere } from "@/lib/window-events";
import { useCloseRequests } from "@/perch/use-close-requests";
import { useReadoutSettings } from "@/perch/use-readout-settings";
import { useTellAnswers } from "@/perch/use-report-answers";
import { usePublishSettingsRuntime } from "@/perch/settings-runtime";
import { useReportHost } from "@/perch/use-report-host";
import { useReports } from "@/perch/use-reports";
import { useRoots, type RootsSource } from "@/perch/use-roots";
import { useSettingsFile } from "@/perch/use-settings-file";
import { HATOBUMI_FILE } from "./settings-file-hatobumi";

const FOLDERS: RootsSource = { usesRoots: true };

type ScanEnd = "read" | "failed";

const log = (line: string) => void invoke("log", { line }).catch(() => {});

export function SessionsPage() {
  const { roots, perms, loadAll } = useRoots(FOLDERS);
  const settingsFile = useSettingsFile(HATOBUMI_FILE);
  const { voiceEnabledRef, loadReadout } = useReadoutSettings(true);
  const [ready, setReady] = useState(false);
  const [views, setViews] = useState<SessionView[]>([]);
  const [sessionsRead, setSessionsRead] = useState(false);
  const [brokenIds, setBrokenIds] = useState<string[]>([]);
  usePublishSettingsRuntime({ running: [], brokenIds, settingsFile: settingsFile.recent });
  const [logScan] = useState(scanLogger);

  useEffect(() => {
    primeAudio();
    void (async () => {
      // The settings file first: the folders and the voice are read from what it applied
      await settingsFile.load();
      await loadAll();
      await loadReadout();
      setReady(true);
    })().catch((e) => log(`[sessions-page] failed to start: ${String(e).slice(0, 200)}`));
  }, []);

  const foldersRef = useRef(roots);
  foldersRef.current = roots.filter((r) => perms[r.id] === "granted");
  const scan = useCallback(async (): Promise<ScanEnd> => {
    // Without a folder that can be read nothing is known of the sessions, which isn't the same as none running
    if (foldersRef.current.length === 0) {
      setViews([]);
      return "read";
    }
    try {
      const found = await scanSessions(foldersRef.current);
      logScan(found.views);
      setViews(found.views);
      setBrokenIds(found.brokenIds);
      setSessionsRead(true);
      return "read";
    } catch (e) {
      log(`[sessions-page] scan failed: ${String(e).slice(0, 200)}`);
      return "failed";
    }
  }, [logScan]);

  useEffect(() => {
    if (!ready) return;
    const answer = (a: ScanEnd | "reading") => void invoke("sessions_polled", { answer: a }).catch(() => {});
    let reading = false;
    const listening = listenHere("sessions-poll", () => {
      // The first scan can take minutes: without an answer the app would take the page as hung and load it again
      if (reading) return answer("reading");
      reading = true;
      void scan().then((end) => {
        reading = false;
        answer(end);
      });
    });
    return () => void listening.then((stop) => stop());
  }, [ready, scan]);

  const goToSession = useCallback(
    (id: string): Promise<FocusResult> => focusSession(id, roots).catch((e) => ({ level: "none", detail: String(e) }) as FocusResult),
    [roots],
  );
  const canFocus = useCallback((id: string) => focusTargetOf(id, roots) !== null, [roots]);
  const host = useReportHost({ views, roots, voiceEnabledRef, poll: views, sessionsRead, goToSession, canFocus });
  useReports(true, undefined, host);
  useTellAnswers(useCloseRequests(undefined, host), host);
  return null;
}
