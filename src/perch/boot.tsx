import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import SettingsApp from "./settings-app";
import { createMockSource, MockPanel } from "./mock";
import "./perch.css";
import { realSource } from "./source";
import { applyBirdColors } from "@/lib/bird-colors";
import { TOMARIGI_SETTINGS } from "@/lib/settings-fields-tomarigi";
import { registerFileSettings } from "@/lib/settings-file-fields";
import { markVerifyBuild } from "@/lib/verify-build";
import { reportWindowOf } from "./report-root";

registerFileSettings(TOMARIGI_SETTINGS);

// The bird colors the styles read (the "?" badge, the working glow, the bubble's ground), from their one place
applyBirdColors(document.documentElement);

const params = new URLSearchParams(location.search);

markVerifyBuild(params);
const isMock = params.has("mock");
// The settings window loads the same page with ?view=settings (docs/design/settings-window.md "Settings window")
const isSettings = params.get("view") === "settings";
if (isSettings) document.documentElement.dataset.view = "settings";
// A report window (docs/design/reports.md "The report window")
const isReport = params.get("view") === "report";
if (isReport) document.documentElement.dataset.view = "report";

const root = ReactDOM.createRoot(document.getElementById("root")!);

if (isReport) {
  root.render(reportWindowOf(params));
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
