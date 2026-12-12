// Issue #1046: the Quiet Studio shell at the desktop viewport. Read-only: nothing is saved.
import { expect, type Locator, test } from "@playwright/test";
import { BASE_ID } from "./support/workspace.ts";

const box = async (locator: Locator) => {
  const found = await locator.boundingBox();
  if (found === null) throw new Error(`not on screen: ${locator}`);
  return found;
};

test("a 48px top bar over a 260px sidebar, the stage and a 360px inspector", async ({ page }) => {
  await page.goto(`/?pack=${BASE_ID}`);
  expect(await box(page.getByRole("banner"))).toMatchObject({ y: 0, height: 48 });
  const views = await box(page.getByRole("tablist", { name: "Views" }));
  const stage = await box(page.getByRole("main", { name: "Center Stage" }));
  const inspector = await box(page.getByRole("region", { name: "Inspector" }));
  expect(stage.x).toBe(260);
  expect(views.width).toBeLessThanOrEqual(260);
  expect(inspector.width).toBe(360);
  expect(inspector.x + inspector.width).toBe(1440);
  // The page itself never scrolls: each column scrolls on its own.
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(900);
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(17, 18, 20)");
});

test("a bucket lists its items, and a picked item is on the stage and in the inspector", async ({
  page,
}) => {
  await page.goto(`/?pack=${BASE_ID}`);
  await page.getByRole("tab", { name: "Locations" }).click();
  await page.getByRole("table", { name: "Locations" }).getByText("bd.dawn").click();
  const stage = page.getByRole("main", { name: "Center Stage" });
  await expect(stage.getByRole("heading", { name: "bd.dawn" })).toBeVisible();
  await expect(stage.locator("img")).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Editor: bd.dawn" })).toBeVisible();
});

test("the Studio drawer slides over and closes on Escape", async ({ page }) => {
  await page.goto(`/?pack=${BASE_ID}`);
  const drawer = page.getByRole("dialog", { name: "Studio" });
  await expect(drawer).toHaveCount(0);
  const missing = page.getByRole("button", { name: /^Missing \(\d+\)$/ });
  await missing.click();
  await expect(drawer.getByRole("button", { name: "Needs" })).toBeInViewport();
  await expect(drawer.getByText("Drop in")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(missing).toBeFocused();
});
