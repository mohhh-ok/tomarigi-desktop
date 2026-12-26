// The report window (docs/design/reports.md "The report window"), `?view=report&id=<id>`: the report laid out, comments on
// selected text, a note about the whole report, and one send
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { MdCheck, MdOutlineComment, MdOutlineSmartButton } from "react-icons/md";
import { t, uiIsJapanese } from "@/lib/i18n";
import {
  confirmsByEnter,
  answerField,
  noteKey,
  copyAllText,
  attachmentsOf,
  hasWriting,
  showsSelectHint,
  keepsComment,
  sentResult,
  shownQuote,
  normalize,
  type MediaLabel,
  type ReportComment,
  type ReportDraft,
  type ReportEntry,
} from "@/lib/reports";
import { notShownHtml, renderReport, type Draggable, type ShownMedia } from "@/lib/report-markdown";
import type { MediaEntry } from "@/lib/report-media";
import {
  MOCK_IMAGES_MARKDOWN,
  MOCK_LIGHTBOX_MARKDOWN,
  mockLightbox,
  MOCK_MEDIA_MARKDOWN,
  MOCK_REMOTE_MARKDOWN,
  MOCK_REPORT_MARKDOWN,
  MOCK_BUTTONS_MARKDOWN,
  MOCK_READ_MARKDOWN,
  MOCK_BUTTONS_DRAFT,
  mockGalleryReport,
  mockImages,
  mockMedia,
  mockRemote,
} from "./mock-reports";
import { RemoteBar, shownOf, useReportRemote, type RemoteMock } from "./report-remote";
import { Phrase } from "./phrase";
import { markComments } from "./report-marks";
import { AttachButton, AttachmentList, DropHint } from "./report-attachments";
import { useReportAttachments, type AttachmentsState } from "./use-report-attachments";
import { useReportMediaDrag, useWithdrawnTabLabels } from "./use-report-media-drag";
import { followCommand } from "./use-app-list";
import { useReportLinkSelection } from "./use-report-link-selection";
import { useReportLightbox, useTinyEnlargeButtons } from "./use-report-lightbox";
import { ReportLightbox } from "./report-lightbox";
import { ReportSearch, useReportSearch } from "./report-search";
import { useReportKeys } from "./use-report-keys";
import { ReportDialog } from "./report-dialog";
import { HANDLE, hasDraggableMedia, mediaKindOf, mediaNameOf, type DraggedMedia } from "@/lib/report-media-drag";
import { lineAt, locate, mediaLabel, PART, partQuote, partRange } from "@/lib/report-part";
import { pressedButtons, pressOf } from "@/lib/report-buttons";
import { ACTIVE_MARKS, MARKED, marksOf, mediaFilesOf, mediaRefsOf, rangeText, SECRET_UI } from "@/lib/report-marks";
import { mockAttachments } from "./mock-attachments";
import { mockSecrets, mockSecretsReport, type MockSecretsKind } from "./mock-secrets";
import { SecretFields } from "./report-secret-field";
import { useReportSecrets } from "./use-report-secrets";
import type { OpenReports, SendWith } from "@/lib/open-reports";
import type { SecretLook } from "@/lib/report-secrets";
import { BY_SELECTION, SelectionBox, type Box, type BoxClose } from "./report-selection-box";
import { copyText } from "@/lib/clipboard";
import { useCopyStatus } from "./use-copy-status";
import { copyStatus, reportCopy, type ReportCopy } from "@/lib/copy-status";
import { seenLine, type Rect } from "@/lib/report-box";
import { anyWritten, closeWords, isUnsent, secretsWritten, type EndedNotice, type Written } from "@/lib/report-list";
import {
  CLOSE_NOTE_ID,
  ClosableNotice,
  CloseSessionButton,
  CloseSessionNote,
  besideClose,
  leadOf,
  type CloseSessionProps,
} from "./report-closable";
import "./styles/report.css";
import { isNarrow, seenArea } from "./report-narrow";

// Pressed on, these keep the box by a selection open: the enlarge button, an image a click enlarges, the view (R18)
const ZOOM_KEEPS_BOX = ".report-media-enlarge, [data-zoom] > img, .report-lightbox";

export interface Loaded {
  entry: ReportEntry;
  markdown: string;
  draft?: ReportDraft;
  media?: ShownMedia[];
}

export type Mock =
  | "sample"
  | "draft"
  | "asking"
  | "withdrawn"
  | "send-failed"
  | "save-failed"
  | "images"
  | "images-withdrawn"
  | "media"
  | "lightbox"
  | "remote"
  | "remote-fetching"
  | "remote-failed"
  | "attachments"
  | "attachments-one"
  | "attachments-drop"
  | "attachments-withdrawn"
  | "many"
  | "gallery"
  | "fields"
  | "buttons"
  | "buttons-withdrawn"
  | "read"
  | "read-old"
  | "closable"
  | MockSecretsKind;

/** Each copy's URL on the tomarigi-report scheme: the window reads the report's own folder and nothing else (R13).
 * An entry from a command before audio and video has no kind: it is an image */
function shownMedia(id: string, entries: MediaEntry[]): ShownMedia[] {
  return entries.map((e) => shownOf(id, e));
}

/** A copy that doesn't load (an image) or play (audio, video) turns into its alt text and why. True when it did */
function onMediaError(e: Event): boolean {
  const el = e.target;
  if (!(el instanceof HTMLImageElement || el instanceof HTMLMediaElement) || !el.closest(".report-markdown")) return false;
  const alt = el instanceof HTMLImageElement ? el.alt : (el.getAttribute("aria-label") ?? "");
  // Its copy is still in the report: it stays draggable by its tab before its alt text (R15). The tab goes with it
  const whole = el.closest<HTMLElement>(".report-media") ?? el;
  const file = whole.dataset.media;
  const label = whole.querySelector(".report-media-handle")?.getAttribute("title") ?? undefined;
  const drag: Draggable | undefined = file ? { file, kind: mediaKindOf(whole), name: mediaNameOf(whole), label } : undefined;
  const holder = document.createElement("span");
  holder.innerHTML = notShownHtml(alt, el instanceof HTMLImageElement ? "unreadable" : "unplayable", undefined, drag);
  whole.replaceWith(...holder.childNodes);
  return true;
}

/** The shown comment's marks set apart from the others */
function showActive(article: HTMLElement, active: string | null) {
  for (const m of article.querySelectorAll(ACTIVE_MARKS)) m.classList.remove("active");
  if (active) for (const m of article.querySelectorAll(marksOf(active))) m.classList.add("active");
}

/** The page's own ⌘A would take the side list and the buttons too (R20) */
function selectArticle(article: HTMLElement | null) {
  const sel = window.getSelection();
  if (!article || !sel) return;
  const range = document.createRange();
  range.selectNodeContents(article);
  sel.removeAllRanges();
  sel.addRange(range);
}

/** The range ⌘A selects: the article's contents whole, which a drag never gives (it ends in text) */
function isWholeArticle(range: Range, article: HTMLElement): boolean {
  return (
    range.startContainer === article && range.startOffset === 0 && range.endContainer === article && range.endOffset === article.childNodes.length
  );
}

// reports.rs SendOutcome
type SendOutcome = "sent" | "withdrawn" | "failed";
// reports.rs CloseSession
type CloseSessionOutcome = "closed" | "notClosed" | "ended";

/** What of the report's entry changes while it is shown */
type Live = Pick<ReportEntry, "closable" | "sessionClosed">;
const liveOf = ({ closable, sessionClosed }: Live): Live => ({ closable, sessionClosed });
const MOCK_CLOSE_MS = 600;

const SAVE_DELAY_MS = 300;
// How long a deleted comment can be put back
const UNDO_MS = 6000;
// How long the press that closes a session is held after another report ended in the window
const NEXT_PRESS_MS = 1000;

/** The mock kinds that are no longer waited for (R9) */
export const mockWithdrawn = (kind: Mock) => kind === "withdrawn" || kind === "attachments-withdrawn" || kind === "images-withdrawn" || kind === "buttons-withdrawn" || kind === "secrets-withdrawn";

/** The mock report of a kind; `over` is its row's own entry when it is one of a list (R21) */
export function mockLoaded(kind: Mock, over?: Partial<ReportEntry>): Loaded {
  const loaded = mockKind(kind);
  return over ? { ...loaded, entry: { ...loaded.entry, ...over } } : loaded;
}

