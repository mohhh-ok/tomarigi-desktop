import { invoke, isTauri } from "@tauri-apps/api/core";
import { initI18n } from "@/lib/i18n";
import { applyReportCsp } from "@/lib/report-csp";

// Before anything loads or renders (src/lib/report-csp.ts)
applyReportCsp(document, location.search, import.meta.env.DEV, (line) => {
  if (isTauri()) void invoke("log", { line }).catch(() => {});
});

// App.tsx and its dependencies (bird-glyph.tsx / event-kind.tsx / icon-sets.ts) call t() at module evaluation to
// build display string tables (see BIRD/EVENT/ICON_SET_LABEL). The dictionary is fetched asynchronously
// (initI18n in lib/i18n.ts), so it must finish loading before that evaluation happens. Waiting for initI18n() to complete before dynamically importing ./boot
// delays evaluation of the whole app (including the static imports of App/mock/source/perch.css) until after that
// (this file itself must not statically import the app)
await initI18n();
// Read here and not from this-app.ts: the bundler leaves the other boot out only when the condition is in this file
if (import.meta.env.VITE_APP === "hatobumi") await import("@/hatobumi/boot");
else await import("./boot");
