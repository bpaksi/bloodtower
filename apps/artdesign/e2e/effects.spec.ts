// Issue #1327: effects you see, their masks, and what happens when a beat is over.
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Page, expect as playwright, test } from "@playwright/test";
import { getSharp } from "next/experimental/image-optimizer-transform.js";
import { REPO_ROOT, workspace } from "./support/workspace.ts";

// A computer without a graphics card draws a living picture about once a second.
test.describe.configure({ timeout: 120_000 });
const expect = playwright.configure({ timeout: 20_000 });

const workshop = join(workspace().packsRoot, "bloodtower-pack-workshop");
const file = join(workshop, "pack.json");
const pack = () => JSON.parse(readFileSync(file, "utf8"));
type Clip = Record<string, unknown> & { id: string; track: string; kind?: string; mask?: string };
const campfire = () => pack().assets["beat.campfire"] as { clips: Clip[]; ending?: unknown };
const effect = (id: string) => campfire().clips.find((clip) => clip.id === id);
test.beforeEach(() => cpSync(join(REPO_ROOT, "packs/workshop"), workshop, { recursive: true }));
test.afterEach(() => rmSync(workshop, { recursive: true }));

const timeline = (page: Page) => page.getByRole("region", { name: "Timeline" });
const tools = (page: Page) => page.getByRole("complementary", { name: "Tools" });
const tv = (page: Page) => page.getByRole("region", { name: "The TV" });
const head = (page: Page) => timeline(page).getByRole("slider", { name: "Playhead" });
const at = async (page: Page) => Number(await head(page).getAttribute("aria-valuenow"));
const save = async (page: Page) => {
  await page.getByRole("button", { name: "Save the beat" }).click();
  await expect(page.getByRole("button", { name: /^(Save the beat|Saving…)$/ })).toHaveCount(0);
};
const pick = (page: Page, id: string) =>
  timeline(page).locator(`[data-clip="${id}"]`).press("Enter");
const undo = (page: Page) => timeline(page).getByRole("button", { name: "Undo" });

test("fire, sparks and mist change while the beat plays, and stay changed", async ({ page }) => {
  await page.goto("/?pack=workshop#beat=campfire");
  const all = ["fire", "sparks", "ground-mist"];
  const strength = tools(page).getByRole("slider", { name: /^Strength/ });
  // The same moment looks the same until an effect changes.
  const look = async () => {
    let last = await tv(page).screenshot();
    await expect
      .poll(async () => {
        const next = await tv(page).screenshot();
        const still = next.equals(last);
        last = next;
        return still;
      })
      .toBe(true);
    return last;
  };
  // Before anything has played: a computer that is too slow for the effects leaves them out after that.
  await head(page).press("Home");
  await head(page).press("Shift+ArrowRight");
  for (const id of all) {
    await pick(page, id);
    const before = await look();
    await strength.fill("0");
    await expect.poll(async () => (await look()).equals(before)).toBe(false);
  }

  await timeline(page).getByRole("button", { name: "Play" }).click();
  await expect.poll(() => at(page)).toBeGreaterThan(1300);
  for (const id of all) {
    const from = await at(page);
    await pick(page, id);
    await strength.fill("1.8");
    await tools(page)
      .getByRole("slider", { name: /^Speed/ })
      .fill("2");
    // The beat goes on from where it was.
    await expect.poll(() => at(page)).toBeGreaterThan(from + 100);
    await expect(timeline(page).getByRole("button", { name: "Stop" })).toBeVisible();
  }
  await timeline(page).getByRole("button", { name: "Stop" }).click();
  await page.screenshot({ path: test.info().outputPath("effect.png") });
  await save(page);
  for (const id of ["fire", "sparks", "ground-mist"])
    expect(effect(id)).toMatchObject({ strength: 1.8, speed: 2 });
  await page.reload();
  await pick(page, "sparks");
  await expect(tools(page).getByRole("slider", { name: /^Strength/ })).toHaveValue("1.8");
  await expect(undo(page)).toBeDisabled();
});

test("one drag of a slider is one step to undo", async ({ page }) => {
  await page.goto("/?pack=workshop#beat=campfire");
  await pick(page, "sparks");
  const strength = tools(page).getByRole("slider", { name: /^Strength/ });
  const box = await strength.boundingBox();
  if (!box) throw new Error("no slider");
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.7, y, { steps: 4 });
  // A hand that rests on the way does not end the step.
  await page.waitForTimeout(1100);
  await page.mouse.move(box.x + box.width * 0.9, y, { steps: 4 });
  await page.mouse.up();
  expect(Number(await strength.inputValue())).toBeGreaterThan(1.5);
  await undo(page).click();
  await expect(strength).toHaveValue("1");
  await expect(undo(page)).toBeDisabled();
});