function mockKind(kind: Mock): Loaded {
  const entry: ReportEntry = {
    id: "mock-1",
    agent: "claude",
    sessionId: "mock",
    cwd: "/work/app",
    source: "report.md",
    title: "Speed of the session scan",
    sentAt: Date.now(),
    withdrawn: mockWithdrawn(kind),
  };
  if (kind.startsWith("attachments")) return { entry, markdown: MOCK_REPORT_MARKDOWN, draft: mockAttachments(kind).draft };
  if (kind === "images" || kind === "images-withdrawn") return { entry, markdown: MOCK_IMAGES_MARKDOWN, media: mockImages() };
  if (kind === "media") return { entry, markdown: MOCK_MEDIA_MARKDOWN, media: mockMedia() };
  if (kind === "fields") return {
    entry: { ...entry, title: "打ち合わせ" },
    markdown: "# 打ち合わせ\n\n:input[希望日はいつですか？]\n\n:input[何時からがよいですか？]\n\nオンラインで開催しますか？ :button[はい]{.go}",
  };
  if (kind === "buttons") return { entry, markdown: MOCK_BUTTONS_MARKDOWN, media: mockImages() };
  if (kind === "buttons-withdrawn") return { entry, markdown: MOCK_BUTTONS_MARKDOWN, media: mockImages(), draft: structuredClone(MOCK_BUTTONS_DRAFT) };
  if (kind.startsWith("secrets")) {
    const { title, markdown } = mockSecretsReport(kind as MockSecretsKind);
    return { entry: { ...entry, title, secretsSaved: kind === "secrets-withdrawn" }, markdown };
  }
  if (kind === "closable") {
    // `mockClosable`: the state, `closed` for a session closed by hand, `none` for a report without the flag
    const state = new URLSearchParams(location.search).get("mockClosable") ?? "ready";
    const live = state === "closed" ? { withdrawn: true, sessionClosed: true } : state === "none" ? {} : { closable: state as ReportEntry["closable"] };
    return { entry: { ...entry, ...live }, markdown: MOCK_REPORT_MARKDOWN };
  }
  if (kind === "read") return { entry, markdown: MOCK_READ_MARKDOWN };
  if (kind === "read-old") return { entry, markdown: `${MOCK_READ_MARKDOWN}\n:button[よんだ]{.go}\n` };
  if (kind === "lightbox") return { entry, markdown: MOCK_LIGHTBOX_MARKDOWN, media: mockLightbox() };
  if (kind.startsWith("remote")) return { entry, markdown: MOCK_REMOTE_MARKDOWN, media: mockRemote(kind).media };
  if (kind === "gallery") {
    const g = mockGalleryReport(uiIsJapanese());
    const lines = g.markdown.split("\n");
    const comments = g.comments.map(({ quote, comment }, i) => {
      const line = lines.findIndex((l) => l.includes(quote)) + 1;
      const heading = lines.slice(0, line).findLast((l) => l.startsWith("#"));
      return { id: `g${i + 1}`, quote, comment, heading, startLine: line, endLine: line, order: g.markdown.indexOf(quote) };
    });
    return { entry: { ...entry, cwd: "~/Dev/blog", title: g.title }, markdown: g.markdown, media: g.media, draft: { comments, note: g.note } };
  }
  const draft: ReportDraft | undefined =
    kind === "sample"
      ? undefined
      : {
          comments: [
            { id: "c1", quote: "2.4 s", comment: "Is this with the cache cold on purpose?", heading: "# Speed of the session scan", startLine: 3, endLine: 3, order: 40 },
            { id: "c2", quote: "keep the tail cache warm across polls", comment: "Yes, do this first.", heading: "## What to do", startLine: 15, endLine: 15, order: 220 },
          ],
          note: "Looks right. Go ahead with the cache.",
        };
  // Many comments, so the side list scrolls under the note's block
  if (kind === "many" && draft) {
    const quotes = ["cold", "warm", "40", "read each tail once per poll", "leave the 1 MiB read back as it is", "scanSessions"];
    for (const [i, quote] of quotes.entries())
      draft.comments.push({ id: `m${i}`, quote, comment: `Comment ${i + 3} on “${quote}”, long enough to wrap onto a second line.`, order: 300 + i * 10 });
  }
  return { entry, markdown: MOCK_REPORT_MARKDOWN, draft };
}

const MEDIA_WORD = { image: "reportQuoteImage", video: "reportQuoteVideo", audio: "reportQuoteAudio" } as const;
/** A media a comment is on, as its card names it: "Image: <alt>" */
const mediaWord = (m: MediaLabel) => t(MEDIA_WORD[m.kind], m.name);

/** The outline and chip over a part of the report a held media would make a new comment on (R15). The part is in the
 * article's own HTML, so they are laid over it rather than drawn into it, and follow it each frame as the page scrolls */
function NewCommentTarget({ part }: { part: Element }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    let frame = 0;
    const place = () => {
      const el = ref.current;
      if (el) {
        const r = part.getBoundingClientRect();
        el.style.transform = `translate(${r.left}px, ${r.top}px)`;
        el.style.width = `${r.width}px`;
        el.style.height = `${r.height}px`;
      }
      frame = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [part]);
  return (
    <div ref={ref} className="report-new-comment-target report-drop-target">
      <DropHint text={t("reportAttachDropNewComment")} />
    </div>
  );
}

/** A report that ended in the window, named by itself: the call may answer after another row is shown */
export interface Ended {
  id: string;
  how: "sent" | "closed" | "askedToClose" | "sessionClosed";
  title: string;
}

/** What the window around one report gives it when it holds several (R21, `ReportWindow`) */
export interface InWindow {
  // The mock's row: its entry and the draft it had when the row was left
  mockEntry?: Partial<ReportEntry>;
  mockDraft?: ReportDraft;
  onDraft?: (draft: ReportDraft) => void;
  onWritten?: (draft: boolean) => void;
  // What was written here and couldn't be saved, kept while the window is open so leaving the row loses nothing
  failedDraft?: ReportDraft;
  onFailedDraft?: (draft: ReportDraft | null) => void;
  // The report ended in this window (sent, or closed): the window says so over the next one
  onEnded?: (ended: Ended) => void;
  // Other reports are left in the window: ending this one shows the next, so the words say so instead of the window closing
  othersLeft?: boolean;
  // The report before this one just ended in this window: said for a few seconds right above the buttons pressed (R21)
  ended?: EndedNotice | null;
  // Where it was scrolled to when its row was left, and where it is when the row is left now
  scrollTop?: number;
  onLeave?: (scrollTop: number) => void;
  // The list is open over the report, or the window's close dialog is open: the report's keys (R20) are left to it
  keysPaused?: boolean;
  // Whose report it is, with the button to its session (R22): the first line, from 960 px (under it, in the list's bar)
  sessionLine?: ReactNode;
  // ⇧⌘W: the window's close dialog (R24)
  onCloseAll?: () => void;
  // A row's close button or ⌘W asked to close this report: run its close once it is loaded (R24)
  closeAsk?: { id: string; at: number } | null;
  // That ask was taken: the window forgets it, so coming back to this row later doesn't ask again
  onCloseAskDone?: () => void;
  // This report's own dialog opened or closed, so the window holds the list and its keys meanwhile (R24)
  onAsking?: (open: boolean) => void;
  // The window's "Close all" runs: this report leaving the list is that, not the agent gone
  endingAll?: boolean;
}

const copyLabel = (said: ReportCopy | null, idle: "reportBoxCopy" | "reportCopyAll") =>
  t(said === "copied" ? "reportCopied" : said === "failed" ? "reportBoxCopyFailed" : idle);

function CommentsHeading({ count }: { count: number }) {
  return (
    <>
      {t("reportCommentsHeading")}
      {count > 0 && <span className="report-comments-count">{count}</span>}
    </>
  );
}

