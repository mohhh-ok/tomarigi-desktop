// Reads text aloud (a separate layer from the sound synthesis in chirp.ts: this one is text). What is read is the
// callers': the sessions' events and the concierge's suggestions (voice.ts), the reports (report-readout.ts).
// With the system voice (the default) it uses window.speechSynthesis in the WebView, and serializing multiple
// simultaneous events is left to speechSynthesis's native queue. With a local TTS server, utterances go through
// ReadoutQueue (lib/readout-queue.ts), which keeps the same order and falls back to the system voice
// (docs/design/readout-voice.md "Readout voice (local TTS server)").

import { invoke } from "@tauri-apps/api/core";
import { uiLanguage } from "./i18n";
import { audioContext, primeAudio } from "./audio-context";
import { routeOf, speechSynthesisVolume, SYSTEM_VOICE, type LocalTtsConfig, type ReadoutVoice } from "./readout-voice";
import { ReadoutQueue, TTS_WAIT_MS, type ReadoutTag, type SynthesisResult } from "./readout-queue";
import { synthesize } from "./tts-server";

/**
 * Whether the WebView can speak. Some Linux builds of WebKitGTK have no speechSynthesis; readout is off there and
 * the settings say so (docs/design/platforms.md "Platforms"). ?speech=none shows that state for screenshot checks
 */
export function speechAvailable(): boolean {
  return typeof speechSynthesis !== "undefined" && new URLSearchParams(location.search).get("speech") !== "none";
}

/**
 * Whether anything can read aloud: the system voice, or a local TTS server that is chosen and set up. Gates the
 * "Read aloud" checkbox, its volume, and the menu bar item
 */
export function readoutAvailable(): boolean {
  return speechAvailable() || (readoutVoice.source === "local" && readoutVoice.local !== undefined);
}

// snippet can be long, so cut it at an easy-to-follow length (spec: about 100 characters)
export const SNIPPET_MAX_CHARS = 100;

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
export function sanitizeSnippetForSpeech(raw: string): string {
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
export function sanitizeProjectForSpeech(raw: string): string {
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
export function enqueueNameThenBody(name: string, body: string | undefined, lang: string, tag: ReadoutTag, session = name): void {
  // Every readout of a session comes here, so the log tells what was read aloud and for whom
  appLog(readoutLogLine(tag, session, body));
  if (name) enqueueUtterance(name, lang, tag);
  if (body) enqueueUtterance(body, lang, tag);
}

/** Stops all playing and queued utterances (for turning the readout toggle OFF) */
export function cancelSpeech(): void {
  readoutQueue.cancel();
  if (!speechAvailable()) return;
  speechSynthesis.cancel();
}
