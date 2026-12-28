// Reports for the browser mock (`?mock=1&reports=<n>`, docs/design/reports.md "dev:web and the mock"): n reports from
// the sessions on screen, newest from the first, for the screenshots of the concierge's lines and the report window
import type { NotReady, SkillStateName } from "@/lib/report-skill";
import type { CloseRequest, CloseRequestState } from "@/lib/close-requests";
import { uiLanguage } from "@/lib/i18n";
import type { AnswerLine } from "@/lib/report-answers";
import type { ReportEntry } from "@/lib/reports";
import type { Attachment } from "@/lib/report-attachments";
import type { ShownMedia } from "@/lib/report-markdown";
import type { MediaFailure } from "@/lib/report-media";
import type { Progress, RemoteItem } from "@/lib/report-remote";
import type { ReportSession } from "@/lib/report-host";
import buildTimeEn from "./mock-assets/gallery-build-time-en.png?inline";
import buildTimeJa from "./mock-assets/gallery-build-time-ja.png?inline";

// The report window's CSP takes images only from the copies and blob: (src/lib/report-csp.ts), as a real report's are
const blobOf = (dataUrl: string) => {
  const bytes = atob(dataUrl.split(",")[1]);
  return URL.createObjectURL(new Blob([Uint8Array.from(bytes, (c) => c.charCodeAt(0))], { type: "image/png" }));
};

// The mock's copies by their names, as the app would attach them when dragged onto a comment (R15)
const MOCK_COPIES: Record<string, { src: string; type: string; bytes: number }> = {
  "1.png": { src: "chart.png", type: "image/png", bytes: 5120 },
  "2.svg": { src: "outline.svg", type: "image/svg+xml", bytes: 312 },
  "3.svg": { src: "status-dot.svg", type: "image/svg+xml", bytes: 120 },
  "4.png": { src: "settings-shot.png", type: "image/png", bytes: 412000 },
  "1.mov": { src: "recording.mov", type: "video/quicktime", bytes: 16044 },
  "2.wav": { src: "voice.wav", type: "audio/wav", bytes: 16044 },
};
const mockAttached = new Map<string, number>();

/** A shown media's copy in MOCK_COPIES, by its file: its src, file and the name its tab shows */
function mockCopy(file: string): { src: string; file: string; name: string } {
  const copy = MOCK_COPIES[file];
  if (!copy) throw new Error(`no mock copy ${file}`);
  return { src: copy.src, file, name: copy.src };
}

/** The app's answer to dragging the mock's media `file` onto a comment: its name from the src, numbered when attached
 * again, with where the report had it */
export function mockMediaAttachment(file: string, alt: string, _soFar: number): Attachment {
  const copy = MOCK_COPIES[file] ?? { src: "", type: "application/octet-stream", bytes: 1 };
  const wanted = copy.src || `${alt || "media"}.${file.split(".").pop()}`;
  const n = (mockAttached.get(wanted) ?? 0) + 1;
  mockAttached.set(wanted, n);
  const dot = wanted.lastIndexOf(".");
  const name = n === 1 ? wanted : `${wanted.slice(0, dot)} (${n})${wanted.slice(dot)}`;
  return { id: name, name, bytes: copy.bytes, type: copy.type, reportMedia: { src: copy.src } };
}

export function mockReports(n: number, sessions: ReportSession[]): ReportEntry[] {
  const now = Date.now();
  return Array.from({ length: n }, (_, i) => {
    const session = sessions.length > 0 ? sessions[i % sessions.length] : undefined;
    return {
      id: `mock-${i + 1}`,
      agent: "claude",
      sessionId: session ? session.sessionId : `mock-session-${i + 1}`,
      cwd: `/work/project-${i + 1}`,
      source: `report-${i + 1}.md`,
      title: MOCK_TITLES[i % MOCK_TITLES.length],
      sentAt: now - i * 60_000,
      withdrawn: false,
    };
  });
}

/** Close requests for the mock (`?mock=1&closeRequests=1`, docs/design/close-requests.md): one in each state, from the
 * last birds on screen, so the report lines' birds (the first) differ */
