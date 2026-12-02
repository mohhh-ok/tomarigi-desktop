// The Requests tab is on only in a local dev run (docs/design/requests.md "Local dev only"). `vite build` replaces this
// with the literal false, so the bundler drops everything behind it; `bun test` has no import.meta.env.DEV either
export const REQUESTS_ENABLED: boolean = import.meta.env.DEV === true;
