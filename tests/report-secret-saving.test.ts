// Saving a report's secret fields and what a send saves first, held by the window whichever report is shown
// (docs/design/reports.md "Secret fields (#85)", "The page")
import { expect, test } from "bun:test";
import { OpenReports } from "../src/lib/open-reports.ts";
import { secretSaving, type SecretFiles } from "../src/lib/report-secret-saving.ts";
import type { SecretAct, SecretField, SecretLook, SecretSaved } from "../src/lib/report-secrets.ts";

const field = (key: string): SecretField => ({ label: key, target: { file: "/w/.env", key } });
const lookOf = (key: string, act: SecretAct = "add"): SecretLook => ({
  label: key, file: "/w/.env", key, saved: false, path: "/w/.env", act, outside: false, shMisreads: false,
});

/** A report `r` with the fields A and B, whose saves end when `finish` is called */
function setup(looks: SecretLook[] = [lookOf("A"), lookOf("B")]) {
  const open = new OpenReports();
  const saves: { field: number; value: string; finish: (saved?: SecretSaved) => Promise<void> }[] = [];
  const files: SecretFiles = {
    look: async () => looks.map((l) => ({ ...l })),
    save: (at, _seen, value) =>
      new Promise((done) => {
        const finish = async (saved?: SecretSaved) => {
          if (!saved) looks[at] = { ...looks[at], saved: true, act: "replace" };
          done(saved ?? { saved: true, fields: looks.map((l) => ({ ...l })) });
          await Bun.sleep(0);
        };
        saves.push({ field: at, value, finish });
      }),
  };
  // A page of the report: another one is made when its row is shown again
  const page = () => secretSaving(open, "r", [field("A"), field("B")], files);
  return { open, files, saves, looks, page, now: () => open.of("r") };
}

test("a send pressed while a field is being saved waits for that save, then goes on", async () => {
  const s = setup();
  const page = s.page();
  await page.look();
  page.enter(0, "one");
  page.enter(1, "two");
  void page.save(0);
  expect(!!s.now().saving).toBe(true);
  const ready = page.beforeSend({}, []);
  await Bun.sleep(0);
  expect(s.saves.map((x) => x.field)).toEqual([0]);
  await s.saves[0].finish();
  expect(s.saves.map((x) => [x.field, x.value])).toEqual([[0, "one"], [1, "two"]]);
  await s.saves[1].finish();
  expect(await ready).toBe(true);
  expect(s.now()).toMatchObject({ entered: new Map(), saving: null, notSaved: null });
});

test("a close waits for the saves of the reports it ends, also for one that fails", async () => {
  const s = setup();
  const page = s.page();
  await page.look();
  page.enter(0, "one");
  void page.save(0);
  let done = false;
  const saved = s.open.saved(["r", "other"]).then(() => (done = true));
  await Bun.sleep(0);
  expect(done).toBe(false);
  await s.saves[0].finish({ saved: false, why: "failed", fields: [] });
  await saved;
  s.open.change("r", { saving: Promise.reject(new Error("made up")) });
  await s.open.saved(["r"]);
});

test("a second press on Save, or one while a send runs, saves nothing more", async () => {
  const s = setup();
  const page = s.page();
  await page.look();
  page.enter(0, "one");
  void page.save(0);
  expect(await page.save(0)).toBe(false);
  await s.saves[0].finish();
  page.enter(0, "two");
  s.open.begin("r");
  expect(await page.save(0)).toBe(false);
  expect(s.saves.length).toBe(1);
});

test("a save that ends after its page is gone takes out only what it saved", async () => {
  const s = setup();
  const before = s.page();
  await before.look();
  before.enter(0, "one");
  void before.save(0);
  const after = s.page();
  after.enter(1, "typed since");
  await s.saves[0].finish();
  expect(s.now().entered).toEqual(new Map([[1, "typed since"]]));
  expect(s.now().looks?.[0].saved).toBe(true);
});

test("the question and the failure of a send are the report's, whichever page is there", async () => {
  const s = setup([lookOf("A", "replace"), lookOf("B")]);
  const page = s.page();
  await page.look();
  page.enter(0, "one");
  expect(await page.beforeSend({ read: true }, [])).toBe(false);
  const asked = s.now().replaceAsk;
  expect(asked).toMatchObject({ with_: { read: true }, looks: [{ key: "A" }] });
  const ready = s.page().beforeSend({ read: true }, asked!.looks);
  await Bun.sleep(0);
  await s.saves[0].finish({ saved: false, why: "failed", fields: [] });
  expect(await ready).toBe(false);
  expect(s.now()).toMatchObject({ notSaved: { field: 0, read: true }, refused: new Map([[0, "failed"]]) });
  expect(s.now().entered.get(0)).toBe("one");
  page.enter(0, "");
  expect(s.now().notSaved).toBeNull();
});

test("a file that moved since it was shown stops the send", async () => {
  const s = setup();
  const page = s.page();
  await page.look();
  page.enter(1, "two");
  s.looks[1] = { ...s.looks[1], path: "/elsewhere/.env" };
  expect(await page.beforeSend({}, [])).toBe(false);
  expect(s.now()).toMatchObject({ notSaved: { field: 1, read: false }, refused: new Map([[1, "changed"]]) });
  expect(s.saves.length).toBe(0);
});

test("fields the app found none of can't be used; when it couldn't be asked, or the report has ended, they stay as they were", async () => {
  const s = setup();
  s.files.look = async () => null;
  await s.page().look();
  expect(s.now().looks).toBeUndefined();
  s.files.look = async () => [];
  await s.page().look();
  expect(s.now().looks?.map((l) => l.why)).toEqual(["malformed", "malformed"]);
  const known = setup();
  await known.page().look();
  known.files.look = async () => [];
  await known.page().look();
  expect(known.now().looks?.map((l) => l.act)).toEqual(["add", "add"]);
});

test("a report that ended is forgotten, with what was entered in it", () => {
  const s = setup();
  s.page().enter(0, "one");
  s.open.change("other", { ending: true });
  let told = 0;
  const stop = s.open.subscribe(() => told++);
  s.open.keepOnly(new Set(["r", "other"]));
  expect([told, s.now().entered.size]).toEqual([0, 1]);
  s.open.keepOnly(new Set(["other"]));
  expect([told, s.now().entered.size, s.open.begin("other")]).toEqual([1, 0, false]);
  stop();
});
