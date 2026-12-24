// Issue #1296: a pack opens as its beats, under one header, and GameFoundry's state needs no click.
import { expect, test } from "@playwright/test";
import { idle } from "./support/app.ts";
import { startGamefoundry } from "./support/gamefoundry.ts";
import { readPack } from "./support/packs.ts";
import { STORY_ID, workspace } from "./support/workspace.ts";

test("every beat shows once, under a name and not an id, and Back returns to the list", async ({
  page,
}) => {
  await page.goto(`/?pack=${STORY_ID}`);
  const cards = page.locator(".beat-card");
  await expect(cards.first()).toBeVisible();
  const { beats } = readPack(workspace().storyDir);
  await expect(cards).toHaveCount(beats.length);
  const names = await page.locator(".beat-card strong").allTextContents();
  expect(new Set(names).size).toBe(names.length);
  for (const { id, beat } of beats) expect(names).not.toContain(id ?? beat);
  await page.getByRole("button", { name: "See every piece" }).click();
  await expect(page.getByRole("main", { name: "Wall" })).toBeVisible();
  await page.goBack();
  await expect(cards.first()).toBeVisible();
});

test("the header is one height, with large buttons, on every screen", async ({ page }) => {
  const at = async (url: string) => {
    await page.goto(url);
    await expect(page.getByRole("button", { name: /^GameFoundry/ })).toBeVisible();
    const head = page.getByRole("banner");
    expect((await head.boundingBox())?.height).toBe(76);
    for (const button of await head.locator("button, summary").all())
      expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    // The way back, then the name, then GameFoundry last.
    expect(await head.locator("button").last().textContent()).toMatch(/^GameFoundry/);
  };
  for (const place of [
    "",
    "#at=wall",
    "&view=list",
    "&row=assets%3Abd.dawn",
    "#beat=herald-village",
  ])
    await at(`/?pack=${STORY_ID}${place}`);
});

test("GameFoundry stopping shows within 30 seconds, and the rest still works", async ({ page }) => {
  test.setTimeout(90_000);
  const stop = await startGamefoundry();
  let running = true;
  try {
    await page.goto(`/?pack=${STORY_ID}`);
    const status = page.getByRole("button", { name: /^GameFoundry/ });
    await expect(status).toContainText("Ready");
    await status.click();
    const parts = page.getByRole("dialog", { name: "GameFoundry" });
    for (const name of ["Open art", "Museums", "Your library", "AI helper"])
      await expect(parts.getByText(name, { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await stop();
    running = false;
    await expect(status).toContainText("Not answering", { timeout: 30_000 });
    await page.locator(".menu > summary").click();
    await page.getByRole("button", { name: "Compile", exact: true }).click();
    await idle(page);
    await expect(page.getByText(/^(Preview updated|Compile: failed)/)).toBeVisible();
  } finally {
    if (running) await stop();
  }
});
