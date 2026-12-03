// Reports for the browser mock (`?mock=1&reports=<n>`, docs/design/reports.md "dev:web and the mock"): n reports from
// the sessions on screen, newest from the first, for the screenshots of the concierge's lines and the report window
import type { ReportEntry } from "@/lib/reports";
import type { ShownImage } from "@/lib/report-markdown";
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

/** The mock window with images (`mockReport=images`): two shown (a PNG drawn in the page and an SVG), a linked one, and
 * one of each reason an image isn't shown, for the screenshots and the cursor check */
export const MOCK_IMAGES_MARKDOWN = `# Images in a report

The scan time by week, as a chart:

![scan time by week](chart.png)

The bird's outline, an SVG: ![outline](outline.svg) inside a line of text.

[![chart, linked](chart.png)](https://example.com/chart)

## What couldn't be included

- ![missing chart](missing.png)
- ![a text file](notes.txt)
- ![a big photo](big.jpg)
- ![one past the total](late.png)
- ![a broken link](https://example.com/404.png)
- ![a slow server](https://example.com/slow.png)
- ![from ftp](ftp://example.com/a.png)
- ![copy unreadable](gone.png)
`;

export function mockImages(): ShownImage[] {
  const canvas = document.createElement("canvas");
  canvas.width = 480;
  canvas.height = 200;
  const g = canvas.getContext("2d");
  if (g) {
    g.fillStyle = "#f4f1ea";
    g.fillRect(0, 0, 480, 200);
    g.fillStyle = "#c58b3a";
    [120, 150, 90, 60, 40].forEach((h, i) => g.fillRect(40 + i * 85, 180 - h, 50, h));
  }
  const png = atob(canvas.toDataURL("image/png").split(",")[1]);
  const pngUrl = URL.createObjectURL(new Blob([Uint8Array.from(png, (c) => c.charCodeAt(0))], { type: "image/png" }));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="32" viewBox="0 0 48 32"><ellipse cx="22" cy="18" rx="16" ry="11" fill="#8fb4e8"/><circle cx="36" cy="11" r="7" fill="#8fb4e8"/><path d="M42 11 l6 2 -6 2z" fill="#e8c27e"/></svg>`;
  const svgUrl = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  return [
    { src: "chart.png", url: pngUrl },
    { src: "outline.svg", url: svgUrl },
    { src: "missing.png", failed: "missing" },
    { src: "notes.txt", failed: "not-image" },
    { src: "big.jpg", failed: "too-large" },
    { src: "late.png", failed: "total" },
    { src: "https://example.com/404.png", failed: "download-failed" },
    { src: "https://example.com/slow.png", failed: "timeout" },
    { src: "ftp://example.com/a.png", failed: "unsupported" },
    { src: "gone.png", failed: "unreadable" },
  ];
}
