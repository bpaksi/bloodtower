// Issue #1305: references are chosen in T3 and pasted back, and an open sound is heard, placed and saved.
// GameFoundry is simulated, the block is written by the test, and nothing leaves this computer.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { newGamefoundry, startGamefoundry } from "./support/gamefoundry.ts";
import { picture } from "./support/takes.ts";
import { STORY_ID, workspace } from "./support/workspace.ts";

const story = workspace().storyDir;
const file = join(story, "pack.json");
const pack = () => JSON.parse(readFileSync(file, "utf8"));
const dock = (page: Page) => page.getByRole("complementary", { name: "Tools" });
const tab = (page: Page, name: string) => dock(page).getByRole("tab", { name, exact: true });
const beatUrl = (beat: string) => `/?pack=${STORY_ID}#beat=${beat}`;
const save = async (page: Page) => {
  await page.getByRole("button", { name: "Save the beat", exact: true }).first().click();
  await expect(page.locator(".desk")).toHaveAttribute("data-dirty", "false");
};
const pastes = (page: Page, text: string) =>
  page.evaluate((words) => {
    const data = new DataTransfer();
    data.setData("text/plain", words);
    document.body.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }),
    );
  }, text);
const field = (prompt: string, name: string) =>
  new RegExp(`^${name}: (\\S+)`, "m").exec(prompt)?.[1] ?? "";
const copied = async (page: Page) => {
  await dock(page)
    .getByRole("button", { name: /Copy the prompt|Copy a new prompt/ })
    .click();
  await expect(dock(page).getByText(/^Copied\./)).toBeVisible();
  return page.evaluate(() => navigator.clipboard.readText());
};
const block = (prompt: string, picks: unknown[]) =>
  `I chose these.\n\n${JSON.stringify({
    artdesignPicks: 1,
    pack: field(prompt, "Pack"),
    beat: field(prompt, "Beat"),
    clip: field(prompt, "Clip"),
    searches: ["old well", "dusk"],
    picks,
  })}\n`;

let before: Buffer;
let sim = newGamefoundry();
let stop: (() => Promise<void>) | undefined;
test.beforeEach(async ({ page, context }) => {
  before = readFileSync(file);
  sim = newGamefoundry();
  stop = await startGamefoundry(sim);
  page.on("dialog", (dialog) => dialog.accept());
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const body = await picture("#466", 640, 400);
  for (const site of ["https://opengameart.org/**", "https://www.artic.edu/**"])
    await page.route(site, (route) => route.fulfill({ contentType: "image/png", body }));
});
test.afterEach(async () => {
  await stop?.();
  stop = undefined;
  writeFileSync(file, before);
});

test("picks come back from T3, are pinned, and a block for another beat leads there", async ({
  page,
}) => {
  await page.goto(beatUrl("herald-village"));
  await page.locator('[data-track="picture"]').first().click();
  await tab(page, "Research").click();
  // The TV and the timeline stay in sight.
  await expect(page.getByRole("region", { name: "The TV" })).toBeVisible();
  const prompt = await copied(page);
  expect(prompt).toMatch(/^\/beat-research\n/);
  const text = block(prompt, [
    { source: "artic", id: "501", reason: "Low amber light <img src=x>" },
    { source: "openart", id: "2", reason: "http://evil.example/open-me" },
    { source: "openart", id: "99", reason: "Not there" },
  ]);
  await page.evaluate((words) => navigator.clipboard.writeText(words), text);
  await dock(page)
    .getByRole("button", { name: /Paste picks/ })
    .click();
  const picks = dock(page).getByRole("list", { name: "Picks" });
  await expect(picks.getByRole("listitem")).toHaveCount(2);
  await expect(picks).toContainText("Low amber light <img src=x>");
  await expect(picks).toContainText("Museum piece 501");
  await expect(picks.locator('a[href*="evil"]')).toHaveCount(0);
  await expect(dock(page)).toContainText("GameFoundry has nothing with the id 99.");
  expect(sim.asked.filter((line) => line.startsWith("POST"))).toEqual([]);

  await picks.getByRole("button", { name: "Pin Open piece 2" }).click();
  await expect(dock(page).getByRole("region", { name: "Pinned" })).toContainText("Open piece 2");
  await expect(picks).toContainText("Pinned.");

  await dock(page).getByRole("button", { name: "dusk", exact: true }).click();
  await expect(dock(page).getByRole("list", { name: "Found" })).toContainText("Museum piece 501");

  // On another beat the block names the one it is for, and going there shows its picks.
  await page.goto("about:blank");
  await page.goto(beatUrl("crossroads"));
  await page.locator('[data-track="picture"]').first().click();
  await tab(page, "Research").click();
  await expect(dock(page).getByRole("button", { name: /Copy the prompt/ })).toBeEnabled();
  await pastes(page, text);
  await expect(dock(page)).toContainText("That block is for");
  await dock(page).getByRole("button", { name: "Go to that beat" }).click();
  await expect(picks.getByRole("listitem")).toHaveCount(2);
  expect(readFileSync(file)).toEqual(before);

  await stop?.();
  stop = undefined;
  await pastes(page, text);
  await expect(dock(page)).toContainText("GameFoundry isn’t answering.");
  await expect(dock(page).getByRole("region", { name: "Pinned" })).toContainText("Open piece 2");
  await dock(page).getByRole("button", { name: "Your packs", exact: true }).click();
  await expect(
    dock(page).getByRole("list", { name: "Found" }).getByRole("listitem").first(),
  ).toBeVisible();
});

