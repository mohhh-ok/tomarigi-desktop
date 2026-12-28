// playAudio (lib/readout.ts) on a fake AudioContext: an abort stops that one playback however far along it is, and the
// settings' Test plays under a handle of its own, so a readout's cancel doesn't touch it (docs/design/readout-voice.md "Readout voice
// (local TTS server)")
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { coreWith } from "./helpers/tauri-core-mock.ts";

mock.module("@tauri-apps/api/core", () => coreWith({ isTauri: () => false, invoke: async () => {} }));

const g = globalThis as Record<string, unknown>;
g.location = { search: "" };

let decode: Promise<void> = Promise.resolve();
const started: string[] = [];
const stopped: string[] = [];
const shapers: { curve: Float32Array | null; oversample: string }[] = [];
g.AudioContext = class {
  state = "running";
  destination = {};
  resume = async () => {};
  createGain() {
    return { gain: { value: 1 }, connect() {} };
  }
  createWaveShaper() {
    const shaper = { curve: null as Float32Array | null, oversample: "none", connect() {} };
    shapers.push(shaper);
    return shaper;
  }
  decodeAudioData = async () => {
    await decode;
    return {};
  };
  createBufferSource() {
    const id = `source${started.length}`;
    const src = {
      buffer: undefined as unknown,
      onended: undefined as undefined | (() => void),
      connect() {},
      start() {
        started.push(id);
      },
      stop() {
        stopped.push(id);
        src.onended?.();
      },
    };
    return src;
  }
};

const { limiterCurve, playAudio } = await import("../src/lib/readout.ts");
const { primeAudio } = await import("../src/lib/audio-context.ts");
primeAudio();

const flush = () => new Promise((r) => setTimeout(r, 0));
const bytes = new ArrayBuffer(1);

beforeEach(() => {
  started.length = 0;
  stopped.length = 0;
  shapers.length = 0;
  decode = Promise.resolve();
});

describe("playAudio", () => {
  test("aborted while decoding: no source is started", async () => {
    let finishDecode!: () => void;
    decode = new Promise<void>((r) => (finishDecode = r));
    const ac = new AbortController();
    const done = playAudio(bytes, 1, ac.signal);
    await flush();
    ac.abort();
    finishDecode();
    await done;
    expect(started).toEqual([]);
  });

  test("aborted before it starts: nothing is decoded or started", async () => {
    const ac = new AbortController();
    ac.abort();
    await playAudio(bytes, 1, ac.signal);
    expect(started).toEqual([]);
  });

  test("aborted while sounding: the source stops and the promise settles", async () => {
    const ac = new AbortController();
    const done = playAudio(bytes, 1, ac.signal);
    await flush();
    expect(started).toEqual(["source0"]);
    ac.abort();
    await done;
    expect(stopped).toEqual(["source0"]);
  });

  test("a playback under another handle (the settings' Test) keeps sounding when a readout's handle is aborted", async () => {
    const readout = new AbortController();
    const trial = new AbortController();
    const readoutDone = playAudio(bytes, 1, readout.signal);
    const testDone = playAudio(bytes, 1, trial.signal);
    await flush();
    expect(started).toEqual(["source0", "source1"]);
    readout.abort();
    await readoutDone;
    expect(stopped).toEqual(["source0"]);
    trial.abort();
    await testDone;
    expect(stopped).toEqual(["source0", "source1"]);
  });
});

// docs/design/readout-voice.md "Louder than the system voice allows"
describe("above 100%", () => {
  test("at 100% and below nothing is added after the gain; above it, the limiter is", async () => {
    const quiet = new AbortController();
    const one = playAudio(bytes, 1, quiet.signal);
    await flush();
    quiet.abort();
    await one;
    expect(shapers).toEqual([]);
    const loud = new AbortController();
    const three = playAudio(bytes, 3, loud.signal);
    await flush();
    loud.abort();
    await three;
    expect(shapers.length).toBe(1);
    expect(shapers[0].oversample).toBe("2x");
    expect(shapers[0].curve?.length).toBe(4097);
  });

  test("the limiter's curve: untouched up to 0.8, never past 0.95, rising, the same both ways", () => {
    const curve = limiterCurve();
    const span = 4;
    const at = (x: number) => curve[Math.round(((x / span + 1) / 2) * (curve.length - 1))];
    expect(at(0)).toBeCloseTo(0, 6);
    expect(at(0.5)).toBeCloseTo(0.5, 2);
    expect(at(0.8)).toBeCloseTo(0.8, 2);
    expect(at(-0.5)).toBeCloseTo(-0.5, 2);
    for (let i = 1; i < curve.length; i++) expect(curve[i]).toBeGreaterThanOrEqual(curve[i - 1]);
    for (const y of curve) expect(Math.abs(y)).toBeLessThanOrEqual(0.95);
    expect(at(4)).toBeGreaterThan(0.94);
    expect(at(-4)).toBeCloseTo(-at(4), 6);
  });
});
