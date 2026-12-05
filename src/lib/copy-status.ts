// What a Copy button says after a press, and when it goes back to its label: the report window's ("Copy all" and the
// one by a selection) and the settings window's. Kept apart from React so the tests (which have no DOM) can drive it
// with hand-driven timers

export type ReportCopy = "copied" | "failed";

// Long enough to be seen after looking up from the button: 1.5 s was gone 1–2 s after the press
export const COPIED_MS = 3000;
// A failure stays longer: it asks the user to do something
export const COPY_FAILED_MS = 5000;
/** The settings window's copy buttons say only a copy (a failure is logged), for this long */
export const SETTINGS_COPIED_MS = 1500;

/** What the report window's Copy buttons say after a press, and for how long */
export function reportCopy(copied: boolean): [ReportCopy, number] {
  return copied ? ["copied", COPIED_MS] : ["failed", COPY_FAILED_MS];
}

export interface CopyTimers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const realTimers: CopyTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** `show` says `value` for `ms`, counted from that call (a call before it ends starts it again); `stop` drops the
 * pending reset */
export function copyStatus<T>(onChange: (value: T | null) => void, timers: CopyTimers = realTimers) {
  let timer: unknown;
  const stop = () => {
    if (timer !== undefined) timers.clear(timer);
    timer = undefined;
  };
  return {
    show(value: T, ms: number) {
      stop();
      onChange(value);
      timer = timers.set(() => {
        timer = undefined;
        onChange(null);
      }, ms);
    },
    stop,
  };
}