test("an effect is added, placed, masked by hand and saved", async ({ page }) => {
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto("/?pack=workshop#beat=campfire");
  await timeline(page).getByRole("button", { name: "Add layer" }).click();
  await tools(page)
    .getByRole("button", { name: /effect you see/ })
    .click();
  await page.screenshot({ path: test.info().outputPath("kinds.png") });
  await tools(page)
    .getByRole("button", { name: /^Light/ })
    .click();
  await expect(tools(page).getByRole("heading", { level: 2 })).toHaveText("Light");
  await tools(page).getByRole("button", { name: "Move it on the picture" }).click();
  const box = page.getByRole("button", { name: /^Light's place/ });
  await box.press("Shift+ArrowLeft");
  await page.getByRole("button", { name: /^Light's size/ }).press("Shift+ArrowDown");
  const room = await box.boundingBox();
  if (!room) throw new Error("no place");
  await page.mouse.move(room.x + room.width / 2, room.y + room.height / 2);
  await page.mouse.down();
  await page.mouse.move(room.x + room.width / 2 + 60, room.y + room.height / 2, { steps: 5 });
  await page.screenshot({ path: test.info().outputPath("place.png") });
  await page.mouse.up();
  await tools(page).getByRole("button", { name: "Done" }).click();
  await tools(page).getByRole("button", { name: "Add a mask" }).click();
  await expect(tools(page).getByText("There is none yet")).toBeVisible();
  await save(page);
  const light = campfire().clips.find(({ kind }) => kind === "light");
  if (!light) throw new Error("the light was not saved");
  expect((light.place as { height: number }).height).toBeCloseTo(0.45);
  expect((light.place as { x: number }).x).toBeGreaterThan(0.3);
  const id = String(light.mask);
  expect(pack().assets[id]).toMatchObject({ kind: "image", mask_of: "painting.campfire" });

  await tools(page).getByRole("button", { name: "Make it" }).click();
  await tools(page).getByRole("textbox", { name: "What should be white" }).fill("The two stumps");
  await tools(page)
    .getByRole("radio", { name: /^By hand/ })
    .click();
  await page.screenshot({ path: test.info().outputPath("make-mask.png") });
  const mask = (w: number, h: number) =>
    getSharp(
      undefined,
      undefined,
    )({ create: { width: w, height: h, channels: 3, background: "#000" } })
      .composite([
        {
          input: {
            create: {
              width: Math.floor(w / 4),
              height: Math.floor(h / 3),
              channels: 3,
              background: "#fff",
            },
          },
          left: Math.floor(w / 3),
          top: Math.floor(h / 3),
        },
      ])
      .png()
      .toBuffer();
  const bring = async (buffer: Buffer) =>
    tools(page)
      .getByLabel("Choose the mask")
      .setInputFiles({ name: "mask.png", mimeType: "image/png", buffer });
  // One of another size does not fit the painting.
  await bring(await mask(640, 360));
  await expect(tools(page).getByRole("alert")).toBeVisible();
  await bring(await mask(1920, 1080));
  await tools(page).getByRole("button", { name: "See the takes" }).click();
  await page.screenshot({ path: test.info().outputPath("mask-takes.png") });
  await tools(page)
    .getByRole("button", { name: /^Take \d+$/ })
    .last()
    .click();
  await tools(page).getByRole("button", { name: "Use this take" }).click();
  await expect.poll(() => pack().assets[id].file).toBeTruthy();
  await tools(page).getByRole("tab", { name: "Edit" }).click();
  await tools(page).getByRole("button", { name: "Show it on the picture" }).click();
  await expect(page.getByRole("img", { name: "Where Light shows" })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("mask.png") });
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.screenshot({ path: test.info().outputPath("mask-1200.png") });
});

test("each ending is chosen, seen and saved", async ({ page }) => {
  const raw = pack();
  raw.beats.push({ id: "after", beat: "day.dawn", scope: {}, pool: { refs: ["beat.after"] } });
  raw.assets["beat.after"] = {
    type: "timeline",
    durationMs: 6000,
    clips: [{ id: "fire", track: "picture", ref: "fire.campfire", startMs: 0, durationMs: 6000 }],
  };
  writeFileSync(file, JSON.stringify(raw));
  await page.goto("/?pack=workshop#beat=campfire");
  const mark = timeline(page).getByRole("button", { name: /^When it ends/ });
  await expect(mark).toHaveText("Holds");
  await mark.click();
  const see = tools(page).getByRole("button", { name: "See the ending" });
  const seen = async () => {
    await see.click();
    await expect(tools(page).getByRole("button", { name: "Stop", exact: true })).toBeVisible();
    await expect.poll(() => at(page)).toBeGreaterThan(14_000);
  };
  // It stays, and the playhead with it.
  await seen();
  await expect.poll(() => at(page)).toBe(16_000);
  await expect(see).toBeVisible();
  expect(await at(page)).toBe(16_000);

  await tools(page).getByRole("radio", { name: /^Loop/ }).click();
  await expect(mark).toHaveText("Loops");
  await seen();
  // Round once, then it stops by itself.
  await expect.poll(() => at(page), { intervals: [100] }).toBeLessThan(8000);
  await expect(see).toBeVisible();
  await save(page);
  expect(campfire().ending).toEqual({ kind: "loop" });

  await tools(page)
    .getByRole("radio", { name: /^Go to/ })
    .click();
  await page.screenshot({ path: test.info().outputPath("go-to.png") });
  const list = tools(page).getByRole("radiogroup", { name: "The next beat" });
  await list.getByRole("radio").last().click();
  await tools(page).getByRole("combobox", { name: "How it comes in" }).selectOption("crossfade");
  await seen();
  await expect(tv(page).locator('img[src*="campfire.webp"]').first()).toBeAttached();
  await page.screenshot({ path: test.info().outputPath("going-on.png") });
  await expect(see).toBeVisible();
  expect(await at(page)).toBe(16_000);
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.screenshot({ path: test.info().outputPath("go-to-1200.png") });
  await save(page);
  expect(campfire().ending).toEqual({
    kind: "go-to",
    beat: "beat.after",
    in: { kind: "crossfade", durationMs: 1000 },
  });
  await undo(page).click();
  await undo(page).click();
  await tools(page).getByRole("button", { name: "Open it" }).click();
  await expect(page).toHaveURL(/beat=/);
});
