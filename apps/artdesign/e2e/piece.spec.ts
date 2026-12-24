// Issue #1307: a piece no beat plays has the desk to itself, an old link opens where the piece is
// played, and only the author's own Approve makes anything final.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { newGamefoundry, startGamefoundry } from "./support/gamefoundry.ts";
import { readPack } from "./support/packs.ts";
import { alone, dock, onStory, openPiece, picture, takes, tone, tool } from "./support/takes.ts";
import { BASE_ID, STORY_ID, workspace } from "./support/workspace.ts";

const { baseDir, storyDir } = workspace();
const file = join(storyDir, "pack.json");
const id = "place.citadel";

/** A picture of its own for the piece: the fixture's are flat stand-ins. */
async function painted() {
  mkdirSync(join(storyDir, "media/take-e2e"), { recursive: true });
  writeFileSync(join(storyDir, "media/take-e2e/keep.png"), await picture("#875", 1920, 1080));
  const data = readPack(storyDir);
  data.assets[id] = { type: "atomic", kind: "image", file: "media/take-e2e/keep.png" };
  writeFileSync(file, JSON.stringify(data));
}

/** Hand the page files the way a drop or a paste does. */
const hand = (page: Page, type: "drop" | "paste", at: string, files: string[]) =>
  page.evaluate(
    ({ type, at, files }) => {
      const data = new DataTransfer();
      for (const [i, bytes] of files.entries())
        data.items.add(
          new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], `${i}.png`, {
            type: "image/png",
          }),
        );
      const target = document.querySelector(at) ?? document.body;
      const init = { bubbles: true, cancelable: true };
      if (type === "paste")
        target.dispatchEvent(new ClipboardEvent("paste", { ...init, clipboardData: data }));
      else target.dispatchEvent(new DragEvent("drop", { ...init, dataTransfer: data }));
    },
    { type, at, files },
  );

test("an old link opens the beat that plays the piece, with the piece chosen", async ({ page }) => {
  await openPiece(page, "assets:painting.quest-herald");
  await expect(page.getByRole("region", { name: "Timeline" })).toBeVisible();
  await expect(page.locator('[data-track="picture"][aria-pressed="true"]')).toHaveCount(1);
  await expect(page).toHaveURL(/row=assets/);
  // A line's words belong to the line.
  await openPiece(page, "assets:chapter-card.02~vo-01.caption");
  await expect(page.locator('[data-track="dialogue"][aria-pressed="true"]')).toHaveCount(1);
  // One no beat plays has the desk to itself.
  await openPiece(page, `assets:${id}`);
  await expect(alone(page)).toBeVisible();
  await expect(page.getByRole("region", { name: "Timeline" })).toHaveCount(0);
  await expect(dock(page).getByRole("tab")).toHaveText(["Research", "Make", "Takes", "Details"]);
  // A beat's own row still opens its details.
  await page.goto(`/?pack=${BASE_ID}&row=${encodeURIComponent("beats:battle.defeat")}`);
  await expect(page.getByRole("complementary", { name: "Editor: battle.defeat" })).toBeVisible();
});

for (const [width, height] of [
  [1440, 900],
  [1200, 800],
] as const)
  test(`a piece alone fits ${width} by ${height}, and its picture gets the room`, async ({
    page,
  }) => {
    await onStory(async () => {
      await painted();
      await page.setViewportSize({ width, height });
      await openPiece(page, `assets:${id}`);
      const art = alone(page).locator("img");
      await expect(art).not.toHaveJSProperty("naturalWidth", 0);
      const over = await page.evaluate(() => [
        document.documentElement.scrollWidth - innerWidth,
        document.documentElement.scrollHeight - innerHeight,
      ]);
      expect(Math.max(...over)).toBeLessThanOrEqual(0);
      expect((await art.boundingBox())?.width).toBeGreaterThan(width * 0.5);
    });
  });

