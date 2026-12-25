// Issue #1340: the Tower's rows on the beat desk. The practice Tower only.
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Page, expect as playwright, test } from "@playwright/test";
import { REPO_ROOT, workspace } from "./support/workspace.ts";

// A computer without a graphics card draws a living picture about once a second.
test.describe.configure({ timeout: 120_000 });
const expect = playwright.configure({ timeout: 20_000 });

const workshop = join(workspace().packsRoot, "bloodtower-pack-workshop");
const file = join(workshop, "pack.json");
const pack = () => JSON.parse(readFileSync(file, "utf8"));
const clips = (beat: string) => {
  const { pool } = pack().beats.find((item: { id: string }) => item.id === beat);
  return pack().assets[pool.refs[0]].clips as {
    id: string;
    track: string;
    ref: string;
    startMs: number;
    durationMs: number;
  }[];
};
test.beforeEach(() => cpSync(join(REPO_ROOT, "packs/workshop"), workshop, { recursive: true }));
test.afterEach(async ({ request, baseURL }) => {
  const left = await request.post("/api/tower", {
    data: { action: "disconnect" },
    headers: { origin: String(baseURL) },
  });
  expect([200, 409]).toContain(left.status());
  rmSync(workshop, { recursive: true });
});

const connect = async (page: Page) => {
  const tower = page.getByRole("button", { name: /^Tower \S/ }).first();
  await tower.click();
  const panel = page.getByRole("dialog", { name: "Tower" });
  await panel.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(tower).toContainText("Practice Tower");
  await page.keyboard.press("Escape");
};
/** What a window asks of the Tower. */
const listen = (page: Page): string[] => {
  const asked: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "POST" || !request.url().endsWith("/api/tower")) return;
    const { action } = request.postDataJSON() as { action: string };
    if (action !== "alive") asked.push(action);
  });
  return asked;
};
const timeline = (page: Page) => page.getByRole("region", { name: "Timeline" });
const tools = (page: Page) => page.getByRole("complementary", { name: "Tools" });
const save = async (page: Page) => {
  await page.getByRole("button", { name: "Save the beat" }).click();
  await expect(page.getByRole("button", { name: /^(Save the beat|Saving…)$/ })).toHaveCount(0);
};
const playheadTo = async (page: Page, seconds: number) => {
  const head = timeline(page).getByRole("slider", { name: "Playhead" });
  await head.press("Home");
  for (let i = 0; i < seconds; i += 1) await head.press("Shift+ArrowRight");
};

test("the campfire's Tower rows are changed, saved and played again", async ({ page }) => {
  await page.goto("/?pack=workshop#beat=campfire");
  const asked = listen(page);
  // The wolves no longer lie under the doorways.
  await timeline(page).locator('[data-clip="wolves"]').click();
  await expect(tools(page).getByRole("heading", { level: 2 })).toBeVisible();
  await expect(
    tools(page).getByText("Shadow Wolves").or(tools(page).getByText("Tower sound 74")).first(),
  ).toBeVisible();
  await expect(
    tools(page)
      .getByText(/Not timed/)
      .first(),
  ).toBeVisible();
  await expect(timeline(page).locator('[data-clip="wolves"]')).toContainText("Not timed");
  await expect(tools(page).getByRole("button", { name: /^Play .* on the Tower/ })).toBeDisabled();
  await expect(tools(page).getByText("No Tower is connected.")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("sound.png") });

  await tools(page).getByRole("button", { name: "Search the Tower's sounds" }).click();
  await tools(page).getByRole("searchbox").fill("growl");
  await expect(tools(page).getByRole("button", { name: "Use Ashstrider" })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("search.png") });
  await tools(page).getByRole("button", { name: "Use Ashstrider" }).click();
  await expect(tools(page).getByRole("heading", { level: 2 })).toHaveText("Ashstrider");

  const lights = timeline(page).locator('[data-lane="lights"] .clip').first();
  await lights.click();
  await tools(page)
    .getByRole("button", { name: /^Ledge, northeast/ })
    .click();
  await expect(tools(page).getByRole("button", { name: "Ledge, northeast: On" })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("lights.png") });
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.screenshot({ path: test.info().outputPath("lights-1200.png") });
  await page.setViewportSize({ width: 1440, height: 900 });
  await save(page);
  expect(asked).toEqual([]);
  const saved = clips("campfire").filter(({ track }) => track === "tower");
  const pieces = saved.map(({ ref }) => pack().assets[ref]);
  expect(pieces).toContainEqual({
    type: "atomic",
    kind: "tower_cue",
    status: "draft",
    tower: { kind: "sound", sound: 1 },
    lore: "Ashstrider",
  });

  await page.reload();
  await connect(page);
  asked.length = 0;
  await playheadTo(page, 2);
  await timeline(page).getByRole("button", { name: "Play" }).click();
  await expect.poll(() => asked.filter((action) => action === "send").length).toBe(2);
  await timeline(page).getByRole("button", { name: "Stop" }).click();
});

