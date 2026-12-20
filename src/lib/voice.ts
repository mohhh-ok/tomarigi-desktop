// Reads events aloud (a separate layer from the sound synthesis in chirp.ts: this one is text).
// With the system voice (the default) it uses window.speechSynthesis in the WebView, and serializing multiple
// simultaneous events is left to speechSynthesis's native queue. With a local TTS server, utterances go through
// ReadoutQueue (lib/readout-queue.ts), which keeps the same order and falls back to the system voice
// (docs/design/readout-voice.md "Readout voice (local TTS server)").

import { invoke } from "@tauri-apps/api/core";
import { t, uiLanguage } from "./i18n";
import { loadActiveAiProvider } from "./api-keys";
import { summarizeDoneEvent } from "./summarize";
import { audioContext, primeAudio } from "./chirp";
import { routeOf, speechSynthesisVolume, SYSTEM_VOICE, type LocalTtsConfig, type ReadoutVoice } from "./readout-voice";
import { ReadoutQueue, TTS_WAIT_MS, type ReadoutTag, type SynthesisResult } from "./readout-queue";
import { synthesize } from "./tts-server";
import type { SessionEvent } from "./sessions";
import { closeRequestText, type CloseRequestLine } from "./close-requests";

/**
 * Whether the WebView can speak. Some Linux builds of WebKitGTK have no speechSynthesis; readout is off there and
 * the settings say so (docs/design/platforms.md "Platforms"). ?speech=none shows that state for screenshot checks
 */
export function speechAvailable(): boolean {
  return typeof speechSynthesis !== "undefined" && new URLSearchParams(location.search).get("speech") !== "none";
}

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

/**
 * Whether anything can read aloud: the system voice, or a local TTS server that is chosen and set up. Gates the
 * "Read aloud" checkbox, its volume, and the menu bar item
 */
export function readoutAvailable(): boolean {
  return speechAvailable() || (readoutVoice.source === "local" && readoutVoice.local !== undefined);
}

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

// snippet can be long, so cut it at an easy-to-follow length (spec: about 100 characters)
const SNIPPET_MAX_CHARS = 100;

// Readout volume (0 to MAX_VOLUME.voice; speechSynthesis gets it capped at 1). Why it is a module-level variable:
// speakDoneEvent awaits the summary before speaking, so if the volume were passed as an argument at
// call time, changing the volume in settings during the await would still speak at the old value.
// enqueueUtterance reads the latest value set by setVoiceVolume "at the moment of speaking" every
// time, so changes made while waiting are applied. Default is 1 (full, same default as loadVoiceVolume).
let voiceVolume = 1;

/** Called from settings (App.tsx). Assumes out-of-range values were already rejected by the caller (loadVoiceVolume).
    0 to MAX_VOLUME.voice; above 1 only a TTS server's voice and, where boostable, the system voice get louder */
export function setVoiceVolume(volume: number): void {
  voiceVolume = volume;
  warmSystemVoice();
}

// Whether the system voice can be synthesized into audio by the app (macOS 10.15+; docs/design/readout-voice.md "Louder
// than the system voice allows"). Asked once (initSystemVoiceBoost); false until it answers
let systemBoost = false;
let systemBoostAsked: Promise<boolean> | undefined;

/** Asks once whether the system voice can go above 100% here. Called with the settings load (use-settings.ts) */
export function initSystemVoiceBoost(): Promise<boolean> {
  systemBoostAsked ??= invoke<boolean>("system_voice_boost_available").then(
    (available) => {
      systemBoost = available === true;
      warmSystemVoice();
      return systemBoost;
    },
    () => false,
  );
  return systemBoostAsked;
}

/** Whether the readout volume can go above 100% for this voice: a TTS server's voice always, the system voice where the
    app can synthesize it */
export function volumeBoostAvailable(voice: ReadoutVoice, systemBoostAvailable: boolean): boolean {
  return (voice.source === "local" && voice.local !== undefined) || systemBoostAvailable;
}

/** Whether utterances of the system voice go through the app's synthesizer now */
function boosting(): boolean {
  return systemBoost && voiceVolume > 1;
}

// The first synthesis in the app's life loads the voice (0.8 to 1.2 s measured), so one throwaway character is
// synthesized as soon as the volume goes above 100%, once per language, to keep that off a readout
const warmedLanguages = new Set<string>();
function warmSystemVoice(): void {
  if (!boosting()) return;
  const lang = uiLanguage();
  if (warmedLanguages.has(lang)) return;
  warmedLanguages.add(lang);
  void synthesizeSystemVoice("あ", lang);
}