test("drop, paste and choose each add a take, and the pack changes only when one is used", async ({
  page,
}) => {
  await onStory(async () => {
    await painted();
    const before = readFileSync(file);
    await openPiece(page, `assets:${id}`);
    await tool(page, "Takes");
    await expect(takes(page).first()).toBeVisible();
    const start = await takes(page).count();
    await tool(page, "Make");
    const kept = dock(page).getByText(/Kept\. 1600 × 900/);
    const [red, green, blue] = await Promise.all([
      picture("#a33"),
      picture("#3a3"),
      picture("#33a"),
    ]);
    const added = async (count: number) => {
      await expect(kept).toBeVisible();
      await dock(page).getByRole("button", { name: "See the takes" }).click();
      await expect(takes(page)).toHaveCount(start + count);
      await tool(page, "Make");
    };
    await dock(page)
      .getByLabel("Choose the picture")
      .setInputFiles({ name: "chosen.png", mimeType: "image/png", buffer: red });
    await added(1);
    await hand(page, "paste", "body", [green.toString("base64")]);
    await added(2);
    await hand(page, "drop", ".make", [blue.toString("base64")]);
    await added(3);
    // Nothing is left out in silence, and a drop beside the place for it does not leave the app.
    await hand(page, "drop", ".make", [red.toString("base64"), blue.toString("base64")]);
    await expect(dock(page).getByRole("alert")).toHaveText("Drop one file at a time.");
    await hand(page, "drop", "main.alone", [red.toString("base64")]);
    await expect(page.getByText(/^Nothing here takes a file\./)).toBeVisible();
    await expect(alone(page)).toBeVisible();
    expect(readFileSync(file)).toEqual(before);

    await tool(page, "Takes");
    await expect(takes(page)).toHaveCount(start + 3);
    await takes(page).last().click();
    const use = dock(page).getByRole("button", { name: "Use as draft" });
    let question = "";
    page.once("dialog", (dialog) => {
      question = dialog.message();
      return dialog.dismiss();
    });
    await use.click();
    expect(question).toMatch(/is final\. Use .* as its new draft\? The final file is kept\.$/);
    expect(readFileSync(file)).toEqual(before);
    page.once("dialog", (dialog) => dialog.accept());
    await use.click();
    await expect.poll(() => readPack(storyDir).assets[id].status).toBe("draft");
    expect(readFileSync(join(storyDir, readPack(storyDir).assets[id].file))).toEqual(blue);

    const approve = dock(page).getByRole("button", { name: "Approve as final" });
    await expect(approve).toBeEnabled();
    page.once("dialog", (dialog) => {
      question = dialog.message();
      return dialog.accept();
    });
    await approve.click();
    await expect.poll(() => readPack(storyDir).assets[id].status).toBe("final");
    expect(question).toMatch(/as final\? It ships in the next release\.$/);
    expect(question).not.toContain(id);
    await expect(approve).toHaveCount(0);
  });
});

