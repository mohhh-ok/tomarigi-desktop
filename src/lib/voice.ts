// What is read aloud of the sessions: their events, with a summary for a done, and the concierge's suggestions. The
// voice itself is lib/readout.ts
import { t, uiLanguage } from "./i18n";
import { loadActiveAiProvider } from "./api-keys";
import { summarizeDoneEvent } from "./summarize";
import { enqueueNameThenBody, readoutAvailable, sanitizeProjectForSpeech, sanitizeSnippetForSpeech, SNIPPET_MAX_CHARS } from "./readout";
import type { SessionEvent } from "./sessions";

// i18n key names of the readout template sentences (scripts/locales/voice.mjs). A plain string is
// enough for the key argument of t() (lib/i18n.ts), but this stays a literal type as documentation
// that VOICE_KEY only holds this one key
type VoiceMessageName = "eventWaitingVoice";

// Event type → i18n key of the readout template sentence. Types without a key are not read aloud
// (started is excluded because it would sound on every session start and get noisy. done does not use
// a template and reads only the project name + prompt → handled by its own branch in speakEvent. closed
// only happens through the user's own explicit action (/clear, closing the terminal, interrupting), and
// reading out something you closed yourself carries no information, so it is excluded)
const VOICE_KEY: Partial<Record<SessionEvent["type"], VoiceMessageName>> = {
  waiting: "eventWaitingVoice",
};

/** Whether events of this type are read aloud: done (its own branch in speakEvent) or a type with a template in
    VOICE_KEY. concierge-readout.ts holds exactly these types while the Concierge tab is open */
export function isReadAloudType(type: SessionEvent["type"]): boolean {
  return type === "done" || VOICE_KEY[type] !== undefined;
}

/** Whether this event is read aloud: its type is, and it isn't one its parent takes over (SessionEvent.silent;
    docs/design/watching.md "Watching"). It still chirps. concierge-readout.ts holds exactly these events while the Concierge
    tab is open, so a silent one isn't read when a request fails either */
export function isReadAloudEvent(event: Pick<SessionEvent, "type" | "silent">): boolean {
  return isReadAloudType(event.type) && !event.silent;
}

/**
 * Reads one event aloud. The template sentence ($PROJECT$ embedded via t() substitution in lib/i18n.ts),
 * followed by the snippet if there is one.
 *
 * Constraint: while this page has never received a user interaction (e.g. right after the app starts
 * with the setting ON), the autoplay policy can make speak() fail silently with not-allowed.
 * This is the same constraint as the chirp (chirp's primeAudio waits for pointerdown); after the
 * first click, sticky activation allows speech. Failures are swallowed here (same behavior as chirp).
 *
 * For done events this is also the legacy behavior (project name + snippet) used when the summary
 * readout (speakDoneEvent) is unavailable or fails. To avoid speaking twice, never call this function
 * on a path where the done summary readout has already succeeded (see speakDoneEvent).
 */
export function speakEvent(event: SessionEvent): void {
  if (!readoutAvailable()) return;
  const snippet = event.snippet ? sanitizeSnippetForSpeech(event.snippet) : undefined;
  const project = sanitizeProjectForSpeech(event.project);
  // No separator symbol is used — not just ".", any symbol may be read literally as "dot" etc.
  // depending on the engine (actual issue: a strange word was reported right after the project name
  // in the done readout). The policy of not adding extra i18n keys (same as formatEventTime) is kept.
  const lang = uiLanguage();
  if (event.type === "done") {
    // For done, the template sentence (e.g. "... has finished") is noisy, so skip it and read only
    // the project name + prompt (just the project name if there is no snippet)
    enqueueNameThenBody(project, snippet, lang, "done");
    return;
  }
  const key = VOICE_KEY[event.type];
  if (!key) return;
  enqueueNameThenBody(t(key, project), snippet, lang, "waiting", project);
}

/**
 * Extracts the last sentence of assistantText (the body of the assistant's final reply for the turn)
 * with Intl.Segmenter (granularity: "sentence"). The policy is not to hand-write per-language regex
 * branches, so this is left to Chromium's built-in Intl.Segmenter. The extracted sentence gets the same
 * sanitizing as sanitizeSnippetForSpeech (markdown symbol removal, cutting past 100 characters,
 * trailing symbol removal); if it ends up whitespace-only or empty, returns undefined (the caller
 * falls back to the snippet).
 */
function extractLastSentence(text: string, lang: string): string | undefined {
  // Drop trailing newlines first (blank lines after code fences, "\n\n" paragraph breaks, etc., which
  // are common in the assistant's markdown output). UAX#29 sentence segmentation also cuts out a
  // newline-only run as its own segment, so without trim the last segment is whitespace-only and it
  // falls back to the snippet practically every time (the actual problem was confirmed in a unit test).
  const trimmed = text.trim();
  const segmenter = new Intl.Segmenter(lang, { granularity: "sentence" });
  const segments = Array.from(segmenter.segment(trimmed), (s) => s.segment);
  const last = segments.length > 0 ? segments[segments.length - 1] : "";
  const sanitized = sanitizeSnippetForSpeech(last);
  return sanitized || undefined;
}

/**
 * Shared fallback for when the AI summary readout for done can't be or isn't used.
 * If the last sentence of event.assistantText can be extracted, reads project name + last sentence;
 * otherwise (no assistantText, last sentence whitespace-only, etc.) falls back to the legacy behavior
 * of speakEvent(event) (project name + snippet = user prompt). The fallback is always consolidated into a
 * single call of this function, so it never speaks twice alongside speakEvent.
 */
