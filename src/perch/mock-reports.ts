// Reports for the browser mock (`?mock=1&reports=<n>`, docs/design/reports.md "dev:web and the mock"): n reports from
// the sessions on screen, newest from the first, for the screenshots of the concierge's lines and the report window
import type { ReportEntry } from "@/lib/reports";
import type { ShownMedia } from "@/lib/report-markdown";
import type { MediaFailure } from "@/lib/report-media";
import type { Progress, RemoteItem } from "@/lib/report-remote";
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

/** The gallery's fifth image (`mockReport=gallery`, docs/design/download-page.md "Introducing reports (the release after
 * v0.19.6)"): the blog session of the other images reports on the plan in their terminal, with a screenshot of a tag
 * page, two comments and the note written, just before sending. In the browser's language, as the gallery presets */
export function mockGalleryReport(ja: boolean): {
  title: string;
  markdown: string;
  comments: { quote: string; comment: string }[];
  note: string;
  media: ShownMedia[];
} {
  const media = [{ src: "tag-page.png", kind: "image" as const, url: tagPageShot(ja) }];
  if (ja)
    return {
      media,
      title: "タグのページを作りました",
      markdown: `# タグのページを作りました

14 種類のタグのうち 12 種類にページを作りました。記事が 1 本だけのタグ 2 種類は、一覧ページのタグの欄から外しています。

## タグごとの記事の数

| タグ | 記事 | ページ |
| --- | --- | --- |
| astro | 12 | /tags/astro |
| react | 9 | /tags/react |

## 気になったこと

- 「React」と「react」を小文字にそろえ、古い URL 3 件を新しい URL へ転送しました
- ビルドの時間が 4.1 秒から 4.6 秒に伸びました
- プルリクエスト #42 を作りました

![タグ astro のページ](tag-page.png)
`,
      comments: [
        { quote: "記事が 1 本だけのタグ 2 種類は、一覧ページのタグの欄から外しています", comment: "外したタグのページは残っていますか？" },
        { quote: "4.1 秒から 4.6 秒に伸びました", comment: "このくらいなら気にしなくて大丈夫です" },
      ],
      note: "確認したらマージします",
    };
  return {
    media,
    title: "Tag pages are done",
    markdown: `# Tag pages are done

Pages are made for 12 of the 14 tags. The 2 tags with only one post are left out of the index page's tag list.

## Posts per tag

| Tag | Posts | Page |
| --- | --- | --- |
| astro | 12 | /tags/astro |
| react | 9 | /tags/react |

## Worth knowing

- Lowercased “React” and “react”, and redirected the 3 old URLs to the new ones
- The build went from 4.1 s to 4.6 s
- Opened pull request #42

![the page of the tag astro](tag-page.png)
`,
    comments: [
      { quote: "The 2 tags with only one post are left out of the index page's tag list", comment: "Are the pages of the left-out tags still there?" },
      { quote: "went from 4.1 s to 4.6 s", comment: "That much is fine, don't worry about it" },
    ],
    note: "I'll merge it once I've checked",
  };
}

/** The screenshot in the gallery's report: the blog's page of the tag astro in a browser, drawn as an SVG in the page.
 * Small, so the report fits the window above the note's block */
