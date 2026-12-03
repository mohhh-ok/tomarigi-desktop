// Reports for the browser mock (`?mock=1&reports=<n>`, docs/design/reports.md "dev:web and the mock"): n reports from
// the sessions on screen, newest from the first, for the screenshots of the concierge's lines and the report window
import type { ReportEntry } from "@/lib/reports";
import { sessionIdOfViewId } from "@/lib/session-liveness";
import type { SessionView } from "@/lib/sessions";

export function mockReports(n: number, sessions: SessionView[]): ReportEntry[] {
  const now = Date.now();
  return Array.from({ length: n }, (_, i) => {
    const view = sessions.length > 0 ? sessions[i % sessions.length] : undefined;
    return {
      id: `mock-${i + 1}`,
      agent: "claude",
      sessionId: view ? sessionIdOfViewId(view.id) : `mock-session-${i + 1}`,
      cwd: `/work/project-${i + 1}`,
      source: `report-${i + 1}.md`,
      title: MOCK_TITLES[i % MOCK_TITLES.length],
      sentAt: now - i * 60_000,
      withdrawn: false,
    };
  });
}

const MOCK_TITLES = ["Speed of the session scan", "Which voice to read with", "Cost of the concierge"];

/** The report the mock window shows (`?mock=1&view=report&mockReport=…`) */
export const MOCK_REPORT_MARKDOWN = `# Speed of the session scan

The scan takes **2.4 s** cold and 0.3 s warm on 40 sessions; most of it is reading tails. Keeping the tail cache warm is enough.

## Results

| Case | Time | Sessions |
| --- | --- | --- |
| cold | 2.4 s | 40 |
| warm | 0.3 s | 40 |

## What to do

- read each tail once per poll
- keep the [tail cache](https://example.com/cache) warm across polls
- leave the 1 MiB read back as it is

![chart of scan times](chart.png)

\`\`\`
scanSessions(roots, { warm: true })
\`\`\`

> Measured on a laptop with 40 live sessions.

<b>raw HTML shows as text</b>
`;