test("open art becomes a take of a picture and of a sound, and pins outlive GameFoundry", async ({
  page,
}, info) => {
  const effect = `snd.piece-spec-${info.repeatEachIndex}-${info.retry}`;
  const sim = newGamefoundry();
  const stop = await startGamefoundry(sim);
  let stopped = false;
  const body = await picture("#466", 640, 400);
  await page.route("https://opengameart.org/**", (route) =>
    route.fulfill({ contentType: "image/png", body }),
  );
  try {
    await onStory(async () => {
      const data = readPack(storyDir);
      data.assets[effect] = { type: "atomic", kind: "sfx" };
      writeFileSync(file, JSON.stringify(data));
      const before = readFileSync(file);
      await openPiece(page, "assets:place.sanctuary");
      await tool(page, "Research");
      await dock(page).getByRole("searchbox", { name: "Search" }).fill("tower");
      await page.keyboard.press("Enter");
      const found = dock(page).getByRole("list", { name: "Found" });
      await found.getByRole("button", { name: "Pin Open piece 1" }).click();
      const pinned = dock(page).getByRole("region", { name: "Pinned" });
      await expect(pinned).toContainText("Open piece 1");
      await dock(page).getByRole("button", { name: "Library", exact: true }).click();
      await found.getByRole("button", { name: "Pin Library page 1" }).click();
      await expect(pinned.getByRole("listitem")).toHaveCount(2);
      // A library page is for looking only.
      await expect(pinned.getByRole("button", { name: /as a take$/ })).toHaveCount(1);
      await pinned.getByRole("button", { name: "Add Open piece 1 as a take" }).click();
      await expect(dock(page).getByRole("tab", { name: "Takes" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await expect(takes(page)).toHaveCount(1);
      await expect(
        dock(page)
          .getByText(/A\. Maker/)
          .first(),
      ).toBeVisible();

      await openPiece(page, `assets:${effect}`);
      await tool(page, "Research");
      await dock(page).getByRole("searchbox", { name: "Search" }).fill("boots");
      await page.keyboard.press("Enter");
      await found.getByRole("button", { name: "Open Footsteps" }).click();
      await found.getByRole("button", { name: "Add boots/0" }).click();
      await expect(takes(page)).toHaveCount(1);
      expect(readFileSync(file)).toEqual(before);

      await stop();
      stopped = true;
      await openPiece(page, "assets:place.sanctuary");
      await tool(page, "Research");
      await expect(pinned.getByRole("listitem")).toHaveCount(2);
      for (const image of await pinned.locator("img").all())
        await expect(image).not.toHaveJSProperty("naturalWidth", 0);
      await pinned.getByRole("button", { name: "Remove Library page 1" }).click();
      await expect(pinned.getByRole("listitem")).toHaveCount(1);
    });
  } finally {
    if (!stopped) await stop();
  }
});

test("a line is its words, and a take of a hero's face says what it was asked for", async ({
  page,
  context,
}) => {
  const manifest = join(baseDir, "pack.json");
  const before = readFileSync(manifest);
  const line = "vo.narrator.battle-retreat";
  const face = "portrait.hero-c";
  try {
    const next = readPack(baseDir);
    next.assets[line].text = "The round is ours.";
    next.assets[face].prompt = "Dawn under cloud";
    writeFileSync(manifest, JSON.stringify(next));
    await openPiece(page, `assets:${line}`, BASE_ID);
    await expect(alone(page).locator(".alone-words")).toHaveText("The round is ours.");
    await tool(page, "Takes");
    await expect(dock(page).getByRole("button", { name: "Play", exact: true })).toBeEnabled();

    await openPiece(page, `assets:${face}`, BASE_ID);
    await tool(page, "Make");
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await dock(page)
      .getByRole("button", { name: /Copy the prompt/ })
      .click();
    await expect(dock(page).getByText(/^Copied\./)).toBeVisible();
    await dock(page)
      .getByLabel("Choose the picture")
      .setInputFiles({ name: "cloud.png", mimeType: "image/png", buffer: await picture("#567") });
    await page.route("**/api/workbench?*size=full*", (route) => route.abort(), { times: 1 });
    await dock(page).getByRole("button", { name: "See the takes" }).click();
    await takes(page).last().click();
    await dock(page).getByRole("button", { name: "Try again" }).click();
    await expect(dock(page).locator(".take-now img").first()).toHaveJSProperty(
      "naturalWidth",
      1600,
    );
    await dock(page).getByText("What it was asked for").click();
    await expect(dock(page).locator(".said", { hasText: "Dawn under cloud" })).toBeVisible();
  } finally {
    writeFileSync(manifest, before);
  }
});

test("a recording made elsewhere is heard before it can be approved", async ({ page }, info) => {
  const line = `vo.piece-spec-${info.repeatEachIndex}-${info.retry}`;
  await onStory(async () => {
    const data = readPack(storyDir);
    data.assets[line] = { type: "atomic", kind: "voice", text: "The gate is shut." };
    writeFileSync(file, JSON.stringify(data));
    page.on("dialog", (dialog) => dialog.accept());
    await page.goto(`/?pack=${STORY_ID}#at=wall`);
    await page
      .getByRole("button", { name: /The gate is shut/ })
      .first()
      .click();
    await expect(alone(page)).toBeVisible();
    await dock(page)
      .getByRole("radio", { name: /by hand/ })
      .click();
    await dock(page)
      .getByLabel("Choose the recording", { exact: true })
      .setInputFiles({ name: "a.wav", mimeType: "audio/wav", buffer: tone(2, 0.4) });
    await dock(page).getByRole("button", { name: "See the takes" }).click();
    await dock(page).getByRole("button", { name: "Use as draft" }).click();
    await expect.poll(() => readPack(storyDir).assets[line].status).toBe("draft");
    await dock(page).getByRole("button", { name: "Approve as final" }).click();
    await expect.poll(() => readPack(storyDir).assets[line].status).toBe("final");
    await page.goBack();
    await expect(page.getByRole("main", { name: "Wall" })).toBeVisible();
  });
});
