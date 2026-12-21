import assert from "node:assert/strict";
import { launch, mockSite, openMock, recordSent, selectText } from "./mock-browser.mjs";

const { DIST, ORIGIN } = mockSite("report-fields", { dev: true });
const browser = await launch();
try {
  const sent = [];
  const { page } = await openMock(browser, {
    origin: ORIGIN, dist: DIST, query: "view=report&mockList=fields,fields",
    viewport: { width: 1200, height: 760 }, wait: ".report-field", before: recordSent(sent),
  });
  page.setDefaultTimeout(4000);
  const first = page.getByLabel("希望日はいつですか？");
  const second = page.getByLabel("何時からがよいですか？");
  await first.click();
  await page.keyboard.type("Friday");
  assert.equal(await first.inputValue(), "Friday");
  await second.fill("10:00");
  assert.equal(await first.inputValue(), "Friday");
  assert.equal(await page.locator(".report-comment").count(), 2);
  await page.locator(".report-list-row").nth(1).click();
  assert.equal(await first.inputValue(), "");
  await page.locator(".report-list-row").first().click();
  assert.equal(await page.locator(".report-comment").count(), 2);
  assert.equal(await first.inputValue(), "Friday");
  await page.locator(".report-comment-text").first().click();
  await page.locator(".report-comment-input").fill("月曜日");
  assert.equal(await first.inputValue(), "月曜日");
  await page.locator(".report-comment-tools").first().locator(".report-small").last().click();
  await second.fill("");
  await selectText(page, ".report-markdown h1", { chars: [0, 5] });
  await page.waitForSelector(".report-selection-box");
  await page.keyboard.type("確認します");
  await page.locator(".report-button").click();
  if (process.env.OUT) {
    await page.screenshot({ path: process.env.OUT + "/wide.png" });
    await page.setViewportSize({ width: 600, height: 760 });
    await page.screenshot({ path: process.env.OUT + "/narrow.png" });
    await page.locator(".report-columns").evaluate((el) => el.scrollTop = el.scrollHeight);
    await page.locator(".report-comment-text").last().click({ trial: true });
    await page.screenshot({ path: process.env.OUT + "/comments.png" });
  }
  await page.locator(".report-send-buttons .report-primary").click();
  await page.waitForTimeout(350);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].comments.map((c) => c.comment), ["確認します", "月曜日", "はい"]);
  assert.deepEqual(sent[0].comments[1], {
    quote: "希望日はいつですか？", heading: "# 打ち合わせ", startLine: 3, endLine: 3, comment: "月曜日",
  });
  console.log("Passed", sent[0].comments);
} finally {
  await browser.close();
}
