// Issue #1345: flags from play, written here as the game writes them, on the list of beats and the desk.
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { type Page, expect as playwright, test } from "@playwright/test";
import { REPO_ROOT, workspace } from "./support/workspace.ts";

// A computer without a graphics card draws a living picture about once a second.
test.describe.configure({ timeout: 120_000 });
const expect = playwright.configure({ timeout: 20_000 });

const { packsRoot, home } = workspace();
const workshop = join(packsRoot, "bloodtower-pack-workshop");
const data = join(home, "data");
const file = join(data, "flags.jsonl");
const kept = join(home, ".artdesign", "flags.json");
const write = (id: string, beat: Record<string, unknown> | null, text: string | null) => {
  mkdirSync(data, { recursive: true });
  appendFileSync(
    file,
    `${JSON.stringify({
      v: 1,
      id: `flag-0000-${id}`,
      at: "2026-12-25T18:30:00.000Z",
      story: { id: "workshop", version: "0.1.0" },
      beat: beat && {
        name: "space.arrive",
        ref: "beat.campfire",
        ms: null,
        elapsedMs: null,
        ended: false,
        ...beat,
      },
      screen: "TV-04 A",
      text,
    })}\n`,
  );
};
test.beforeEach(() => {
  expect(existsSync(data)).toBe(false);
  cpSync(join(REPO_ROOT, "packs/workshop"), workshop, { recursive: true });
});
test.afterEach(() => {
  rmSync(workshop, { recursive: true });
  rmSync(data, { recursive: true, force: true });
  rmSync(kept, { force: true });
});
const bar = (page: Page) => page.getByRole("region", { name: "Flags from play" });
const tools = (page: Page) => page.getByRole("complementary", { name: "Tools" });
const timeline = (page: Page) => page.getByRole("region", { name: "Timeline" });

test("with nothing from play the list says so", async ({ page }) => {
  await page.goto("/?pack=workshop");
  await expect(bar(page)).toContainText("No game data on this Mac");
  await expect(page.getByRole("button", { name: /Arriving anywhere/ })).toBeVisible();
  mkdirSync(data);
  // Coming back to the window looks again.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(bar(page)).toContainText("No flags yet");
});

test("a flag is on its beat at its moment, goes to T3, and Done hides it", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const raw = JSON.parse(readFileSync(join(workshop, "pack.json"), "utf8"));
  raw.beats.push({ id: "bare", beat: "day.dawn", scope: {}, pool: { refs: [] } });
  writeFileSync(join(workshop, "pack.json"), JSON.stringify(raw));
  write("dark", { ms: 6200 }, "The fire is <b>too</b> dark");
  write("late", { ms: 21_000 }, "Cut this pause");
  write("when", {}, null);
  write("gone", { ref: "beat.old", name: "day.dusk" }, "Wrong song");
  write("none", null, "Loved this");
  appendFileSync(file, '{"v":1,"id":"half');

  await page.goto("/?pack=workshop");
  await expect(bar(page)).toContainText("5 open flags from play");
  await expect(bar(page)).toContainText("One line of the game's file could not be read");
  const loose = page.getByRole("region", { name: "Flags on no beat here" });
  await expect(loose).toContainText("Its beat, day.dusk, is no longer in this pack.");
  await expect(loose).toContainText("No beat was on the TV.");
  const card = page.getByRole("button", { name: /Arriving anywhere/ });
  await expect(card).toContainText("3 flags");
  await page.screenshot({ path: test.info().outputPath("list.png") });
  await expect(page.getByRole("button", { name: /^No picture of its own/ })).toBeVisible();
  await bar(page).getByRole("button", { name: "Only flagged beats" }).click();
  await expect(page.locator(".beat-card")).toHaveCount(1);
  await loose
    .getByRole("listitem")
    .filter({ hasText: "Loved this" })
    .getByRole("button", { name: "Done" })
    .click();
  await expect(loose.getByText("Loved this")).toHaveCount(0);

  await card.click();
  const mark = timeline(page).getByRole("button", { name: /^Flag at 6\.2 seconds/ });
  await expect(timeline(page).getByRole("button", { name: /^Flag at/ })).toHaveCount(2);
  await mark.click();
  await expect(timeline(page).getByRole("slider", { name: "Playhead" })).toHaveAttribute(
    "aria-valuenow",
    "6200",
  );
  const list = tools(page).getByRole("region", { name: "Flags from play" }).getByRole("listitem");
  const dark = list.filter({ hasText: "too" });
  // Words are only ever words.
  await expect(dark).toContainText("The fire is <b>too</b> dark");
  await expect(dark).toContainText("TV-04 A");
  await expect(list.filter({ hasText: "Cut this pause" })).toContainText(
    "The beat was longer then.",
  );
  await expect(list.filter({ hasText: "No words" })).toContainText("did not know how far");
  await page.screenshot({ path: test.info().outputPath("desk.png") });
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.screenshot({ path: test.info().outputPath("desk-1200.png") });
  await page.setViewportSize({ width: 1440, height: 900 });

  await dark.getByRole("button", { name: "Copy for T3" }).click();
  await expect(dark.getByText("Copied. Paste it into T3.")).toBeVisible();
  const prompt = await page.evaluate(() => navigator.clipboard.readText());
  expect(prompt).toContain("Beat: campfire (Arriving anywhere)");
  expect(prompt).toContain("Moment: 6.2 s of 16.0 s");
  expect(prompt).toContain('"The fire is <b>too</b> dark"');

  const before = readFileSync(file);
  await dark.getByRole("button", { name: "Done" }).click();
  await expect(mark).toHaveCount(0);
  await expect(dark).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: /^Flags/ })).toContainText("2 open");
  await expect(mark).toHaveCount(0);
  await page.getByRole("button", { name: /^Flags/ }).click();
  await tools(page).getByRole("button", { name: "Show 1 done" }).click();
  await dark.getByRole("button", { name: "Open again" }).click();
  await expect(mark).toBeVisible();
  // The game may be writing its file, so nothing here does.
  expect(readFileSync(file)).toEqual(before);
});

test("an older beat keeps a flag made while its desk was open", async ({ page }) => {
  const path = join(workshop, "pack.json");
  const raw = JSON.parse(readFileSync(path, "utf8"));
  raw.assets.old = { type: "composite", layers: { backdrop: "painting.campfire" } };
  raw.beats.push({ id: "older", beat: "day.dawn", scope: {}, pool: { refs: ["old"] } });
  writeFileSync(path, JSON.stringify(raw));
  await page.goto("/?pack=workshop#beat=older");
  await expect(timeline(page).locator(".clip")).toHaveCount(1);
  write("older", { ref: "old", name: "day.dawn" }, "Too long");
  await timeline(page).getByRole("button", { name: "Add layer" }).click();
  await tools(page)
    .getByRole("button", { name: /^Movement/ })
    .click();
  await page.getByRole("button", { name: "Save the beat" }).click();
  await expect(page.getByRole("button", { name: /^Flags/ })).toContainText("1 open");
  const saved = JSON.parse(readFileSync(path, "utf8"));
  expect(saved.beats.find(({ id }: { id: string }) => id === "older").pool.refs).toEqual([
    "beat.older",
  ]);
  await page.getByRole("button", { name: /^Flags/ }).click();
  await expect(tools(page)).toContainText("Too long");
});