function synthesizeSystemVoice(text: string, lang: string): Promise<SynthesisResult> {
  return invoke<ArrayBuffer>("system_voice_audio", { text, lang, timeoutMs: TTS_WAIT_MS }).then(
    (audio) => ({ ok: true as const, audio }),
    (e) => ({ ok: false as const, error: String(e) }),
  );
}

// The soft limiter used above 100% (docs/design/readout-voice.md "Louder than the system voice allows"): samples up to
// LIMITER_KNEE pass untouched, louder ones bend toward LIMITER_CEILING and never reach full scale. The curve spans
// ±LIMITER_SPAN, with a gain of 1/LIMITER_SPAN in front, since a WaveShaperNode reads its curve over -1..1. Not a
// DynamicsCompressorNode: WebKit's raises the loudness even at gain 1 (measured +1.7 to +3.4 dB)
const LIMITER_KNEE = 0.8;
const LIMITER_CEILING = 0.95;
const LIMITER_SPAN = 4;
const LIMITER_POINTS = 4097;

/** The limiter's curve: the output for inputs evenly spaced over -LIMITER_SPAN..LIMITER_SPAN */
export function limiterCurve(): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(LIMITER_POINTS);
  const room = LIMITER_CEILING - LIMITER_KNEE;
  for (let i = 0; i < LIMITER_POINTS; i++) {
    const x = ((i / (LIMITER_POINTS - 1)) * 2 - 1) * LIMITER_SPAN;
    const a = Math.abs(x);
    curve[i] = a <= LIMITER_KNEE ? x : Math.sign(x) * (LIMITER_KNEE + room * Math.tanh((a - LIMITER_KNEE) / room));
  }
  return curve;
}

let limiterCurveCache: Float32Array<ArrayBuffer> | undefined;

// The chosen voice. A module variable for the same reason as voiceVolume: a change while a done waits for its summary
// applies to that readout
let readoutVoice: ReadoutVoice = SYSTEM_VOICE;

/** Called from settings (use-settings.ts). What is queued for the other path is stopped, so the two don't overlap */
export function setReadoutVoice(voice: ReadoutVoice): void {
  const pathChanged = (voice.source === "local") !== (readoutVoice.source === "local");
  readoutVoice = voice;
  if (pathChanged) cancelSpeech();
}

function appLog(line: string): void {
  void invoke("log", { line }).catch(() => {});
}

/** Plays audio bytes on the chirp AudioContext through a gain of its own (the readout volume, not the chirp volume).
 * `signal` stops this one playback: it is checked after every await, so an abort during the resume or decode wait plays
 * nothing, and one during playback stops the source. Throws when the context can't run (the WebView wants a user
 * action first) or the bytes can't be decoded */
export async function playAudio(audio: ArrayBuffer, volume: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return;
  // Before the first click there may be no context yet; where the WebView lets audio start without one, it runs now
  if (!audioContext()) primeAudio();
  const ctx = audioContext();
  if (!ctx) throw new Error("no audio context");
  if (ctx.state === "suspended") {
    // resume() never settles while a user action is required, so it isn't waited on for long
    await Promise.race([ctx.resume(), new Promise((resolve) => setTimeout(resolve, 300))]);
    if (signal.aborted) return;
  }
  if (ctx.state !== "running") throw new Error("audio context not running");
  const buffer = await ctx.decodeAudioData(audio.slice(0));
  if (signal.aborted) return;
  const source = ctx.createBufferSource();
  const gain = ctx.createGain();
  gain.gain.value = volume;
  source.buffer = buffer;
  source.connect(gain);
  if (volume > 1) {
    const scale = ctx.createGain();
    scale.gain.value = 1 / LIMITER_SPAN;
    const limiter = ctx.createWaveShaper();
    limiter.curve = limiterCurveCache ??= limiterCurve();
    limiter.oversample = "2x";
    gain.connect(scale);
    scale.connect(limiter);
    limiter.connect(ctx.destination);
  } else {
    gain.connect(ctx.destination);
  }
  await new Promise<void>((resolve) => {
    const onAbort = () => {
      try {
        source.stop();
      } catch {
        // Already stopped
      }
      resolve();
    };
    source.onended = () => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
    source.start();
  });
}

// In case speechSynthesis never sends end for an utterance, the queue moves on after this long (Claude's own decision)
const SYSTEM_SPEAK_BASE_MS = 2_000;
const SYSTEM_SPEAK_PER_CHAR_MS = 250;

