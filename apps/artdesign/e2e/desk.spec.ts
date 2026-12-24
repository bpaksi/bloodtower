// Issues #1297 to #1299: the desk in a real browser. What jsdom cannot show: panels that keep their
// size, a screen that fits, and pieces dragged by mouse.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { STORY_ID, workspace } from "./support/workspace.ts";

const file = join(workspace().storyDir, "pack.json");
const HERALD = `/?pack=${STORY_ID}#beat=herald-village`;
const timeline = (page: Page) => page.getByRole("region", { name: "Timeline" });
const save = (page: Page) => page.getByRole("button", { name: "Save the beat" });
const picture = (page: Page) => page.locator('[data-track="picture"]').first();

let before: Buffer;
test.beforeEach(({ page }) => {
  before = readFileSync(file);
  page.on("dialog", (dialog) => dialog.accept());
});
test.afterEach(() => writeFileSync(file, before));

test("a beat opens from the list, and looking at it writes nothing", async ({ page }) => {
  await page.goto(`/?pack=${STORY_ID}`);
  await page.locator(".beat-card").first().click();
  await expect(timeline(page)).toBeVisible();
  for (const clip of await timeline(page).locator("[data-clip]").all()) await clip.click();
  await page.getByRole("button", { name: /^(What's left|Ready)/ }).click();
  await expect(save(page)).toHaveCount(0);
  expect(readFileSync(file)).toEqual(before);
  await page.goBack();
  await expect(page.locator(".beat-card").first()).toBeVisible();
});

for (const [width, height] of [
  [1440, 900],
  [1200, 800],
] as const)
  test(`the desk fits ${width} by ${height} with nothing cut off`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(HERALD);
    await expect(timeline(page)).toBeVisible();
    const over = await page.evaluate(() => {
      const root = document.documentElement;
      return [root.scrollWidth - innerWidth, root.scrollHeight - innerHeight];
    });
    expect(Math.max(...over)).toBeLessThanOrEqual(0);
    for (const box of [
      timeline(page),
      page.getByRole("complementary", { name: "Tools" }),
      page.getByRole("complementary", { name: "The beat" }),
      page.getByRole("region", { name: "The TV" }),
    ]) {
      const at = await box.boundingBox();
      if (!at) throw new Error("a panel is not drawn");
      expect(at.x).toBeGreaterThanOrEqual(0);
      expect(at.x + at.width).toBeLessThanOrEqual(width + 1);
      expect(at.y + at.height).toBeLessThanOrEqual(height + 1);
    }
  });

test("a dragged panel follows the mouse and keeps its size after a reload", async ({ page }) => {
  await page.goto(HERALD);
  const panel = page.getByRole("complementary", { name: "The beat" });
  const grip = page.getByRole("separator", { name: "Resize the beat panel" });
  const from = await grip.boundingBox();
  if (!from) throw new Error("no grip");
  const wide = (await panel.boundingBox())?.width ?? 0;
  await page.mouse.move(from.x + 4, from.y + 200);
  await page.mouse.down();
  await page.mouse.move(from.x + 84, from.y + 200, { steps: 4 });
  await page.mouse.up();
  const width = async () => Math.round((await panel.boundingBox())?.width ?? 0);
  expect(await width()).toBe(Math.round(wide + 80));
  await page.reload();
  await expect.poll(width).toBe(Math.round(wide + 80));
  expect(readFileSync(file)).toEqual(before);
});

test("a piece trimmed by mouse can be undone, and comes back after a reload", async ({ page }) => {
  await page.goto(HERALD);
  const clip = picture(page);
  const name = await clip.getAttribute("aria-label");
  const box = await clip.boundingBox();
  if (!name || !box) throw new Error("no picture");
  const trim = async () => {
    await page.mouse.move(box.x + box.width - 3, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
  };
  await trim();
  await expect(clip).not.toHaveAttribute("aria-label", name);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(clip).toHaveAttribute("aria-label", name);
  await expect(save(page)).toHaveCount(0);

  await trim();
  const trimmed = (await clip.getAttribute("aria-label")) ?? "";
  await expect(save(page)).toBeVisible();
  await page.reload();
  const offer = page.getByRole("region", { name: "Unsaved work" });
  await expect(clip).toHaveAttribute("aria-label", name);
  await offer.getByRole("button", { name: "Restore" }).click();
  await expect(clip).toHaveAttribute("aria-label", trimmed);
  expect(readFileSync(file)).toEqual(before);
});