export function ReportApp({ id, mock, open, inWindow }: { id: string; mock?: Mock; open: OpenReports; inWindow: InWindow }) {
  const [loaded, setLoaded] = useState<Loaded | null | undefined>(mock ? mockLoaded(mock, inWindow.mockEntry) : undefined);
  const [draft, setDraft] = useState<ReportDraft>(inWindow.mockDraft ?? loaded?.draft ?? { comments: [], note: "" });
  const inWindowRef = useRef(inWindow);
  inWindowRef.current = inWindow;
  const [withdrawn, setWithdrawn] = useState(loaded?.entry.withdrawn ?? false);
  const [live, setLive] = useState<Live>(loaded ? liveOf(loaded.entry) : {});
  // The media can be dragged out to another app on this platform (issue #47); the mock has it as macOS does, unless
  // `noDragOut` is in its address (Linux)
  const [dragOut, setDragOut] = useState(!!mock && !new URLSearchParams(location.search).has("noDragOut"));
  const [saveFailed, setSaveFailed] = useState(mock === "save-failed" || !!inWindow.failedDraft);
  const [editing, setEditing] = useState<string | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  // The close dialog open: R8's for a report with something written, or the withdrawn report's (R24)
  const [asking, setAsking] = useState<null | "write" | "withdrawn">(mock === "asking" ? "write" : null);
  // Kept by the window, as a send goes on when another report is shown. Withdrawn, there is nothing to send any more
  const held = open.of(id);
  const { ending: finishing } = held;
  const sendable = !!loaded && !withdrawn;
  const replaceAsk = sendable ? held.replaceAsk : null;
  const notSaved = sendable ? held.notSaved : null;
  const sendFailed = held.sendFailed || mock === "send-failed";
  const dialogOpen = !!asking || !!replaceAsk;
  // Where the focus was when the dialog opened: read before its first button takes it (autoFocus), and given back when
  // it closes that way (R20)
  const focusBeforeDialog = useRef<Element | null>(null);
  const dialogWasOpen = useRef(false);
  if (dialogOpen && !dialogWasOpen.current) focusBeforeDialog.current = document.activeElement;
  dialogWasOpen.current = dialogOpen;
  const mockedSecrets = useMemo(() => (mock?.startsWith("secrets") ? mockSecrets(id, mock as MockSecretsKind) : undefined), [id, mock]);
  const secrets = useReportSecrets({ id, open, markdown: loaded?.markdown, mock: mockedSecrets, hold: dialogOpen });
  const has: Written = { draft: hasWriting(draft), ...secretsWritten(held, !!loaded?.entry.secretsSaved) };
  const written = anyWritten(has);
  const [copied, showCopied] = useCopyStatus<ReportCopy>();
  // Put in after the first paint, so the status line is already there when its words come and a screen reader says them
  const [endedText, setEndedText] = useState<EndedNotice | null>(null);
  const endedAt = inWindow.ended?.at;
  useEffect(() => setEndedText(inWindowRef.current.ended ?? null), [endedAt]);
  // The next report's press lies where the last one's was: a second press meant for that one must not close this
  // report's session unread
  const heldFor = () => (endedAt ?? 0) + NEXT_PRESS_MS - Date.now();
  const [justCame, setJustCame] = useState(() => heldFor() > 0);
  useLayoutEffect(() => {
    const left = heldFor();
    setJustCame(left > 0);
    if (left <= 0) return;
    const timer = setTimeout(() => setJustCame(false), left);
    return () => clearTimeout(timer);
  }, [endedAt]);
  // The comment shown on both sides: its marked text and its place in the list (R6)
  // The gallery's shot shows its second comment as the shown one
  const [active, setActive] = useState<string | null>(mock === "gallery" ? "g2" : null);
  const [deleted, setDeleted] = useState<ReportComment | null>(null);
  useEffect(() => {
    if (!deleted) return;
    const timer = setTimeout(() => setDeleted(null), UNDO_MS);
    return () => clearTimeout(timer);
  }, [deleted]);
  const articleRef = useRef<HTMLElement>(null);
  const sideRef = useRef<HTMLElement>(null);
  const columnsRef = useRef<HTMLDivElement>(null);
  const composeRef = useRef<HTMLDivElement>(null);
  // Narrow, the note and "Send to AI" are a band fixed to the window's bottom whose height changes with what is
  // attached: the page ends with that much room, so the end of the comments scrolls out from under it
  useEffect(() => {
    const compose = composeRef.current;
    const columns = columnsRef.current;
    if (!compose || !columns) return;
    const seen = new ResizeObserver(() => columns.style.setProperty("--report-compose-h", `${compose.offsetHeight}px`));
    seen.observe(compose);
    return () => seen.disconnect();
  }, [loaded]);
  const bodyRef = useRef<HTMLElement>(null);
  const draftRef = useMemo(() => open.draft(id), [open, id]);
  if (loaded) draftRef.current = draft;
  const mockAttachState = useMemo(() => (mock?.startsWith("attachments") ? mockAttachments(mock).state : undefined), [mock]);
  // A copy fetched from the network takes the place of what stood for it
  const fetched = useCallback(
    (shown: ShownMedia) => setLoaded((l) => (l?.media ? { ...l, media: l.media.map((m) => (m.src === shown.src ? shown : m)) } : l)),
    [],
  );
  const remoteMock = useMemo<RemoteMock | undefined>(
    () => (mock?.startsWith("remote") ? mockRemote(mock) : mock ? { items: [] } : undefined),
    [mock],
  );
  const remote = useReportRemote(id, remoteMock, fetched);
  // Sending or closing waits for the images' fetch to stop (up to 3 s): meanwhile nothing else ends the report, starts a
  // fetch or attaches a file (one that came after the send would never reach the agent). The ref is read at once, so a
  // second press before the next render does nothing too
  const finishingRef = useMemo(() => ({ get current() { return open.of(id).ending; } }), [open, id]);
  const attach = useReportAttachments({ id, mock: !!mock, withdrawn, endingRef: finishingRef, draftRef, setDraft, mockState: mockAttachState });
  // The part of the report a media held over it would make a new comment on (R15)
  const [partOver, setPartOver] = useState<Element | null>(null);
  const newCommentRef = useRef<(part: Element, media: DraggedMedia, at: { x: number; y: number }) => void>(() => {});
  useReportLinkSelection(articleRef);
  const lightbox = useReportLightbox(articleRef);
  useReportMediaDrag({
    id,
    mock: !!mock,
    dragOut,
    withdrawn,
    endingRef: finishingRef,
    hover: attach.hover,
    hoverPart: setPartOver,
    attachMedia: attach.attachMedia,
    newComment: (part, media, at) => newCommentRef.current(part, media, at),
  });

  useEffect(() => {
    if (mock) return;
    void invoke<{ entry: ReportEntry; markdown: string; draft?: ReportDraft | null; media?: MediaEntry[] | null; dragOut?: boolean } | null>(
      "reports_get",
      { id },
    ).then((got) => {
      if (!got) return setLoaded(null);
      const media = got.media ? shownMedia(id, got.media) : undefined;
      setLoaded({ entry: got.entry, markdown: got.markdown, draft: got.draft ?? undefined, media });
      const written = inWindowRef.current.failedDraft ?? got.draft;
      if (written) setDraft({ comments: written.comments ?? [], note: written.note ?? "", noteAttachments: written.noteAttachments ?? [] });
      setWithdrawn(got.entry.withdrawn);
      setLive(liveOf(got.entry));
      setDragOut(!!got.dragOut);
    });
  }, [id, mock]);

  // Back where it was read when its row was shown before (R21); the scroller is the layout's
  const scroller = () => (isNarrow() ? columnsRef.current : bodyRef.current);
  const scrollPut = useRef(false);
  const scrolledTo = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (!loaded || scrollPut.current) return;
    scrollPut.current = true;
    const top = inWindowRef.current.scrollTop;
    const el = scroller();
    if (!top || !el) return;
    el.scrollTop = top;
    scrolledTo.current = el.scrollTop;
  }, [loaded]);
  // The secret fields are drawn after the report's own text (#85), and without them the page can be too short to scroll
  // that far: put again, unless it was scrolled since
  const [fieldsDrawn, setFieldsDrawn] = useState(false);
  const onFieldsDrawn = useCallback(() => {
    setFieldsDrawn(true);
    const top = inWindowRef.current.scrollTop;
    const el = scroller();
    if (top && el && el.scrollTop === scrolledTo.current) el.scrollTop = top;
  }, []);
  // Kept as it scrolls: by the time the report leaves the window its elements may be gone
  const onScrolled = (e: React.UIEvent) => {
    if (scrollPut.current && e.target === scroller()) inWindowRef.current.onLeave?.((e.target as HTMLElement).scrollTop);
  };

  // The agent stops waiting (interrupted, the session ended, a newer report of the same file): the window says so (R9)
  useEffect(() => {
    if (mock) {
      // For tools/report-secret-check.mjs
      const gone = () => setWithdrawn(true);
      // For tools/report-closable-check.mjs: the entry as the app's list would have it
      const changed = (e: Event) => {
        const entry = (e as CustomEvent<Live & { withdrawn?: boolean }>).detail;
        setLive(liveOf(entry));
        if (entry.withdrawn) setWithdrawn(true);
      };
      window.addEventListener("mock-withdrawn", gone);
      window.addEventListener("mock-live", changed);
      return () => {
        window.removeEventListener("mock-withdrawn", gone);
        window.removeEventListener("mock-live", changed);
      };
    }
    return followCommand<ReportEntry>("reports_list", "reports-changed", (list) => {
      const now = list.find((r) => r.id === id);
      if (now) setLive(liveOf(now));
      // Off the list while its own send or close runs, or the window's "Close all" (R24), is that ending, not the
      // agent gone (R21: the window shows the next report instead)
      if (now ? now.withdrawn : !finishingRef.current && !inWindowRef.current.endingAll) setWithdrawn(true);
    });
  }, [id, mock, finishingRef]);

  const save = useCallback(
    (written: ReportDraft) => {
      const answered = (saved: boolean) => {
        inWindowRef.current.onFailedDraft?.(saved ? null : written);
        setSaveFailed(!saved);
      };
      invoke<boolean>("reports_save_draft", { id, draft: written }).then(answered, () => answered(false));
    },
    [id],
  );
  // Every change is kept as it is typed, so quitting the app brings it back (R9)
  const firstSave = useRef(true);
  // The change waiting for its save: written at once when the report leaves the window (its row changed, R21), so the
  // last keys typed before that aren't lost
  const unsaved = useRef<ReportDraft | null>(null);
  const hasDraft = has.draft;
  useEffect(() => {
    // Before its draft is read, the empty draft here would mark the row as having nothing written, and its close
    // button would then end it without asking (R24)
    if (!mock && !loaded) return;
    // The row shows whether something is written as it is typed (R21)
    inWindowRef.current.onWritten?.(hasDraft);
  }, [mock, loaded, hasDraft]);
  useEffect(() => {
    if (!mock && !loaded) return;
    if (mock) return inWindowRef.current.onDraft?.(draft);
    if (firstSave.current) {
      firstSave.current = false;
      return;
    }
    unsaved.current = draft;
    const timer = setTimeout(() => {
      unsaved.current = null;
      save(draft);
    }, SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [draft, save, mock, loaded]);
  useEffect(
    () => () => {
      if (unsaved.current) save(unsaved.current);
      unsaved.current = null;
    },
    [save],
  );

  const beginEnd = useCallback(() => open.begin(id), [open, id]);
  const endEnd = useCallback(() => open.change(id, { ending: false }), [open, id]);

  // The app closes the window once the close is done (reports.rs reports_discard); when the call itself fails, the
  // window can be closed again
  const title = loaded?.entry.title ?? "";
  const discard = useCallback(async () => {
    const ended = () => inWindowRef.current.onEnded?.({ id, how: "closed", title });
    setAsking(null);
    if (!beginEnd()) return;
    // A value being saved gets into its file all the same, and the agent is told so only if it is before the close (#85)
    await open.saved([id]);
    if (mock) {
      console.info(`[mock] report closed ${id}`);
      endEnd();
      return ended();
    }
    invoke("reports_discard", { id }).then(ended, endEnd);
  }, [id, open, mock, title, beginEnd, endEnd]);

  // closeRequest: the close request button (docs/design/close-requests.md "The button"); read: the read button at the
  // end of the report (R26). Both send what is written too
  const { beforeSend } = secrets;
  // agreed: the values the user agreed to replace
  const send = useCallback(async (with_: SendWith = {}, agreed: SecretLook[] = []) => {
    if (!loaded) return;
    setAsking(null);
    if (!beginEnd()) return;
    open.change(id, { replaceAsk: null, notSaved: null, sendFailed: false });
    // What is entered in a secret field is saved first, whichever way it is sent (#85)
    if (!(await beforeSend(with_, agreed))) return endEnd();
    const result = { ...sentResult(loaded.entry.title, loaded.entry.source, draftRef.current), ...with_ };
    const ended = () => inWindowRef.current.onEnded?.({ id, how: with_.closeRequest ? "askedToClose" : "sent", title: loaded.entry.title });
    if (mock) {
      console.info("[mock] report sent", result);
      endEnd();
      return ended();
    }
    let outcome: SendOutcome = "failed";
    try {
      outcome = await invoke<SendOutcome>("reports_send", { id, result });
    } catch {
      // As a send that couldn't be written: nothing was sent, and the user can send again
    } finally {
      if (outcome !== "sent") endEnd();
    }
    if (outcome === "sent") ended();
    // The agent no longer waits: the window stays, showing that, and can still be closed
    if (outcome === "withdrawn") setWithdrawn(true);
    if (outcome === "failed") open.change(id, { sendFailed: true });
  }, [id, open, loaded, mock, draftRef, beginEnd, endEnd, beforeSend]);
  const goBack = () => open.change(id, { replaceAsk: null });

  // Ends the report and closes its session's pane (docs/design/close-requests.md "The press")
  const closeSession = useCallback(async () => {
    if (!loaded || !beginEnd()) return;
    open.change(id, { closeSession: "closing" });
    let outcome: CloseSessionOutcome = "notClosed";
    try {
      if (mock) {
        await new Promise((r) => setTimeout(r, MOCK_CLOSE_MS));
        if (!new URLSearchParams(location.search).has("mockCloseFails")) outcome = "closed";
      } else {
        // The app reads the saved draft: what was taken away a moment ago must not hold the press back
        if (unsaved.current) await invoke("reports_save_draft", { id, draft: unsaved.current });
        outcome = await invoke<CloseSessionOutcome>("reports_close_session", { id });
      }
    } catch {
      // As a pane that didn't close
    }
    if (outcome === "notClosed") {
      endEnd();
      return open.change(id, { closeSession: "failed" });
    }
    if (mock) endEnd();
    if (outcome === "closed") inWindowRef.current.onEnded?.({ id, how: "sessionClosed", title: loaded.entry.title });
  }, [id, open, loaded, mock, beginEnd, endEnd]);
  // To the field that stopped a send, also when it did while another report was shown; once, as after that the report
  // comes back where it was read (R21)
  useEffect(() => {
    // Before the fields are drawn the place to go to isn't the one it will be
    if (!fieldsDrawn || !notSaved || notSaved.seen) return;
    articleRef.current?.querySelectorAll(SECRET_UI)[notSaved.field]?.scrollIntoView({ block: "center", behavior: "smooth" });
    open.change(id, { notSaved: { ...notSaved, seen: true } });
  }, [open, id, notSaved, fieldsDrawn]);

  // This report is closed (its row's close button or ⌘W, R24): with nothing written it ends at once, otherwise ask
  // first (R8; a withdrawn report's own dialog, R24). The window's close button is the window's (report-window.tsx).
  // While the dialog is open, a second close does nothing more (R20)
  const closeRequested = useRef(() => {});
  closeRequested.current = () => {
    if (finishingRef.current || dialogOpen || loaded === undefined) return;
    if (!written) return void discard();
    setAsking(withdrawn ? "withdrawn" : "write");
  };
  // Asked from its row, maybe before it was shown: once it is loaded (R24)
  const closeAskAt = inWindow.closeAsk?.id === id ? inWindow.closeAsk.at : undefined;
  useEffect(() => {
    if (closeAskAt === undefined || loaded === undefined) return;
    inWindowRef.current.onCloseAskDone?.();
    closeRequested.current();
  }, [closeAskAt, loaded]);
  // The window holds its list and keys while this report's dialog is open (R24)
  useEffect(() => {
    inWindowRef.current.onAsking?.(dialogOpen);
  }, [dialogOpen]);
  useEffect(() => () => inWindowRef.current.onAsking?.(false), []);
  // Withdrawn while R8's dialog is open: there is nothing to send any more, so it is shown as R9 says (R24)
  useEffect(() => {
    if (!withdrawn) return;
    setAsking((now) => (now === "write" ? null : now));
  }, [withdrawn]);

  const html = useMemo(() => (loaded ? renderReport(loaded.markdown, loaded.media, dragOut) : ""), [loaded, dragOut]);
  // Keep the same HTML prop across window updates so React leaves the live textareas and their carets in place.
  const articleHtml = useMemo(() => ({ __html: html }), [html]);
  const lines = useMemo(() => loaded?.markdown.split("\n") ?? [], [loaded]);

  // The media put in place of one that failed has no mark: the marks are made again
  const activeRef = useRef(active);
  activeRef.current = active;
  // `error` doesn't bubble, so it is caught on its way down
  useEffect(() => {
    const article = articleRef.current;
    if (!article) return;
    const onError = (e: Event) => {
      if (!onMediaError(e)) return;
      markComments(article, draftRef.current.comments);
      showActive(article, activeRef.current);
    };
    article.addEventListener("error", onError, true);
    return () => article.removeEventListener("error", onError, true);
  }, [html]);
  useTinyEnlargeButtons(articleRef, html);
  useWithdrawnTabLabels(articleRef, html, dragOut && withdrawn);

  // The marks are made again only when the comments change: showing another comment only moves a class, so a selection
  // being dragged in the report isn't cut by the text being wrapped again under it
  useLayoutEffect(() => {
    const article = articleRef.current;
    if (article) markComments(article, draft.comments);
  }, [html, draft.comments]);
  useLayoutEffect(() => {
    const article = articleRef.current;
    if (article) showActive(article, active);
  }, [html, draft.comments, active]);
  useLayoutEffect(() => {
    const fields = articleRef.current?.querySelectorAll<HTMLTextAreaElement>("textarea[data-field]");
    if (!fields?.length) return;
    const answers = new Map(draft.comments.map((c) => [c.field, c.comment]));
    for (const field of fields) {
      const value = answers.get(Number(field.dataset.field)) ?? "";
      if (field.value !== value) field.value = value;
      field.readOnly = withdrawn || finishing;
    }
  }, [html, draft.comments, withdrawn, finishing]);

  // The buttons the agent put in the report show whether their comment is there, from the draft alone (R25)
  useLayoutEffect(() => {
    const article = articleRef.current;
    if (!article) return;
    const pressed = pressedButtons(draft.comments);
    for (const b of article.querySelectorAll<HTMLButtonElement>(".report-button")) {
      const at = Number(b.dataset.button);
      const on = pressed.has(at);
      b.setAttribute("aria-pressed", String(on));
      b.disabled = withdrawn;
      b.title = withdrawn ? "" : !on ? t("reportButtonAdd") : t(pressOf(draft.comments, at).do === "remove" ? "reportButtonUndo" : "reportButtonShow");
    }
  }, [html, draft.comments, withdrawn]);

  const showMark = (cid: string) => {
    setActive(cid);
    articleRef.current?.querySelector(marksOf(cid))?.scrollIntoView({ block: "center", behavior: "smooth" });
  };
  const showComment = (cid: string) => {
    setActive(cid);
    sideRef.current
      ?.querySelector(`[data-comment="${CSS.escape(cid)}"]`)
      ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };

  // A selection in the report opens the box by it (R6); what happens inside the box isn't a selection in the report
  // Read after the event's default action, so a selection an engine sets while handling the mouseup (a double or triple
  // click's word or line) is there
  const onSelect = (e: React.SyntheticEvent) => {
    if ((e.target as Element).closest?.(`${BY_SELECTION}, ${HANDLE}, .report-button, .report-code-copy, textarea`)) return;
    setTimeout(openBox, 0);
  };
  const openBox = () => {
    if (boxOpenRef.current) return;
    const sel = window.getSelection();
    const article = articleRef.current;
    const body = bodyRef.current;
    if (withdrawn || finishingRef.current || !sel || sel.isCollapsed || !article || !body || !sel.toString().trim()) return;
    const range = sel.getRangeAt(0);
    const within = range.commonAncestorContainer;
    if (!article.contains(within)) return;
    // A path selected in a secret field is for copying, and one that ends in it without the report's text is on nothing
    if ((within instanceof Element ? within : within.parentElement)?.closest(SECRET_UI) || !rangeText(range).trim()) return;
    // The whole report selected by ⌘A is for copying it: a comment on the whole report is the note (R20)
    if (isWholeArticle(range, article)) return;
    const raw = rangeText(range);
    setBox(boxOf(article, body, range, normalize(raw)));
  };
  // The box by a range of the report: its text's place in the Markdown, and its rectangles in the report body's content
  const boxOf = (article: HTMLElement, body: HTMLElement, range: Range, quote: string, at?: { x: number; y: number }): Box => {
    const before = document.createRange();
    before.setStart(article, 0);
    before.setEnd(range.startContainer, range.startOffset);
    const r = range.getBoundingClientRect();
    const rects = [...range.getClientRects()];
    const end = rects[rects.length - 1] ?? r;
    // Long code scrolls sideways in its block, so its line's rectangle runs on past what is seen
    const middle = (end.top + end.bottom) / 2;
    const block = [...article.querySelectorAll("pre")].map((pre) => pre.getBoundingClientRect()).find((b) => b.top <= middle && middle <= b.bottom);
    const last = block ? seenLine(end, block) : end;
    const host = body.getBoundingClientRect();
    const dy = host.top - body.scrollTop;
    const inBody = (r: Rect) => ({ top: r.top - dy, bottom: r.bottom - dy, left: r.left - host.left, right: r.right - host.left });
    return {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      quote,
      raw: rangeText(range),
      order: rangeText(before).length,
      ...locate(article, range, quote, lines),
      sel: inBody(r),
      last: inBody(last),
      ...(at && { at: inBody(lineAt(rects, at.x, at.y)), noCopy: true }),
      range: range.cloneRange(),
    };
  };

  // A media of the report dropped on a part with no comment: a new comment on that part, opened as the box by a
  // selection, with the media attached (R15). The comment is in the draft before the copy's answer, which adds to it
  newCommentRef.current = (part, media, at) => {
    const article = articleRef.current;
    const body = bodyRef.current;
    if (withdrawn || finishingRef.current || !article || !body || !article.contains(part)) return;
    const range = partRange(part);
    const mediaEls = mediaFilesOf(part).els;
    const inPart = mediaEls.map((m) => ({
      alt: m.dataset.alt ?? "",
      name: mediaNameOf(m) ?? m.dataset.media ?? "",
    }));
    const next = boxOf(article, body, range, partQuote(rangeText(range), inPart, (alt) => t("reportImage", alt)), at);
    // A line of media alone has no text to mark: its media are marked instead, found again by their file
    const all = mediaFilesOf(article);
    const onMedia = rangeText(range).trim()
      ? undefined
      : mediaRefsOf(
          all.files,
          mediaEls.map((m) => all.els.indexOf(m)).filter((i) => i >= 0),
        );
    const mediaLabels: MediaLabel[] = mediaEls.map((m, i) => ({ kind: mediaKindOf(m), name: mediaLabel(inPart[i]) }));
    if (box) {
      setBox(null);
      dropIfEmpty(box.id);
    }
    const { id: cid, quote, order, heading, startLine, endLine } = next;
    setDeleted(null);
    setActive(cid);
    const c: ReportComment = {
      id: cid,
      quote,
      comment: "",
      order,
      heading,
      startLine,
      endLine,
      ...(onMedia?.length && { media: onMedia, mediaLabels }),
    };
    setDraft((d) => ({ ...d, comments: [...d.comments, c] }));
    setBox(next);
    attach.attachMedia({ comment: cid }, media);
  };

  const boxOpenRef = useRef(false);
  boxOpenRef.current = !!box;
  const boxComment = box ? draft.comments.find((c) => c.id === box.id) : undefined;
  // The box's comment goes into the draft when something is first written or attached in it
  const boxText = (text: string | null) => {
    if (!box) return;
    setDeleted(null);
    setActive(box.id);
    setDraft((d) => {
      if (d.comments.some((c) => c.id === box.id))
        return text === null ? d : { ...d, comments: d.comments.map((c) => (c.id === box.id ? { ...c, comment: text } : c)) };
      const { id, quote, order, heading, startLine, endLine } = box;
      const c: ReportComment = { id, quote, comment: text ?? "", order, heading, startLine, endLine };
      return { ...d, comments: [...d.comments, c] };
    });
  };
  const dropOnBox = !!box && attach.dragOver === `comment:${box.id}`;
  useEffect(() => {
    if (dropOnBox) boxText(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dropOnBox]);

  // A comment with nothing in it goes when its box closes; one with something stays, as the shown one in the side list
  const dropIfEmpty = (cid: string) =>
    setDraft((d) => {
      const c = d.comments.find((x) => x.id === cid);
      return !c || keepsComment(c, attach.copying({ comment: cid }).length)
        ? d
        : { ...d, comments: d.comments.filter((x) => x.id !== cid) };
    });
  const closeBox = (how: BoxClose | "outside" | "gone") => {
    if (!box) return;
    const cid = box.id;
    setBox(null);
    // A press outside may start a new selection or a click on the side list: the draft changes once it is over, so
    // neither the text under the pointer nor the list is rewritten meanwhile
    if (how === "outside") return document.addEventListener("mouseup", () => dropIfEmpty(cid), { once: true });
    dropIfEmpty(cid);
    const c = draftRef.current.comments.find((x) => x.id === cid);
    if (how === "gone" || !c || !keepsComment(c, attach.copying({ comment: cid }).length)) return;
    // Narrow, the list is under the report: scrolling to it would take the text just commented on out of sight, so the
    // page stays where it is and only the mark shows which comment it is
    if (isNarrow()) setActive(cid);
    else showComment(cid);
  };
  const closeBoxRef = useRef(closeBox);
  closeBoxRef.current = closeBox;
  useEffect(() => {
    if (!box) return;
    const onDown = (e: MouseEvent) => {
      // A press on a media to drag it keeps the box open, so the media can be dropped into it (R15); enlarging a media
      // and the enlarged view change nothing under them (R18)
      if (!(e.target as Element).closest?.(`${BY_SELECTION}, ${HANDLE}, ${ZOOM_KEEPS_BOX}`)) closeBoxRef.current("outside");
    };
    document.addEventListener("mousedown", onDown, true);
    return () => document.removeEventListener("mousedown", onDown, true);
  }, [box]);
  useEffect(() => {
    if (withdrawn || finishing) closeBoxRef.current("gone");
  }, [withdrawn, finishing]);

  // The selected text stays shown while the box is open: the selection goes when the caret moves into the field. A
  // highlight, not a mark, so nothing in the report is rewritten under the pointer; once the comment is in the draft
  // its mark takes over
  const pendingRange = box && !boxComment ? box.range : null;
  useEffect(() => {
    const highlights = typeof CSS !== "undefined" && "highlights" in CSS ? CSS.highlights : undefined;
    if (!highlights || !pendingRange) return;
    highlights.set("report-pending", new Highlight(pendingRange));
    return () => void highlights.delete("report-pending");
  }, [pendingRange]);

  // The area of the window the report is seen in: narrow, above the band stuck to the bottom
  const areaOf = (): Rect => seenArea(isNarrow() ? columnsRef.current : bodyRef.current);

  const search = useReportSearch({ articleRef, html, areaOf });
  // The search bar's place: the report's column, inside its scroll bar (narrow, the page under the notices)
  const searchPlace = useCallback((): Rect => {
    const el = isNarrow() ? columnsRef.current : bodyRef.current;
    const r = el?.getBoundingClientRect() ?? { top: 0, left: 0, bottom: innerHeight, right: innerWidth };
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.left + (el?.clientWidth ?? r.right - r.left) };
  }, []);
  const lightboxClose = useRef<(() => void) | null>(null);
  const textSize = (change: "larger" | "smaller" | "reset") => {
    if (mock) return console.info(`[mock] text size ${change}`);
    // The width the page lays out in after the zoom, for the machine check that the zoom is the web view's (R20)
    void invoke<number>("reports_text_size", { change })
      .then((size) => requestAnimationFrame(() => void invoke("log", { line: `[reports] text size ${size}%, inner width ${innerWidth}` })))
      .catch(() => {});
  };
  useReportKeys({
    paused: () => !!inWindowRef.current.keysPaused,
    open: () => ({ dialog: dialogOpen, lightbox: !!lightbox.view, box: !!box, search: search.open }),
    closeOne: (target) => {
      if (target === "dialog") {
        setAsking(null);
        goBack();
      } else if (target === "lightbox") (lightboxClose.current ?? lightbox.close)();
      else if (target === "box") closeBox("esc");
      else search.close();
    },
    run: (action) => {
      if (action === "find") search.find();
      else if (action === "findNext") search.step(1);
      else if (action === "findPrev") search.step(-1);
      else if (action === "larger") textSize("larger");
      else if (action === "smaller") textSize("smaller");
      else if (action === "resetSize") textSize("reset");
      else if (action === "selectReport") selectArticle(articleRef.current);
      // ⌘W ends the report shown, as its row's close button does; ⇧⌘W is the window's close button (R24)
      else if (action === "close") closeRequested.current();
      else inWindowRef.current.onCloseAll?.();
    },
  });

  useLayoutEffect(() => {
    if (dialogOpen) return;
    const back = focusBeforeDialog.current;
    focusBeforeDialog.current = null;
    if (back instanceof HTMLElement && back.isConnected && back !== document.body) back.focus({ preventScroll: true });
  }, [dialogOpen]);

  const copy = (text: string) => {
    if (mock) console.info("[mock] copy", text);
    return copyText(text);
  };
  const copyBox = async () => {
    if (!box) return false;
    return copy(box.raw);
  };

  const setComment = (cid: string, text: string) => {
    setDeleted(null);
    setDraft((d) => ({ ...d, comments: d.comments.map((c) => (c.id === cid ? { ...c, comment: text } : c)) }));
  };
  const removeComment = (cid: string) => setDraft((d) => ({ ...d, comments: d.comments.filter((c) => c.id !== cid) }));
  // Delete sits by Edit, so a comment deleted by mistake can be put back once, until the next change or UNDO_MS (R9)
  const deleteComment = (c: ReportComment) => {
    removeComment(c.id);
    setEditing(null);
    setDeleted(keepsComment(c, 0) ? c : null);
  };
  const undoDelete = () => {
    if (!deleted) return;
    setDraft((d) => ({ ...d, comments: [...d.comments, deleted] }));
    setDeleted(null);
  };
  // A button the agent put in the report (R25): its words become a comment on the part it stands in, as R15's drop makes
  // one there; pressed again, that comment goes while it is as the button made it, else it is shown
  const pressButton = (button: HTMLButtonElement) => {
    const article = articleRef.current;
    const body = bodyRef.current;
    if (withdrawn || finishingRef.current || !article || !body || !article.contains(button)) return;
    // A mouse press closed the box already on its mousedown; Enter or Space on a focused button closes it here
    if (box) closeBox("esc");
    const at = Number(button.dataset.button);
    const how = pressOf(draftRef.current.comments, at);
    if (how.do !== "add") {
      const c = draftRef.current.comments.find((x) => x.id === how.id);
      if (how.do === "remove" && c) return deleteComment(c);
      return showComment(how.id);
    }
    const part = button.closest(PART);
    if (!part || !article.contains(part)) return;
    const range = partRange(part);
    const words = button.textContent ?? "";
    const { id, quote, order, heading, startLine, endLine } = boxOf(article, body, range, partQuote(rangeText(range), [], (alt) => alt));
    setDeleted(null);
    setActive(id);
    setDraft((d) => ({
      ...d,
      comments: [...d.comments, { id, quote, comment: words, order, heading, startLine, endLine, button: { at, words } }],
    }));
    // Narrow, the list is under the report: the mark and the pressed button show it, as after a box closes
    if (!isNarrow()) setTimeout(() => showComment(id), 0);
  };
  const finishEditing = (c: ReportComment) => {
    if (!keepsComment(c, attach.copying({ comment: c.id }).length)) removeComment(c.id);
    setEditing(null);
  };

  const onAnswer = (e: React.FormEvent<HTMLElement>) => {
    const input = e.target;
    const article = articleRef.current;
    const body = bodyRef.current;
    if (!(input instanceof HTMLTextAreaElement) || input.dataset.field === undefined || !article || !body || withdrawn || finishingRef.current) return;
    const field = Number(input.dataset.field);
    const current = draftRef.current.comments.find((c) => c.field === field);
    const comment = input.value;
    const question = input.previousElementSibling;
    if (!question) return;
    const range = document.createRange();
    range.selectNodeContents(question);
    const { id, quote, order, heading, startLine, endLine } = current ?? boxOf(article, body, range, normalize(rangeText(range)));
    const copying = attach.copying({ comment: id }).length;
    setDeleted(null);
    setDraft((d) => answerField(d, { field, id, quote, order, heading, startLine, endLine, comment }, copying));
  };

  // The button is in the report's HTML, which React doesn't draw, so what it says is set on it
  const codeCopies = useRef(new WeakMap<HTMLButtonElement, ReturnType<typeof copyStatus<ReportCopy>>>());
  const copyCode = async (button: HTMLButtonElement) => {
    const text = (button.parentElement?.querySelector("pre")?.textContent ?? "").replace(/\n$/, "");
    let status = codeCopies.current.get(button);
    if (!status) {
      status = copyStatus<ReportCopy>((said) => {
        const label = copyLabel(said, "reportBoxCopy");
        button.dataset.label = label;
        button.setAttribute("aria-label", label);
        button.dataset.said = said ?? "";
      });
      codeCopies.current.set(button, status);
    }
    status.show(...reportCopy(await copy(text)));
  };

  const onArticleClick = (e: React.MouseEvent) => {
    const button = (e.target as Element).closest<HTMLButtonElement>(".report-button");
    if (button) return pressButton(button);
    const codeCopy = (e.target as Element).closest<HTMLButtonElement>(".report-code-copy");
    if (codeCopy) return void copyCode(codeCopy);
    if (lightbox.takeClick(e)) return;
    // A media's tab is a handle, not the link around an image: a click on it does nothing (R15)
    if ((e.target as Element).closest(".report-media-handle")) return e.preventDefault();
    const a = (e.target as Element).closest("a");
    // A player marked for a comment keeps its controls to itself: a press on it plays or seeks, not shows the comment
    const mark = (e.target as Element).closest("audio, video") ? null : (e.target as Element).closest<HTMLElement>(MARKED);
    if (!a && mark?.dataset.comment) {
      // A click that ended a selection opens the box by it, not the comment
      if (window.getSelection()?.isCollapsed !== false) showComment(mark.dataset.comment);
      return;
    }
    if (!a) return;
    e.preventDefault();
    // A click that ended a selection on a link is for commenting on its text, not for opening it
    if (window.getSelection()?.isCollapsed === false) return;
    const href = a.getAttribute("href");
    if (!href) return;
    if (mock) return console.info(`[mock] open ${href}`);
    void invoke("reports_open_link", { url: href });
  };

  const copyAll = async () => {
    if (!loaded) return;
    const secretLines = (secrets.looks ?? []).map((l) =>
      t(l.saved ? "reportSecretCopySaved" : "reportSecretCopyMissing", [l.label, l.file || "—", l.key || "—"]),
    );
    const words = { attachments: (names: string) => t("reportCopyAllAttachments", names), gone: t("reportCopyAllAttachmentsGone"), secrets: secretLines };
    showCopied(...reportCopy(await copy(copyAllText(loaded.entry.title, draftRef.current, words))));
  };

  // Stays until closed, whatever happens to the report meanwhile (R18)
  const enlarged = lightbox.view && <ReportLightbox view={lightbox.view} onGo={lightbox.go} onClose={lightbox.close} closeRef={lightboxClose} inert={dialogOpen} />;
  if (loaded === null)
    return (
      <div className="report-app report-gone">
        {t("reportGone")}
        {enlarged}
      </div>
    );
  if (!loaded) return <div className="report-app" />;
  const comments = [...draft.comments].sort((a, b) => a.order - b.order);
  // The deleted comment's notice stands where it was in the list
  const listed: (ReportComment & { gone?: true })[] = deleted
    ? [...comments, { ...deleted, gone: true as const }].sort((a, b) => a.order - b.order)
    : comments;
  const words = asking && closeWords(has, asking === "withdrawn");
  const canSend = !withdrawn && written && !attach.busy && !finishing;
  const canEndEmpty = !withdrawn && !attach.busy && !finishing;
  const selectHint = !withdrawn && showsSelectHint(draft.comments, !!box);
  const pressToClose: CloseSessionProps | undefined = live.closable && {
    id,
    mock: !!mock,
    closable: live.closable,
    unsent: isUnsent(has),
    busy: !canEndEmpty || justCame,
    state: held.closeSession,
    onPress: () => void closeSession(),
  };
  const paired = !!pressToClose && besideClose(pressToClose.closable);
  // Closed with nothing written: nothing was lost, so it isn't said as an agent that stopped waiting (F6)
  const sessionClosed = withdrawn && !!live.sessionClosed && !written;
  const draggableMedia = hasDraggableMedia(loaded.media);
  const hasButtons = html.includes('class="report-button"');
  const notSentLine = notSaved && (
    <p className="report-send-hint report-not-sent" role="alert">
      <Phrase text={t("reportSecretNotSent", secrets.looks?.[notSaved.field]?.label ?? "")} />
    </p>
  );
  const endedNotice = (
    <p className="report-ended" role="status">
      {endedText && <EndedLine key={endedText.at} notice={endedText} />}
    </p>
  );

  return (
    <div className={`report-app${withdrawn ? " report-withdrawn" : ""}`}>
      {inWindow.sessionLine}
      {!withdrawn && live.closable && <ClosableNotice closable={live.closable} unsent={isUnsent(has)} />}
      {sessionClosed && (
        <div className="report-notice" role="status">
          <Phrase text={t("reportSessionClosed")} />
        </div>
      )}
      {withdrawn && !sessionClosed && <Notice role="status" title={t("reportWithdrawn")} detail={t(secrets.looks?.length ? "reportSecretWithdrawnDetail" : "reportWithdrawnDetail")} />}
      {sendFailed && !withdrawn && (
        <Notice role="alert" title={t("reportSendFailed")} detail={t("reportSendFailedDetail")} />
      )}
      {saveFailed && !withdrawn && (
        <Notice role="status" title={t("reportSaveFailed")} detail={t("reportSaveFailedDetail")} />
      )}
      <div className="report-columns" ref={columnsRef} onScrollCapture={onScrolled}>
        <main className="report-body" ref={bodyRef} onMouseUp={onSelect} onKeyUp={onSelect}>
          <RemoteBar line={remote.line} onShow={remote.show} onStop={remote.stop} onRetry={remote.retry} disabled={finishing} />
          <article
            ref={articleRef}
            className="report-markdown"
            onInput={onAnswer}
            onClick={onArticleClick}
            // The focus stays where it was (the box's field with its caret), for the view to give it back when closed
            onMouseDown={(e) => (e.target as Element).closest(".report-media-enlarge") && e.preventDefault()}
            // A middle click isn't a click: without this the web view would open the link itself
            onAuxClick={(e) => (e.target as Element).closest("a") && e.preventDefault()}
            dangerouslySetInnerHTML={articleHtml}
          />
          {/* Outside the article, so quotes, marks, parts and search never take its words (R26) */}
          {!withdrawn && (
            <div className="report-read">
              <div className="report-read-buttons" data-lead={(pressToClose && leadOf(pressToClose)) ?? (written ? "send" : undefined)}>
                <button
                  type="button"
                  className="report-read-button"
                  disabled={!canEndEmpty}
                  aria-describedby={isUnsent(has) ? (paired ? CLOSE_NOTE_ID : "report-read-written") : undefined}
                  onClick={() => void send({ read: true })}
                >
                  {t(pressToClose ? "reportReadKeepSession" : "reportRead")}
                </button>
                {pressToClose && <CloseSessionButton {...pressToClose} />}
              </div>
              {pressToClose && <CloseSessionNote {...pressToClose} />}
              {/* Its room is kept while nothing is written, so what is under it doesn't move when the first comment comes */}
              {notSaved?.read ? (
                notSentLine
              ) : paired ? null : (
                <p id="report-read-written" className="report-read-written" data-shown={isUnsent(has)}>
                  {t(has.entered && !has.draft ? "reportSecretReadEntered" : live.closable === "by-hand" ? "reportByHandWritten" : "reportReadWritten")}
                </p>
              )}
            </div>
          )}
          {box && (
            <SelectionBox
              key={box.id}
              box={box}
              comment={boxComment}
              attach={attach}
              bodyRef={bodyRef}
              areaOf={areaOf}
              onText={boxText}
              onPick={(kind) => {
                boxText(null);
                attach.pick({ comment: box.id }, kind);
              }}
              onPasteFiles={() => boxText(null)}
              onCopy={copyBox}
              onClose={closeBox}
            />
          )}
          {partOver && <NewCommentTarget part={partOver} />}
        </main>
        <aside className={`report-side${listed.length ? "" : " report-side-empty"}`} ref={sideRef}>
          {!sessionClosed && (
            <h2 className="report-side-heading">
              <CommentsHeading count={comments.length} />
            </h2>
          )}
          {selectHint && <SelectHint where="list" media={draggableMedia} dragOut={dragOut} buttons={hasButtons} />}
          <ol className="report-comments">
            {listed.map((c) =>
              c.gone ? (
                <li key={`gone-${c.id}`} className="report-comment-deleted" role="status">
                  <span>{t("reportDeleted")}</span>
                  <button type="button" className="report-secondary report-small" onClick={undoDelete}>
                    {t("reportUndo")}
                  </button>
                </li>
              ) : (
                <CommentItem
                  key={c.id}
                  comment={c}
                  attach={attach}
                  inBox={box?.id === c.id}
                  active={active === c.id}
                  onShow={() => showMark(c.id)}
                  editing={editing === c.id && !withdrawn}
                  locked={withdrawn}
                  onEdit={() => {
                    setDeleted(null);
                    setEditing(c.id);
                  }}
                  onChange={(text) => setComment(c.id, text)}
                  onDone={() => finishEditing(c)}
                  onDelete={() => deleteComment(c)}
                />
              ),
            )}
          </ol>
          {/* The note and "Send to AI" are one block, stuck under the comments (R6) */}
          <div className="report-compose" ref={composeRef}>
          {/* Under 720px the side list is under the report, out of sight at first, so the band says it (R6) */}
          {selectHint && <SelectHint where="band" media={draggableMedia} dragOut={dragOut} buttons={hasButtons} />}
          <div
            className={`report-note${attach.dragOver === "note" ? " report-drop-target" : ""}`}
            data-attach-target="note"
          >
            {attach.dragOver === "note" && <DropHint text={t("reportAttachDropNote")} />}
            {/* Under 720px the comments are after the report's end, out of sight: how many there are, and the way there */}
            {comments.length > 0 && (
              <button type="button" className="report-comments-jump" onClick={() => sideRef.current?.scrollIntoView({ block: "start" })}>
                <CommentsHeading count={comments.length} />
              </button>
            )}
            {withdrawn ? (
              // Locked as the comments are: read, not a field
              (draft.note.trim() || (draft.noteAttachments?.length ?? 0) > 0) && (
                <>
                  <span className="report-side-heading">{t("reportNoteLabel")}</span>
                  {draft.note.trim() && <p className="report-comment-text">{draft.note}</p>}
                </>
              )
            ) : (
              <label className="report-note-field">
                <span className="report-side-heading">{t("reportNoteLabel")}</span>
                <textarea
                  value={draft.note}
                  rows={3}
                  readOnly={finishing}
                  aria-describedby="report-note-keys"
                  onChange={(e) => {
                    setDeleted(null);
                    setDraft((d) => ({ ...d, note: e.target.value }));
                  }}
                  onKeyDown={(e) => {
                    const does = noteKey(e, canSend);
                    if (does === "type") return;
                    e.preventDefault();
                    if (does === "send") void send();
                  }}
                />
                {/* Always shown, not a placeholder: Enter ends the report, and a placeholder goes once something is written */}
                <span id="report-note-keys" className="report-note-keys">
                  {t("reportNoteEnterSends")}
                </span>
              </label>
            )}
            <AttachmentList
              attachments={draft.noteAttachments ?? []}
              copying={attach.copying("note")}
              refused={attach.refused("note")}
              locked={withdrawn}
              thumbOf={attach.thumbOf}
              onRemove={(att) => attach.remove("note", att)}
            />
            {withdrawn && attachmentsOf(draft).length > 0 && (
              <p className="report-hint">
                <Phrase text={t("reportAttachNotSent")} />
              </p>
            )}
          </div>
          <div className="report-actions">
            {withdrawn ? (
              <>
                {endedNotice}
                {/* A session closed with nothing written leaves nothing to copy: closing is the one thing to do */}
                <button type="button" className={sessionClosed ? "report-primary" : "report-secondary"} onClick={() => void discard()}>
                  {t(inWindow.othersLeft ? "reportCloseThis" : "reportClose")}
                </button>
                {!sessionClosed && (
                  <button type="button" className="report-primary" onClick={() => void copyAll()}>
                    {copyLabel(copied, "reportCopyAll")}
                  </button>
                )}
              </>
            ) : (
              <>
                {/* Above both hints, so the hints of the two buttons sit together right over them */}
                <AttachButton small onPick={(kind) => attach.pick("note", kind)} />
                {/* The line has the block's width, so it doesn't fold into a narrow column beside the button */}
                <p className="report-send-hint">
                  <Phrase
                    text={attach.busy ? t("reportAttachCopying") : written ? t(inWindow.othersLeft ? "reportSendHintNext" : "reportSendHint") : t(secrets.looks?.length ? "reportSecretSendHintEmpty" : "reportSendHintEmpty")}
                  />
                </p>
                {/* Right above the two buttons, seen without hovering: what the close request does. No heading with the button's name, which looked pressable (the user's review of the window) */}
                <p className="report-send-hint report-close-request-hint">
                  <Phrase text={t("reportCloseRequestHint")} />
                </p>
                {/* One unit, so a narrow column wraps "Attach" away and never the close request from "Send to AI"
                    (the user: 「終了リクエストはAIにおくる、のよこにおく」) */}
                {endedNotice}
                {notSaved && !notSaved.read && notSentLine}
                <span className="report-send-buttons">
                  {/* Pressable with nothing written, unlike sending */}
                  <button
                    type="button"
                    className="report-secondary report-close-request"
                    disabled={!canEndEmpty}
                    onClick={() => void send({ closeRequest: true })}
                  >
                    {t("reportCloseRequest")}
                  </button>
                  {/* Its label stays the same while attachments copy, so the row keeps its width; the line above says why */}
                  <button type="button" className="report-primary" disabled={!canSend} onClick={() => void send()}>
                    {t("reportSend")}
                  </button>
                </span>
              </>
            )}
          </div>
          </div>
        </aside>
      </div>
      <SecretFields
        articleRef={articleRef}
        html={html}
        secrets={secrets}
        locked={finishing}
        withdrawn={withdrawn}
        onDrawn={onFieldsDrawn}
        onMouseUp={() => setTimeout(openBox, 0)}
      />
      {search.open && <ReportSearch search={search} placeOf={searchPlace} />}
      {replaceAsk && (
        <ReportDialog
          title={t("reportSecretReplaceAsk")}
          actions={
            <>
              <button type="button" className="report-secondary" autoFocus onClick={goBack}>
                {t("reportSecretGoBack")}
              </button>
              <button type="button" className="report-primary" onClick={() => void send(replaceAsk.with_, replaceAsk.looks)}>
                {t(replaceAsk.with_.read ? "reportSecretReplaceRead" : replaceAsk.with_.closeRequest ? "reportSecretReplaceCloseRequest" : "reportSecretReplaceDo")}
              </button>
            </>
          }
        >
          <p className="report-dialog-detail">{t("reportSecretReplaceDetail")}</p>
          <ul className="report-dialog-targets">
            {replaceAsk.looks.map((l) => (
              <li key={`${l.path} ${l.key}`}>
                {l.key}
                <span>{l.path}</span>
              </li>
            ))}
          </ul>
        </ReportDialog>
      )}
      {asking && words && (
        <ReportDialog
          title={t(words.ask)}
          actions={
            <>
              <button type="button" className="report-secondary" disabled={finishing} autoFocus onClick={() => setAsking(null)}>
                {t(words.keep)}
              </button>
              <button type="button" className="report-secondary" disabled={finishing} onClick={() => void discard()}>
                {t(words.end)}
              </button>
              {/* Withdrawn, nothing can be sent: keep it open (to copy what is written, R9) or close it (R24) */}
              {asking === "write" && (
                <button type="button" className="report-primary" disabled={finishing} onClick={() => void send()}>
                  {t("reportSend")}
                </button>
              )}
            </>
          }
        >
          {words.details.map((detail) => (
            <p key={detail} className="report-dialog-detail">
              {t(detail)}
            </p>
          ))}
        </ReportDialog>
      )}
      {enlarged}
    </div>
  );
}

// The title in the notice after a report ended wraps onto at most this many lines (the parent session's decision: the
// side column is about 250 px, so a title on one line was cut almost every time)
const ENDED_TITLE_LINES = 2;

/** "“<title>” was sent to the AI" (R21): the sentence wraps as text does; only a title longer than two lines is cut,
 * with an ellipsis, so the words around it are always read whole */
function EndedLine({ notice }: { notice: EndedNotice }) {
  const titleRef = useRef<HTMLSpanElement>(null);
  // Measured where it is laid out, before it is painted: the most characters whose title still takes two lines. The
  // span's text is the effect's alone (it has no React children), so measuring by writing it clashes with nothing
  useLayoutEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    const lines = (text: string) => {
      el.textContent = text;
      return new Set([...el.getClientRects()].map((r) => Math.round(r.top))).size;
    };
    if (lines(notice.title) <= ENDED_TITLE_LINES) return;
    const chars = [...notice.title];
    const cut = (n: number) => `${chars.slice(0, n).join("").trimEnd()}…`;
    let fits = 0;
    let over = chars.length;
    while (over - fits > 1) {
      const mid = (fits + over) >> 1;
      if (lines(cut(mid)) <= ENDED_TITLE_LINES) fits = mid;
      else over = mid;
    }
    lines(cut(fits));
  }, [notice.title]);
  return (
    <span className="report-ended-text">
      <MdCheck aria-hidden className="report-ended-icon" />
      {/* The words around the title break only between phrases (「閉じ／ました」 broke inside a word), the title as text */}
      <span className="report-ended-sentence">
        <Phrase text={notice.before} />
        <span ref={titleRef} className="report-ended-title" title={notice.title} />
        <Phrase text={notice.after} />
      </span>
    </span>
  );
}

