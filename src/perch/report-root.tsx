// What a report window's page renders, from its URL: the window, or one of its mocks (docs/design/reports.md "The report
// window", "The sample")
import React from "react";
import { FOCUS_LEVELS } from "@/lib/focus-result";
import { REPORT_REACHES } from "@/lib/reports";
import { type Mock } from "./report-app";
import { mockAnswers, mockNotReady } from "./mock-reports";
import { ReportWindow } from "./report-window";

export function reportWindowOf(params: URLSearchParams) {
  const isMock = params.has("mock");
  // The window's Content Security Policy is already in force (main.tsx, src/lib/report-csp.ts)
  const MOCKS: Mock[] = ["sample", "draft", "asking", "withdrawn", "send-failed", "save-failed", "images", "images-withdrawn", "media", "lightbox", "remote", "remote-fetching", "remote-failed", "attachments", "attachments-one", "attachments-drop", "attachments-withdrawn", "many", "gallery", "fields", "buttons", "buttons-withdrawn", "read", "read-old", "closable", "secrets", "secrets-odd", "secrets-withdrawn"];
  const mockReport = params.get("mockReport");
  const asMock = (kind: string | null): Mock => (MOCKS.includes(kind as Mock) ? (kind as Mock) : "sample");
  // Several reports in one window (R21, docs/design/reports.md "The sample"): `mockList=<kind>,…`, newest first
  const kinds = params.get("mockList")?.split(",").filter(Boolean).map(asMock);
  return (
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
        mockEmpty={isMock && params.get("mockEmpty") === "1"}
        mockNotReady={mockNotReady(params.get("mockNotReady"))}
        mockAnswers={isMock ? mockAnswers(params.get("mockAnswers")?.split(",").filter(Boolean) ?? []) : undefined}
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
    </React.StrictMode>
  );
}
