// Hatobumi's page (docs/design/reports-app.md "The files"): a report window, the settings, or the page that is never shown
import React from "react";
import ReactDOM from "react-dom/client";
import "./hatobumi.css";
import { registerFileSettings } from "@/lib/settings-file-fields";
import { markVerifyBuild } from "@/lib/verify-build";
import { reportWindowOf } from "@/perch/report-root";
import { SessionsPage } from "./sessions-page";
import { SettingsApp } from "./settings-app";
import { HATOBUMI_SETTINGS } from "./settings-file-hatobumi";

registerFileSettings(HATOBUMI_SETTINGS);

const params = new URLSearchParams(location.search);
markVerifyBuild(params);

const root = ReactDOM.createRoot(document.getElementById("root")!);
if (params.get("view") === "report") {
  document.documentElement.dataset.view = "report";
  root.render(reportWindowOf(params));
} else if (params.get("view") === "settings") {
  document.documentElement.dataset.view = "settings";
  root.render(<SettingsApp />);
} else {
  root.render(
    <React.StrictMode>
      <SessionsPage />
    </React.StrictMode>,
  );
}