export function mockCloseRequests(sessions: ReportSession[]): CloseRequest[] {
  const now = Date.now();
  const states: { state: CloseRequestState; reason?: string }[] = [
    { state: "checking" },
    { state: "closable" },
    {
      state: "not-yet",
      reason:
        uiLanguage() === "ja"
          ? "未 push のコミット 2 件、起動した dev サーバー（5173 番）が動作中"
          : "2 commits not pushed, the dev server it started on 5173 still running, a child session still at work on the tests",
    },
    { state: "no-answer" },
  ];
  return states.map(({ state, reason }, i) => {
    const session = sessions.length > 0 ? sessions[(sessions.length - 1 - i + sessions.length * 4) % sessions.length] : undefined;
    const sessionId = session ? session.sessionId : `mock-close-${i + 1}`;
    return {
      v: 1 as const,
      agent: "claude" as const,
      sessionId,
      decider: sessionId,
      reportId: `mock-close-${i + 1}`,
      cwd: `/work/closing-${i + 1}`,
      requestedAt: now - i * 30_000,
      state,
      ...(reason && { reason }),
      ...(state !== "checking" && { answeredAt: now - i * 30_000 + 10_000 }),
    };
  });
}

/** The report window's mock (`mockAnswers=closable,not-yet,…`): one line of each state, as the app gives them; `failed` is
 * one whose close did nothing, and `alone` one the page hasn't told of */
export function mockAnswers(kinds: string[]): AnswerLine[] {
  const now = Date.now();
  const requests = mockCloseRequests([]);
  const names = ["docs", "blog", "api-server", "notes", "a-session-with-a-rather-long-name"];
  return kinds.map((kind, i) => {
    const own = kind === "failed" || kind === "alone";
    const state = own ? "closable" : (kind as CloseRequestState);
    const reason = requests.find((r) => r.state === state)?.reason;
    return {
      key: `claude-mock-${i + 1}`,
      state,
      name: names[i % names.length],
      ...(reason && { reason }),
      changedAt: now - (i * 6 + 6) * 60_000,
      canGo: kind !== "alone",
      canClose: state === "closable" && kind !== "alone",
      ...(kind === "failed" && { failed: "close" as const }),
    };
  });
}

/** `mockNotReady=<state>`: what keeps reports from coming, `none` for no agent on the computer */
export function mockNotReady(state: string | null): NotReady | undefined {
  if (state === null) return undefined;
  if (state === "none") return { installed: false, state: "missing" };
  return { installed: true, state: state as SkillStateName, app: state === "other-app" ? "Tomarigi" : null };
}

const MOCK_TITLES = ["Speed of the session scan", "Which voice to read with", "Cost of the concierge"];

/** The report window's list in the mock (`mockList`, docs/design/reports.md "The sample"): each row's session, and a
 * title for a row whose kind's own title an earlier row already has, so the rows can be told apart */
export const MOCK_ROWS = [
  { name: "tomarigi-desktop", title: "Speed of the session scan" },
  { name: "blog", title: "Which voice to read with" },
  { name: "readout-voice", title: "Cost of the concierge" },
  { name: "release-notes", title: "What goes in the next release" },
];

/** The list of the gallery's fifth image (`mockList=gallery,…`, docs/design/download-page.md "The report window as of
 * v0.31.0 (R21, R22, R25, R26)"): the sessions of the other gallery images, in the browser's language, minutes apart as reports come */
export function mockGalleryRows(ja: boolean): { name: string; title: string; agent: ReportEntry["agent"]; agoMs: number }[] {
  return [
    { name: "blog", title: mockGalleryReport(ja).title, agent: "claude", agoMs: 2 * 60_000 },
    {
      name: "src-tauri",
      title: ja ? "窓の大きさをモードごとに保存しました" : "Window sizes are now saved per mode",
      agent: "codex",
      agoMs: 6 * 60_000,
    },
    { name: "docs", title: ja ? "設定画面の説明を書き直しました" : "Rewrote the guide to the settings screen", agent: "claude", agoMs: 15 * 60_000 },
  ];
}

/** The gallery's fifth image (`mockReport=gallery`, docs/design/download-page.md "Introducing reports (the release after
 * v0.19.6)"): the blog session of the other images reports on the plan in their terminal, with a chart of the build
 * time (a PNG made by scripts/gallery/report-chart.mjs), two comments and the note written, just before sending. In the
 * browser's language, as the gallery presets */
