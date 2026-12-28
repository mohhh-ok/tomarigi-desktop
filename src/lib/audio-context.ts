// The page's one AudioContext, for the chirps (chirp.ts) and the readout's audio (readout.ts), each through a gain of its
// own. Because of the browser autoplay policy it is created and resumed only inside a user gesture
let ctx: AudioContext | undefined;

/** Needs a user action. Creates the AudioContext and resumes it if suspended */
export function primeAudio(): void {
  if (typeof AudioContext === "undefined") return;
  ctx ??= new AudioContext();
  if (ctx.state === "suspended") void ctx.resume();
}

/** The AudioContext once a user action has created it */
export function audioContext(): AudioContext | undefined {
  return ctx;
}
