// Tauri can drop a page's listener without an error. Its page script (tauri's scripts/core.js, registerCallback) keeps
// listeners and the replies of invoke in one map under random 32-bit ids, without checking that an id is free. A reply
// that draws a listener's id takes its place and deletes it when it comes. The session scan invokes many times a
// second, so in a window open for days this can happen. Registering again now and then puts a dropped listener back.

export const RENEW_MS = 60_000;

type Register<E> = (handler: (event: E) => void) => Promise<() => void>;

/** Registers handler and again every renewMs. While two registrations stand, only one of them hands events on */
export async function keepListening<E>(
  register: Register<E>,
  handler: (event: E) => void,
  renewMs = RENEW_MS,
): Promise<() => void> {
  let active = 0;
  let stopped = false;
  const add = (turn: number) => register((event) => {
    if (!stopped && turn === active) handler(event);
  });

  let off = await add(active);
  let renewing = false;
  const timer = setInterval(() => {
    if (renewing) return;
    renewing = true;
    const turn = active + 1;
    void add(turn)
      .then((next) => {
        if (stopped) return next();
        active = turn;
        const old = off;
        off = next;
        old();
      })
      // The one before stands; the next turn tries again
      .catch((e) => console.warn("[tomarigi] listening again failed", e))
      .finally(() => {
        renewing = false;
      });
  }, renewMs);

  return () => {
    stopped = true;
    clearInterval(timer);
    off();
  };
}
