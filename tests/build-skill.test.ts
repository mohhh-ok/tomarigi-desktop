import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { hatobumiText } from "../scripts/build-skill";

const SKILL = join(import.meta.dir, "../skills/tomarigi-report");
const read = (file: string) => readFileSync(join(SKILL, file), "utf8");

describe("Hatobumi's report skill", () => {
  test.each(readdirSync(SKILL))("%s can be made from Tomarigi's as it is now", (file) => {
    expect(() => hatobumiText(file, read(file))).not.toThrow();
  });

  test("keeps the skill's name, and names Hatobumi, its folder and its program", () => {
    const text = hatobumiText("SKILL.md", read("SKILL.md"));
    expect(text).toMatch(/^name: tomarigi-report$/m);
    expect(text).toContain("~/.hatobumi/");
    expect(hatobumiText("send", read("send"))).toContain("hatobumi-report-send");
  });

  test("the mark says who receives, under the identifier a Tomarigi from before the split looks at", () => {
    const mark = JSON.parse(hatobumiText("tomarigi-app.json", read("tomarigi-app.json")));
    expect(mark).toEqual({ ...JSON.parse(read("tomarigi-app.json")), receiver: "hatobumi" });
    expect(mark.app).toBe("net.mohtech.tomarigi-desktop");
  });

  test("stops when a text it changes is gone", () => {
    expect(() => hatobumiText("SKILL.md", read("SKILL.md").replace("# Sending a report to tomarigi\n", ""))).toThrow("no longer has");
  });

  test("stops when a new text names Tomarigi or its concierge", () => {
    expect(() => hatobumiText("new.md", "Ask the concierge.")).toThrow("still names");
    expect(() => hatobumiText("new.md", "Look into .tomarigi for it.")).toThrow("still names");
    expect(hatobumiText("new.md", "tomarigi-report and TOMARIGI_NO_REPORT stay")).toContain("TOMARIGI_NO_REPORT");
  });
});
