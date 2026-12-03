import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import SettingsApp from "./settings-app";
import { createMockSource, MockPanel } from "./mock";
import "./perch.css";
import { realSource } from "./source";
import { getIdentifier } from "@tauri-apps/api/app";
import { applyBirdColors } from "@/lib/bird-colors";
import { REPORTS_ENABLED } from "@/lib/reports-enabled";
import { ReportApp, type Mock } from "./report-app";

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
// A report window (docs/design/reports.md "The report window"): a dev run only
const isReport = REPORTS_ENABLED && params.get("view") === "report";
if (isReport) document.documentElement.dataset.view = "report";

const root = ReactDOM.createRoot(document.getElementById("root")!);

if (REPORTS_ENABLED && isReport) {
  // A second guard behind the layout, which puts only the report's own copies on an image or a player (R13): the
  // tomarigi-report scheme (its http form on Windows), and blob for the browser mock, whose copies are made in the page
  const COPIES = "tomarigi-report: http://tomarigi-report.localhost blob:";
  const csp = document.createElement("meta");
  csp.httpEquiv = "Content-Security-Policy";
  csp.content = `img-src ${COPIES}; media-src ${COPIES}`;
  document.head.prepend(csp);
  const MOCKS: Mock[] = ["sample", "draft", "asking", "withdrawn", "images", "media", "attachments", "attachments-one", "attachments-drop", "attachments-withdrawn", "many"];
  const mockReport = params.get("mockReport");
  root.render(
    <React.StrictMode>
      <ReportApp
        id={params.get("id") ?? ""}
        mock={isMock ? (MOCKS.includes(mockReport as Mock) ? (mockReport as Mock) : "sample") : undefined}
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