export function mockGalleryReport(ja: boolean): {
  title: string;
  markdown: string;
  comments: { quote: string; comment: string }[];
  note: string;
  media: ShownMedia[];
} {
  const media = [{ src: "build-time.png", kind: "image" as const, url: blobOf(ja ? buildTimeJa : buildTimeEn) }];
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

古い URL の転送は、1 年たったら消してよいですか？ :button[消してよい]{.go} :button[残す]{.no}

![ビルドの時間](build-time.png)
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

May I remove the redirects of the old URLs after a year? :button[Remove them]{.go} :button[Keep them]{.no}

![build time](build-time.png)
`,
    comments: [
      { quote: "The 2 tags with only one post are left out of the index page's tag list", comment: "Are the pages of the left-out tags still there?" },
      { quote: "went from 4.1 s to 4.6 s", comment: "That much is fine, don't worry about it" },
    ],
    note: "I'll merge it once I've checked",
  };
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
- 計測のログは https://example.com/runs/48を見てください（\`https://example.com/runs/48/raw\` は生のまま）
- https://example.com/posts/55と56の比較/

![chart of scan times](chart.png)

\`\`\`
scanSessions(roots, { warm: true })
\`\`\`

> Measured on a laptop with 40 live sessions.

<b>raw HTML shows as text</b>
`;

/** The mock window with buttons the agent put in the report (`mockReport=buttons`, `buttons-withdrawn`; R25): one in
 * each kind of part, two side by side, the three kinds and a mistyped one, and the syntax in code and escaped, which
 * stays text */
export const MOCK_BUTTONS_MARKDOWN = `# デプロイの進め方

結論: 明日の朝に本番へ出す案を勧めます。この進め方でよいですか？ :button[進めて]{.go} :button[待って]{.no}

## 案

- 案 A: 明日の朝に出す :button[A にする]{.go}
- 案 B: 来週まとめて出す :button[B にする]

| 項目 | 確認 |
| --- | --- |
| DB のマイグレーション | :button[確認した]{.other} |
| 告知文 | :button[まだ]{.no} |

> 止める時間は 5 分ほどです。問題ありませんか？ :button[問題ない]{.go}

## 告知の文面 :button[この文面でよい]{.go}

書き方の例: \`:button[はい]\` と書くとボタンになります。

\`\`\`
:button[コードの中は文字のまま]
\`\`\`

\\:button[エスケープしたものも文字のまま]

長い答えの例 :button[本番の前にステージングでもう一度通してから、夕方に出してください]

種類を書き間違えた例 :button[あとで決める]{.yes}

![出す前と後の読み込み時間](chart.png)
`;

/** A short report for the read button at its end (`mockReport=read`; R26). `read-old` adds the 「よんだ」 button an
 * agent with the older SKILL.md writes as its last line, which shows as an ordinary R25 button */
export const MOCK_READ_MARKDOWN = `# ログイン画面の直し

結論: ログインに失敗したときの文言を直し、テストを足しました。本番へ出すのは明日の朝の予定です。

## 直したこと

- パスワードを間違えたときに「メールアドレスかパスワードが違います」と出す
- 5 回続けて失敗したら 10 分待つ案内を出す

## 確かめたこと

| 確かめ | 結果 |
| --- | --- |
| 単体テスト | 42 件通った |
| ブラウザでのログイン | 成功・失敗とも文言どおり |

明日の朝に出してよいですか？ :button[出してよい]{.go} :button[待って]{.no}
`;

/** The withdrawn mock's draft: the first button pressed, as kept in \`draft.json\` */
export const MOCK_BUTTONS_DRAFT = {
  comments: [
    {
      id: "b1",
      quote: "結論: 明日の朝に本番へ出す案を勧めます。この進め方でよいですか？ 進めて 待って",
      comment: "進めて",
      heading: "# デプロイの進め方",
      startLine: 3,
      endLine: 3,
      order: 9,
      button: { at: 0, words: "進めて" },
    },
  ],
  note: "",
};

/** The mock window with images (`mockReport=images`): two shown (a PNG drawn in the page and an SVG), a linked one, and
 * one of each reason an image isn't shown, for the screenshots and the cursor check; then one of each kind of part a
 * media can be dropped on for a new comment (R15) */
export const MOCK_IMAGES_MARKDOWN = `# Images in a report

The scan time by week, as a chart:

![scan time by week](chart.png)

The bird's outline, an SVG: ![outline](outline.svg) inside a line of text.

A status dot no taller than the text, ![ok](status-dot.svg) in the middle of a sentence long enough to wrap onto a second line in a narrow window, so the line's height can be compared with its neighbour's.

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

## Parts

- Outer item
  - Inner item

| Week | Time |
|---|---|
| 1 | 2.4 s |

> A quoted line.

\`\`\`
scan --all
\`\`\`
`;

/** `mockReport=lightbox` (R18): images and a video to enlarge, one a screenshot larger than the window */
export const MOCK_LIGHTBOX_MARKDOWN = `# Enlarging the report's media

The scan time by week, as a chart:

![scan time by week](chart.png)

The bird's outline, an SVG: ![outline](outline.svg) inside a line of text.

[![chart, linked](chart.png)](https://example.com/chart)

The settings window, taken on a large screen:

![the settings window, full size](settings-shot.png)

The screen recording of the bug:

![screen recording](recording.mov)

What the voice sounds like now:

![voice sample](voice.wav)

- ![missing chart](missing.png)
`;

export function mockLightbox(): ShownMedia[] {
  const images = mockImages();
  return [
    ...images.slice(0, 2),
    { ...mockCopy("4.png"), kind: "image", url: blobOf(mockScreenshot()) },
    ...mockMedia().slice(0, 2),
    { src: "missing.png", failed: "missing" },
  ];
}

/** A made-up screenshot larger than the window, with text too small to read until shown at its own size (R18) */
function mockScreenshot(): string {
  const canvas = document.createElement("canvas");
  canvas.width = 2400;
  canvas.height = 1600;
  const g = canvas.getContext("2d");
  if (!g) return "";
  g.fillStyle = "#1e1d24";
  g.fillRect(0, 0, 2400, 1600);
  g.fillStyle = "#2a2833";
  g.fillRect(0, 0, 2400, 64);
  g.fillStyle = "#e9e6de";
  g.font = "bold 28px sans-serif";
  g.fillText("Settings — Tomarigi", 32, 42);
  g.font = "11px sans-serif";
  for (let row = 0; row < 60; row++) {
    for (let col = 0; col < 4; col++) {
      g.fillStyle = row % 7 === 3 ? "#e8c27e" : "#bdb8ad";
      g.fillText(`Row ${row + 1}.${col + 1}: the session scan took ${(1.2 + ((row * 7 + col * 3) % 40) / 10).toFixed(1)} s on this machine`, 40 + col * 590, 110 + row * 24);
    }
  }
  g.strokeStyle = "#c58b3a";
  g.lineWidth = 4;
  g.strokeRect(2, 2, 2396, 1596);
  return canvas.toDataURL("image/png");
}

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
  const pngUrl = blobOf(canvas.toDataURL("image/png"));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="32" viewBox="0 0 48 32"><ellipse cx="22" cy="18" rx="16" ry="11" fill="#8fb4e8"/><circle cx="36" cy="11" r="7" fill="#8fb4e8"/><path d="M42 11 l6 2 -6 2z" fill="#e8c27e"/></svg>`;
  const svgUrl = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  const dot = `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 12 12"><circle cx="6" cy="6" r="5" fill="#7cc48a"/></svg>`;
  const dotUrl = URL.createObjectURL(new Blob([dot], { type: "image/svg+xml" }));
  return [
    { ...mockCopy("1.png"), kind: "image", url: pngUrl },
    { ...mockCopy("2.svg"), kind: "image", url: svgUrl },
    { ...mockCopy("3.svg"), kind: "image", url: dotUrl },
    { src: "missing.png", failed: "missing" },
    { src: "notes.txt", failed: "not-media" },
    { src: "big.jpg", failed: "too-large-media" },
    { src: "late.png", failed: "total" },
    { src: "https://example.com/404.png", failed: "download-failed" },
    { src: "https://example.com/slow.png", failed: "timeout-media" },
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
    { ...mockCopy("1.mov"), kind: "video", url: tone },
    { ...mockCopy("2.wav"), kind: "audio", url: tone },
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
  const failures: Record<number, MediaFailure> = { 1: "sign-in", 2: "redirect", 3: "timeout-media", 4: "place-changed" };
  const items: RemoteItem[] = REMOTE.map((r, i) => ({
    ...r,
    state: states[i],
    failed: states[i] === "failed" ? failures[i] : undefined,
    retry: states[i] === "failed" && failures[i] === "timeout-media",
  }));
  const media: ShownMedia[] = [
    chart,
    ...items.map((item, i): ShownMedia =>
      item.state === "shown" ? shown(i) : item.failed ? { src: item.src, failed: item.failed } : { src: item.src, waiting: item.host },
    ),
  ];
  return { items, progress: kind === "remote-fetching" ? { done: 1, total: 5 } : undefined, media };
}
