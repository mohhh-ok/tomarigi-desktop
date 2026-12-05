// What a Copy button in the report window says after a press, and when it goes back to its label. Kept apart from
// React so the tests (which have no DOM) can drive it with hand-driven timers

export type CopyStatus = "copied" | "failed" | null;

// Long enough to be seen after looking up from the button: 1.5 s was gone 1–2 s after the press
export const COPIED_MS = 3000;
// A failure stays longer: it asks the user to do something
export const COPY_FAILED_MS = 5000;

export interface CopyTimers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const realTimers: CopyTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** `show` says what a press did and counts its time from that press; `stop` drops the pending reset */
export function copyStatus(onChange: (status: CopyStatus) => void, timers: CopyTimers = realTimers) {
  let timer: unknown;
  const stop = () => {
    if (timer !== undefined) timers.clear(timer);
    timer = undefined;
  };
  return {
    show(copied: boolean) {
      stop();
      onChange(copied ? "copied" : "failed");
      timer = timers.set(
        () => {
          timer = undefined;
          onChange(null);
        },
        copied ? COPIED_MS : COPY_FAILED_MS,
      );
    },
    stop,
  };
}
