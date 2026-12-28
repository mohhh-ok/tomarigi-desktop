// What Tomarigi gives the reports and the close requests (lib/report-host.ts): its birds, the jump a press on a bird
// makes, and the readout
import { useMemo } from "react";
import { codexParentOf } from "@/lib/codex-rollout";
import type { ReportHost } from "@/lib/report-host";
import { scanState } from "@/lib/session-store";
import type { SessionView } from "@/lib/sessions";
import { sessionsForReports } from "@/lib/sessions-for-reports";
import type { RootEntry } from "@/lib/settings-store";
import { speakCloseRequest, speakReportCame } from "@/lib/report-readout";
import { deciderKey } from "@/lib/watched-deciders";

export function useReportHost({
  views,
  roots,
  voiceEnabledRef,
  ...given
}: {
  // The birds as shown, the turn verdicts included
  views: SessionView[];
  roots: RootEntry[];
  voiceEnabledRef: { current: boolean };
} & Pick<ReportHost, "poll" | "sessionsRead" | "goToSession" | "canFocus">): ReportHost {
  const sessions = useMemo(() => sessionsForReports(views, roots), [views, roots]);
  return {
    ...given,
    sessions,
    parentOf: codexParentOf,
    askAbout: (asked) => {
      scanState.askedDeciders = new Set(asked.map((s) => deciderKey(s.agent, s.sessionId)));
    },
    isWatched: (s) => scanState.watchedDeciders.has(deciderKey(s.agent, s.sessionId)),
    notice: {
      reportCame: (name) => {
        if (voiceEnabledRef.current) speakReportCame(name);
      },
      closeAnswered: (line) => {
        if (voiceEnabledRef.current) speakCloseRequest(line);
      },
    },
  };
}