function Notice({ role, title, detail }: { role: "status" | "alert"; title: string; detail: string }) {
  return (
    <div className="report-notice" role={role}>
      <strong>
        <Phrase text={title} />
      </strong>{" "}
      <Phrase text={detail} />
    </div>
  );
}

function SelectHint({ where, media, dragOut, buttons }: { where: "list" | "band"; media: boolean; dragOut: boolean; buttons: boolean }) {
  return (
    <p className={`report-select-hint report-select-hint-${where}`}>
      <MdOutlineComment aria-hidden className="report-select-hint-icon" />
      <span>
        <Phrase text={t("reportCommentsEmpty")} />
        {/* A line of its own, so no space is needed between the sentences in any language */}
        {buttons && <Phrase className="report-select-hint-more" text={t("reportCommentsButtons")} />}
        {media && <Phrase className="report-select-hint-more" text={t(dragOut ? "reportCommentsMediaDragOut" : "reportCommentsMediaDrag")} />}
      </span>
    </p>
  );
}

function CommentItem({
  comment,
  attach,
  inBox,
  active,
  onShow,
  editing,
  locked,
  onEdit,
  onChange,
  onDone,
  onDelete,
}: {
  comment: ReportComment;
  attach: AttachmentsState;
  // Being written in the box by a selection: a drop over the box is shown there alone, not on this card too
  inBox: boolean;
  active: boolean;
  onShow: () => void;
  editing: boolean;
  locked: boolean;
  onEdit: () => void;
  onChange: (text: string) => void;
  onDone: () => void;
  onDelete: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (editing) ref.current?.focus();
  }, [editing]);
  const target = { comment: comment.id };
  const attachments = (
    <AttachmentList
      attachments={comment.attachments ?? []}
      copying={attach.copying(target)}
      refused={attach.refused(target)}
      locked={locked}
      thumbOf={attach.thumbOf}
      onRemove={(att) => attach.remove(target, att)}
    />
  );
  const attachButton = <AttachButton small onPick={(kind) => attach.pick(target, kind)} />;
  const dropping = !inBox && attach.dragOver === `comment:${comment.id}`;
  return (
    <li
      className={`report-comment${active ? " active" : ""}${dropping ? " report-drop-target" : ""}`}
      data-comment={comment.id}
      data-attach-target={`comment:${comment.id}`}
    >
      {dropping && <DropHint text={t("reportAttachDropComment")} />}
      {comment.button && (
        <p className="report-comment-from-button" title={t("reportCommentFromButtonTitle")}>
          <MdOutlineSmartButton aria-hidden />
          {t("reportCommentFromButton")}
        </p>
      )}
      <blockquote
        className="report-quote"
        role="button"
        tabIndex={0}
        title={t("reportQuoteShow")}
        onClick={onShow}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          onShow();
        }}
      >
        {shownQuote(comment, mediaWord)}
      </blockquote>
      {editing ? (
        <>
          <textarea
            ref={ref}
            className="report-comment-input"
            value={comment.comment}
            placeholder={t("reportCommentPlaceholder")}
            rows={3}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (confirmsByEnter(e)) {
                e.preventDefault();
                onDone();
              }
            }}
          />
          {attachments}
          <div className="report-comment-tools">
            {attachButton}
            <button type="button" className="report-secondary report-small report-comment-delete" onClick={onDelete}>
              {t("reportDelete")}
            </button>
            <button type="button" className="report-secondary report-small" onClick={onDone}>
              {t("reportDone")}
            </button>
          </div>
        </>
      ) : (
        <>
          {locked ? (
            <p className="report-comment-text">{comment.comment}</p>
          ) : (
            <p
              className="report-comment-text"
              role="button"
              tabIndex={0}
              onClick={onEdit}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                onEdit();
              }}
            >
              {comment.comment}
            </p>
          )}
          {attachments}
          {!locked && (
            <div className="report-comment-tools">
              {attachButton}
              <button type="button" className="report-secondary report-small report-comment-delete" onClick={onDelete}>
                {t("reportDelete")}
              </button>
              <button type="button" className="report-secondary report-small" onClick={onEdit}>
                {t("reportEdit")}
              </button>
            </div>
          )}
        </>
      )}
    </li>
  );
}