/** Every utterance handed to speechSynthesis is made here */
function systemUtterance(text: string, lang: string, volume: number): SpeechSynthesisUtterance {
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = lang;
  utterance.volume = speechSynthesisVolume(volume);
  return utterance;
}

/** One system-voice utterance inside ReadoutQueue, awaited to its end so the next one doesn't play over it */
function speakSystem(text: string, lang: string, volume: number): Promise<void> {
  return new Promise((resolve) => {
    const utterance = systemUtterance(text, lang, volume);
    const timer = setTimeout(resolve, SYSTEM_SPEAK_BASE_MS + text.length * SYSTEM_SPEAK_PER_CHAR_MS);
    const finish = () => {
      clearTimeout(timer);
      resolve();
    };
    utterance.onend = finish;
    utterance.onerror = finish;
    speechSynthesis.speak(utterance);
  });
}

const readoutQueue = new ReadoutQueue({
  route: (lang) => routeOf(readoutVoice, lang, speechAvailable(), boosting()),
  serverKind: () => readoutVoice.local?.kind,
  synthesize: (text, lang, route) =>
    route === "system-audio"
      ? synthesizeSystemVoice(text, lang)
      : readoutVoice.local
      ? synthesize(readoutVoice.local, text, TTS_WAIT_MS + 1_000)
      : Promise.resolve({ ok: false, error: "not-set-up" }),
  playAudio,
  speakSystem,
  stopSystem: () => {
    if (speechAvailable()) speechSynthesis.cancel();
  },
  systemAvailable: speechAvailable,
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => performance.now(),
  volume: () => voiceVolume,
  log: appLog,
});

/** What the settings' Test of a local TTS server ended with */
export type ReadoutTestResult = { ok: true; ms: number } | { ok: false; error: string };

// The Test waits longer than a readout: a first request may load the model, and the Test is where the user learns
// how long that takes (Claude's own decision)
const TEST_WAIT_MS = 30_000;

/** Plays a sample through the server at the readout volume, with no fallback. It has its own abort handle, so it is
 * not stopped by cancelSpeech() and doesn't stop a readout. The caller primes the AudioContext
 * (primeAudio) in the click, since playback needs a user action */
export async function testReadoutVoice(config: LocalTtsConfig, sample: string): Promise<ReadoutTestResult> {
  const started = performance.now();
  const result = await synthesize(config, sample, TEST_WAIT_MS);
  const ms = Math.round(performance.now() - started);
  const line = `[voice] for=test server=${config.kind} ms=${ms}`;
  if (!result.ok) {
    appLog(`${line} used=none error=${result.error.split(":")[0]}`);
    return { ok: false, error: result.error };
  }
  try {
    await playAudio(result.audio, voiceVolume, new AbortController().signal);
  } catch {
    appLog(`${line} used=none error=audio`);
    return { ok: false, error: "audio" };
  }
  appLog(`${line} used=server`);
  return { ok: true, ms };
}

/**
 * Formats a snippet for readout. The display formatting (formatSnippet) contains symbols meant to be
 * read on screen, which the speech engine reads literally as noise, so they are dropped right before
 * speaking. The display side is not changed at all.
 */