function tagPageShot(ja: boolean): string {
  const posts = ja
    ? [["Astro でブログを作り直した", "11月28日"], ["画像を軽くする 3 つの設定", "11月12日"]]
    : [["Rebuilding the blog with Astro", "Nov 28"], ["Three settings for lighter images", "Nov 12"]];
  const heading = ja ? "タグ: astro（12 本）" : "Tag: astro (12 posts)";
  const rows = posts
    .map(([title, date], i) => {
      const y = 70 + i * 18;
      return `<text x="16" y="${y}" font-size="11" fill="#2d5fa8">${title}</text><text x="264" y="${y}" font-size="10" fill="#8a8f98" text-anchor="end">${date}</text>`;
    })
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="280" height="100" viewBox="0 0 280 100" font-family="-apple-system,'Hiragino Sans',sans-serif">
<rect width="280" height="100" rx="5" fill="#ffffff"/><rect width="280" height="20" rx="5" fill="#e9e7e3"/><rect y="15" width="280" height="5" fill="#e9e7e3"/>
<circle cx="11" cy="10" r="3" fill="#ff5f57"/><circle cx="21" cy="10" r="3" fill="#febc2e"/><circle cx="31" cy="10" r="3" fill="#28c840"/>
<rect x="48" y="4" width="200" height="12" rx="6" fill="#ffffff"/><text x="148" y="13.5" font-size="8.5" fill="#5b6068" text-anchor="middle">localhost:4321/tags/astro</text>
<text x="16" y="44" font-size="14" font-weight="700" fill="#1d2027">${heading}</text>${rows}</svg>`;
  return URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
}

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

export function mockImages(): ShownMedia[] {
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
    { src: "chart.png", kind: "image", url: pngUrl },
    { src: "outline.svg", kind: "image", url: svgUrl },
    { src: "missing.png", failed: "missing" },
    { src: "notes.txt", failed: "not-media" },
    { src: "big.jpg", failed: "too-large-image" },
    { src: "late.png", failed: "total-images" },
    { src: "https://example.com/404.png", failed: "download-failed" },
    { src: "https://example.com/slow.png", failed: "timeout-image" },
    { src: "ftp://example.com/a.png", failed: "unsupported" },
    { src: "gone.png", failed: "unreadable" },
  ];
}

/** The mock window with audio and video (`mockReport=media`): both players on one second of a tone made in the page
 * (the video player shows its controls over a black frame), and the failures only audio and video have */
export const MOCK_MEDIA_MARKDOWN = `# Audio and video in a report

The screen recording of the bug:

![screen recording](recording.mov)

What the voice sounds like now:

![voice sample](voice.wav)

## What couldn't be included

- ![a long recording](long.mp4)
- ![one past 500 MB](late.mp4)
- ![a slow download](https://example.com/slow.mp4)
- ![a ProRes movie](prores.mov)
`;

function toneWav(): Blob {
  const rate = 8000;
  const n = rate;
  const view = new DataView(new ArrayBuffer(44 + n * 2));
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + n * 2, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) view.setInt16(44 + i * 2, Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 8000), true);
  return new Blob([view.buffer], { type: "audio/wav" });
}

export function mockMedia(): ShownMedia[] {
  const tone = URL.createObjectURL(toneWav());
  return [
    { src: "recording.mov", kind: "video", url: tone },
    { src: "voice.wav", kind: "audio", url: tone },
    { src: "long.mp4", failed: "too-large-media" },
    { src: "late.mp4", failed: "total" },
    { src: "https://example.com/slow.mp4", failed: "timeout-media" },
    { src: "prores.mov", failed: "unplayable" },
  ];
}

const REMOTE = [
  { src: "https://images.example.com/weekly/scan-time.png?week=48", host: "images.example.com", place: "public" },
  { src: "http://localhost:5173/screenshots/settings.png", host: "localhost", place: "local" },
  { src: "https://cdn.example.org/diagrams/flow.svg", host: "cdn.example.org", place: "public" },
  { src: "http://192.168.1.20:8080/camera/latest.jpg", host: "192.168.1.20", place: "network" },
  { src: "https://media.example.net/clips/demo.png", host: "media.example.net", place: "unknown" },
] as const;

/** The mock window with images on the network (`mockReport=remote`, `remote-fetching`, `remote-failed`): before the
 * button, while fetching (1 / 5, that one shown), and after with four not shown, each for another reason, for the
 * screenshots and the reviews */
export const MOCK_REMOTE_MARKDOWN = `# Images on the network

A chart from this computer's files, shown at once:

![scan time, local copy](chart.png)

And five from the network, shown only after the button above:

![scan time by week](${REMOTE[0].src})

![the settings screen](${REMOTE[1].src})

![the flow](${REMOTE[2].src})

![the camera](${REMOTE[3].src})

![the demo](${REMOTE[4].src})
`;

export function mockRemote(kind: string): { items: RemoteItem[]; progress?: Progress; media: ShownMedia[] } {
  const [chart] = mockImages();
  const shown = (i: number): ShownMedia => ({ src: REMOTE[i].src, kind: "image", url: (chart as { url: string }).url });
  const states: RemoteItem["state"][] =
    kind === "remote-fetching"
      ? ["shown", "waiting", "waiting", "waiting", "waiting"]
      : kind === "remote-failed"
        ? ["shown", "failed", "failed", "failed", "failed"]
        : ["waiting", "waiting", "waiting", "waiting", "waiting"];
  const failures: Record<number, MediaFailure> = { 1: "sign-in", 2: "redirect", 3: "timeout-image", 4: "place-changed" };
  const items: RemoteItem[] = REMOTE.map((r, i) => ({
    ...r,
    state: states[i],
    failed: states[i] === "failed" ? failures[i] : undefined,
    retry: states[i] === "failed" && failures[i] === "timeout-image",
  }));
  const media: ShownMedia[] = [
    chart,
    ...items.map((item, i): ShownMedia =>
      item.state === "shown" ? shown(i) : item.failed ? { src: item.src, failed: item.failed } : { src: item.src, waiting: item.host },
    ),
  ];
  return { items, progress: kind === "remote-fetching" ? { done: 1, total: 5 } : undefined, media };
}