function speakDoneFallback(event: SessionEvent, lang: string): void {
  if (!readoutAvailable()) return;
  const lastSentence = event.assistantText ? extractLastSentence(event.assistantText, lang) : undefined;
  if (!lastSentence) {
    speakEvent(event);
    return;
  }
  enqueueNameThenBody(sanitizeProjectForSpeech(event.project), lastSentence, lang, "done");
}

// Timeout for fetching the summary. To keep a stuck BYOK call from delaying or dropping the done
// readout itself, give up once exceeded and fall back to the legacy behavior. Local uses the same wait, though its
// first request may take longer while the model loads: the readout is the done signal, so it is read without the
// summary rather than late (docs/design/byok-api-keys.md "BYOK API keys", Local AI)
const SUMMARY_TIMEOUT_MS = 5_000;

/** Internal marker for withTimeout only. A unique symbol so it can't collide with the verdict type */
const TIMED_OUT = Symbol("summary-timeout");

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(TIMED_OUT), ms);
    // runJudge (lib/judge.ts) is designed not to throw (errors come back as JudgeResult.ok=false), but
    // a catch is added in case something before the call, such as loadAiApiKey, rejects
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(TIMED_OUT);
      },
    );
  });
}

/**
 * Reads a done event aloud. Only when OpenAI / Anthropic / Local is set up and the assistant's
 * reply body for this turn (event.assistantText) is available does it read the AI summary
 * (lib/summarize.ts), in the order "project name → summary". Otherwise (no key, API error, timeout,
 * empty verdict) it falls back to speakDoneFallback — which reads project name + last sentence if the
 * last sentence of assistantText can be extracted, and otherwise the legacy behavior of
 * speakEvent(event) (project name + snippet). The fallback path is always consolidated into a single
 * speakDoneFallback call, so the summary readout and the legacy behavior never both sound.
 *
 * The summary readout is gated independently, only on whether a key exists (the judging feature, i.e.
 * the old LLM judging, has been removed; this key is used only for the summary readout and the
 * connection test).
 *
 * The caller (App.tsx) must call this function only for done events with readout ON (voiceEnabled, the same
 * gate as speakEvent). Mute only silences chirps; it doesn't gate the readout.
 *
 * stillEnabled: if the readout toggle is turned OFF while waiting for the summary (up to
 * SUMMARY_TIMEOUT_MS), speaking after the wait regardless would break the guarantee that
 * toggleVoiceEnabled's cancelSpeech() sets up so that "OFF goes quiet immediately" (a leak where,
 * right after cancelSpeech() empties the queue, this wait resolves and pushes onto the queue again).
 * Call this every time right before speaking after an await; if false, nothing is spoken for that
 * turn (neither fallback nor summary). The caller must pass a function returning the latest value,
 * equivalent to voiceEnabledRef.current.
 */
export async function speakDoneEvent(
  event: SessionEvent,
  stillEnabled: () => boolean,
): Promise<void> {
  const lang = uiLanguage();
  if (!event.assistantText) {
    speakDoneFallback(event, lang);
    return;
  }
  if (!readoutAvailable()) return; // Reject environments without speech before calling the summary API
  // The agent's own short note (a ChatGPT dot's done) is read as it is
  if (event.replyAsIs) {
    const note = sanitizeSummaryForSpeech(event.assistantText);
    if (note) enqueueNameThenBody(sanitizeProjectForSpeech(event.project), note, lang, "done");
    else speakDoneFallback(event, lang);
    return;
  }

  const provider = await loadActiveAiProvider();
  if (!stillEnabled()) return;
  if (!provider) {
    speakDoneFallback(event, lang);
    return;
  }

  const result = await withTimeout(
    summarizeDoneEvent(provider, {
      ui_language: lang,
      prompt: event.snippet,
      assistant_text: event.assistantText,
    }),
    SUMMARY_TIMEOUT_MS,
  );
  if (!stillEnabled()) return;

  if (result === TIMED_OUT || !result.ok) {
    speakDoneFallback(event, lang);
    return;
  }
  const summary =
    typeof result.verdict.summary === "string" ? sanitizeSummaryForSpeech(result.verdict.summary) : "";
  if (!summary) {
    speakDoneFallback(event, lang);
    return;
  }

  enqueueNameThenBody(sanitizeProjectForSpeech(event.project), summary, lang, "done");
}

// Sanitizing only for the summary readout. Reuses the same symbol removal as sanitizeSnippetForSpeech
// (backquotes, runs of 2+ emphasis asterisks, heading #, trailing punctuation), but skips the
// snippet-specific "remove the display ellipsis" and "remove the truncated fragment" steps (the
// summary is assumed to be one sentence the LLM completed, not a truncation). The prompt asks for
// 50 characters or fewer; as a safety valve if that is ignored, cut at the same limit as SNIPPET_MAX_CHARS
function sanitizeSummaryForSpeech(raw: string): string {
  let text = raw.slice(0, SNIPPET_MAX_CHARS);
  text = text.replace(/`/g, "").replace(/\*{2,}/g, "").replace(/^#+\s*/, "");
  text = text.replace(/[\s.…,;:/\-]+$/, "").trim();
  return text;
}

/**
 * Reads the concierge's new suggestions in the Concierge tab (docs/design/concierge.md "Readout in the Concierge tab"): for each,
 * the session's display name, then the suggestion's text, as two utterances like the done readout (no template
 * sentence), in the order given. The caller applies the "Read aloud" setting as for speakEvent
 */
export function speakSuggestions(list: readonly { name: string; text: string }[]): void {
  if (!readoutAvailable()) return;
  const lang = uiLanguage();
  for (const s of list) {
    enqueueNameThenBody(sanitizeProjectForSpeech(s.name), sanitizeSnippetForSpeech(s.text), lang, "concierge");
  }
}
