// Issues #1297 to #1299: the desk in a real browser. What jsdom cannot show: panels that keep their
// size, a screen that fits, and pieces dragged by mouse.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { readManifest, readPack } from "./support/packs.ts";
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

test("a saved beat compiles, opens as it was left, and undo brings the older one back", async ({
  page,
}) => {
  const { baseDir, storyDir, packsDir } = workspace();
  const base = readFileSync(join(baseDir, "pack.json"));
  const refs = () =>
    readPack(storyDir).beats.find((beat: { id: string }) => beat.id === "herald-village").pool.refs;
  await page.goto(HERALD);
  await picture(page).click();
  await page.getByRole("button", { name: "Add a movement" }).click();
  await page.getByRole("radio", { name: "Push in" }).click();
  await save(page).click();
  await expect.poll(refs).toEqual(["beat.herald-village"]);
  await expect(save(page)).toHaveCount(0);
  expect(readFileSync(join(baseDir, "pack.json"))).toEqual(base);
  await expect
    .poll(() => readManifest(packsDir, STORY_ID)?.assets["beat.herald-village"]?.type)
    .toBe("timeline");

  // The movement, and its direction.
  await page.getByRole("button", { name: "Undo" }).click();
  await page.getByRole("button", { name: "Undo" }).click();
  await save(page).click();
  await expect.poll(refs).toEqual(["seq.herald-village"]);
  expect(readPack(storyDir).assets["beat.herald-village"]).toBeUndefined();

  await page.getByRole("button", { name: "Redo" }).click();
  await page.getByRole("button", { name: "Redo" }).click();
  await save(page).click();
  await expect.poll(refs).toEqual(["beat.herald-village"]);
  await page.reload();
  await expect(timeline(page).getByRole("button", { name: /^Push in/ })).toBeVisible();
  await expect(page.getByRole("region", { name: "Unsaved work" })).toHaveCount(0);
});

test("a beat changed in another window is refused, and the author's version stays", async ({
  page,
}) => {
  await page.goto(HERALD);
  await picture(page).click();
  await page.getByRole("button", { name: "Add a movement" }).click();
  const pack = readPack(workspace().storyDir);
  pack.assets["seq.herald-village"].steps.push({ ref: "painting.quest-shrine" });
  writeFileSync(file, JSON.stringify(pack));
  const elsewhere = readFileSync(file);
  await save(page).click();
  await expect(page.getByText(/changed after you opened it/).first()).toBeVisible();
  expect(readFileSync(file)).toEqual(elsewhere);
  await expect(timeline(page).getByRole("button", { name: /^Drift right/ })).toBeVisible();
  await expect(save(page)).toBeVisible();
});

test("what happens and the style are saved with the beat and come back", async ({ page }) => {
  await page.goto(HERALD);
  const words = page.getByRole("complementary", { name: "The beat" });
  await words.getByRole("button", { name: "Edit what happens" }).click();
  await words.getByRole("textbox", { name: "What happens" }).fill("Tomas waits at the well.");
  await words.getByRole("button", { name: "Save", exact: true }).click();
  await expect(words.getByRole("textbox")).toHaveCount(0);
  await words.getByRole("button", { name: "Edit style" }).click();
  await words.getByRole("textbox", { name: "Style" }).fill("Soot browns.");
  await words.getByRole("button", { name: "Save for the whole story" }).click();
  await expect(words.getByRole("textbox")).toHaveCount(0);
  await page.reload();
  await expect(words).toContainText("Tomas waits at the well.");
  await expect(words).toContainText("Soot browns.");
  expect(readPack(workspace().storyDir).style).toBe("Soot browns.");
});

test("the TV plays the beat: the clock runs and the picture moves", async ({ page }) => {
  await page.goto(HERALD);
  await picture(page).click();
  await page.getByRole("button", { name: "Add a movement" }).click();
  await page.getByRole("radio", { name: "Push in" }).click();
  const head = timeline(page).getByRole("slider", { name: "Playhead" });
  await head.press("Home");
  const place = () =>
    page
      .getByRole("region", { name: "The TV" })
      .locator(".stage-picture img")
      .first()
      .evaluate((el) => (el as HTMLElement).style.transform);
  const still = await place();
  const now = async () => Number(await head.getAttribute("aria-valuenow"));
  const from = await now();
  await timeline(page).getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(now).toBeGreaterThan(from);
  await expect.poll(place).not.toBe(still);
  await timeline(page).getByRole("button", { name: "Stop", exact: true }).click();
  const stopped = await now();
  await page.waitForTimeout(300);
  expect(await now()).toBe(stopped);
  // A jump shows its own moment, and goes back.
  await head.press("Home");
  await expect.poll(place).toBe(still);
});
