// Where a display name is split into the start and the end it is cut in (docs/design/display-names.md "Display names"):
// the space before the end stays with the start, so a start cut with "…" doesn't leave a gap before the end
import { expect, test } from "bun:test";
import { sessionNameClass, sessionNameParts } from "../src/perch/session-name.tsx";

test("the space before the folder's label or the number ends the start", () => {
  expect(sessionNameParts("app (Sakana Code)", " (Sakana Code)")).toEqual(["app ", "(Sakana Code)"]);
  expect(sessionNameParts("design-system-tokens 2", " 2")).toEqual(["design-system-tokens ", "2"]);
});

test("an end without a space before it is split where it starts", () => {
  expect(sessionNameParts("tomarigi-desktop-advice-links", "-advice-links")).toEqual(["tomarigi-desktop", "-advice-links"]);
});

test("a name without an end that tells it apart isn't split", () => {
  expect(sessionNameParts("app", undefined)).toBeUndefined();
  expect(sessionNameParts("app", "app")).toBeUndefined();
  expect(sessionNameParts("app (Codex)", " (Claude Code)")).toBeUndefined();
  expect(sessionNameClass("app", undefined)).toBe("");
  expect(sessionNameClass("app 2", " 2")).toBe(" session-name-split");
});
