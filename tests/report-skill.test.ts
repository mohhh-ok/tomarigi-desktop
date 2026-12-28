// What the report window with no report says to do first (docs/design/reports-app.md "The report window in Hatobumi")
import { expect, test } from "bun:test";
import { notReadyLine, type SkillStateName } from "../src/lib/report-skill";

const lineOf = (state: SkillStateName, app?: string) => notReadyLine({ installed: true, state, app });

test("the line names the button the settings' row has", () => {
  expect(lineOf("missing")).toEqual(["reportNotReadyTurnOn", ["reportsSettingsHeading", "reportsSkillRegister"]]);
  expect(lineOf("other-build")).toEqual(["reportNotReadyTurnOn", ["reportsSettingsHeading", "reportsSkillReplace"]]);
  expect(lineOf("other-app", "Tomarigi")).toEqual(["reportNotReadyElsewhere", ["reportsSettingsHeading", "reportsSkillReceive"], "Tomarigi"]);
});

test("no agent on the computer comes before any button, and what has no button is left to the settings", () => {
  expect(notReadyLine({ installed: false, state: "missing" })).toEqual(["reportNotReadyNoAgent", []]);
  expect(lineOf("foreign")).toBeUndefined();
});
