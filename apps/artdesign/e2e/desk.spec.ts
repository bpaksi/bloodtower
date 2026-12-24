// Issues #1297 to #1299: the desk in a real browser. What jsdom cannot show: panels that keep their
// size, a screen that fits, and pieces dragged by mouse.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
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

for (const [width, height] of [
  [1440, 900],
  [1200, 800],
] as const)
  test(`what happens, the style and the dialogue stay beside every tool at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto(HERALD);
    await picture(page).click();
    const words = page.getByRole("complementary", { name: "The beat" });
    for (const tool of ["Edit", "Research", "Make", "Takes"]) {
      await page.getByRole("tab", { name: tool, exact: true }).click();
      await expect(page.getByRole("tab", { name: tool, exact: true })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      for (const name of ["What happens", "Style", "Dialogue"]) {
        const heading = words.getByRole("heading", { name: new RegExp(`^${name}`) });
        await heading.scrollIntoViewIfNeeded();
        await expect(heading, `${name} beside ${tool}`).toBeInViewport({ ratio: 1 });
      }
      const at = await words.boundingBox();
      expect(at?.x).toBeGreaterThanOrEqual(0);
      expect((at?.y ?? 0) + (at?.height ?? 0)).toBeLessThanOrEqual(height + 1);
    }
  });

test("every divider follows the mouse and the arrow keys, and keeps its size", async ({ page }) => {
  await page.goto(HERALD);
  const size = async (panel: Locator, way: "width" | "height") =>
    Math.round((await panel.boundingBox())?.[way] ?? 0);
  // Which panel, which way a drag makes it larger, and the key that does the same.
  const dividers = [
    ["Resize the beat panel", page.getByRole("complementary", { name: "The beat" }), 60, 0],
    ["Resize the tool panel", page.getByRole("complementary", { name: "Tools" }), -60, 0],
    ["Resize the timeline", timeline(page), 0, -60],
  ] as const;
  const after: number[] = [];
  for (const [name, panel, dx, dy] of dividers) {
    const way = dy === 0 ? "width" : "height";
    const grip = page.getByRole("separator", { name });
    const first = await size(panel, way);
    const from = await grip.boundingBox();
    if (!from) throw new Error(`no ${name}`);
    const [x, y] = [from.x + from.width / 2, from.y + from.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 4 });
    await page.mouse.up();
    await expect.poll(() => size(panel, way), name).toBe(first + 60);
    const key = dx > 0 ? "ArrowRight" : dx < 0 ? "ArrowLeft" : "ArrowUp";
    await grip.press(key);
    await expect.poll(() => size(panel, way), name).toBeGreaterThan(first + 60);
    after.push(await size(panel, way));
  }
  await page.reload();
  for (const [i, [name, panel, , dy]] of dividers.entries())
    await expect.poll(() => size(panel, dy === 0 ? "width" : "height"), name).toBe(after[i]);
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

test("a newer version of a piece is loaded without losing the beat's unsaved work", async ({
  page,
}) => {
  await page.goto(HERALD);
  await picture(page).click();
  await page.getByRole("button", { name: "Add a movement" }).click();
  await timeline(page).locator('[data-track="dialogue"]').first().click();
  await page.getByRole("tab", { name: "Details" }).click();
  const json = page.getByRole("textbox", { name: /^Value in/ });
  const value = JSON.parse(await json.inputValue());
  await json.fill(JSON.stringify({ ...value, text: "Mine." }));
  const pack = readPack(workspace().storyDir);
  const id = "chapter-card.01~vo-01.caption";
  pack.assets[id].text = "Changed on disk.";
  writeFileSync(file, JSON.stringify(pack));
  await page.getByRole("button", { name: "Save JSON" }).click();
  await page.getByRole("button", { name: "Discard my changes and load the newer version" }).click();
  await expect(json).toHaveValue(/Changed on disk\./);
  await page.getByRole("button", { name: "Back to the timeline" }).click();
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

/** Drags the playhead to a share of the ruler, and gives its time once the desk shows it there. */
const drag = async (page: Page, to: number, holdMs = 0) => {
  const head = timeline(page).getByRole("slider", { name: "Playhead" });
  const box = await head.boundingBox();
  if (!box) throw new Error("no ruler");
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(holdMs);
  await page.mouse.move(box.x + box.width * to, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  const line = timeline(page).locator(".playhead");
  const off = async () => Math.abs(((await line.boundingBox())?.x ?? 0) - box.x - box.width * to);
  await expect.poll(off).toBeLessThan(4);
  return Number(await head.getAttribute("aria-valuenow"));
};

test("dragging the playhead shows the picture, camera and caption of that moment", async ({
  page,
}) => {
  await page.goto(HERALD);
  await picture(page).click();
  await page.getByRole("button", { name: "Add a movement" }).click();
  await page.getByRole("radio", { name: "Push in" }).click();
  const tv = page.getByRole("region", { name: "The TV" });
  const shown = tv.locator(".stage-picture").first();
  const moved = () =>
    shown
      .locator("img")
      .first()
      .evaluate((el) => (el as HTMLElement).style.transform);
  const line = await timeline(page)
    .locator('[data-track="dialogue"]')
    .first()
    .getAttribute("aria-label");
  const [, start = "0"] = line?.match(/, ([\d.]+) to/) ?? [];
  expect(Number(start)).toBeGreaterThan(0);

  expect(await drag(page, 0.1)).toBeLessThan(Number(start) * 1000);
  await expect(shown).toHaveAttribute("data-asset-id", "painting.quest-herald");
  await expect(tv.locator(".stage-caption")).toHaveCount(0);
  const early = await moved();

  expect(await drag(page, 0.7)).toBeGreaterThan(Number(start) * 1000);
  await expect(tv.locator(".stage-caption")).toHaveText(/\S/);
  await expect.poll(moved).not.toBe(early);

  await drag(page, 0.1);
  await expect(tv.locator(".stage-caption")).toHaveCount(0);
  await expect.poll(moved).toBe(early);
});

test("the playhead and the dividers can be dragged again and again, and select no words", async ({
  page,
}) => {
  await page.goto(HERALD);
  const selected = () => page.evaluate(() => String(getSelection()));
  for (const to of [0.7, 0.2, 0.6]) {
    // Held a moment first, as a person does. A Mac drags selected words only after that.
    await drag(page, to, 400);
    expect(await selected()).toBe("");
  }
  const grip = page.getByRole("separator", { name: "Resize the beat panel" });
  for (const by of [60, -40]) {
    const box = await grip.boundingBox();
    if (!box) throw new Error("no divider");
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.waitForTimeout(400);
    await page.mouse.move(x + by, y + 30, { steps: 6 });
    await page.mouse.up();
    const moved = async () => ((await grip.boundingBox())?.x ?? 0) - box.x;
    await expect.poll(async () => Math.abs((await moved()) - by)).toBeLessThan(4);
    expect(await selected()).toBe("");
  }
});

test("dragging the playhead shows the speaker's mouth at that moment", async ({ page }) => {
  await page.goto(`/?pack=${STORY_ID}#beat=warden-reveal`);
  const mouth = page.getByRole("region", { name: "The TV" }).locator("[data-mouth-frame]");
  const frames = new Set<string | null>();
  for (const to of [0.1, 0.2, 0.3, 0.4, 0.5]) {
    await drag(page, to);
    await expect(mouth).toBeVisible();
    frames.add(await mouth.getAttribute("data-mouth-frame"));
  }
  expect(frames.size).toBeGreaterThan(1);
});
