// Issue #1435: a foe layer on a picture, moved on the live TV, looked at in other rooms, and saved.
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Page, expect as playwright, test } from "@playwright/test";
import { REPO_ROOT, workspace } from "./support/workspace.ts";

// A computer without a graphics card draws a living picture about once a second.
test.describe.configure({ timeout: 120_000 });
const expect = playwright.configure({ timeout: 20_000 });

const workshop = join(workspace().packsRoot, "bloodtower-pack-workshop");
type Clip = { id: string; track: string; ref?: string; foeSlot?: Record<string, unknown> };
const stored = () => {
  const { assets } = JSON.parse(readFileSync(join(workshop, "pack.json"), "utf8"));
  const beat = assets["beat.village-ambush"] as { clips: Clip[] };
  return beat.clips.find(({ track }) => track === "picture");
};
test.beforeEach(() => cpSync(join(REPO_ROOT, "packs/workshop"), workshop, { recursive: true }));
test.afterEach(() => rmSync(workshop, { recursive: true }));

const timeline = (page: Page) => page.getByRole("region", { name: "Timeline" });
const tools = (page: Page) => page.getByRole("complementary", { name: "Tools" });
const tv = (page: Page) => page.getByRole("region", { name: "The TV" });
const middle = (box: { x: number; width: number } | null) => (box ? box.x + box.width / 2 : -1);

const handles = (page: Page) => ({
  foe: tv(page).locator(".stage-foe-box"),
  feet: tv(page).getByRole("button", { name: /^The foe's feet/ }),
  head: tv(page).getByRole("button", { name: /^The foe's height/ }),
});
/** The handles stand where the foe is really drawn. */
const meet = (page: Page) => {
  const { feet, head, foe } = handles(page);
  return expect
    .poll(async () => {
      const [a, b, c] = await Promise.all([feet, head, foe].map((item) => item.boundingBox()));
      if (!a || !b || !c) return 99;
      return Math.max(
        Math.abs(middle(a) - middle(c)),
        Math.abs(a.y + a.height / 2 - (c.y + c.height)),
        Math.abs(b.y + b.height / 2 - c.y),
      );
    })
    .toBeLessThan(2);
};

test("the handles stay on the foe in a painting that has a camera of its own", async ({ page }) => {
  const file = join(workshop, "pack.json");
  const pack = JSON.parse(readFileSync(file, "utf8"));
  const beat = pack.assets["beat.village-ambush"] as { clips: Clip[] };
  const picture = beat.clips.find(({ track }) => track === "picture");
  // No movement or effects on the timeline, so the painting's own camera plays. It comes in from black.
  beat.clips = beat.clips.filter(({ track }) => track !== "camera" && track !== "visual");
  Object.assign(picture ?? {}, { in: { kind: "through-black", durationMs: 1000 } });
  const point = { x: 0.5, y: 0.5, zoom: 2 };
  pack.assets[picture?.ref ?? ""].camera = {
    durationMs: 4000,
    keyframes: [
      { at: 0, ...point },
      { at: 1, ...point },
    ],
  };
  writeFileSync(file, JSON.stringify(pack));
  await page.goto("/?pack=workshop#beat=village-ambush");
  await timeline(page).locator(`[data-clip="${picture?.id}"]`).press("Enter");
  await tools(page).getByRole("button", { name: "Add a foe layer" }).click();
  await tools(page).getByRole("button", { name: "Move it on the TV" }).click();
  await meet(page);
  // Also with the playhead taken back into the black.
  await timeline(page).getByRole("slider", { name: "Playhead" }).press("Home");
  await meet(page);
  const shown = () =>
    tv(page)
      .locator(".stage-picture")
      .evaluate((el) => Number(getComputedStyle(el).opacity));
  await expect.poll(shown).toBe(1);
  await tools(page).getByRole("button", { name: "Done" }).click();
  await expect.poll(shown).toBeLessThan(1);
});

test("a foe is placed on the TV, seen in other rooms, and saved with the beat", async ({
  page,
}) => {
  await page.goto("/?pack=workshop#beat=village-ambush");
  const own = stored()?.ref;
  await timeline(page).locator(`[data-clip="${stored()?.id}"]`).press("Enter");
  await tools(page).getByRole("button", { name: "Add a foe layer" }).click();
  const { foe, feet, head } = handles(page);
  await expect(foe).toHaveAttribute("data-foe-asset", "stand-in foe");

  await tools(page).getByRole("button", { name: "Move it on the TV" }).click();
  await meet(page);
  await page.screenshot({ path: test.info().outputPath("foe-placing.png") });
  const box = await feet.boundingBox();
  if (!box) throw new Error("no handle");
  await page.mouse.move(middle(box), box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(middle(box) - 60, box.y, { steps: 6 });
  await page.mouse.move(middle(box) - 120, box.y - 20, { steps: 6 });
  await page.mouse.up();
  await head.press("Shift+ArrowDown");
  await meet(page);
  // The whole drag is one step.
  const undo = timeline(page).getByRole("button", { name: "Undo" });
  await undo.click();
  await undo.click();
  await expect(feet).toHaveAccessibleName(/50% from the left and 88% from the top/);
  const redo = timeline(page).getByRole("button", { name: "Redo" });
  await redo.click();
  await redo.click();
  await expect(feet).not.toHaveAccessibleName(/50% from the left/);
  await tools(page).getByRole("button", { name: "Done" }).click();
  await tools(page).getByRole("button", { name: "On it" }).click();

  const room = tools(page).getByRole("combobox", { name: "Room on the TV" });
  for (const place of ["Tomb", "Cave", "Tower"]) {
    await room.selectOption({ label: `Plain ${place} (stand-in)` });
    await expect(tv(page).locator(".stage-picture")).toHaveAttribute(
      "data-asset-id",
      `stand-in ${place.toLowerCase()}`,
    );
    await expect(foe).toBeVisible();
    await page.screenshot({ path: test.info().outputPath(`foe-${place}.png`) });
  }
  await page.getByRole("button", { name: "Save the beat" }).click();
  await expect(page.getByRole("button", { name: /^(Save the beat|Saving…)$/ })).toHaveCount(0);
  const saved = stored();
  expect(saved?.ref).toBe(own);
  expect(saved?.foeSlot).toMatchObject({ scale: 0.7, tint: { color: "#1c2838" } });
  expect(JSON.stringify(saved)).not.toContain("stand-in");

  await page.reload();
  await timeline(page).locator(`[data-clip="${saved?.id}"]`).press("Enter");
  await tools(page).getByRole("button", { name: "Open the foe layer" }).click();
  await expect(tools(page).getByRole("slider", { name: /^Height/ })).toHaveValue("0.7");
  await expect(undo).toBeDisabled();
});
