// Tauri can drop a page's listener without an error. Its page script (tauri's scripts/core.js, registerCallback) keeps
// listeners and the replies of invoke in one map under random 32-bit ids, without checking that an id is free. A reply
// that draws a listener's id takes its place and deletes it when it comes. The session scan invokes many times a
// second, so in a window open for days this can happen. Registering again now and then puts a dropped listener back.

// Not shorter: each registration leaves an entry in the page (tauri's listen_js_script), also after unlisten
export const RENEW_MS = 5 * 60_000;

type Register<E> = (handler: (event: E) => void) => Promise<() => void>;

/** While two registrations stand, only one of them hands events on */
export async function keepListening<E>(
  register: Register<E>,
  handler: (event: E) => void,
  renewMs = RENEW_MS,
): Promise<() => void> {
  let active = 0;
  let begun = 0;
  let stopped = false;
  const add = (turn: number) => register((event) => {
    if (!stopped && turn === active) handler(event);
  });

  let off = await add(active);
  // A renewal isn't waited for by the next one: its answer can be lost the same way, and would then stop them all
  const timer = setInterval(() => {
    const turn = ++begun;
    void add(turn)
      .then((next) => {
        if (stopped || turn < active) return next();
        active = turn;
        const old = off;
        off = next;
        old();
      })
      // The one before stands; the next turn tries again
      .catch((e) => console.warn("[tomarigi] listening again failed", e));
  }, renewMs);

  return () => {
    stopped = true;
    clearInterval(timer);
    off();
  };
}
