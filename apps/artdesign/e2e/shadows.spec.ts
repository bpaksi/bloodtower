// Issue #1137: the two shadows of a painting, edited, saved and opened again.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { idle, openRow, stage } from "./support/app.ts";
import { readSidecar } from "./support/packs.ts";
import { BASE_ID, workspace } from "./support/workspace.ts";

const ws = workspace();

const open = async (page: Page) => {
  await openRow(page, BASE_ID, "assets:bd.village", "bd.village");
  await stage(page).getByRole("button", { name: "Shadow studies" }).click();
};
const press = (page: Page, name: string | RegExp) =>
  stage(page).getByRole("button", { name }).click();
const opacity = (page: Page) => stage(page).getByRole("slider", { name: /Opacity/ });

test("Hungry and Furious are edited and saved apart, and reopen as they were", async ({ page }) => {
  const painting = () => readFileSync(join(ws.baseDir, "assets/bd.village.webp"));
  const before = painting();
  await open(page);

  // Furious stays unsaved while Hungry is saved.
  await press(page, "Furious");
  await opacity(page).fill("0.9");
  await press(page, /^Hungry/);
  await stage(page).getByRole("button", { name: "Point 2" }).press("Shift+ArrowRight");
  await opacity(page).fill("0.3");
  await press(page, "Save Hungry");
  await idle(page);
  await expect
    .poll(() => readSidecar(ws.baseDir).shadows?.["bd.village/hungry"]?.opacity)
    .toBe(0.3);
  expect(readSidecar(ws.baseDir).shadows?.["bd.village/furious"]).toBeUndefined();

  await press(page, /^Furious/);
  await expect(opacity(page)).toHaveValue("0.9");
  await press(page, "Save Furious");
  await idle(page);
  await expect
    .poll(() => readSidecar(ws.baseDir).shadows?.["bd.village/furious"]?.opacity)
    .toBe(0.9);

  await page.reload();
  await press(page, "Shadow studies");
  await stage(page).getByRole("button", { name: "Hungry", exact: true }).click();
  await expect(opacity(page)).toHaveValue("0.3");
  await expect(stage(page).getByTestId("shadow-shape")).toBeVisible();
  await press(page, "Furious");
  await expect(opacity(page)).toHaveValue("0.9");
  await page.screenshot({ path: test.info().outputPath("furious.png") });
  await press(page, "Watching");
  await expect(stage(page).getByTestId("shadow-shape")).toHaveCount(0);
  expect(painting()).toEqual(before);
});
