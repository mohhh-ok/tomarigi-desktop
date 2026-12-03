// Reports are on only in a local dev run (docs/design/reports.md "Local dev only"), by the same mechanism as the Requests
// tab: `vite build` replaces this with the literal false, so the bundler drops everything behind it
export const REPORTS_ENABLED: boolean = import.meta.env.DEV === true;
