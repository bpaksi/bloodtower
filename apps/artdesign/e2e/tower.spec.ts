// Issue #1339: the Tower connects from the header, and only when asked. The practice Tower only.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { BASE_ID, workspace } from "./support/workspace.ts";

test("connect, set the delay and the volume, and let go", async ({ page }) => {
  await page.goto(`/?pack=${BASE_ID}`);
  const tower = page.getByRole("button", { name: /^Tower/ });
  await expect(tower).toContainText("Not connected");
  await tower.click();
  const panel = page.getByRole("dialog", { name: "Tower" });
  await panel.getByRole("button", { name: "Connect" }).click();
  await expect(tower).toContainText("Calibrating");
  await expect(tower).toContainText("Practice Tower");

  // Another window knows at once, and it does not start over.
  const other = await page.context().newPage();
  await other.goto(`/?pack=${BASE_ID}`);
  await expect(other.getByRole("button", { name: /^Tower/ })).toContainText("Practice Tower");

  await panel.getByRole("slider", { name: /TV delay/ }).press("ArrowRight");
  await expect(panel.getByText("10 ms")).toBeVisible();
  await panel.getByLabel("Tower volume").selectOption("Medium");
  const file = join(workspace().home, ".artdesign", "tower.json");
  await expect
    .poll(() => JSON.parse(readFileSync(file, "utf8")))
    .toEqual({ delayMs: 10, volume: 1 });
  await page.screenshot({ path: test.info().outputPath("tower.png") });

  await panel.getByRole("button", { name: "Disconnect" }).click();
  await expect(tower).toContainText("Not connected");
  await expect(other.getByRole("button", { name: /^Tower/ })).toContainText("Not connected");
});

test("the header holds at the narrowest desk", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.goto(`/?pack=${BASE_ID}`);
  await expect(page.getByRole("button", { name: /^Tower/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1200);
  await page.screenshot({ path: test.info().outputPath("tower-1200.png") });
});
