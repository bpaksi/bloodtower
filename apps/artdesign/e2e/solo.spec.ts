import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { openList, openRow } from "./support/app.ts";
import { BASE_ID, workspace } from "./support/workspace.ts";

test("resume a deep link by keyboard without probing Gamefoundry", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (r) => {
    if (/\/api\/(gameart|ai)/.test(r.url())) requests.push(r.url());
  });
  await page.goto(`/?pack=${BASE_ID}&row=assets:bd.dawn`);
  const piece = page.locator(".desk");
  const heading = page.getByRole("banner").getByRole("heading", { level: 1 });
  await expect(piece).toBeVisible();
  const title = await heading.textContent();
  await page.goto(`/?pack=${BASE_ID}#at=wall`);
  await page.getByRole("button", { name: /^Resume · / }).press("Enter");
  await expect(piece).toBeVisible();
  await expect(heading).toHaveText(title ?? "");
  expect(requests).toEqual([]);
});

test("cancel leaving a voice to keep the unsaved line", async ({ page }) => {
  await page.goto(`/?pack=${BASE_ID}&row=assets:vo.narrator.battle-round-won&details=1`);
  const text = page.getByLabel("Spoken text");
  await text.fill("A local edit");
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByRole("button", { name: "Close editor" }).click();
  await expect(text).toHaveValue("A local edit");
});

test("first visit and removed resume targets still allow keyboard browsing", async ({ page }) => {
  for (const removed of [false, true]) {
    await page.goto(`/?pack=${BASE_ID}#at=wall`);
    if (removed) {
      await page.evaluate(
        (pack) => localStorage.setItem(`artdesign.resume.${pack}`, "assets:removed"),
        BASE_ID,
      );
      await page.reload();
    }
    await expect(page.getByRole("button", { name: /^Resume · / })).toHaveCount(0);
    await page.getByText("More", { exact: true }).press("Enter");
    await page.getByRole("button", { name: "All pieces as a list" }).press("Enter");
    await expect(page.getByRole("table", { name: "All Assets" })).toBeVisible();
  }
});

test("flat stand-ins say they need art, from the wall to the piece", async ({ page }) => {
  const { baseDir } = workspace();
  const before = readFileSync(join(baseDir, "pack.json"));
  await page.goto(`/?pack=${BASE_ID}#at=wall`);
  const filter = page.getByRole("button", { name: /^Needs art · \d+$/ });
  const count = Number((await filter.textContent())?.match(/\d+/)?.[0]);
  await filter.press("Enter");
  await expect(page.locator(".tile")).toHaveCount(count);
  await expect(page.locator('.tile[data-need="art"]')).toHaveCount(count);

  await openList(page, BASE_ID);
  await expect(page.getByRole("region", { name: "Release" })).toContainText(
    `${count} pictures are still flat stand-ins. The release checks do not look for this.`,
  );
  // The mark fits its narrow column in the list.
  const mark = page.locator("td.marks:has(.needs-art)").first();
  expect(await mark.evaluate((cell) => cell.scrollWidth - cell.clientWidth)).toBe(0);
  const editor = await openRow(page, BASE_ID, "assets:bd.dawn", "bd.dawn");
  await expect(editor.getByText("Needs art", { exact: true })).toBeVisible();
  await expect(editor.locator(".status-ready")).toHaveCount(0);
  expect(readFileSync(join(baseDir, "pack.json"))).toEqual(before);
});
