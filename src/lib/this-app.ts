// Which of the repo's apps this page is built for (docs/design/reports-app.md "Which app this is"). Set when it is built
// (VITE_APP in vite.config.ts). Read here, and in src/perch/main.tsx to pick the boot
export type AppId = "tomarigi" | "hatobumi";

export const THIS_APP: AppId = import.meta.env.VITE_APP === "hatobumi" ? "hatobumi" : "tomarigi";

/** As told to the user */
export const APP_NAME = THIS_APP === "hatobumi" ? "Hatobumi" : "Tomarigi";

/** Whether a report's window opens by itself until the user chooses. Hatobumi has no concierge to tell that one came */
export const REPORTS_OPEN_BY_DEFAULT = THIS_APP === "hatobumi";
