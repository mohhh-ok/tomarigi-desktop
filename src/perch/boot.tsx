import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import SettingsApp from "./settings-app";
import { createMockSource, MockPanel } from "./mock";
import "./perch.css";
import { realSource } from "./source";
import { getIdentifier } from "@tauri-apps/api/app";
import { applyBirdColors } from "@/lib/bird-colors";
import { FOCUS_LEVELS } from "@/lib/focus-result";
import { TOMARIGI_SETTINGS } from "@/lib/settings-fields-tomarigi";
import { registerFileSettings } from "@/lib/settings-file-fields";
import { REPORT_REACHES } from "@/lib/reports";
import { type Mock } from "./report-app";
import { ReportWindow } from "./report-window";

registerFileSettings(TOMARIGI_SETTINGS);

// The bird colors the styles read (the "?" badge, the working glow, the bubble's ground), from their one place
applyBirdColors(document.documentElement);

const params = new URLSearchParams(location.search);

// The verification build (bun run build:verify) changes the background color so it can be told apart from the everyday build at a glance.
// tint=0 skips it, for screenshots that should show the everyday look
getIdentifier()
  .then((id) => {
    if (id.endsWith(".verify") && params.get("tint") !== "0") document.documentElement.dataset.build = "verify";
  })
  .catch(() => {}); // do nothing outside Tauri, e.g. static serving with ?mock=1
const isMock = params.has("mock");
// The settings window loads the same page with ?view=settings (docs/design/settings-window.md "Settings window")
const isSettings = params.get("view") === "settings";
if (isSettings) document.documentElement.dataset.view = "settings";
// A report window (docs/design/reports.md "The report window")
const isReport = params.get("view") === "report";
if (isReport) document.documentElement.dataset.view = "report";

const root = ReactDOM.createRoot(document.getElementById("root")!);

if (isReport) {
  // The window's Content Security Policy is already in force (main.tsx, src/lib/report-csp.ts)
  const MOCKS: Mock[] = ["sample", "draft", "asking", "withdrawn", "send-failed", "save-failed", "images", "images-withdrawn", "media", "lightbox", "remote", "remote-fetching", "remote-failed", "attachments", "attachments-one", "attachments-drop", "attachments-withdrawn", "many", "gallery", "fields", "buttons", "buttons-withdrawn", "read", "read-old", "closable", "secrets", "secrets-odd", "secrets-withdrawn"];
  const mockReport = params.get("mockReport");
  const asMock = (kind: string | null): Mock => (MOCKS.includes(kind as Mock) ? (kind as Mock) : "sample");
  // Several reports in one window (R21, docs/design/reports.md "The sample"): `mockList=<kind>,…`, newest first
  const kinds = params.get("mockList")?.split(",").filter(Boolean).map(asMock);
  root.render(
    <React.StrictMode>
      <ReportWindow
        id={params.get("id") ?? ""}
        mock={isMock ? asMock(mockReport) : undefined}
        mockList={
          isMock && kinds?.length
            ? {
                kinds,
                shown: Number(params.get("mockShown") ?? 1) || 1,
                open: params.get("mockListOpen") === "1",
                end: (["sent", "closed", "askedToClose"] as const).find((e) => e === params.get("mockEnd")),
                firstTitle: params.get("mockTitle") ?? undefined,
                // R24's dialogs for the shots, and a report coming while the window's asks
                ask: (["all", "row"] as const).find((a) => a === params.get("mockAsk")),
                arrive: params.get("mockArrive") === "1",
              }
            : undefined
        }
        mockGo={
          isMock
            ? {
                reach: params
                  .get("mockReach")
                  ?.split(",")
                  .map((r) => [...REPORT_REACHES, "none" as const].find((k) => k === r) ?? "open"),
                went: [...FOCUS_LEVELS, "silent" as const].find((w) => w === params.get("mockWent")),
                press: params.get("mockPress") === "1",
              }
            : undefined
        }
      />
    </React.StrictMode>,
  );
} else if (isSettings) {
  root.render(
    <React.StrictMode>
      <SettingsApp source={isMock ? createMockSource() : realSource} />
    </React.StrictMode>,
  );
} else if (isMock) {
  // Create just one mock source instance and pass it to both App and the panel. App.tsx
  // reflects panel edits immediately through source.subscribe, so both must refer to the same
  // instance (creating one each in App and MockPanel would give them separate data)
  const source = createMockSource();
  root.render(
    <React.StrictMode>
      {/* panel=0 hides the mock controls, so the window looks and grows as it does with real data (screenshots) */}
      <App source={source} extraPanel={params.get("panel") === "0" ? undefined : <MockPanel source={source} />} />
    </React.StrictMode>,
  );
} else {
  root.render(
    <React.StrictMode>
      <App source={realSource} />
    </React.StrictMode>,
  );
}