function sanitizeSnippetForSpeech(raw: string): string {
  let text = raw.slice(0, SNIPPET_MAX_CHARS);
  // The display ellipsis "…" that formatSnippet adds when truncating. The speech engine would read
  // it out as something like "dot dot dot", so it is not spoken
  const truncated = text.endsWith("…");
  if (truncated) text = text.slice(0, -1);
  // Remove markdown symbols: backquotes, runs of 2+ emphasis asterisks, and a leading heading #.
  // A lone "*" or a "#" mid-sentence is left alone because removing it could be wrong
  text = text.replace(/`/g, "").replace(/\*{2,}/g, "").replace(/^#+\s*/, "");
  // Drop the trailing word fragment cut off by truncation (e.g. "the a"). Not applied when there are no
  // spaces (CJK), because it would erase the whole text. Applied when not truncated, it would wrongly
  // remove a complete final word ("bug" in "fix the bug"), so it runs only when both conditions hold.
  // Only ASCII/Latin word fragments are removed (with \S+, a mixed Japanese/English snippet like
  // 「git diff を見てレビュー」 would lose its whole trailing Japanese part). This layer can't tell whether
  // it is a fragment, so only ASCII fragments, which tend to become meaningless syllables, are
  // targeted. CJK is left alone because even a single character carries meaning
  if (truncated && text.includes(" ")) {
    text = text.replace(/[A-Za-z0-9'’-]+$/, "");
  }
  // Clean up by dropping a trailing run of punctuation/symbols (a trailing "..." the user wrote,
  // the "/" of "src/" left after fragment removal, etc.)
  text = text.replace(/[\s.…,;:/\-]+$/, "").trim();
  return text;
}

/**
 * Formats the project string for readout. Dropping display symbols right before speaking follows
 * the same design as sanitizeSnippetForSpeech.
 */
function sanitizeProjectForSpeech(raw: string): string {
  // A chick event's project is "parent · chick name", joined with a display middle dot (U+00B7)
  // (a format from the tomarigi Chrome extension; the desktop scan doesn't emit events for chicks, so this only
  // guards against it). The speech engine reads the middle dot literally, so for
  // speech it is replaced with ", " (a comma pause)
  let text = raw.replace(/ · /g, ", ");
  // The chick name can fall back to the description in agent-<id>.meta.json (resolveChickMeta),
  // which may contain the display ellipsis "…", "...", or markdown backquotes. Spoken, they become
  // noise like "dot dot dot", so they are collapsed to a single space / removed. Single and double
  // dots are excluded because they are legitimate dots like "app.v2" (only 3 or more).
  text = text.replace(/…+/g, " ").replace(/\.{3,}/g, " ").replace(/`/g, "");
  return text.replace(/\s+/g, " ").trim();
}

// Speech primitive used by both speakEvent and speakDoneEvent. Pushes separate utterances onto
// speechSynthesis's native queue and uses the gap between utterances as the separator (see the
// comment in speakEvent for why)
function enqueueUtterance(text: string, lang: string, tag: ReadoutTag): void {
  if (readoutVoice.source === "local" || routeOf(readoutVoice, lang, speechAvailable(), boosting()) === "system-audio") {
    readoutQueue.enqueue(text, lang, tag);
    return;
  }
  if (!speechAvailable()) return;
  speechSynthesis.speak(systemUtterance(text, lang, voiceVolume));
}

const READOUT_LOG_CHARS = 60;

/** The log line of one readout: what it is for, the session's display name, and the start of the body */
function readoutLogLine(tag: ReadoutTag, name: string, body: string | undefined): string {
  const head = (body ?? "").replace(/\s+/g, " ").slice(0, READOUT_LOG_CHARS);
  return `[readout] for=${tag} session=${JSON.stringify(name)} text=${JSON.stringify(head)}`;
}

// The display name, then the body, as two utterances (done readout, concierge suggestions). Each text is already
// sanitized by the caller; an empty one is not queued, since an empty utterance only adds a gap
function enqueueNameThenBody(name: string, body: string | undefined, lang: string, tag: ReadoutTag, session = name): void {
  // Every readout of a session comes here, so the log tells what was read aloud and for whom
  appLog(readoutLogLine(tag, session, body));
  if (name) enqueueUtterance(name, lang, tag);
  if (body) enqueueUtterance(body, lang, tag);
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

/** Reads the concierge's line that a report has come (docs/design/reports.md), once. The caller applies "Read aloud" */
export function speakReportCame(name: string): void {
  if (!readoutAvailable()) return;
  enqueueNameThenBody(t("reportCame", sanitizeProjectForSpeech(name)), undefined, uiLanguage(), "concierge", name);
}

/** A close request line's words for readout: the name and the session's reason cleaned as any other text read */
export function closeRequestSpeech(line: Pick<CloseRequestLine, "state" | "reason" | "name">): string {
  const reason = line.reason === undefined ? undefined : sanitizeSnippetForSpeech(line.reason);
  // Heard, not clicked: closable says to close it from its pane
  return closeRequestText({ state: line.state, reason }, sanitizeProjectForSpeech(line.name), false);
}

/** Reads a close request's line once it is answered (docs/design/close-requests.md, C6). The caller applies "Read aloud" */
export function speakCloseRequest(line: Pick<CloseRequestLine, "state" | "reason" | "name">): void {
  if (!readoutAvailable()) return;
  enqueueNameThenBody(closeRequestSpeech(line), undefined, uiLanguage(), "concierge", line.name);
}

/** Stops all playing and queued utterances (for turning the readout toggle OFF) */
export function cancelSpeech(): void {
  readoutQueue.cancel();
  if (!speechAvailable()) return;
  speechSynthesis.cancel();
}