test("an open sound is waited for, heard under the beat, placed and saved", async ({ page }) => {
  sim.fetchMs = 60_000;
  await page.goto(beatUrl("herald-village"));
  await page.getByRole("button", { name: "Add layer" }).click();
  await dock(page)
    .getByRole("button", { name: /^(Another ambience|Ambience)/ })
    .click();
  await tab(page, "Research").click();
  // Searching needs no saved piece. A prompt does.
  await expect(dock(page).getByRole("button", { name: /Copy the prompt/ })).toBeDisabled();
  await dock(page).getByRole("searchbox", { name: "Search" }).fill("wind");
  await page.keyboard.press("Enter");
  const found = dock(page).getByRole("list", { name: "Found" });
  await found.getByRole("button", { name: "Play Mild wind" }).click();
  await expect(found).toContainText("Fetching 15.7 Mb");
  await found.getByRole("button", { name: "Stop Mild wind" }).click();
  await expect(found).not.toContainText("Fetching");

  sim.fetchMs = 0;
  await found.getByRole("button", { name: "Play Mild wind" }).click();
  await found.getByRole("button", { name: "Hear it under the beat" }).click();
  await expect(
    page.getByRole("region", { name: "Timeline" }).getByRole("button", { name: "Stop" }),
  ).toBeVisible();
  expect(readFileSync(file)).toEqual(before);

  await found.getByRole("button", { name: "Add Mild wind" }).click();
  await expect(page.getByText("It is on the timeline as a draft.")).toBeVisible();
  await expect(dock(page).getByRole("heading", { name: "Mild wind" })).toBeVisible();
  await expect(dock(page).locator(".piece-name")).toContainText("Draft");
  expect(readFileSync(file)).toEqual(before);

  // Undo takes it off, and a reload keeps it for the author to bring back.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(dock(page).locator(".piece-name")).toContainText("Missing");
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(dock(page).locator(".piece-name")).toContainText("Draft");
  await save(page);
  const [added] = Object.entries(pack().assets as Record<string, Record<string, string>>).filter(
    ([id]) => !(id in JSON.parse(String(before)).assets) && id.includes("ambience"),
  );
  expect(added?.[1]).toMatchObject({ kind: "ambient", status: "draft", lore: "Mild wind" });
  const saved = join(story, String(added?.[1].file));
  expect(existsSync(saved)).toBe(true);
  const source = JSON.parse(readFileSync(join(dirname(saved), "source.json"), "utf8"));
  expect(source.candidate.credit.licenses).toEqual(["CC0"]);
  await tab(page, "Takes").click();
  await expect(dock(page).getByRole("button", { name: /Take 1, in use/ })).toBeVisible();
});

test("a zip opens to its sounds, and one is placed as an effect at the playhead", async ({
  page,
}) => {
  await page.goto(beatUrl("herald-village"));
  await page.getByRole("button", { name: "Add layer" }).click();
  await dock(page)
    .getByRole("button", { name: /^(More sound effects|Sound effects)/ })
    .click();
  await tab(page, "Research").click();
  await dock(page).getByRole("searchbox", { name: "Search" }).fill("steps");
  await page.keyboard.press("Enter");
  const found = dock(page).getByRole("list", { name: "Found" });
  await expect(found).toContainText("share alike");
  // A file the catalog's site will not give says so.
  await found.getByRole("button", { name: "Play Church bell" }).click();
  await expect(dock(page).getByRole("alert")).toContainText("The site did not give the file.");
  await found.getByRole("button", { name: "Open Footsteps" }).click();
  const inside = dock(page).getByRole("list", { name: "In Footsteps" });
  await expect(inside.getByRole("listitem")).toHaveCount(2);
  await inside.getByRole("button", { name: "Play boots/0" }).click();
  await expect(inside.getByRole("button", { name: "Stop boots/0" })).toBeVisible();
  await inside.getByRole("button", { name: "Add boots/0" }).click();
  await expect(dock(page).getByRole("heading", { name: "Boots/0" })).toBeVisible();
  // The clip is as long as the sound, which is one second.
  await expect(page.locator('[data-track="effects"]').last()).toHaveAttribute(
    "aria-label",
    /Boots\/0, draft, 0\.0 to 1\.0 seconds/,
  );
  await save(page);
});