test("a beat with a still, a Tower sound and light, and a pan is built from nothing", async ({
  page,
}) => {
  const raw = pack();
  raw.beats.push({ id: "bare", beat: "day.dawn", scope: {}, pool: { refs: [] } });
  writeFileSync(file, JSON.stringify(raw));
  await page.goto("/?pack=workshop#beat=bare");
  const layer = async (name: string | RegExp) => {
    await timeline(page).getByRole("button", { name: "Add layer" }).click();
    await tools(page).getByRole("button", { name }).click();
  };
  await layer(/^Picture/);
  await tools(page).getByRole("button", { name: "Use one from the pack" }).click();
  await tools(page).locator(".finds button").first().click();
  await playheadTo(page, 2);
  await layer(/^Tower sounds/);
  await tools(page).getByRole("searchbox").fill("wail");
  await tools(page).getByRole("button", { name: "Use Shadow Wolves" }).click();
  await playheadTo(page, 3);
  await layer(/^Tower lights/);
  await tools(page).getByRole("radio", { name: "Flicker" }).click();
  await tools(page).getByRole("button", { name: "Give it to all of them" }).click();
  await layer(/^Movement/);
  await tools(page).getByRole("radio", { name: "Drift left" }).click();
  await timeline(page).getByRole("button", { name: "Stop" }).click();
  await page.screenshot({ path: test.info().outputPath("from-nothing.png") });
  // Undo and redo go over all of it.
  const undo = timeline(page).getByRole("button", { name: "Undo" });
  while (await undo.isEnabled()) await undo.click();
  await expect(timeline(page).locator(".clip")).toHaveCount(0);
  const redo = timeline(page).getByRole("button", { name: "Redo" });
  while (await redo.isEnabled()) await redo.click();
  await expect(timeline(page).locator(".clip")).toHaveCount(4);
  await save(page);
  expect(clips("bare").map(({ track, startMs }) => [track, startMs ?? "with its picture"])).toEqual(
    [
      ["picture", 0],
      ["tower", 2000],
      ["tower", 3000],
      ["camera", "with its picture"],
    ],
  );
  const light = clips("bare")[2];
  expect(pack().assets[light?.ref ?? ""].tower.lights.doorway).toHaveLength(4);
  await page.reload();
  await expect(timeline(page).locator(".clip")).toHaveCount(4);
});

test("Try lights the Tower for each press, and the lights go back", async ({ page }) => {
  await page.goto("/?pack=workshop#beat=campfire");
  await timeline(page).locator('[data-lane="lights"] .clip').first().click();
  const button = tools(page).getByRole("button", { name: "Try it on the Tower" });
  await expect(button).toBeDisabled();
  await expect(tools(page).getByText(/No Tower is connected/)).toBeVisible();
  await connect(page);
  const asked = listen(page);
  await button.click();
  const back = tools(page).getByRole("button", { name: "Put the lights back" });
  await expect(back).toBeVisible();
  await tools(page)
    .getByRole("button", { name: /^Ledge, northeast/ })
    .click();
  await button.click();
  await expect.poll(() => asked).toEqual(["try", "try"]);
  await expect(button).toBeEnabled();
  await back.click();
  await expect(back).toHaveCount(0);
  expect(asked).toEqual(["try", "try", "rest"]);

  // Another window takes over, and the first one can try again at its next press.
  await button.click();
  await expect(back).toBeVisible();
  const other = await page.context().newPage();
  await other.goto("/?pack=workshop#beat=campfire");
  await timeline(other).locator('[data-lane="lights"] .clip').first().click();
  await tools(other).getByRole("button", { name: "Try it on the Tower" }).click();
  await expect(tools(other).getByRole("button", { name: "Put the lights back" })).toBeVisible();
  await page.bringToFront();
  await expect(back).toHaveCount(0);
  await button.click();
  await expect(back).toBeVisible();
  await expect(tools(page).getByRole("alert")).toHaveCount(0);

  // Leaving the clip puts its light back, and so does Play.
  asked.length = 0;
  await timeline(page).locator('[data-lane="picture"] .clip').first().click();
  await expect.poll(() => asked).toEqual(["rest"]);
  await timeline(page).locator('[data-lane="lights"] .clip').first().click();
  await timeline(page).getByRole("button", { name: "Play" }).click();
  await expect(button).toBeDisabled();
  await expect(tools(page).getByText("A beat is playing.")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("playing.png") });
  await timeline(page).getByRole("button", { name: "Stop" }).click();
});

test("a cue is approved in its panel, and one no beat plays is removed", async ({ page }) => {
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto("/?pack=workshop#beat=campfire");
  const lights = timeline(page).locator('[data-lane="lights"] .clip').first();
  await lights.click();
  await tools(page)
    .getByRole("button", { name: /^Ledge, northeast/ })
    .click();
  await save(page);
  const first = clips("campfire")
    .filter(({ track }) => track === "tower")
    .map(({ ref }) => ref);
  await tools(page)
    .getByRole("button", { name: /^Ledge, southwest/ })
    .click();
  await save(page);
  await tools(page).getByRole("button", { name: "Approve as final" }).click();
  const now = () =>
    clips("campfire")
      .filter(({ track }) => track === "tower")
      .map(({ ref }) => ref);
  const [used] = now().filter((ref) => !first.includes(ref));
  const [left] = first.filter((ref) => !now().includes(ref));
  if (!used || !left) throw new Error("the cue was not replaced");
  await expect.poll(() => pack().assets[used].status).toBe("final");
  expect(pack().assets[left].status).toBe("draft");

  await page.goto("/?pack=workshop");
  const behind = page.getByRole("region", { name: "Left behind by changed beats" });
  await expect(behind).toBeVisible();
  await behind.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath("left-behind.png") });
  // The beat's first cue has no name of its own. The one the desk made is called what it lights.
  await behind.getByRole("button", { name: "Remove 13 lights" }).click();
  await expect.poll(() => pack().assets[left]).toBeUndefined();
  await expect(behind.getByRole("listitem")).toHaveCount(1);
});
